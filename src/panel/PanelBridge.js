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
      PANEL_TOKEN — секретный токен панели (если задан, панель обязана
                    передать его в handshake.auth.token)

    Подключение панели: io('http://<ip бота>:<PANEL_PORT>', { auth: { token } })
    Протокол полностью совпадает с демо-мостом панели — менять панель не нужно.
*/

const Fs = require('fs');
const Http = require('http');
const Path = require('path');

const Branding = require('../util/branding.js');

const POLL_INTERVAL_MS = 3000;
const MAX_EVENTS = 150;
const EVENTS_IN_STATE = 60;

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
let eventCounter = 0;
const eventHistory = new Array();
let lastPatchJson = null;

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
        return Map.getPos(x, y, rustplus.info.correctedMapSize, rustplus);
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
        events: eventHistory.slice(-EVENTS_IN_STATE)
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
            wipeTs: null,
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

    /* --- Игровые события по маркерам карты --- */
    if (connected && rustplus.mapMarkers !== null) {
        const markers = rustplus.mapMarkers;
        const counts = {
            cargo: markers.cargoShips.length,
            heli: markers.patrolHelicopters.length,
            ch47: markers.ch47s.length,
            explosions: markers.markers.filter(m => m.type === 2).length
        };
        const prevCounts = previous.markers[guildId];

        if (prevCounts) {
            if (counts.cargo > prevCounts.cargo && markers.cargoShips.length > 0) {
                const marker = markers.cargoShips[markers.cargoShips.length - 1];
                emitEvent({
                    kind: 'cargo', serverId: rustplus.serverId,
                    title: intl(client, guildId, 'cargoShipEntersMap',
                        { location: getPosString(rustplus, marker.x, marker.y) },
                        'Грузовой корабль замечен')
                });
            }
            else if (counts.cargo < prevCounts.cargo) {
                emitEvent({
                    kind: 'cargo', serverId: rustplus.serverId,
                    title: intl(client, guildId, 'cargoShipLeftMap', {},
                        'Грузовой корабль покинул карту')
                });
            }

            if (counts.heli > prevCounts.heli && markers.patrolHelicopters.length > 0) {
                const marker = markers.patrolHelicopters[markers.patrolHelicopters.length - 1];
                emitEvent({
                    kind: 'heli', serverId: rustplus.serverId,
                    title: intl(client, guildId, 'patrolHelicopterEntersMap',
                        { location: getPosString(rustplus, marker.x, marker.y) },
                        'Патрульный вертолёт замечен')
                });
            }
            else if (counts.heli < prevCounts.heli) {
                const loc = markers.patrolHelicopterDestroyedLocation;
                emitEvent({
                    kind: 'heli', serverId: rustplus.serverId,
                    title: loc !== null ?
                        intl(client, guildId, 'patrolHelicopterTakenDown', { location: loc },
                            'Патрульный вертолёт сбит') :
                        intl(client, guildId, 'patrolHelicopterLeftMap', {},
                            'Патрульный вертолёт покинул карту')
                });
            }

            if (counts.ch47 > prevCounts.ch47 && markers.ch47s.length > 0) {
                const marker = markers.ch47s[markers.ch47s.length - 1];
                emitEvent({
                    kind: 'chinook', serverId: rustplus.serverId,
                    title: intl(client, guildId, 'chinook47EntersMap',
                        { location: getPosString(rustplus, marker.x, marker.y) },
                        'Chinook 47 замечен')
                });
            }
            else if (counts.ch47 < prevCounts.ch47) {
                emitEvent({
                    kind: 'chinook', serverId: rustplus.serverId,
                    title: intl(client, guildId, 'chinook47LeftMap', {},
                        'Chinook 47 покинул карту')
                });
            }

            if (counts.explosions > prevCounts.explosions) {
                emitEvent({
                    kind: 'explosion', serverId: rustplus.serverId, important: true,
                    title: intl(client, guildId, 'raidDetected', {}, 'Взрыв зафиксирован')
                });
            }
        }

        previous.markers[guildId] = counts;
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
            emitEvent({
                kind: 'switch', serverId: device.serverId,
                title: `${device.name} — ${deviceState.active ? 'ON' : 'OFF'}`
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

function sendHtml(res, name, code) {
    const filePath = Path.join(STATIC_ROOT, name);
    if (!Fs.existsSync(filePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('MF CLNX panel build not found (src/panel/public)');
        return;
    }
    res.writeHead(code === undefined ? 200 : code, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache'
    });
    Fs.createReadStream(filePath).pipe(res);
}

function handlePanelRequest(req, res) {
    /* JSON-инфо о мосте (для мониторинга) */
    if (req.url === '/api/info') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
            name: Branding.botName,
            developer: Branding.developer,
            repository: Branding.repository,
            status: 'ok'
        }));
        return;
    }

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
    if (!filePath.startsWith(STATIC_ROOT)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
        return;
    }

    if (Fs.existsSync(filePath) && Fs.statSync(filePath).isFile()) {
        /* Хэшированные ассеты _next/static кэшируем надолго */
        sendFile(res, filePath, urlPath.startsWith('/_next/static/'));
        return;
    }

    /* SPA-фоллбек: путь без расширения ведёт на index.html */
    if (!Path.extname(urlPath)) {
        sendHtml(res, 'index.html');
        return;
    }

    sendHtml(res, '404.html', 404);
}

module.exports = {
    start: function (client) {
        const port = parseInt(process.env.PANEL_PORT || '3010', 10);
        const host = process.env.PANEL_HOST || '0.0.0.0';
        const token = process.env.PANEL_TOKEN || null;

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

        /* Авторизация панели (только если PANEL_TOKEN задан) */
        io.use((socket, next) => {
            if (token === null) return next();
            if (socket.handshake.auth && socket.handshake.auth.token === token) return next();
            return next(new Error('unauthorized'));
        });

        io.on('connection', (socket) => {
            client.log(client.intlGet(null, 'infoCap'), `Panel connected: ${socket.id}`);
            socket.emit('panel:state', buildState());

            /* Переключение умного устройства из панели */
            socket.on('device:toggle', async (data, ack) => {
                try {
                    const target = findSwitch(client, data.serverId, data.deviceId);
                    if (target === null) {
                        if (ack) ack({ ok: false, error: 'Устройство не найдено' });
                        return;
                    }

                    const { rustplus, guildId, name } = target;
                    const response = await rustplus.turnSmartSwitchAsync(data.deviceId, data.active);
                    const ok = await rustplus.isResponseValid(response);

                    if (ok) {
                        emitEvent({
                            kind: 'switch', serverId: data.serverId, byPanel: true,
                            actor: Branding.developer, title: `${name} — ${data.active ? 'ON' : 'OFF'}`
                        });
                        if (ack) ack({ ok: true, eventId: eventHistory[eventHistory.length - 1].id });
                    }
                    else if (ack) {
                        ack({ ok: false, error: 'Сервер не подтвердил команду' });
                    }
                }
                catch (e) {
                    if (ack) ack({ ok: false, error: `${e}` });
                }
            });

            /* Сообщение в командный чат Rust из панели */
            socket.on('chat:send', (data, ack) => {
                try {
                    const text = `${data.message || ''}`.trim().slice(0, 200);
                    if (text.length === 0) {
                        if (ack) ack({ ok: false, error: 'Пустое сообщение' });
                        return;
                    }

                    const rustplus = findActiveRustplus(client, data.serverId);
                    if (rustplus === null) {
                        if (ack) ack({ ok: false, error: 'Бот не подключён к серверу' });
                        return;
                    }

                    /* Тег [MF CLNX] добавляется автоматически в sendInGameMessage */
                    rustplus.sendInGameMessage(text);

                    emitEvent({
                        kind: 'chat', serverId: rustplus.serverId, byPanel: true,
                        actor: `${Branding.developer} (Панель)`,
                        title: `${Branding.developer} (Панель)`,
                        message: text
                    });
                    if (ack) ack({ ok: true, eventId: eventHistory[eventHistory.length - 1].id });
                }
                catch (e) {
                    if (ack) ack({ ok: false, error: `${e}` });
                }
            });

            socket.on('disconnect', () => {
                client.log(client.intlGet(null, 'infoCap'), `Panel disconnected: ${socket.id}`);
            });
        });

        if (token === null) {
            client.log(client.intlGet(null, 'warningCap'),
                'PANEL_TOKEN is not set — the web panel is accessible without a password. ' +
                'Set PANEL_TOKEN to protect it.');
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
