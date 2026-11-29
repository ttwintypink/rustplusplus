/* MF CLNX - главная панель: живое состояние бота через WebSocket (без поллинга). */
(function () {
    'use strict';
    const { svg, esc, setConn, toast, store } = window.MF;

    const route = (location.pathname.replace(/\/+$/, '') || '/');
    document.body.classList.add(`route-${route === '/' ? 'home' : route.slice(1)}`);
    for (const el of document.querySelectorAll('[data-route]')) {
        const routes = el.getAttribute('data-route').split(' ');
        el.classList.toggle('hidden', !routes.includes(route));
    }

    const state = {
        ready: false,
        connected: false,
        bot: null,
        servers: [],
        team: [],
        devices: [],
        world: [],
        events: [],
        timers: [],
        security: {},
        storage: 'files',
        clockOffset: 0
    };
    let deviceFilter = store.get('deviceFilter', 'all');
    let eventFilter = store.get('eventFilter', 'all');
    let notifyOn = store.get('notify', false);
    const pending = new Set();

    const now = () => Date.now() + state.clockOffset;

    /* ---------- форматирование ---------- */
    function ago(ts) {
        const s = Math.max(0, Math.floor((now() - ts) / 1000));
        if (s < 45) return 'только что';
        if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
        if (s < 86400) return `${Math.floor(s / 3600)} ч назад`;
        return `${Math.floor(s / 86400)} дн назад`;
    }
    function clock(ts) {
        const d = new Date(ts);
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    function left(ms) {
        const s = Math.max(0, Math.floor(ms / 1000));
        const d = Math.floor(s / 86400);
        const h = Math.floor((s % 86400) / 3600);
        const m = Math.floor((s % 3600) / 60);
        const sec = s % 60;
        if (d > 0) return `${d} д ${h} ч`;
        if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
        return `${m}:${String(sec).padStart(2, '0')}`;
    }
    function gameTime(t) {
        const h = Math.floor(t);
        const m = Math.floor((t - h) * 60);
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    function wipeAge(ts) {
        const days = Math.floor((now() - ts) / 86400000);
        if (days <= 0) return 'сегодня';
        return `${days} дн`;
    }

    /* ---------- баннеры ---------- */
    function renderBanners() {
        const out = [];
        if (state.ready && !state.connected) {
            out.push(['bad', 'alert', 'Нет связи с ботом. Переподключение…']);
        }
        if (state.ready && state.connected && state.servers.length > 0 && !state.servers.some(s => s.online)) {
            out.push(['warn', 'info', 'Бот не подключён ни к одному серверу Rust. Подключите сервер в Discord (канал #servers).']);
        }
        if (state.security.defaultPassword) {
            out.push(['warn', 'lock', 'Используется пароль по умолчанию. Задайте свой в переменной окружения PANEL_PASSWORD.']);
        }
        if (state.ready && state.storage === 'files') {
            out.push(['info', 'info', 'Состояние хранится в файлах. Для гарантированного сохранения при редеплое задайте DATABASE_URL.']);
        }
        document.getElementById('banners').innerHTML = out.map(([kind, icon, text]) =>
            `<div class="banner ${kind}">${svg(icon, ' width="18" height="18"')}<span>${esc(text)}</span></div>`).join('');
    }

    /* ---------- сервер ---------- */
    function activeServer() {
        return state.servers.find(s => s.online) || state.servers[0] || null;
    }

    function renderServer() {
        const s = activeServer();
        const title = document.getElementById('server-title');
        const sub = document.getElementById('server-sub');
        const stats = document.getElementById('server-stats');
        const world = document.getElementById('world');
        if (!state.ready) return;

        if (!s) {
            title.textContent = 'Сервер не добавлен';
            sub.textContent = 'Подключите сервер через Rust+ (пейринг в игре), он появится в Discord и здесь.';
            stats.innerHTML = '<div class="empty" style="grid-column:1/-1">' + svg('server') +
                '<b>Нет серверов</b>Нажмите «Pair with server» в меню Rust+ в игре.</div>';
            world.innerHTML = '';
            return;
        }
        title.textContent = s.name;
        sub.innerHTML = `<span class="pill ${s.online ? 'ok' : 'bad'}"><span class="dot"></span>${s.online ? 'Подключено' : 'Не подключено'}</span>` +
            ` <span class="mono muted small">${esc(s.ip)}</span>`;

        const w = state.world.find(x => String(x.serverId) === String(s.id));
        const players = s.players === null ? '—' :
            `<span data-num="${s.players}" data-key="srv.${esc(s.id)}.players">${s.players}</span><small>/${s.maxPlayers}</small>`;
        const queue = s.queued ? `<span class="hint">+${s.queued} в очереди</span>` : '';
        const time = w && w.time ? `${gameTime(w.time.value)}<small> ${w.time.isDay ? 'день' : 'ночь'}</small>` : '—';
        const map = s.mapSize ? `${s.mapSize}<small>${s.seed ? ` · ${s.seed}` : ''}</small>` : '—';
        stats.innerHTML =
            `<div class="stat"><span class="label">Онлайн</span><span class="value">${players}</span>${queue}</div>` +
            `<div class="stat"><span class="label">Вайп</span><span class="value">${s.wipeTs ? wipeAge(s.wipeTs) : '—'}</span></div>` +
            `<div class="stat"><span class="label">Время в игре</span><span class="value">${time}</span></div>` +
            `<div class="stat"><span class="label">Карта</span><span class="value">${map}</span></div>`;
        if (window.MF.animateNumbers) window.MF.animateNumbers(stats);

        const e = w && w.events;
        if (!e) {
            world.innerHTML = '';
            return;
        }
        const tags = [
            [e.cargo > 0, 'ship', 'Карго на карте'],
            [e.heli > 0, 'heli', 'Патрульный вертолёт'],
            [e.chinook > 0, 'heli', 'Чинук'],
            [e.vendor > 0, 'box', 'Торговец'],
            [e.smallOilRig, 'target', 'Малая нефтевышка: ящик'],
            [e.largeOilRig, 'target', 'Большая нефтевышка: ящик']
        ].filter(t => t[0]);
        world.innerHTML = tags.length === 0 ?
            '<span class="muted small">Сейчас на карте нет крупных событий.</span>' :
            tags.map(t => `<span class="pill accent">${svg(t[1])}${esc(t[2])}</span>`).join('');
    }

    /* ---------- тиммейты ---------- */
    function renderTeam() {
        const box = document.getElementById('team');
        if (!state.ready) {
            box.innerHTML = '<div class="skeleton" style="margin:10px 0"></div><div class="skeleton" style="margin:10px 0;width:70%"></div>';
            return;
        }
        const team = state.team.slice().sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
        document.getElementById('team-count').textContent = team.length ?
            `${team.filter(m => m.online).length} / ${team.length} онлайн` : '';
        if (team.length === 0) {
            box.innerHTML = `<div class="empty">${svg('team')}<b>Нет данных о команде</b>Бот должен быть подключён к серверу.</div>`;
            return;
        }
        box.innerHTML = team.map(m => {
            const status = !m.online ? 'Не в сети' : (m.alive ? 'В игре' : 'Мёртв');
            const cls = !m.online ? '' : (m.alive ? 'online' : 'dead');
            return `<div class="list-item member ${cls}">` +
                `<span class="icon">${svg(m.alive || !m.online ? 'team' : 'skull')}</span>` +
                `<div class="grow"><div class="title">${esc(m.name)}${m.isLeader ? ` <span class="badge accent" title="Лидер">${svg('crown', ' width="12" height="12"')} лидер</span>` : ''}</div>` +
                `<div class="sub">${status}</div></div>` +
                (m.online && m.pos ? `<span class="badge mono">${esc(m.pos)}</span>` : '') +
                '</div>';
        }).join('');
    }

    /* ---------- устройства ---------- */
    const DEVICE_ICON = { switch: 'power', group: 'power', alarm: 'bell', storageMonitor: 'box' };
    const SM_TYPE = { toolCupboard: 'Шкаф', vendingMachine: 'Торговый автомат', largeWoodBox: 'Большой ящик' };

    function renderDevices() {
        const box = document.getElementById('devices');
        for (const chip of document.querySelectorAll('#device-filter .chip')) {
            chip.classList.toggle('active', chip.dataset.f === deviceFilter);
        }
        if (!state.ready) {
            box.innerHTML = '<div class="skeleton" style="height:58px"></div><div class="skeleton" style="height:58px"></div>';
            return;
        }
        const list = state.devices.filter(d => deviceFilter === 'all' || d.type === deviceFilter);
        document.getElementById('devices-count').textContent = state.devices.length ? `${state.devices.length}` : '';
        if (list.length === 0) {
            box.innerHTML = `<div class="empty">${svg('devices')}<b>${state.devices.length ? 'Нет устройств этого типа' : 'Устройств нет'}</b>` +
                (state.devices.length ? '' : 'Привяжите смарт-устройства через Rust+ в игре — они появятся здесь и в Discord.') + '</div>';
            return;
        }
        const order = { switch: 0, group: 1, alarm: 2, storageMonitor: 3 };
        list.sort((a, b) => order[a.type] - order[b.type] || a.name.localeCompare(b.name));
        box.innerHTML = list.map(d => {
            const key = `${d.type}:${d.serverId}:${d.id}`;
            let sub = '';
            let control = '';
            if (d.type === 'switch' || d.type === 'group') {
                sub = d.type === 'group' ? `Группа · ${d.count} шт.` : (d.reachable ? (d.active ? 'Включён' : 'Выключен') : 'Недоступен');
                const cls = `switch${d.active ? ' on' : ''}${d.partial ? ' partial' : ''}${pending.has(key) ? ' busy' : ''}`;
                control = `<button class="${cls}" type="button" role="switch" aria-checked="${d.active}" ` +
                    `aria-label="${esc(d.name)}" data-toggle="${esc(key)}"${d.reachable ? '' : ' disabled'}></button>`;
            }
            else if (d.type === 'alarm') {
                sub = d.active ? 'ТРЕВОГА' : (d.lastTrigger ? `Срабатывала ${ago(d.lastTrigger)}` : 'Спокойно');
                control = d.active ? '<span class="badge bad">тревога</span>' : '';
            }
            else {
                const type = SM_TYPE[d.subtype] || 'Хранилище';
                if (d.subtype === 'toolCupboard') {
                    sub = d.decaying ? 'Гниёт! Нет ресурсов' :
                        (d.expiry ? `Апкип: ${left(d.expiry - now())}` : type);
                    control = d.decaying ? '<span class="badge bad">гниёт</span>' :
                        (d.expiry && d.expiry - now() < 3 * 3600000 ? '<span class="badge warn">мало</span>' : '');
                }
                else {
                    sub = d.capacity ? `${type} · ${d.used}/${d.capacity} слотов` : type;
                }
            }
            const cls = `device${d.type === 'alarm' && d.active ? ' alarm-on' : ''}${d.reachable ? '' : ' unreachable'}`;
            return `<div class="${cls}"><span class="icon">${svg(DEVICE_ICON[d.type])}</span>` +
                `<div class="grow"><div class="title">${esc(d.name)}</div><div class="sub">${esc(sub)}</div></div>${control}</div>`;
        }).join('');
    }

    /* ---------- события ---------- */
    const EVENT_ICON = {
        chat: 'chat', switch: 'power', alarm: 'bell', raid: 'alert', explosion: 'raid', cargo: 'ship',
        heli: 'heli', chinook: 'heli', oilrig: 'target', vendor: 'box', team: 'team', death: 'skull',
        timer: 'clock', system: 'info'
    };
    const SOURCE = { game: 'игра', discord: 'Discord', panel: 'сайт' };

    function eventHtml(e, isNew) {
        const important = e.important ? ' important' : '';
        const chat = e.kind === 'chat';
        const meta = `${clock(e.ts)}${chat && e.source ? ` · ${SOURCE[e.source] || ''}` : ''}`;
        return `<div class="ev${important}${chat ? ' chat' : ''}${isNew ? ' new' : ''}">` +
            `<span class="icon">${svg(EVENT_ICON[e.kind] || 'info')}</span>` +
            `<div class="body"><div class="t">${esc(e.title)}</div>` +
            (e.message ? `<div class="m">${esc(e.message)}</div>` : '') +
            `</div><span class="meta">${meta}</span></div>`;
    }

    function filteredEvents() {
        return state.events.filter(e => eventFilter === 'all' ||
            (eventFilter === 'important' && e.important) || (eventFilter === 'chat' && e.kind === 'chat'));
    }

    function renderFeed() {
        const box = document.getElementById('feed');
        for (const chip of document.querySelectorAll('#event-filter .chip')) {
            chip.classList.toggle('active', chip.dataset.f === eventFilter);
        }
        if (!state.ready) {
            box.innerHTML = '<div class="skeleton" style="margin:12px 0"></div><div class="skeleton" style="margin:12px 0;width:60%"></div>';
            return;
        }
        const list = filteredEvents().slice(-120).reverse();
        box.innerHTML = list.length === 0 ?
            `<div class="empty">${svg('events')}<b>Пока тихо</b>Здесь появятся события карты, тревоги и сообщения чата.</div>` :
            list.map(e => eventHtml(e, false)).join('');
    }

    function addEvent(e) {
        state.events.push(e);
        if (state.events.length > 300) state.events.shift();
        const passes = filteredEvents().includes(e);
        if (passes) {
            const box = document.getElementById('feed');
            if (box.querySelector('.empty')) box.innerHTML = '';
            box.insertAdjacentHTML('afterbegin', eventHtml(e, true));
        }
        if (e.important) notify(e);
    }

    /* ---------- таймеры ---------- */
    function renderTimers() {
        const box = document.getElementById('timers');
        if (!state.ready) return;
        if (state.timers.length === 0) {
            box.innerHTML = `<div class="empty" style="padding:16px 8px">${svg('clock')}<b>Таймеров нет</b>Добавьте первый ниже.</div>`;
            return;
        }
        box.innerHTML = state.timers.map(t => {
            const ms = t.endTs - now();
            return `<div class="list-item"><span class="icon">${svg('clock')}</span>` +
                `<div class="grow"><div class="title">${esc(t.label)}</div><div class="sub">${esc(t.author)} · до ${clock(t.endTs)}</div></div>` +
                `<span class="timer-left${ms < 60000 ? ' soon' : ''}" data-end="${t.endTs}">${left(ms)}</span>` +
                `<button class="btn ghost sm danger" type="button" data-timer-del="${esc(t.id)}" title="Удалить" aria-label="Удалить таймер">${svg('trash')}</button></div>`;
        }).join('');
    }

    function tick() {
        for (const el of document.querySelectorAll('.timer-left[data-end]')) {
            const ms = Number(el.dataset.end) - now();
            el.textContent = left(ms);
            el.classList.toggle('soon', ms < 60000);
        }
    }

    /* ---------- уведомления (звук + браузер) ---------- */
    let audioCtx = null;
    function beep() {
        try {
            audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
            const o = audioCtx.createOscillator();
            const g = audioCtx.createGain();
            o.type = 'square';
            o.frequency.value = 880;
            g.gain.setValueAtTime(0.05, audioCtx.currentTime);
            g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.35);
            o.connect(g).connect(audioCtx.destination);
            o.start();
            o.stop(audioCtx.currentTime + 0.36);
        }
        catch (e) { /* звук недоступен */ }
    }

    function notify(e) {
        if (!notifyOn) return;
        beep();
        try {
            if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
                new Notification(`MF CLNX: ${e.title}`, { body: e.message || '', icon: '/assets/logo.png', tag: e.id });
            }
        }
        catch (err) { /* уведомления недоступны */ }
    }

    function renderNotifyBtn() {
        const btn = document.getElementById('notify-btn');
        btn.innerHTML = `${svg('bell')}${notifyOn ? 'Оповещения включены' : 'Включить оповещения'}`;
        btn.classList.toggle('on', notifyOn);
        btn.title = 'Звук и уведомление браузера при тревогах, рейде и таймерах';
    }

    document.getElementById('notify-btn').addEventListener('click', async () => {
        notifyOn = !notifyOn;
        store.set('notify', notifyOn);
        if (notifyOn) {
            beep();
            try {
                if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
            }
            catch (e) { /* без браузерных уведомлений */ }
        }
        renderNotifyBtn();
    });

    /* ---------- рендер ---------- */
    function renderAll() {
        renderBanners();
        renderServer();
        renderTeam();
        renderDevices();
        renderFeed();
        renderTimers();
    }

    /* ---------- WebSocket ---------- */
    if (typeof window.io !== 'function') {
        setConn('bad', 'Ошибка загрузки');
        document.getElementById('banners').innerHTML =
            '<div class="banner bad">Не удалось загрузить модуль связи. Обновите страницу.</div>';
        return;
    }

    const socket = window.io({
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 15000,
        randomizationFactor: 0.5,
        timeout: 10000
    });

    setConn('warn', 'Подключение…');

    socket.on('connect', () => {
        state.connected = true;
        setConn('ok', 'Онлайн');
        renderBanners();
    });

    socket.on('disconnect', () => {
        state.connected = false;
        setConn('bad', 'Нет связи');
        renderBanners();
    });

    socket.io.on('reconnect_attempt', (n) => setConn('warn', n > 1 ? `Переподключение (${n})…` : 'Переподключение…'));

    socket.on('connect_error', async () => {
        state.connected = false;
        setConn('bad', 'Нет связи');
        /* возможно, истекла сессия */
        try {
            const res = await fetch('/api/session', { credentials: 'same-origin' });
            const body = await res.json();
            if (body && body.ok === false) location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
        }
        catch (e) { /* сервер недоступен - socket.io сам переподключится с backoff */ }
    });

    socket.on('panel:state', (s) => {
        state.ready = true;
        state.connected = true;
        state.clockOffset = s.serverTime ? s.serverTime - Date.now() : 0;
        state.bot = s.bot;
        state.servers = s.servers || [];
        state.team = s.team || [];
        state.devices = s.devices || [];
        state.world = s.world || [];
        state.events = s.events || [];
        state.timers = s.timers || [];
        state.security = s.security || {};
        state.storage = s.storage || 'files';
        renderAll();
    });

    socket.on('panel:patch', (p) => {
        if (p.serverTime) state.clockOffset = p.serverTime - Date.now();
        state.servers = p.servers || state.servers;
        state.team = p.team || state.team;
        state.devices = p.devices || state.devices;
        state.world = p.world || state.world;
        renderBanners();
        renderServer();
        renderTeam();
        renderDevices();
    });

    socket.on('panel:event', addEvent);

    socket.on('panel:timers', (timers) => {
        state.timers = timers || [];
        renderTimers();
    });

    function emit(event, data) {
        return new Promise((resolve) => {
            if (!socket.connected) {
                resolve({ ok: false, error: 'Нет связи с ботом' });
                return;
            }
            socket.timeout(15000).emit(event, data, (err, res) => {
                resolve(err ? { ok: false, error: 'Бот не ответил вовремя' } : (res || { ok: false }));
            });
        });
    }

    /* ---------- действия ---------- */
    const nameInput = document.getElementById('chat-name');
    nameInput.value = store.get('name', '');
    nameInput.addEventListener('change', () => store.set('name', nameInput.value.trim()));
    const author = () => nameInput.value.trim() || 'Сайт';

    document.getElementById('devices').addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-toggle]');
        if (!btn) return;
        const [type, serverId, id] = btn.dataset.toggle.split(':');
        const device = state.devices.find(d => d.type === type && `${d.serverId}` === serverId && `${d.id}` === id);
        if (!device) return;
        const key = btn.dataset.toggle;
        if (pending.has(key)) return;
        pending.add(key);
        btn.classList.add('busy');
        const res = await emit('device:toggle', {
            serverId, deviceId: id, type, active: !device.active, author: author()
        });
        pending.delete(key);
        btn.classList.remove('busy');
        if (!res.ok) toast(res.error || 'Не удалось переключить', 'bad');
    });

    document.getElementById('device-filter').addEventListener('click', (ev) => {
        const chip = ev.target.closest('.chip');
        if (!chip) return;
        deviceFilter = chip.dataset.f;
        store.set('deviceFilter', deviceFilter);
        renderDevices();
    });

    document.getElementById('event-filter').addEventListener('click', (ev) => {
        const chip = ev.target.closest('.chip');
        if (!chip) return;
        eventFilter = chip.dataset.f;
        store.set('eventFilter', eventFilter);
        renderFeed();
    });

    const sendBtn = document.getElementById('chat-send');
    sendBtn.innerHTML = svg('send');
    document.getElementById('chat-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const input = document.getElementById('chat-text');
        const text = input.value.trim();
        if (!text) return;
        store.set('name', nameInput.value.trim());
        sendBtn.disabled = true;
        const s = activeServer();
        const res = await emit('chat:send', { serverId: s ? s.id : null, message: text, author: author() });
        sendBtn.disabled = false;
        if (res.ok) input.value = '';
        else toast(res.error || 'Сообщение не отправлено', 'bad');
        input.focus();
    });

    document.getElementById('timer-add').innerHTML = `${svg('plus')}Добавить`;
    document.getElementById('timer-quick').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-m]');
        if (b) document.getElementById('timer-min').value = b.dataset.m;
    });
    document.getElementById('timer-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const label = document.getElementById('timer-label').value.trim();
        const minutes = parseFloat(`${document.getElementById('timer-min').value}`.replace(',', '.'));
        if (!label) { toast('Введите название таймера', 'bad'); return; }
        if (!(minutes > 0)) { toast('Укажите время в минутах', 'bad'); return; }
        const res = await emit('timer:add', { label, seconds: Math.round(minutes * 60), author: author() });
        if (res.ok) {
            document.getElementById('timer-label').value = '';
            toast('Таймер добавлен', 'ok');
        }
        else toast(res.error || 'Не удалось добавить таймер', 'bad');
    });
    document.getElementById('timers').addEventListener('click', async (ev) => {
        const b = ev.target.closest('[data-timer-del]');
        if (!b) return;
        const res = await emit('timer:remove', { id: b.dataset.timerDel });
        if (!res.ok) toast('Не удалось удалить таймер', 'bad');
    });

    const icRaid = document.getElementById('ic-raid');
    const icCraft = document.getElementById('ic-craft');
    if (icRaid) icRaid.innerHTML = svg('raid');
    if (icCraft) icCraft.innerHTML = svg('craft');

    renderNotifyBtn();
    renderAll();
    setInterval(tick, 1000);
    setInterval(() => { if (state.ready) { renderDevices(); renderServer(); } }, 30000);
}());
