/*
    Copyright (C) 2026 MF CLNX (x3aswa)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    https://github.com/ttwintypink/rustplusplus
*/

/*
    MF CLNX Panel Bridge - веб-панель, синхронизированная с Discord и Rust+.

    - HTTP-сервер (PANEL_PORT, по умолчанию 3010): страницы панели, калькуляторы, API.
    - Вход по паролю (PanelAuth): закрыто всё, кроме /login, /api/login и /healthz.
    - WebSocket (socket.io, тот же порт, авторизация той же cookie): снапшот состояния
      при подключении, затем патчи и события. Источник событий - шина src/bus/EventBus.js,
      в которую публикуют Rust+, Discord и сама панель. Поллинга со стороны сайта нет.
    - Действия с сайта (свитчи, группы, тимчат, таймеры) выполняются той же логикой,
      что и Discord-кнопки (src/handlers/smartSwitchActions.js), и обновляют Discord.
*/

const Crypto = require('crypto');
const Fs = require('fs');
const Http = require('http');
const Path = require('path');
const Zlib = require('zlib');

const Branding = require('../util/branding.js');
const EventBus = require('../bus/EventBus.js');
const PanelAuth = require('./PanelAuth.js');
const PanelStore = require('./PanelStore.js');
const Persistence = require('../persistence/Persistence.js');
const Shutdown = require('../util/shutdown.js');

const SAFETY_POLL_MS = 5000;        /* страховочный опрос; основная синхронизация - по событиям шины */
const SYNC_DEBOUNCE_MS = 30;        /* склейка пачки изменений в один патч */
const MAX_EVENTS = 200;
const EVENTS_IN_STATE = 80;
const MAX_CHAT_LENGTH = 200;
const MAX_AUTHOR_LENGTH = 32;
const MAX_TIMERS = 50;
const MAX_TIMER_LABEL = 60;
const MIN_TIMER_SEC = 5;
const MAX_TIMER_SEC = 30 * 24 * 3600;
const MAX_JSON_BODY = 4096;

const ROOT = Path.join(__dirname, '..', '..');
const STATIC_ROOT = Path.join(__dirname, 'public');
const RUST_DATA_FILE = Path.join(ROOT, 'src', 'staticFiles', 'tools', 'data', 'rust-data.json');
const LOGO_FILE = Path.join(ROOT, 'mf_clnx_logo.png');

/* --- Состояние синхронизации --- */
const current = {
    servers: [],            /* все серверы всех гильдий */
    teams: {},              /* guildId -> [team members] */
    devices: {},            /* guildId -> [devices] */
    world: {}               /* guildId -> { time, events } */
};
const previous = {
    teams: {},
    markers: {},
    serverIds: {},
    connected: {}
};
let io = null;
let httpServer = null;
let clientRef = null;
const syncTimers = {};
let eventCounter = 0;
const eventHistory = [];
let lastPatchJson = null;
const timerHandles = new Map();
const startedTs = Date.now();
let packageVersion = '';

try {
    packageVersion = JSON.parse(Fs.readFileSync(Path.join(ROOT, 'package.json'), 'utf8')).version;
}
catch (e) { /* без версии */ }

/* ============================================================
 * События
 * ============================================================ */

function emitEvent(event) {
    eventCounter += 1;
    const full = { id: `${Date.now().toString(36)}${eventCounter}`, ts: Date.now(), ...event };
    eventHistory.push(full);
    while (eventHistory.length > MAX_EVENTS) eventHistory.shift();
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
    catch (e) { /* ключ отсутствует */ }
    return fallback;
}

function getPosString(rustplus, x, y) {
    try {
        const MapUtil = require('../util/map.js');
        const pos = MapUtil.getPos(x, y, rustplus.info.correctedMapSize, rustplus);
        return (pos && pos.string) ? pos.string : '';
    }
    catch (e) { /* карта ещё не загружена */ }
    return '';
}

function buildBotInfo() {
    return {
        name: Branding.botName,
        clan: Branding.clanName,
        developer: Branding.developer,
        version: packageVersion,
        startedTs: startedTs,
        status: clientRef && clientRef.isReady() ? 'online' : 'starting',
        tag: Branding.tag
    };
}

function flatten(map) {
    const out = [];
    for (const key of Object.keys(map)) out.push(...map[key]);
    return out;
}

function buildPatch() {
    const world = [];
    for (const guildId of Object.keys(current.world)) world.push(current.world[guildId]);
    return {
        servers: current.servers,
        team: flatten(current.teams),
        devices: flatten(current.devices),
        world: world
    };
}

function buildState() {
    return {
        mode: 'live',
        bot: buildBotInfo(),
        ...buildPatch(),
        events: eventHistory.slice(-EVENTS_IN_STATE),
        timers: PanelStore.data.timers,
        serverTime: Date.now(),
        security: { defaultPassword: PanelAuth.isDefaultPassword() },
        storage: Persistence.status().mode
    };
}

function pushPatch() {
    if (io === null) return;
    const patch = buildPatch();
    const json = JSON.stringify(patch);
    if (json === lastPatchJson) return;
    lastPatchJson = json;
    io.emit('panel:patch', { ...patch, serverTime: Date.now() });
}

/* ============================================================
 * Снимок состояния бота
 * ============================================================ */

function upsertServer(guildId, serverState) {
    const server = current.servers.find(s => s.id === serverState.id && s.guildId === guildId);
    if (server) Object.assign(server, serverState);
    else current.servers.push({ ...serverState, guildId: guildId });
}

function isConnected(client, guildId) {
    const rustplus = client.rustplusInstances[guildId];
    return rustplus !== undefined && client.activeRustplusInstances[guildId] === true &&
        rustplus.isOperational === true;
}

function pollGuild(client, guildId) {
    const instance = client.getInstance(guildId);
    if (!instance) return;

    const rustplus = client.rustplusInstances[guildId];
    const connected = isConnected(client, guildId);

    /* Соединение с сервером появилось/исчезло */
    if (previous.connected[guildId] !== undefined && previous.connected[guildId] !== connected) {
        const serverId = connected ? rustplus.serverId : previous.serverIds[guildId];
        const server = serverId ? instance.serverList[serverId] : undefined;
        emitEvent({
            kind: 'system', serverId: serverId || null,
            title: connected ? 'Бот подключён к серверу' : 'Бот отключён от сервера',
            message: server ? server.title : ''
        });
    }
    previous.connected[guildId] = connected;
    if (connected) previous.serverIds[guildId] = rustplus.serverId;

    /* --- Серверы --- */
    const knownServerIds = new Set(Object.keys(instance.serverList));
    current.servers = current.servers.filter(s => s.guildId !== guildId || knownServerIds.has(s.id));
    for (const serverId of knownServerIds) {
        const server = instance.serverList[serverId];
        const isActive = connected && String(rustplus.serverId) === String(serverId);
        const info = isActive ? rustplus.info : null;

        upsertServer(guildId, {
            id: serverId,
            name: server.title,
            ip: `${server.serverIp}:${server.appPort}`,
            url: server.url || '',
            online: isActive,
            players: info ? info.players : null,
            maxPlayers: info ? info.maxPlayers : null,
            queued: info ? info.queuedPlayers : null,
            wipeTs: info && info.wipeTime ? info.wipeTime * 1000 : null,
            mapSize: info ? info.mapSize : null,
            seed: info ? info.seed : null
        });
    }

    /* --- Мир: время суток и активные события карты --- */
    if (connected) {
        const markers = rustplus.mapMarkers;
        const time = rustplus.time;
        current.world[guildId] = {
            guildId: guildId,
            serverId: rustplus.serverId,
            time: time && typeof time.time === 'number' ? {
                value: time.time, sunrise: time.sunrise, sunset: time.sunset,
                isDay: time.time >= time.sunrise && time.time < time.sunset
            } : null,
            events: markers ? {
                cargo: markers.cargoShips.length,
                heli: markers.patrolHelicopters.length,
                chinook: markers.ch47s.length,
                vendor: markers.travelingVendors ? markers.travelingVendors.length : 0,
                smallOilRig: markers.crateSmallOilRigTimer !== null,
                largeOilRig: markers.crateLargeOilRigTimer !== null
            } : null
        };
    }
    else {
        delete current.world[guildId];
    }

    /* --- Команда --- */
    if (connected && rustplus.team !== null) {
        const team = [];
        for (const player of rustplus.team.players) {
            team.push({
                steamId: `${player.steamId}`,
                serverId: rustplus.serverId,
                name: player.name,
                online: player.isOnline,
                alive: player.isAlive,
                isLeader: `${rustplus.team.leaderSteamId}` === `${player.steamId}`,
                pos: player.isOnline ? getPosString(rustplus, player.x, player.y) : ''
            });
        }

        const prevPlayers = new Map((previous.teams[guildId] || []).map(p => [p.steamId, p]));
        for (const member of team) {
            const before = prevPlayers.get(member.steamId);
            if (before === undefined) continue;
            if (before.online === false && member.online === true) {
                emitEvent({
                    kind: 'team', serverId: rustplus.serverId, message: member.name,
                    title: intl(client, guildId, 'playerJustConnected', { name: member.name },
                        `${member.name} зашёл в игру`)
                });
            }
            else if (before.online === true && member.online === false) {
                emitEvent({
                    kind: 'team', serverId: rustplus.serverId, message: member.name,
                    title: intl(client, guildId, 'playerJustDisconnected', { name: member.name },
                        `${member.name} вышел из игры`)
                });
            }
            else if (before.alive === true && member.alive === false && member.online) {
                emitEvent({
                    kind: 'death', serverId: rustplus.serverId, message: member.pos || '',
                    title: `${member.name} погиб`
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
    const list = [];
    const server = connected ? instance.serverList[rustplus.serverId] : undefined;
    if (server) {
        const before = new Map((current.devices[guildId] || []).map(d => [`${d.type}:${d.id}`, d]));
        for (const entityId of Object.keys(server.switches)) {
            const sw = server.switches[entityId];
            list.push({
                id: entityId, serverId: rustplus.serverId, name: sw.name, type: 'switch',
                active: sw.active === true, reachable: sw.reachable !== false, location: sw.location || ''
            });
        }
        for (const groupId of Object.keys(server.switchGroups || {})) {
            const group = server.switchGroups[groupId];
            const members = (group.switches || []).filter(id => server.switches[id]);
            list.push({
                id: groupId, serverId: rustplus.serverId, name: group.name, type: 'group',
                active: members.length > 0 && members.every(id => server.switches[id].active === true),
                partial: members.some(id => server.switches[id].active === true) &&
                    !members.every(id => server.switches[id].active === true),
                reachable: true, count: members.length
            });
        }
        for (const entityId of Object.keys(server.alarms)) {
            const alarm = server.alarms[entityId];
            const device = {
                id: entityId, serverId: rustplus.serverId, name: alarm.name, type: 'alarm',
                active: alarm.active === true, reachable: alarm.reachable !== false,
                lastTrigger: alarm.lastTrigger ? alarm.lastTrigger * 1000 : null, location: alarm.location || ''
            };
            const prev = before.get(`alarm:${entityId}`);
            if (prev && prev.active !== true && device.active === true) {
                emitEvent({
                    kind: 'alarm', serverId: rustplus.serverId, important: true,
                    title: `Тревога: ${alarm.name}`, message: alarm.message || ''
                });
            }
            list.push(device);
        }
        for (const entityId of Object.keys(server.storageMonitors)) {
            const sm = server.storageMonitors[entityId];
            const live = rustplus.storageMonitors ? rustplus.storageMonitors[entityId] : undefined;
            const items = live && Array.isArray(live.items) ? live.items : [];
            list.push({
                id: entityId, serverId: rustplus.serverId, name: sm.name, type: 'storageMonitor',
                subtype: sm.type, active: false, reachable: sm.reachable !== false,
                expiry: live && live.expiry ? live.expiry * 1000 : null,
                capacity: live ? live.capacity : null,
                used: items.length,
                decaying: sm.decaying === true, location: sm.location || ''
            });
        }
        current.devices[guildId] = list;
    }
    else {
        delete current.devices[guildId];
    }

    /* --- Взрывы по маркерам карты (типичный признак рейда) --- */
    if (connected && rustplus.mapMarkers) {
        const explosions = rustplus.mapMarkers.markers ?
            rustplus.mapMarkers.markers.filter(m => m.type === 2) : [];
        const prevCount = previous.markers[guildId];
        if (prevCount !== undefined && explosions.length > prevCount) {
            const marker = explosions[explosions.length - 1];
            emitEvent({
                kind: 'explosion', serverId: rustplus.serverId, important: true,
                title: 'Взрыв на карте', message: getPosString(rustplus, marker.x, marker.y)
            });
        }
        previous.markers[guildId] = explosions.length;
    }
}

function pollAll() {
    if (clientRef === null || !clientRef.isReady()) return;
    for (const guild of clientRef.guilds.cache) {
        try { pollGuild(clientRef, guild[0]); }
        catch (e) {
            clientRef.log(clientRef.intlGet(null, 'errorCap'), `Panel bridge poll error: ${e}`, 'error');
        }
    }
    pushPatch();
}

/* Немедленная синхронизация. Пачка вызовов в пределах SYNC_DEBOUNCE_MS склеивается. */
function requestSync(guildId) {
    if (clientRef === null) return;
    const key = guildId || '*';
    if (syncTimers[key] !== undefined) return;
    syncTimers[key] = setTimeout(() => {
        delete syncTimers[key];
        if (!clientRef.isReady()) return;
        try {
            if (guildId) pollGuild(clientRef, guildId);
            else for (const guild of clientRef.guilds.cache) pollGuild(clientRef, guild[0]);
            pushPatch();
        }
        catch (e) {
            clientRef.log(clientRef.intlGet(null, 'errorCap'), `Panel bridge sync error: ${e}`, 'error');
        }
    }, SYNC_DEBOUNCE_MS);
}

/* ============================================================
 * Подписки на шину событий
 * ============================================================ */

const GAME_EVENT_KIND = {
    cargo: 'cargo', heli: 'heli', chinook: 'chinook', small: 'oilrig', large: 'oilrig', vendor: 'vendor'
};
const SOURCE_LABEL = { discord: 'Discord', panel: 'сайт', game: 'игра' };

function subscribeBus() {
    EventBus.subscribe('state:changed', (p) => requestSync(p.guildId));

    EventBus.subscribe('game:event', (p) => {
        emitEvent({ kind: GAME_EVENT_KIND[p.kind] || 'system', serverId: p.serverId, title: `${p.text}` });
        requestSync(p.guildId);
    });

    EventBus.subscribe('team:message', (p) => {
        emitEvent({
            kind: 'chat', serverId: p.serverId, source: 'game',
            actor: p.name, title: p.name, message: p.message
        });
    });

    EventBus.subscribe('discord:chat', (p) => {
        emitEvent({
            kind: 'chat', serverId: p.serverId, source: 'discord',
            actor: `${p.username}`, title: `${p.username}`, message: p.text
        });
    });

    EventBus.subscribe('alarm:fcm', (p) => {
        emitEvent({
            kind: p.raid ? 'raid' : 'alarm', serverId: p.serverId, important: true,
            title: p.title || (p.raid ? 'Рейд-тревога' : 'Тревога'), message: p.message || ''
        });
    });

    EventBus.subscribe('switch:changed', (p) => {
        const what = p.groupId !== undefined ? 'Группа' : 'Свитч';
        emitEvent({
            kind: 'switch', serverId: p.serverId, source: p.source,
            actor: p.actor || '',
            title: `${what} «${p.name}» — ${p.active ? 'ВКЛ' : 'ВЫКЛ'}`,
            message: p.source && SOURCE_LABEL[p.source] ?
                `${p.actor ? `${p.actor}, ` : ''}${SOURCE_LABEL[p.source]}` : ''
        });
        requestSync(p.guildId);
    });
}

/* ============================================================
 * Общие таймеры клана (сохраняются, срабатывают даже после рестарта)
 * ============================================================ */

function sanitizeText(value, max) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
}

function sanitizeAuthor(value) {
    return sanitizeText(value, MAX_AUTHOR_LENGTH).replace(/@/g, '');
}

function broadcastTimers() {
    if (io !== null) io.emit('panel:timers', PanelStore.data.timers);
}

function scheduleTimer(timer) {
    clearTimeout(timerHandles.get(timer.id));
    const delay = Math.max(0, timer.endTs - Date.now());
    const handle = setTimeout(() => fireTimer(timer.id), Math.min(delay, 2147000000));
    if (handle.unref) handle.unref();
    timerHandles.set(timer.id, handle);
}

function fireTimer(id) {
    const timers = PanelStore.data.timers;
    const index = timers.findIndex(x => x.id === id);
    if (index === -1) return;
    const timer = timers[index];
    if (timer.endTs - Date.now() > 1000) { scheduleTimer(timer); return; }

    timers.splice(index, 1);
    timerHandles.delete(id);
    PanelStore.save();

    const late = Date.now() - timer.endTs > 15000;
    emitEvent({
        kind: 'timer', important: true, actor: timer.author || '',
        title: `Таймер «${timer.label}»`,
        message: late ? 'Время вышло, пока бот был выключен' : 'Время вышло'
    });
    broadcastTimers();

    try {
        for (const guildId of Object.keys(clientRef.rustplusInstances || {})) {
            const rustplus = clientRef.rustplusInstances[guildId];
            if (rustplus && rustplus.isOperational) {
                rustplus.sendInGameMessage(`Таймер «${timer.label}»: время вышло!`);
            }
        }
    }
    catch (e) { /* бот может быть не в игре */ }
}

function addTimer(data) {
    const label = sanitizeText(data && data.label, MAX_TIMER_LABEL);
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
 * Действия с сайта
 * ============================================================ */

function findGuildForServer(serverId) {
    for (const guild of clientRef.guilds.cache) {
        const guildId = guild[0];
        const rustplus = clientRef.rustplusInstances[guildId];
        if (rustplus && String(rustplus.serverId) === String(serverId)) return guildId;
    }
    return null;
}

const ACTION_ERRORS = {
    not_found: 'Устройство не найдено',
    not_connected: 'Бот не подключён к этому серверу',
    not_reachable: 'Сервер не подтвердил команду: устройство недоступно'
};

async function onDeviceToggle(data) {
    data = data || {};
    const guildId = findGuildForServer(data.serverId);
    if (guildId === null) return { ok: false, error: ACTION_ERRORS.not_connected };
    const Actions = require('../handlers/smartSwitchActions.js');
    const opts = { source: 'panel', user: sanitizeAuthor(data.author) || 'Сайт' };
    const result = data.type === 'group' ?
        await Actions.setGroup(guildId, `${data.serverId}`, `${data.deviceId}`, data.active === true, opts) :
        await Actions.setSwitch(guildId, `${data.serverId}`, `${data.deviceId}`, data.active === true, opts);
    return result.ok ? { ok: true } : { ok: false, error: ACTION_ERRORS[result.error] || 'Ошибка' };
}

async function onChatSend(data) {
    data = data || {};
    const text = sanitizeText(`${data.message || ''}`, MAX_CHAT_LENGTH);
    if (text.length === 0) return { ok: false, error: 'Пустое сообщение' };

    const guildId = findGuildForServer(data.serverId) ||
        Object.keys(clientRef.rustplusInstances).find(g => isConnected(clientRef, g));
    if (!guildId || !isConnected(clientRef, guildId)) return { ok: false, error: ACTION_ERRORS.not_connected };
    const rustplus = clientRef.rustplusInstances[guildId];
    const author = sanitizeAuthor(data.author) || 'Сайт';

    /* Тег [MF CLNX] добавляется автоматически в sendInGameMessage */
    await rustplus.sendInGameMessage(`${author}: ${text}`);

    /* Зеркалим в Discord teamchat (как сообщения из игры). @everyone/@here обезвреживаем. */
    try {
        const DiscordMessages = require('../discordTools/discordMessages.js');
        await DiscordMessages.sendTeamChatMessage(guildId, {
            steamId: 'panel',
            name: `${author} (сайт)`,
            message: text.replace(/@(everyone|here)/gi, '@​$1')
        });
    }
    catch (e) { /* канал teamchat может быть недоступен */ }

    emitEvent({
        kind: 'chat', serverId: rustplus.serverId, source: 'panel',
        actor: author, title: author, message: text
    });
    return { ok: true };
}

/* ============================================================
 * HTTP
 * ============================================================ */

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.woff2': 'font/woff2',
    '.webmanifest': 'application/manifest+json'
};

const SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
        "script-src 'self'; connect-src 'self' ws: wss:; font-src 'self'; frame-ancestors 'none'; " +
        "base-uri 'self'; form-action 'self'"
};

/* Публичные пути (без входа) */
const PUBLIC_FILES = new Set([
    '/assets/login.js', '/assets/app.css', '/assets/favicon.svg', '/assets/logo.svg', '/robots.txt'
]);

/* Красивые адреса страниц */
const PAGES = {
    '/': 'index.html',
    '/team': 'index.html',
    '/devices': 'index.html',
    '/events': 'index.html',
    '/raid': 'raid.html',
    '/craft': 'craft.html'
};

function send(res, code, headers, body) {
    res.writeHead(code, { ...SECURITY_HEADERS, ...headers });
    res.end(body);
}

function sendJson(res, code, body, extraHeaders) {
    send(res, code, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(extraHeaders || {})
    }, JSON.stringify(body));
}

function sendNotFound(res) {
    send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found');
}

function sendFile(req, res, filePath, extraHeaders, status) {
    let stat;
    try { stat = Fs.statSync(filePath); }
    catch (e) { return sendNotFound(res); }
    if (!stat.isFile()) return sendNotFound(res);

    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const headers = {
        'Content-Type': MIME_TYPES[Path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'ETag': etag,
        ...(extraHeaders || {})
    };
    if (!status && req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ...SECURITY_HEADERS, ...headers });
        return res.end();
    }
    res.writeHead(status || 200, { ...SECURITY_HEADERS, ...headers, 'Content-Length': stat.size });
    if (req.method === 'HEAD') return res.end();
    Fs.createReadStream(filePath).pipe(res);
}

/* Игровые данные калькуляторов: читаем файл один раз и держим в памяти (+ gzip).
   Если файла нет в сборке (хостинг мог отбросить каталог data/) или он битый -
   собираем те же данные из таблиц RustLabs в src/staticFiles. */
let rustDataCache = null;
function getRustData() {
    if (rustDataCache) return rustDataCache;
    let json = null;
    let source = 'file';
    try {
        json = Fs.readFileSync(RUST_DATA_FILE, 'utf8');
        const parsed = JSON.parse(json);
        if (!parsed || !Array.isArray(parsed.targets) || !parsed.items) throw new Error('bad structure');
    }
    catch (e) {
        source = 'generated';
        console.warn(`[MF CLNX] rust-data.json недоступен (${e.message}) - собираю из таблиц RustLabs.`);
        json = JSON.stringify(require('../../scripts/buildToolsData.js'));
    }
    const body = Buffer.from(json, 'utf8');
    const hash = Crypto.createHash('sha1').update(body).digest('hex').slice(0, 16);
    rustDataCache = { body, gzip: Zlib.gzipSync(body), etag: `"rd-${hash}"`, source };
    return rustDataCache;
}

function sendRustData(req, res, extraHeaders) {
    let data;
    try { data = getRustData(); }
    catch (e) {
        console.error('[MF CLNX] Не удалось подготовить данные калькуляторов:', e);
        return sendJson(res, 500, { ok: false, error: 'rust_data_unavailable' });
    }
    const headers = {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
        'ETag': data.etag,
        'Vary': 'Accept-Encoding',
        ...(extraHeaders || {})
    };
    if (req.headers['if-none-match'] === data.etag) {
        res.writeHead(304, headers);
        return res.end();
    }
    const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    const body = gzip ? data.gzip : data.body;
    if (gzip) headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
}

function readJsonBody(req, callback) {
    let size = 0;
    let done = false;
    const chunks = [];
    req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_JSON_BODY && !done) {
            done = true;
            callback(new Error('too_large'));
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

/* Защита от CSRF: Origin (если есть) должен совпадать с Host */
function sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try { return new URL(origin).host === req.headers.host; }
    catch (e) { return false; }
}

async function buildHealth() {
    const client = clientRef;
    const discordReady = client !== null && client.isReady();
    const rustplus = [];
    if (discordReady) {
        for (const guild of client.guilds.cache) {
            const guildId = guild[0];
            const instance = client.getInstance(guildId);
            const rp = client.rustplusInstances[guildId];
            if (!instance || !instance.activeServer) continue;
            rustplus.push({
                guildId: guildId,
                serverId: instance.activeServer,
                server: instance.serverList[instance.activeServer] ?
                    instance.serverList[instance.activeServer].title : '',
                connected: isConnected(client, guildId),
                reconnecting: rp !== undefined && !rp.isOperational
            });
        }
    }
    const db = await Persistence.ping();
    const st = Persistence.status();
    const ok = discordReady && db.ok;
    return {
        status: ok ? 'ok' : 'degraded',
        uptimeSec: Math.floor(process.uptime()),
        version: packageVersion,
        discord: {
            ready: discordReady,
            ping: discordReady ? client.ws.ping : null,
            guilds: discordReady ? client.guilds.cache.size : 0
        },
        rustplus: rustplus,
        db: {
            mode: st.mode, ok: db.ok, schemaVersion: st.schemaVersion,
            lastSaveTs: st.lastSaveTs, lastError: st.lastError ? 'error' : null
        },
        panel: { clients: io ? io.engine.clientsCount : 0, sessions: PanelAuth.stats().storage }
    };
}

function handleLoginApi(req, res) {
    if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'bad_origin' });
    readJsonBody(req, (err, body) => {
        if (err || !body || typeof body !== 'object') return sendJson(res, 400, { ok: false, error: 'bad_request' });
        const result = PanelAuth.login(req, body.password);
        if (result.ok) return sendJson(res, 200, { ok: true }, { 'Set-Cookie': result.cookie });
        /* Ответ 200 + ok:false: браузер не пишет ошибку в консоль на каждый неверный пароль */
        if (result.status === 429) {
            return sendJson(res, 200, { ok: false, error: 'too_many_attempts', retryAfter: result.retryAfter },
                { 'Retry-After': String(result.retryAfter) });
        }
        /* небольшая задержка затрудняет перебор */
        setTimeout(() => sendJson(res, 200, { ok: false, error: 'wrong_password', left: result.left }), 400);
    });
}

function handleRequest(req, res) {
    let urlPath;
    try {
        urlPath = decodeURIComponent(new URL(req.url || '/', 'http://x').pathname);
    }
    catch (e) {
        return send(res, 400, { 'Content-Type': 'text/plain' }, 'Bad Request');
    }

    /* --- публичное --- */
    if (urlPath === '/healthz') {
        buildHealth().then((health) => {
            sendJson(res, health.status === 'ok' ? 200 : 503, health);
        }).catch(() => sendJson(res, 503, { status: 'error' }));
        return;
    }
    if (urlPath === '/api/login' && req.method === 'POST') return handleLoginApi(req, res);
    if (urlPath === '/api/logout' && req.method === 'POST') {
        if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'bad_origin' });
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': PanelAuth.logout(req) });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
        return send(res, 405, { 'Content-Type': 'text/plain', 'Allow': 'GET, HEAD' }, 'Method Not Allowed');
    }

    const auth = PanelAuth.authenticate(req);
    const extra = auth.setCookie ? { 'Set-Cookie': auth.setCookie } : {};

    if (urlPath === '/login') {
        if (auth.ok) return send(res, 302, { Location: '/', ...extra }, '');
        return sendFile(req, res, Path.join(STATIC_ROOT, 'login.html'), { 'Cache-Control': 'no-store' });
    }
    if (urlPath === '/assets/logo.png') {
        return sendFile(req, res, LOGO_FILE, { 'Cache-Control': 'public, max-age=86400' });
    }
    if (PUBLIC_FILES.has(urlPath)) return sendFile(req, res, Path.join(STATIC_ROOT, urlPath));

    if (urlPath === '/api/session' && !auth.ok) return sendJson(res, 200, { ok: false });

    /* --- дальше только после входа --- */
    if (!auth.ok) {
        if (urlPath.startsWith('/api/') || urlPath.startsWith('/data/') || Path.extname(urlPath)) {
            return sendJson(res, 401, { ok: false, error: 'unauthorized' });
        }
        const query = (req.url || '').includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
        return send(res, 302, {
            Location: `/login?next=${encodeURIComponent(urlPath + query)}`, 'Cache-Control': 'no-store'
        }, '');
    }

    if (urlPath === '/api/session') return sendJson(res, 200, { ok: true }, extra);
    if (urlPath === '/api/status') {
        return buildHealth().then(h => sendJson(res, 200, h, extra)).catch(() => sendJson(res, 500, { ok: false }));
    }
    if (urlPath === '/api/rust-data' || urlPath === '/data/rust-data.json') return sendRustData(req, res, extra);

    if (urlPath === '/tools' || urlPath === '/tools/' || urlPath === '/calc') {
        return send(res, 301, { Location: '/raid' }, '');
    }
    if (urlPath === '/stock') return send(res, 301, { Location: '/craft?mode=have' }, '');

    const pagePath = urlPath.length > 1 && urlPath.endsWith('/') ? urlPath.slice(0, -1) : urlPath;
    if (PAGES[pagePath]) return sendFile(req, res, Path.join(STATIC_ROOT, PAGES[pagePath]), extra);

    const filePath = Path.normalize(Path.join(STATIC_ROOT, urlPath));
    if (!filePath.startsWith(STATIC_ROOT + Path.sep)) {
        return send(res, 403, { 'Content-Type': 'text/plain' }, 'Forbidden');
    }
    if (Path.extname(filePath)) return sendFile(req, res, filePath, extra);

    return sendFile(req, res, Path.join(STATIC_ROOT, '404.html'), extra, 404);
}

/* ============================================================
 * Старт
 * ============================================================ */

module.exports = {
    requestSync: requestSync,
    buildHealth: buildHealth,
    _handleRequest: handleRequest,

    start: async function (client) {
        clientRef = client;

        /* Данные панели (таймеры, история) - уже после восстановления из БД */
        PanelStore.load();
        if (Array.isArray(PanelStore.data.events)) {
            eventHistory.length = 0;
            eventHistory.push(...PanelStore.data.events.slice(-MAX_EVENTS));
            PanelStore.data.events = eventHistory;
        }
        for (const timer of PanelStore.data.timers) scheduleTimer(timer);

        const authInfo = await PanelAuth.init();
        client.log(client.intlGet(null, 'infoCap'),
            `Panel sessions: ${authInfo.sessions} (storage: ${authInfo.storage})`);

        subscribeBus();

        const port = parseInt(process.env.PANEL_PORT || '3010', 10);
        const host = process.env.PANEL_HOST || '0.0.0.0';

        httpServer = Http.createServer((req, res) => {
            try {
                handleRequest(req, res);
            }
            catch (e) {
                client.log(client.intlGet(null, 'errorCap'), `Panel HTTP error: ${e}`, 'error');
                if (!res.headersSent) send(res, 500, { 'Content-Type': 'text/plain' }, 'Internal Server Error');
            }
        });

        const { Server } = require('socket.io');
        io = new Server(httpServer, {
            serveClient: true,
            pingTimeout: 30000,
            pingInterval: 20000,
            allowRequest: (req, callback) => {
                /* WebSocket только своего сайта и только после входа */
                callback(null, sameOrigin(req) && PanelAuth.verifyCookieHeader(req.headers.cookie) !== null);
            }
        });

        io.on('connection', (socket) => {
            try { pollAll(); }
            catch (e) { /* отдадим то, что есть */ }
            socket.emit('panel:state', buildState());

            const wrap = (fn) => async (data, ack) => {
                if (typeof ack !== 'function') ack = () => { };
                if (PanelAuth.verifyCookieHeader(socket.request.headers.cookie) === null) {
                    ack({ ok: false, error: 'Сессия истекла, войдите снова' });
                    socket.disconnect(true);
                    return;
                }
                try { ack(await fn(data)); }
                catch (e) { ack({ ok: false, error: `${e && e.message ? e.message : e}` }); }
            };

            socket.on('device:toggle', wrap(onDeviceToggle));
            socket.on('chat:send', wrap(onChatSend));
            socket.on('timer:add', wrap(async (data) => {
                const result = addTimer(data || {});
                return result.ok ? { ok: true } : result;
            }));
            socket.on('timer:remove', wrap(async (data) => ({ ok: removeTimer(`${data && data.id}`) })));
            socket.on('state:get', wrap(async () => ({ ok: true, state: buildState() })));
        });

        if (PanelAuth.isDefaultPassword()) {
            client.log(client.intlGet(null, 'warningCap'),
                `Web panel password is the default (${PanelAuth.DEFAULT_PASSWORD}). Set PANEL_PASSWORD to change it.`);
        }

        httpServer.listen(port, host, () => {
            client.log(client.intlGet(null, 'infoCap'), `Panel listening on ${host}:${port}`);
            try {
                const rd = getRustData();
                client.log(client.intlGet(null, 'infoCap'),
                    `Calculator data ready (${rd.source}, ${Math.round(rd.body.length / 1024)} KB)`);
            }
            catch (e) {
                client.log(client.intlGet(null, 'errorCap'), `Calculator data unavailable: ${e.message}`, 'error');
            }
        });

        Shutdown.register('panel http close', () => new Promise((resolve) => {
            if (io) io.close();
            if (httpServer) httpServer.close(() => resolve());
            else resolve();
            setTimeout(resolve, 1500).unref();
        }), 10);
        Shutdown.register('panel store flush', () => PanelStore.saveNow(), 80);

        /* Первый опрос сразу после готовности Discord, дальше - события + страховочный опрос */
        const earlyPoll = setInterval(() => {
            if (!client.isReady()) return;
            clearInterval(earlyPoll);
            pollAll();
        }, 1000);
        setInterval(pollAll, SAFETY_POLL_MS).unref();
    }
};
