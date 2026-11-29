/*
    MF CLNX - вход в веб-панель по паролю.

    Пароль: PANEL_PASSWORD (или PANEL_TOKEN), по умолчанию "MF-CLNX".
    После успешного ввода сервер выдаёт долгоживущий токен сессии, браузер его
    запоминает - повторно вводить пароль не нужно. Сессии хранятся в data/panel.json
    (хэш токена) и переживают перезапуски и деплои.

    Защита: сравнение за постоянное время, лимит попыток по IP, в хранилище лежит
    только sha256 токена.
*/

const Crypto = require('crypto');
const PanelStore = require('./PanelStore.js');

const DEFAULT_PASSWORD = 'MF-CLNX';
const SESSION_TTL_MS = 180 * 24 * 3600 * 1000;
const MAX_SESSIONS = 300;
const MAX_FAILS = 8;
const FAIL_WINDOW_MS = 5 * 60 * 1000;
const TOUCH_EVERY_MS = 24 * 3600 * 1000;

const fails = new Map();    /* ip -> { count, resetTs } */

function sha256(text) {
    return Crypto.createHash('sha256').update(`${text}`).digest();
}

function safeEqual(a, b) {
    return Crypto.timingSafeEqual(sha256(a), sha256(b));
}

function getPassword() {
    return process.env.PANEL_PASSWORD || process.env.PANEL_TOKEN || DEFAULT_PASSWORD;
}

function isDefaultPassword() {
    return getPassword() === DEFAULT_PASSWORD;
}

function tokenHash(token) {
    return sha256(token).toString('hex');
}

function pruneSessions() {
    const sessions = PanelStore.data.sessions;
    const now = Date.now();
    for (const h of Object.keys(sessions)) {
        if (now - (sessions[h].seen || sessions[h].ts) > SESSION_TTL_MS) delete sessions[h];
    }
    const keys = Object.keys(sessions);
    if (keys.length > MAX_SESSIONS) {
        keys.sort((a, b) => (sessions[a].seen || 0) - (sessions[b].seen || 0))
            .slice(0, keys.length - MAX_SESSIONS).forEach(h => delete sessions[h]);
    }
}

module.exports = {
    DEFAULT_PASSWORD: DEFAULT_PASSWORD,
    isDefaultPassword: isDefaultPassword,

    /* -> { ok: true, token } | { ok: false, status, retryAfter? } */
    login: function (ip, password, userAgent) {
        const now = Date.now();
        let f = fails.get(ip);
        if (f && now > f.resetTs) { fails.delete(ip); f = undefined; }
        if (f && f.count >= MAX_FAILS) {
            return { ok: false, status: 429, retryAfter: Math.ceil((f.resetTs - now) / 1000) };
        }

        if (typeof password !== 'string' || password.length === 0 || password.length > 200 ||
            !safeEqual(password.trim(), getPassword())) {
            if (!f) { f = { count: 0, resetTs: now + FAIL_WINDOW_MS }; fails.set(ip, f); }
            f.count += 1;
            return { ok: false, status: 401 };
        }

        fails.delete(ip);
        const token = Crypto.randomBytes(24).toString('hex');
        PanelStore.data.sessions[tokenHash(token)] = {
            ts: now, seen: now, ua: `${userAgent || ''}`.slice(0, 120)
        };
        pruneSessions();
        PanelStore.save();
        return { ok: true, token: token };
    },

    /* Токен сессии или (для совместимости со старой панелью) сам пароль */
    verifyToken: function (token) {
        if (typeof token !== 'string' || token.length === 0 || token.length > 200) return false;
        if (safeEqual(token, getPassword())) return true;

        const session = PanelStore.data.sessions[tokenHash(token)];
        if (!session) return false;
        const now = Date.now();
        if (now - (session.seen || session.ts) > SESSION_TTL_MS) return false;
        if (now - (session.seen || 0) > TOUCH_EVERY_MS) { session.seen = now; PanelStore.save(); }
        return true;
    },

    logout: function (token) {
        if (typeof token !== 'string') return;
        if (delete PanelStore.data.sessions[tokenHash(token)]) PanelStore.save();
    }
};
