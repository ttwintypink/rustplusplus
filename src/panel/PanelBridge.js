/*
    MF CLNX Panel Bridge — синхронизация Веб-панель + Discord + Rust+.

    Веб-панель MF CLNX подключается к этому мосту через Socket.IO и получает
    живые данные бота: сервера, команду, умные устройства, тревоги, чат и
    игровые события (грузовой корабль, патрульный вертолёт, Chinook, взрывы).

    Управление из панели:
      - device:toggle  — переключение умных устройств (smart switch)
      - chat:send      — отправка сообщения в командный чат Rust
                         (тег [MF CLNX] добавляется ботом автоматически)

    Переменные окружения:
      PANEL_PORT  — порт моста (по умолчанию 3010)
      PANEL_HOST  — хост прослушивания (по умолчанию 0.0.0.0)
      PANEL_PASSWORD — пароль входа на сайт (по умолчанию MF-CLNX; поддерживается и
                    старое имя PANEL_TOKEN). Сайт просит пароль, затем получает токен
                    сессии и передаёт его в handshake.auth.token

    Подключение панели: io('http://<ip бота>:<PANEL_PORT>', { auth: { token } })
    Протокол полностью совпадает с демо-мостом панели — менять панель не нужно.
*/

const Fs = require('fs');
const Http = require('http');
const Path = require('path');

const Branding = require('../util/branding.js');
const PanelAuth = require('./PanelAuth.js');
const PanelStore = require('./PanelStore.js');

const POLL_INTERVAL_MS = 3000;      /* Страховочный опрос, основная синхронизация — по событиям */
const SYNC_DEBOUNCE_MS = 40;        /* Склейка пачки изменений в один патч */
const PANEL_TOGGLE_TTL_MS = 8000;   /* Сколько ждём эхо переключения из панели */
const MAX_EVENTS = 150;
const EVENTS_IN_STATE = 60;
const MAX_CHAT_LENGTH = 200;
const MAX_AUTHOR_LENGTH = 32;
const MAX_TIMERS = 50;
const MAX_TIMER_LABEL = 60;
const MIN_TIMER_SEC = 5;
const MAX_TIMER_SEC = 30 * 24 * 3600;
const MAX_JSON_BODY = 2048;

/* --- Состояние синхронизации --- */
const current = {
    servers: new Array(),   /* все серверы всех гильдий */
    teams: new Object(),    /* guildId -> [team members] */
    devices: new Object()   /* guildId -> [devices] */
};
const previous = {
    teams: new Object(),    /* guildId -> [team members] прошлой итерации */
    devices: new Object(),  /* guildId -> entityId -> device прошлой итерации */
    markers: new Object(),  /* guildId -> {cargo, heli, ch47, explosions} */
    serverIds: new Object(), /* guildId -> aktive serverId */
    connected: new Object() /* guildId -> bool */
};
let io = null;
let clientRef = null;
const syncTimers = new Object();    /* guildId -> timeout (дебаунс requestSync) */
const panelToggles = new Map();     /* serverId:deviceId -> { active, ts } (переключения из панели) */
let eventCounter = 0;
const eventHistory = new Array();
let lastPatchJson = null;
const timerHandles = new Map();   /* id таймера -> setTimeout */

/* ============================================================
 * События
 * ============================================================ */

function emitEvent(event) {
    eventCounter += 1;
    const full = {
        id: `${Date.now().toString(36)}${eventCounter}`,
        ts: Date.now(),
        ...event
    };
    eventHistory.push(full);
    if (eventHistory.length > MAX_EVENTS) eventHistory.shift();
    PanelStore.data.events = eventHistory;
    PanelStore.save();
    if (io !== null) io.emit('panel:event', full);
    return full;
}

function intl(client, guildId, id, variables, fallback) {
    try {
        const str = client.intlGet(guildId, id, variables);
        if (str && str !== id) return str;
    }
    catch (e) { /* Ключ отсутствует */ }
    return fallback;
}

function getPosString(rustplus, x, y) {
    try {
        const Map = require('../util/map.js');
        const pos = Map.getPos(x, y, rustplus.info.correctedMapSize, rustplus);
        return (pos && pos.string) ? pos.string : '';
    }
    catch (e) { /* Карта ещё не загружена */ }
    return '';
}

function buildBotInfo() {
    let version = '';
    try {
        const pkg = JSON.parse(
            Fs.readFileSync(Path.join(__dirname, '..', '..', 'package.json'), 'utf8'));
        version = pkg.version;
    }
    catch (e) { /* Игнорируем */ }

    return {
        name: Branding.botName,
        clan: Branding.clanName,
        developer: Branding.developer,
        version: version,
        startedTs: Date.now() - Math.floor(process.uptime() * 1000),
        status: 'online',
        tag: Branding.tag
    };
}

function buildState() {
    const team = [];
    const devices = [];
    for (const guildId of Object.keys(current.teams)) team.push(...current.teams[guildId]);
    for (const guildId of Object.keys(current.devices)) devices.push(...current.devices[guildId]);

    return {
        mode: 'live',
        bot: buildBotInfo(),
        servers: current.servers,
        team: team,
        devices: devices,
        events: eventHistory.slice(-EVENTS_IN_STATE),
        timers: PanelStore.data.timers,
        serverTime: Date.now(),
        security: { defaultPassword: PanelAuth.isDefaultPassword() },
        storage: require('../persistence/Persistence.js').status().mode
    };
}

function pushPatch() {
    if (io === null) return;
    const state = buildState();
    const patchJson = JSON.stringify({
        servers: state.servers,
        team: state.team,
        devices: state.devices
    });
    if (patchJson === lastPatchJson) return;
    lastPatchJson = patchJson;
    io.emit('panel:patch', {
        servers: state.servers,
        team: state.team,
        devices: state.devices
    });
}

/* ============================================================
 * Опрос состояния бота (каждые POLL_INTERVAL_MS)
 * ============================================================ */

function upsertServer(guildId, serverState) {
    let server = current.servers.find(
        s => s.id === serverState.id && s.guildId === guildId);
    if (server) {
        Object.assign(server, serverState);
    }
    else {
        current.servers.push({ ...serverState, guildId: guildId });
    }
}

function pollGuild(client, guildId) {
    const instance = client.getInstance(guildId);
    if (!instance) return;

    const rustplus = client.rustplusInstances[guildId];
    const connected = rustplus !== undefined &&
        client.activeRustplusInstances[guildId] === true &&
        rustplus.isOperational === true;

    /* Соединение с сервером появилось/исчезло */
    if (previous.connected[guildId] !== undefined &&
        previous.connected[guildId] !== connected) {
        const serverTitle = connected && rustplus !== undefined ?
            instance.serverList[rustplus.serverId].title :
            instance.serverList[previous.serverIds[guildId]] ?
                instance.serverList[previous.serverIds[guildId]].title : '';
        emitEvent({
            kind: 'system', serverId: connected ? rustplus.serverId : null,
            title: connected ?
                intl(client, guildId, 'serverConnected', {}, 'Подключено к серверу') :
                intl(client, guildId, 'serverDisconnected', {}, 'Отключено от сервера'),
            message: serverTitle
        });
    }
    previous.connected[guildId] = connected;
    if (connected) previous.serverIds[guildId] = rustplus.serverId;

    /* --- Серверы --- */
    for (const serverId of Object.keys(instance.serverList)) {
        const server = instance.serverList[serverId];
        const isActive = connected && String(rustplus.serverId) === String(serverId);

        upsertServer(guildId, {
            id: serverId,
            name: server.title,
            ip: `${server.serverIp}:${server.appPort}`,
            online: isActive,
            players: isActive && rustplus.info !== null ? rustplus.info.players : null,
            maxPlayers: isActive && rustplus.info !== null ? rustplus.info.maxPlayers : null,
            queued: isActive && rustplus.info !== null ? rustplus.info.queuedPlayers : null,
            wipeTs: isActive && rustplus.info !== null && rustplus.info.wipeTime ?
                rustplus.info.wipeTime * 1000 : null,
            nextWipeTs: null,
            mapSize: isActive && rustplus.info !== null ? rustplus.info.mapSize : null,
            seed: isActive && rustplus.info !== null ? rustplus.info.mapSeed : null
        });
    }

    /* --- Команда --- */
    if (connected && rustplus.team !== null) {
        const team = [];
        for (const player of rustplus.team.players) {
            team.push({
                steamId: `${player.steamId}`,
                name: player.name,
                online: player.isOnline,
                alive: player.isAlive,
                isLeader: rustplus.team.leaderSteamId === `${player.steamId}`
            });
        }

        const prevList = previous.teams[guildId] || [];
        const prevPlayers = new Map(prevList.map(p => [p.steamId, p]));
        for (const member of team) {
            const before = prevPlayers.get(member.steamId);
            if (before === undefined) continue;

            if (before.online === false && member.online === true) {
                emitEvent({
                    kind: 'team', serverId: rustplus.serverId,
                    title: intl(client, guildId, 'playerJoinedTheTeam', { name: member.name },
                        `${member.name} вошёл в команду`),
                    message: member.name
                });
            }
            else if (before.online === true && member.online === false) {
                emitEvent({
                    kind: 'team', serverId: rustplus.serverId,
                    title: intl(client, guildId, 'playerLeftTheTeam', { name: member.name },
                        `${member.name} покинул команду`),
                    message: member.name
                });
            }
        }

        current.teams[guildId] = team;
        previous.teams[guildId] = team.map(p => ({ ...p }));
    }
    else {
        delete current.teams[guildId];
    }

    /* --- Устройства --- */
    if (connected) {
        const server = instance.serverList[rustplus.serverId];
        if (server) {
            const list = current.devices[guildId] = current.devices[guildId] || [];
            const prevMap = previous.devices[guildId] = previous.devices[guildId] || new Object();

            for (const entityId of Object.keys(server.switches)) {
                const sw = server.switches[entityId];
                pollDevice(client, guildId, list, prevMap, {
                    id: entityId, serverId: rustplus.serverId, name: sw.name,
                    type: 'switch', active: sw.active === true, reachable: sw.reachable !== false
                });
            }
            for (const entityId of Object.keys(server.alarms)) {
                const alarm = server.alarms[entityId];
                pollDevice(client, guildId, list, prevMap, {
                    id: entityId, serverId: rustplus.serverId, name: alarm.name,
                    type: 'alarm', active: alarm.active === true, reachable: alarm.reachable !== false,
                    lastTrigger: alarm.lastTrigger ? alarm.lastTrigger * 1000 : null
                });
            }
            for (const entityId of Object.keys(server.storageMonitors)) {
                const sm = server.storageMonitors[entityId];
                const live = rustplus.storageMonitors[entityId];
                pollDevice(client, guildId, list, prevMap, {
                    id: entityId, serverId: rustplus.serverId, name: sm.name,
                    type: 'storageMonitor', subtype: sm.type,
                    active: false, reachable: sm.reachable !== false,
                    expiry: live && live.expiry ? live.expiry * 1000 : null,
                    capacity: live ? live.capacity : null,
                    decaying: sm.decaying === true
                });
            }

            /* Убираем устройства, которые больше не привязаны к серверу */
            const known = new Set([
                ...Object.keys(server.switches),
                ...Object.keys(server.alarms),
                ...Object.keys(server.storageMonitors)
            ]);
            current.devices[guildId] = list.filter(
                d => known.has(`${d.id}`) && String(d.serverId) === String(rustplus.serverId));
        }
    }

    /* --- Взрывы по маркерам карты (остальные игровые события приходят
           мгновенно через RustPlus.sendEvent -> onGameEvent) --- */
    if (connected && rustplus.mapMarkers !== null) {
        const explosions = rustplus.mapMarkers.markers.filter(m => m.type === 2);
        const prevExplosions = previous.markers[guildId];

        if (prevExplosions !== undefined && explosions.length > prevExplosions) {
            const marker = explosions[explosions.length - 1];
            const location = getPosString(rustplus, marker.x, marker.y);
            emitEvent({
                kind: 'explosion', serverId: rustplus.serverId, important: true,
                title: intl(client, guildId, 'raidDetected', {}, 'Взрыв зафиксирован'),
                message: location
            });
        }
        previous.markers[guildId] = explosions.length;
    }
}

function pollDevice(client, guildId, list, prevMap, deviceState) {
    let device = list.find(
        d => d.id === deviceState.id && String(d.serverId) === String(deviceState.serverId));

    if (device === undefined) {
        device = { ...deviceState, lastChanged: Date.now() };
        list.push(device);
    }
    else {
        /* Переключатель изменил состояние → событие */
        if (device.type === 'switch' && device.active !== deviceState.active) {
            const toggleKey = `${device.serverId}:${device.id}`;
            const toggle = panelToggles.get(toggleKey);
            const fromPanel = toggle !== undefined && toggle.active === deviceState.active &&
                Date.now() - toggle.ts < PANEL_TOGGLE_TTL_MS;
            if (fromPanel) panelToggles.delete(toggleKey);

            emitEvent({
                kind: 'switch', serverId: device.serverId,
                title: `${device.name} — ${deviceState.active ? 'ON' : 'OFF'}`,
                ...(fromPanel ? { byPanel: true, actor: toggle.actor } : {})
            });
        }
        /* Сработала тревога → событие */
        if (device.type === 'alarm' && deviceState.active === true && device.active !== true) {
            emitEvent({
                kind: 'alarm', serverId: device.serverId, important: true,
                title: intl(client, guildId, 'smartAlarmTriggered', { alarm: deviceState.name },
                    `Тревога: ${deviceState.name}`)
            });
        }
        Object.assign(device, deviceState);
    }

    prevMap[deviceState.id] = { ...device };
}

/* ============================================================
 * Общие таймеры клана (сохраняются в БД, срабатывают даже после рестарта)
 * ============================================================ */

function broadcastTimers() {
    if (io !== null) io.emit('panel:timers', PanelStore.data.timers);
}

function scheduleTimer(timer) {
    clearTimeout(timerHandles.get(timer.id));
    const delay = Math.max(0, timer.endTs - Date.now());
    /* setTimeout не держит > 24.8 суток: для длинных таймеров перепроверяем */
    const handle = setTimeout(() => fireTimer(timer.id), Math.min(delay, 2147000000));
    if (handle.unref) handle.unref();
    timerHandles.set(timer.id, handle);
}

function fireTimer(id) {
    const timers = PanelStore.data.timers;
    const index = timers.findIndex(x => x.id === id);
    if (index === -1) return;
    const timer = timers[index];

    if (timer.endTs - Date.now() > 1000) { scheduleTimer(timer); return; }   /* длинный таймер */

    timers.splice(index, 1);
    timerHandles.delete(id);
    PanelStore.save();

    const late = Date.now() - timer.endTs > 15000;
    emitEvent({
        kind: 'system', important: true, actor: timer.author || '',
        title: `⏰ Таймер: ${timer.label}`,
        message: late ? 'Время вышло (пока бот был выключен)' : 'Время вышло'
    });
    broadcastTimers();

    /* Дублируем в командный чат игры на всех активных серверах */
    try {
        for (const guildId of Object.keys(clientRef.rustplusInstances || {})) {
            const rustplus = clientRef.rustplusInstances[guildId];
            if (rustplus && rustplus.isOperational) rustplus.sendInGameMessage(`Таймер «${timer.label}»: время вышло!`);
        }
    }
    catch (e) { /* Бот может быть не в игре */ }
}

function restoreTimers() {
    for (const timer of PanelStore.data.timers) scheduleTimer(timer);
}

function addTimer(data) {
    const label = `${data && data.label ? data.label : ''}`.replace(/[\u0000-\u001f\u007f<>]/g, '').trim()
        .slice(0, MAX_TIMER_LABEL);
    const seconds = Math.floor(Number(data && data.seconds));
    if (!label) return { ok: false, error: 'Введите название таймера' };
    if (!(seconds >= MIN_TIMER_SEC && seconds <= MAX_TIMER_SEC)) {
        return { ok: false, error: 'Время таймера: от 5 секунд до 30 суток' };
    }
    if (PanelStore.data.timers.length >= MAX_TIMERS) return { ok: false, error: 'Слишком много таймеров' };

    const timer = {
        id: `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
        label: label, endTs: Date.now() + seconds * 1000, createdTs: Date.now(),
        author: sanitizeAuthor(data.author) || 'Игрок'
    };
    PanelStore.data.timers.push(timer);
    PanelStore.data.timers.sort((a, b) => a.endTs - b.endTs);
    PanelStore.save();
    scheduleTimer(timer);
    broadcastTimers();
    return { ok: true, timer: timer };
}

function removeTimer(id) {
    const timers = PanelStore.data.timers;
    const index = timers.findIndex(x => x.id === id);
    if (index === -1) return false;
    timers.splice(index, 1);
    clearTimeout(timerHandles.get(id));
    timerHandles.delete(id);
    PanelStore.save();
    broadcastTimers();
    return true;
}

/* ============================================================
 * HTTP API входа (пароль -> токен сессии)
 * ============================================================ */

function clientIp(req) {
    if (process.env.PANEL_TRUST_PROXY === 'true' && req.headers['x-forwarded-for']) {
        return `${req.headers['x-forwarded-for']}`.split(',')[0].trim();
    }
    return req.socket.remoteAddress || 'unknown';
}

function sendJson(res, code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
}

function readJsonBody(req, callback) {
    let size = 0;
    const chunks = [];
    let done = false;
    req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_JSON_BODY && !done) {
            done = true;
            req.destroy();
            return;
        }
        chunks.push(chunk);
    });
    req.on('end', () => {
        if (done) return;
        done = true;
        try { callback(null, JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
        catch (e) { callback(e); }
    });
    req.on('error', () => { done = true; });
}

function bearer(req) {
    const header = `${req.headers.authorization || ''}`;
    return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

/* true, если запрос обработан как /api/* */
function handleApi(req, res, urlPath) {
    if (urlPath === '/api/login' && req.method === 'POST') {
        readJsonBody(req, (err, body) => {
            if (err) return sendJson(res, 400, { ok: false, error: 'bad_request' });
            const result = PanelAuth.login(clientIp(req), body.password, req.headers['user-agent']);
            if (result.ok) return sendJson(res, 200, { ok: true, token: result.token });
            if (result.status === 429) {
                res.setHeader('Retry-After', String(result.retryAfter));
                return sendJson(res, 429, { ok: false, error: 'too_many_attempts', retryAfter: result.retryAfter });
            }
            return sendJson(res, 401, { ok: false, error: 'wrong_password' });
        });
        return true;
    }

    if (urlPath === '/api/session' && req.method === 'GET') {
        sendJson(res, PanelAuth.verifyToken(bearer(req)) ? 200 : 401, { ok: PanelAuth.verifyToken(bearer(req)) });
        return true;
    }

    if (urlPath === '/api/logout' && req.method === 'POST') {
        PanelAuth.logout(bearer(req));
        sendJson(res, 200, { ok: true });
        return true;
    }

    return false;
}

/* ============================================================
 * Мгновенная синхронизация (вызывается из ядра бота)
 * ============================================================ */

function sanitizeAuthor(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u001f\u007f<>@]/g, '').trim().slice(0, MAX_AUTHOR_LENGTH);
}

/* Запросить немедленный опрос гильдии и отправку патча панели.
   Пачка вызовов в пределах SYNC_DEBOUNCE_MS склеивается в один опрос. */
function requestSync(guildId) {
    if (clientRef === null || io === null) return;
    const key = guildId || '*';
    if (syncTimers[key] !== undefined) return;

    syncTimers[key] = setTimeout(() => {
        delete syncTimers[key];
        try {
            if (!clientRef.isReady()) return;
            if (guildId) {
                pollGuild(clientRef, guildId);
            }
            else {
                for (const guild of clientRef.guilds.cache) pollGuild(clientRef, guild[0]);
            }
            pushPatch();
        }
        catch (e) {
            clientRef.log(clientRef.intlGet(null, 'errorCap'), `Panel bridge sync error: ${e}`, 'error');
        }
    }, SYNC_DEBOUNCE_MS);
}

/* Игровое событие (RustPlus.sendEvent): груз, вертолёт, Chinook, вышки, торговцы... */
function onGameEvent(rustplus, text, event) {
    if (io === null) return;
    const kinds = { cargo: 'cargo', heli: 'heli', chinook: 'chinook' };
    emitEvent({
        kind: kinds[event] || 'system',
        serverId: rustplus.serverId,
        title: `${text}`
    });
    requestSync(rustplus.guildId);
}

/* Сообщение из командного чата игры */
function onTeamMessage(guildId, serverId, message) {
    if (io === null) return;
    emitEvent({
        kind: 'chat', serverId: serverId, source: 'game',
        actor: message.name, title: message.name, message: message.message
    });
}

/* Сообщение из Discord-канала teamchat, отправленное в игру */
function onDiscordChat(guildId, serverId, username, text) {
    if (io === null) return;
    emitEvent({
        kind: 'chat', serverId: serverId, source: 'discord',
        actor: `${username} (Discord)`, title: `${username} (Discord)`, message: text
    });
}

/* ============================================================
 * Поиск активных подключений
 * ============================================================ */

function findSwitch(client, serverId, deviceId) {
    for (const guild of client.guilds.cache) {
        const guildId = guild[0];
        const instance = client.getInstance(guildId);
        if (!instance) continue;

        const rustplus = client.rustplusInstances[guildId];
        if (!rustplus || String(rustplus.serverId) !== String(serverId)) continue;

        const server = instance.serverList[serverId];
        const sw = server && server.switches[deviceId];
        if (sw) return { rustplus, guildId, name: sw.name };
    }
    return null;
}

function findActiveRustplus(client, serverId) {
    for (const guild of client.guilds.cache) {
        const guildId = guild[0];
        const rustplus = client.rustplusInstances[guildId];
        if (!rustplus) continue;
        if (client.activeRustplusInstances[guildId] !== true) continue;
        if (!rustplus.isOperational) continue;
        if (serverId && String(rustplus.serverId) !== String(serverId)) continue;
        return rustplus;
    }
    return null;
}

/* ============================================================
 * Старт моста
 * ============================================================ */

/* ============================================================
 * Раздача веб-панели (статическая сборка src/panel/public)
 * ============================================================ */

const STATIC_ROOT = Path.join(__dirname, 'public');
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.webmanifest': 'application/manifest+json'
};

function sendFile(res, filePath, cacheable) {
    const ext = Path.extname(filePath).toLowerCase();
    res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': cacheable ? 'public, max-age=31536000, immutable' : 'no-cache'
    });
    Fs.createReadStream(filePath).pipe(res);
}

/* Исходников собранной Next.js-панели в репозитории нет, поэтому ссылку на
   калькуляторы подмешиваем в главную страницу на лету. */
const TOOLS_LINK_HTML =
    '<a href="/tools/" id="mf-tools-link" style="position:fixed;left:14px;bottom:14px;z-index:2147483000;' +
    'background:#f37738;color:#1a0e06;font:700 13px/1 system-ui,sans-serif;padding:11px 15px;' +
    'border-radius:999px;text-decoration:none;box-shadow:0 4px 18px #0008">' +
    '\u{1F9EE} Калькуляторы</a>';

function sendHtml(res, name, code) {
    const filePath = Path.join(STATIC_ROOT, name);
    if (!Fs.existsSync(filePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('MF CLNX panel build not found (src/panel/public)');
        return;
    }

    let body = Fs.readFileSync(filePath, 'utf8');
    if (name === 'index.html' && body.indexOf('mf-tools-link') === -1) {
        body = body.indexOf('</body>') !== -1 ?
            body.replace('</body>', () => TOOLS_LINK_HTML + '</body>') : body + TOOLS_LINK_HTML;
    }

    res.writeHead(code === undefined ? 200 : code, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache'
    });
    res.end(body);
}

function handlePanelRequest(req, res) {
    const apiPath = (req.url || '/').split('?')[0];

    /* JSON-инфо о мосте (для мониторинга) */
    if (apiPath === '/api/info') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
            name: Branding.botName,
            developer: Branding.developer,
            repository: Branding.repository,
            status: 'ok'
        }));
        return;
    }

    if (apiPath.startsWith('/api/') && handleApi(req, res, apiPath)) return;

    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain' });
        res.end('Method Not Allowed');
        return;
    }

    let urlPath;
    try {
        urlPath = decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]);
    }
    catch (e) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Bad Request');
        return;
    }

    /* Защита от выхода за пределы public/ */
    const filePath = Path.normalize(Path.join(STATIC_ROOT, urlPath));
    if (filePath !== STATIC_ROOT && !filePath.startsWith(STATIC_ROOT + Path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
        return;
    }

    /* Старая (скомпилированная) версия панели осталась по адресу /classic */
    if (urlPath === '/classic' || urlPath === '/classic/') {
        sendHtml(res, 'index.html');
        return;
    }

    /* /tools -> /tools/ (чтобы работали относительные пути) */
    if (urlPath === '/tools') {
        res.writeHead(301, { Location: '/tools/' });
        res.end();
        return;
    }

    /* Каталог с index.html (например /tools/) */
    if (urlPath !== '/' && Fs.existsSync(filePath) && Fs.statSync(filePath).isDirectory() &&
        Fs.existsSync(Path.join(filePath, 'index.html'))) {
        sendFile(res, Path.join(filePath, 'index.html'), false);
        return;
    }

    if (Fs.existsSync(filePath) && Fs.statSync(filePath).isFile()) {
        /* Хэшированные ассеты _next/static кэшируем надолго */
        sendFile(res, filePath, urlPath.startsWith('/_next/static/'));
        return;
    }

    /* Главная и любые пути без расширения -> новая панель */
    if (!Path.extname(urlPath)) {
        sendHtml(res, 'dashboard.html');
        return;
    }

    sendHtml(res, '404.html', 404);
}

module.exports = {
    requestSync: requestSync,
    onGameEvent: onGameEvent,
    onTeamMessage: onTeamMessage,
    onDiscordChat: onDiscordChat,

    start: function (client) {
        clientRef = client;

        /* Данные панели (сессии, таймеры, история) - после восстановления из БД */
        PanelStore.load();
        if (Array.isArray(PanelStore.data.events)) {
            eventHistory.length = 0;
            eventHistory.push(...PanelStore.data.events.slice(-MAX_EVENTS));
            PanelStore.data.events = eventHistory;
        }
        restoreTimers();

        const port = parseInt(process.env.PANEL_PORT || '3010', 10);
        const host = process.env.PANEL_HOST || '0.0.0.0';

        const httpServer = Http.createServer((req, res) => {
            try {
                handlePanelRequest(req, res);
            }
            catch (e) {
                res.writeHead(500, { 'Content-Type': 'text/plain' });
                res.end('Internal Server Error');
            }
        });

        const { Server } = require('socket.io');
        io = new Server(httpServer, {
            cors: { origin: '*', methods: ['GET', 'POST'] },
            pingTimeout: 60000,
            pingInterval: 25000
        });

        /* Авторизация: токен сессии (выдаётся после ввода пароля) или сам пароль */
        io.use((socket, next) => {
            const auth = socket.handshake.auth || {};
            if (PanelAuth.verifyToken(auth.token)) return next();
            return next(new Error('unauthorized'));
        });

        io.on('connection', (socket) => {
            client.log(client.intlGet(null, 'infoCap'), `Panel connected: ${socket.id}`);

            /* Свежий опрос перед отправкой состояния: новая панель не должна ждать цикл */
            try {
                if (client.isReady()) {
                    for (const guild of client.guilds.cache) pollGuild(client, guild[0]);
                }
            }
            catch (e) { /* Отдадим то, что есть */ }
            socket.emit('panel:state', buildState());

            /* Переключение умного устройства из панели */
            socket.on('device:toggle', async (data, ack) => {
                let toggleKey = null;
                try {
                    data = data || {};
                    const target = findSwitch(client, data.serverId, data.deviceId);
                    if (target === null) {
                        if (ack) ack({ ok: false, error: 'Устройство не найдено' });
                        return;
                    }

                    const { rustplus, guildId, name } = target;
                    const active = data.active === true;
                    const actor = sanitizeAuthor(data.author) || 'Панель';

                    /* Помечаем переключение, чтобы эхо от сервера не дублировало событие */
                    toggleKey = `${data.serverId}:${data.deviceId}`;
                    panelToggles.set(toggleKey, { active: active, ts: Date.now(), actor: actor });
                    setTimeout(() => {
                        const pending = panelToggles.get(toggleKey);
                        if (pending !== undefined && Date.now() - pending.ts >= PANEL_TOGGLE_TTL_MS) {
                            panelToggles.delete(toggleKey);
                        }
                    }, PANEL_TOGGLE_TTL_MS + 100);

                    const response = await rustplus.turnSmartSwitchAsync(data.deviceId, active);
                    const ok = await rustplus.isResponseValid(response);

                    if (ok) {
                        /* Состояние не изменилось -> эха не будет, событие шлём сразу.
                           Иначе его создаст опрос (pollDevice) с пометкой byPanel. */
                        const known = (current.devices[guildId] || []).find(
                            d => `${d.id}` === `${data.deviceId}` &&
                                String(d.serverId) === String(data.serverId));
                        if (known !== undefined && known.active === active &&
                            panelToggles.has(toggleKey)) {
                            panelToggles.delete(toggleKey);
                            emitEvent({
                                kind: 'switch', serverId: data.serverId, byPanel: true,
                                actor: actor, title: `${name} — ${active ? 'ON' : 'OFF'}`
                            });
                        }
                        requestSync(guildId);
                        if (ack) ack({ ok: true });
                    }
                    else {
                        panelToggles.delete(toggleKey);
                        if (ack) ack({ ok: false, error: 'Сервер не подтвердил команду' });
                    }
                }
                catch (e) {
                    if (toggleKey !== null) panelToggles.delete(toggleKey);
                    if (ack) ack({ ok: false, error: `${e}` });
                }
            });

            /* Сообщение в командный чат Rust из панели (дублируется в Discord teamchat) */
            socket.on('chat:send', async (data, ack) => {
                try {
                    data = data || {};
                    const text = `${data.message || ''}`.trim().slice(0, MAX_CHAT_LENGTH);
                    if (text.length === 0) {
                        if (ack) ack({ ok: false, error: 'Пустое сообщение' });
                        return;
                    }

                    const rustplus = findActiveRustplus(client, data.serverId);
                    if (rustplus === null) {
                        if (ack) ack({ ok: false, error: 'Бот не подключён к серверу' });
                        return;
                    }

                    const author = sanitizeAuthor(data.author) || 'Панель';

                    /* Тег [MF CLNX] добавляется автоматически в sendInGameMessage */
                    rustplus.sendInGameMessage(`${author}: ${text}`);

                    /* Зеркалим в Discord teamchat, иначе сообщение видно только в игре.
                       Упоминания @everyone/@here обезвреживаем. */
                    try {
                        const DiscordMessages = require('../discordTools/discordMessages.js');
                        await DiscordMessages.sendTeamChatMessage(rustplus.guildId, {
                            steamId: 'panel',
                            name: `${author} (Панель)`,
                            message: text.replace(/@(everyone|here)/gi, '@\u200b$1')
                        });
                    }
                    catch (e) { /* Канал teamchat может быть недоступен */ }

                    emitEvent({
                        kind: 'chat', serverId: rustplus.serverId, byPanel: true, source: 'panel',
                        actor: `${author} (Панель)`, title: `${author} (Панель)`, message: text
                    });
                    if (ack) ack({ ok: true });
                }
                catch (e) {
                    if (ack) ack({ ok: false, error: `${e}` });
                }
            });

            /* Общие таймеры */
            socket.on('timer:add', (data, ack) => {
                const result = addTimer(data || {});
                if (ack) ack(result.ok ? { ok: true } : result);
            });
            socket.on('timer:remove', (data, ack) => {
                const ok = removeTimer(`${data && data.id}`);
                if (ack) ack({ ok: ok });
            });

            socket.on('disconnect', () => {
                client.log(client.intlGet(null, 'infoCap'), `Panel disconnected: ${socket.id}`);
            });
        });

        if (PanelAuth.isDefaultPassword()) {
            client.log(client.intlGet(null, 'warningCap'),
                `Web panel password is the default (${PanelAuth.DEFAULT_PASSWORD}). ` +
                'Set PANEL_PASSWORD to change it.');
        }

        httpServer.listen(port, host, () => {
            client.log(client.intlGet(null, 'infoCap'),
                `Panel bridge listening on ${host}:${port}`);
        });

        /* Первый опрос сразу после готовности клиента */
        const earlyPoll = setInterval(() => {
            try {
                if (!client.isReady()) return;
                clearInterval(earlyPoll);
                for (const guild of client.guilds.cache) {
                    pollGuild(client, guild[0]);
                }
                pushPatch();
            }
            catch (e) { /* Клиент ещё не готов */ }
        }, 1000);

        /* Основной цикл синхронизации */
        setInterval(() => {
            try {
                if (!client.isReady()) return;

                for (const guild of client.guilds.cache) {
                    pollGuild(client, guild[0]);
                }
                pushPatch();
            }
            catch (e) {
                client.log(client.intlGet(null, 'errorCap'),
                    `Panel bridge poll error: ${e}`, 'error');
            }
        }, POLL_INTERVAL_MS);
    }
};
