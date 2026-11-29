/* MF CLNX - общий код страниц: шапка, навигация, иконки, тосты, выход, хранение состояния. */
(function () {
    'use strict';

    /* ---------- иконки (inline SVG, 24x24, stroke) ---------- */
    const P = {
        server: '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><path d="M7 7.5h.01M7 16.5h.01"/>',
        team: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.6-3.3 3-5 6-5s5.4 1.7 6 5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2c2.6.2 4.3 1.8 5 4.8"/>',
        devices: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 8h6M9 12h6"/><circle cx="12" cy="17" r="1.2"/>',
        events: '<path d="M4 6h16M4 12h10M4 18h7"/><circle cx="18.5" cy="16.5" r="2.5"/>',
        raid: '<path d="M12 3c1.8 3 4.5 4.6 4.5 8.5a4.5 4.5 0 0 1-9 0c0-1.7.7-2.9 1.5-4"/><path d="M12 21v-3"/>',
        craft: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
        logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>',
        copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
        link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
        send: '<path d="M4 12l16-8-6 16-3-6z"/>',
        clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
        bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
        sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
        moon: '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/>',
        crown: '<path d="M4 18h16l1-10-5 4-4-6-4 6-5-4z"/>',
        alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
        info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
        chat: '<path d="M4 5h16v11H9l-5 4z"/>',
        power: '<path d="M12 3v8"/><path d="M6.3 7.3a8 8 0 1 0 11.4 0"/>',
        box: '<path d="M3 8l9-4 9 4v8l-9 4-9-4z"/><path d="M3 8l9 4 9-4M12 12v8"/>',
        ship: '<path d="M3 15l2 5h14l2-5z"/><path d="M6 15V9h12v6M10 9V5h4v4"/>',
        heli: '<path d="M3 5h18M12 5v3"/><path d="M5 12a4 4 0 0 1 4-4h5a5 5 0 0 1 0 10H9a4 4 0 0 1-4-4z"/><path d="M19 13h2"/>',
        target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8"/>',
        skull: '<path d="M12 3a7 7 0 0 0-7 7c0 2.6 1.4 4 2 5v3h10v-3c.6-1 2-2.4 2-5a7 7 0 0 0-7-7z"/><circle cx="9.5" cy="11" r="1.4"/><circle cx="14.5" cy="11" r="1.4"/><path d="M10 18v3M14 18v3"/>',
        /* предметы */
        c4: '<rect x="4" y="8" width="16" height="10" rx="1.5"/><path d="M8 8V5h8v3M8 13h3"/><circle cx="15.5" cy="13" r="1.6"/>',
        rocket: '<path d="M5 19l3-1 8-8a4 4 0 0 0-4-4L4 14l-1 3"/><path d="M14 4l6 6M7 13l4 4"/>',
        satchel: '<path d="M6 9h12l1 11H5z"/><path d="M9 9a3 3 0 0 1 6 0M12 4v2"/>',
        bullet: '<path d="M9 21V10c0-3 1.5-6 3-7 1.5 1 3 4 3 7v11z"/><path d="M9 16h6"/>',
        grenade: '<circle cx="12" cy="14" r="6"/><path d="M10 8V5h4v3M14 6h4"/>',
        powder: '<path d="M4 19c2-6 5-9 8-9s6 3 8 9z"/><path d="M9 7l1-3M14 7l1-2"/>',
        sulfur: '<path d="M12 3l7 6-3 11H8L5 9z"/><path d="M5 9h14M12 3l-2 6 2 11 2-11z"/>',
        coal: '<path d="M5 16l2-7 5-3 6 3 1 7-6 4z"/>',
        metal: '<path d="M4 15l3-7 7-2 6 6-3 7-8 1z"/><path d="M7 8l4 4 3-6M11 12l-2 8"/>',
        hqm: '<path d="M3 15l4-6h10l4 6-4 4H7z"/><path d="M7 9l2 10M17 9l-2 10"/>',
        cloth: '<path d="M5 5h14v14H5z"/><path d="M5 10h14M5 15h14M10 5v14"/>',
        fat: '<path d="M12 3c3 5 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 3-6 6-11z"/>',
        tech: '<rect x="6" y="6" width="12" height="12" rx="1.5"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
        scrap: '<path d="M4 17l4-9 5 3 4-5 3 11z"/>',
        fuel: '<path d="M6 7h9l3 3v10H6z"/><path d="M15 7V4H9v3M9 13h6"/>',
        pipe: '<path d="M4 9h16v6H4z"/><path d="M8 9v6M16 9v6"/>',
        rope: '<path d="M7 5c6 0 6 4 0 4s-6 4 0 4 6 4 0 4"/><path d="M17 5c-6 0-6 4 0 4s6 4 0 4-6 4 0 4"/>',
        wood: '<path d="M4 8h16v8H4z"/><circle cx="8" cy="12" r="2"/><path d="M13 10h5M13 14h5"/>',
        stone: '<path d="M4 17l2-7 6-4 6 4 2 7z"/>',
        wall: '<path d="M3 5h18v14H3z"/><path d="M3 10h18M3 15h18M9 5v5M15 10v5M9 15v4"/>',
        door: '<path d="M6 3h12v18H6z"/><circle cx="15" cy="12" r="1"/>',
        window: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 12h16M12 4v16"/>',
        gate: '<path d="M3 21V7l4-4 4 4v14M13 21V7l4-4 4 4v14M3 12h18"/>',
        turret: '<path d="M7 21l2-6h6l2 6"/><rect x="7" y="9" width="10" height="6" rx="1.5"/><path d="M17 11h4"/>',
        gun: '<path d="M3 10h15l2-2h1v4h-4l-1 2h-4l-1 4H7l1-4H3z"/>',
        armor: '<path d="M7 4l5 2 5-2 3 4-2 3v9H6v-9L4 8z"/>',
        med: '<rect x="4" y="6" width="16" height="13" rx="2"/><path d="M12 9.5v6M9 12.5h6M9 6V4h6v2"/>',
        bench: '<path d="M3 10h18M5 10v9M19 10v9M5 15h14"/><path d="M8 10V6h8v4"/>',
        gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
        lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>'
    };

    function svg(name, extra) {
        const body = P[name] || P.box;
        return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ` +
            `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra || ''}>${body}</svg>`;
    }

    /* Иконка и цвет для предмета Rust по ключу (shortname) */
    const ITEM_ICON = [
        [/^explosive\.timed$/, 'c4', '#e4773d'], [/^ammo\.rocket/, 'rocket', '#d4483b'], [/satchel/, 'satchel', '#b8875a'],
        [/^ammo\.rifle\.explosive$/, 'bullet', '#e4773d'], [/^ammo\./, 'bullet', '#c9a96b'], [/^arrow\./, 'bullet', '#a88a5c'],
        [/^grenade\./, 'grenade', '#8fa069'], [/^gunpowder$/, 'powder', '#9aa0a6'], [/^explosives$/, 'c4', '#cf6b3a'],
        [/^sulfur$/, 'sulfur', '#e3c84b'], [/^charcoal$/, 'coal', '#7d7d7d'], [/^metal\.fragments$/, 'metal', '#a3a9b0'],
        [/^metal\.refined$/, 'hqm', '#9fc3d6'], [/^cloth$/, 'cloth', '#b9a37f'], [/^fat\.animal$/, 'fat', '#e0d39a'],
        [/^techparts$/, 'tech', '#7fb07a'], [/^scrap$/, 'scrap', '#c08a4a'], [/^lowgradefuel$/, 'fuel', '#d36d4a'],
        [/^metalpipe$/, 'pipe', '#a3a9b0'], [/^rope$/, 'rope', '#c2a46d'], [/^wood$/, 'wood', '#b5874f'],
        [/^stones$/, 'stone', '#9a958c'], [/^leather$/, 'cloth', '#a5714a'], [/^stash/, 'box', '#b9a37f'],
        [/^(door|wall\.frame\.garagedoor|floor\.ladder)/, 'door', '#a3a9b0'], [/^wall\.window|^shutter|floor\.grill/, 'window', '#9fc3d6'],
        [/^(wall\.external|gates\.)/, 'gate', '#a39a8a'], [/turret|guntrap|samsite|landmine/, 'turret', '#d4483b'],
        [/^(rifle|smg|pistol|shotgun|rocket\.launcher|hmlmg|lmg|flamethrower|crossbow|bow\.)/, 'gun', '#c4bdb2'],
        [/facemask|plate|roadsign\.|helmet|hoodie|pants|boots|hazmat/, 'armor', '#a3a9b0'],
        [/syringe|medkit|bandage/, 'med', '#d46a6a'], [/^workbench/, 'bench', '#b5874f'],
        [/^(gears|metalspring|metalblade|sewingkit|roadsigns|sheetmetal|tarp|riflebody|semibody|smgbody)$/, 'gear', '#a3a9b0'],
        [/^lock\./, 'lock', '#c9a96b'], [/^cupboard|^box\.|furnace|refinery|sleepingbag|^bed$/, 'box', '#b5874f']
    ];

    function itemIcon(key, size) {
        let name = 'box';
        let color = '#c4bdb2';
        for (const [re, n, c] of ITEM_ICON) {
            if (re.test(key)) { name = n; color = c; break; }
        }
        return `<span class="icon${size === 'lg' ? ' lg' : ''}" style="color:${color}">${svg(name)}</span>`;
    }

    const TARGET_ICON = { building: 'wall', door: 'door', window: 'window', gate: 'gate', deployable: 'turret' };

    /* ---------- экранирование ---------- */
    function esc(value) {
        return `${value === null || value === undefined ? '' : value}`
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /* ---------- шапка ---------- */
    const NAV = [
        ['/', 'Сервер', 'server'],
        ['/team', 'Тиммейты', 'team'],
        ['/devices', 'Устройства', 'devices'],
        ['/events', 'События', 'events'],
        ['/raid', 'Рейд', 'raid'],
        ['/craft', 'Крафт', 'craft']
    ];

    function renderHeader() {
        const host = document.getElementById('topbar');
        if (!host) return;
        const path = location.pathname.replace(/\/+$/, '') || '/';
        host.className = 'topbar';
        host.innerHTML =
            '<div class="topbar-inner">' +
            '<a class="brand" href="/"><span class="brand-mark"><img src="/assets/logo.svg" alt="" width="36" height="36"></span>' +
            '<span>MF CLNX<small>Rust+ панель клана</small></span></a>' +
            '<nav class="nav" aria-label="Разделы">' +
            NAV.map(([href, label, icon]) =>
                `<a href="${href}"${path === href ? ' class="active" aria-current="page"' : ''}>${svg(icon)}${label}</a>`
            ).join('') +
            '</nav>' +
            '<div class="topbar-right">' +
            '<span class="pill hidden" id="conn-pill" title="Связь с ботом"><span class="dot"></span><span></span></span>' +
            `<button class="btn ghost sm" id="logout-btn" type="button" title="Выйти">${svg('logout')}<span class="hide-sm">Выйти</span></button>` +
            '</div></div>';

        document.getElementById('logout-btn').addEventListener('click', async () => {
            try {
                await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
            }
            catch (e) { /* всё равно уходим на вход */ }
            location.href = '/login';
        });
    }

    function setConn(state, text) {
        const pill = document.getElementById('conn-pill');
        if (!pill) return;
        pill.className = `pill ${state}`;
        pill.lastElementChild.textContent = text;
    }

    /* ---------- тосты ---------- */
    function toast(text, kind) {
        let box = document.querySelector('.toasts');
        if (!box) {
            box = document.createElement('div');
            box.className = 'toasts';
            box.setAttribute('role', 'status');
            box.setAttribute('aria-live', 'polite');
            document.body.appendChild(box);
        }
        const el = document.createElement('div');
        el.className = `toast ${kind || ''}`;
        el.textContent = text;
        box.appendChild(el);
        setTimeout(() => el.remove(), 3800);
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        }
        catch (e) {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            let ok = false;
            try { ok = document.execCommand('copy'); }
            catch (e2) { ok = false; }
            ta.remove();
            return ok;
        }
    }

    /* ---------- localStorage (безопасно) ---------- */
    const store = {
        get(key, fallback) {
            try {
                const v = localStorage.getItem(`mf:${key}`);
                return v === null ? fallback : JSON.parse(v);
            }
            catch (e) { return fallback; }
        },
        set(key, value) {
            try { localStorage.setItem(`mf:${key}`, JSON.stringify(value)); }
            catch (e) { /* приватный режим */ }
        }
    };

    /* ---------- степпер ---------- */
    function stepper(value, attrs) {
        return `<span class="stepper"><button type="button" data-step="-1" aria-label="Меньше">−</button>` +
            `<input inputmode="numeric" value="${esc(value)}" ${attrs || ''}>` +
            '<button type="button" data-step="1" aria-label="Больше">+</button></span>';
    }

    /* Сессия истекла (401) - на экран входа */
    async function fetchJson(url) {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (res.status === 401) {
            location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
            throw new Error('unauthorized');
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    }

    /* Игровые данные калькуляторов: 3 попытки с паузой, понятная ошибка и кнопка «Повторить».
       init(data) запускается один раз; если он упал (например, из-за старого состояния в
       localStorage), сбрасываем сохранённое состояние страницы и пробуем ещё раз. */
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    async function loadGameData(init, stateKey) {
        const box = document.getElementById('load-state');
        let data = null;
        let lastError = null;
        for (let attempt = 0; attempt < 3 && !data; attempt++) {
            if (attempt) await sleep(600 * attempt);
            try { data = await fetchJson('/api/rust-data'); }
            catch (e) {
                if (`${e.message}` === 'unauthorized') return;
                lastError = e;
            }
        }
        if (data && (!Array.isArray(data.targets) || !data.items)) {
            data = null;
            lastError = new Error('неверный формат данных');
        }
        const fail = (title, detail) => {
            box.classList.remove('hidden');
            box.innerHTML = `${svg('alert')}<b>${esc(title)}</b>${esc(detail)}` +
                '<button class="btn sm" type="button" data-retry style="margin-top:14px">Повторить</button>';
            box.querySelector('[data-retry]').addEventListener('click', () => location.reload());
        };
        if (!data) {
            console.warn('[MF] rust-data:', lastError);
            fail('Не удалось загрузить игровые данные', `Сервер не ответил (${lastError ? lastError.message : 'ошибка'}).`);
            return;
        }
        try {
            init(data);
            try { sessionStorage.removeItem('mf:reset'); } catch (_) { /* приватный режим */ }
        }
        catch (e) {
            console.warn('[MF] init failed:', e);
            let retried = false;
            try { retried = sessionStorage.getItem('mf:reset') === '1'; } catch (_) { retried = true; }
            if (stateKey && !retried) {
                /* один раз: сбросить сохранённое состояние и ссылку, перезагрузить страницу */
                try { localStorage.removeItem(`mf:${stateKey}`); sessionStorage.setItem('mf:reset', '1'); }
                catch (_) { /* приватный режим */ }
                location.replace(location.pathname);
                return;
            }
            fail('Ошибка калькулятора', 'Сохранённые настройки сброшены. Обновите страницу или сообщите администратору.');
        }
    }

    /* «Прокрутка» чисел: элементы с data-num и data-key плавно доезжают от прошлого значения */
    const lastNums = new Map();
    const runningNums = new Map();
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function animateNumbers(root) {
        const format = (window.RustCalc && window.RustCalc.fmt) || (n => String(n));
        for (const el of (root || document).querySelectorAll('[data-num][data-key]')) {
            const key = el.getAttribute('data-key');
            const to = Number(el.getAttribute('data-num'));
            if (!Number.isFinite(to)) continue;
            const from = lastNums.has(key) ? lastNums.get(key) : 0;
            lastNums.set(key, to);
            if (runningNums.has(key)) cancelAnimationFrame(runningNums.get(key));
            if (reduceMotion || from === to) { el.textContent = format(to); continue; }
            if (from !== 0) {
                el.classList.remove('num-bump');
                void el.offsetWidth;
                el.classList.add('num-bump');
            }
            const t0 = performance.now();
            const dur = 420;
            const tick = (now) => {
                const k = Math.min(1, (now - t0) / dur);
                const e = 1 - Math.pow(1 - k, 3);
                el.textContent = format(Math.round(from + (to - from) * e));
                if (k < 1) runningNums.set(key, requestAnimationFrame(tick));
                else runningNums.delete(key);
            };
            runningNums.set(key, requestAnimationFrame(tick));
        }
    }

    window.MF = { animateNumbers, svg, itemIcon, TARGET_ICON, esc, renderHeader, setConn, toast, copyText, store, stepper, fetchJson, loadGameData };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderHeader);
    else renderHeader();
}());
