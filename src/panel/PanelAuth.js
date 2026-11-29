/*
    MF CLNX - вход в веб-панель по паролю.

    - Пароль: PANEL_PASSWORD (или устаревший PANEL_TOKEN), по умолчанию "MF-CLNX".
      Проверяется ТОЛЬКО на сервере, сравнение за постоянное время.
    - После верного ввода выдаётся cookie mf_session = <token>.<hmac>:
      httpOnly, SameSite=Lax, Secure (см. PANEL_COOKIE_SECURE), срок 30 дней,
      продлевается при активности. Подпись - HMAC-SHA256 секретом
      PANEL_SESSION_SECRET (если не задан - генерируется и хранится в data/, а значит и в БД).
    - Сессии: таблица mf_panel_sessions в PostgreSQL (если есть DATABASE_URL),
      иначе data/panel.json. В хранилище лежит только sha256 токена.
    - Смена пароля делает недействительными все старые сессии.
    - Лимит неверных попыток по IP.
*/

const Crypto = require('crypto');
const Fs = require('fs');
const Path = require('path');

const Persistence = require('../persistence/Persistence.js');
const PanelStore = require('./PanelStore.js');

const DEFAULT_PASSWORD = 'MF-CLNX';
const COOKIE_NAME = 'mf_session';
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const RENEW_AFTER_MS = 24 * 3600 * 1000;
const MAX_SESSIONS = 500;
const MAX_FAILS = 6;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const SECRET_FILE = Path.join(__dirname, '..', '..', 'data', 'panel-secret.json');

const fails = new Map();        /* ip -> { count, resetTs } */
const sessions = new Map();     /* tokenHash -> { created, seen, expires, pw, ip, ua } */
let secret = null;
let useDb = false;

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

function hmac(value) {
    return Crypto.createHmac('sha256', secret).update(`${value}`).digest('base64url');
}

/* Отпечаток пароля: при смене PANEL_PASSWORD все сессии становятся недействительными */
function passwordFingerprint() {
    return hmac(`pw:${getPassword()}`).slice(0, 16);
}

function tokenHash(token) {
    return sha256(token).toString('hex');
}

function loadSecret() {
    if (process.env.PANEL_SESSION_SECRET && process.env.PANEL_SESSION_SECRET.length >= 16) {
        return process.env.PANEL_SESSION_SECRET;
    }
    try {
        const saved = JSON.parse(Fs.readFileSync(SECRET_FILE, 'utf8'));
        if (saved && typeof saved.secret === 'string' && saved.secret.length >= 32) return saved.secret;
    }
    catch (e) { /* создадим новый */ }
    const generated = Crypto.randomBytes(48).toString('base64url');
    Persistence.writeFileAtomic(SECRET_FILE, JSON.stringify({ secret: generated }));
    Persistence.touch();
    return generated;
}

/* ---------------- хранилище сессий ---------------- */

function saveFileSessions() {
    if (useDb) return;
    const out = {};
    for (const [hash, s] of sessions) out[hash] = s;
    PanelStore.data.sessions = out;
    PanelStore.save();
}

function dbRun(sql, params) {
    if (!useDb) return;
    Persistence.query(sql, params).catch((e) => console.log(`[panel-auth] DB error: ${e}`));
}

function prune() {
    const now = Date.now();
    let changed = false;
    for (const [hash, s] of sessions) {
        if (s.expires <= now) {
            sessions.delete(hash);
            changed = true;
        }
    }
    if (sessions.size > MAX_SESSIONS) {
        const oldest = Array.from(sessions.entries()).sort((a, b) => a[1].seen - b[1].seen);
        for (const [hash] of oldest.slice(0, sessions.size - MAX_SESSIONS)) sessions.delete(hash);
        changed = true;
    }
    if (changed) {
        saveFileSessions();
        dbRun('DELETE FROM mf_panel_sessions WHERE expires_at <= now()', []);
    }
}

async function init() {
    secret = loadSecret();
    sessions.clear();
    useDb = Persistence.isDbReady();

    if (useDb) {
        try {
            const res = await Persistence.query(
                'SELECT token_hash, created_at, last_seen, expires_at, pw_fp, ip, user_agent FROM mf_panel_sessions ' +
                'WHERE expires_at > now()');
            for (const row of res.rows) {
                sessions.set(row.token_hash, {
                    created: new Date(row.created_at).getTime(),
                    seen: new Date(row.last_seen).getTime(),
                    expires: new Date(row.expires_at).getTime(),
                    pw: row.pw_fp,
                    ua: row.user_agent,
                    ip: row.ip
                });
            }
        }
        catch (e) {
            console.log(`[panel-auth] cannot load sessions from DB (${e}), falling back to file`);
            useDb = false;
        }
    }

    if (!useDb) {
        const stored = PanelStore.data.sessions || {};
        for (const hash of Object.keys(stored)) {
            const s = stored[hash];
            if (s && typeof s.expires === 'number') sessions.set(hash, s);
        }
    }
    prune();
    return { storage: useDb ? 'database' : 'file', sessions: sessions.size };
}

/* ---------------- cookie ---------------- */

function parseCookies(header) {
    const out = {};
    for (const part of `${header || ''}`.split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        const key = part.slice(0, idx).trim();
        if (!key) continue;
        try { out[key] = decodeURIComponent(part.slice(idx + 1).trim()); }
        catch (e) { out[key] = part.slice(idx + 1).trim(); }
    }
    return out;
}

function isSecureRequest(req) {
    const mode = `${process.env.PANEL_COOKIE_SECURE || 'auto'}`.toLowerCase();
    if (mode === 'true') return true;
    if (mode === 'false') return false;
    if (req.socket && req.socket.encrypted) return true;
    if (process.env.PANEL_TRUST_PROXY === 'true') {
        return `${req.headers['x-forwarded-proto'] || ''}`.split(',')[0].trim() === 'https';
    }
    return false;
}

function buildCookie(req, value, maxAgeSec) {
    const parts = [`${COOKIE_NAME}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
    if (isSecureRequest(req)) parts.push('Secure');
    return parts.join('; ');
}

function readSessionToken(cookieHeader) {
    const raw = parseCookies(cookieHeader)[COOKIE_NAME];
    if (!raw || secret === null) return null;
    const dot = raw.lastIndexOf('.');
    if (dot <= 0) return null;
    const token = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    if (!safeEqual(sig, hmac(token))) return null;
    return token;
}

/* Возвращает сессию (и продлевает её) или null */
function verifyCookieHeader(cookieHeader) {
    const token = readSessionToken(cookieHeader);
    if (token === null) return null;
    const hash = tokenHash(token);
    const s = sessions.get(hash);
    if (!s) return null;
    const now = Date.now();
    if (s.expires <= now || s.pw !== passwordFingerprint()) {
        sessions.delete(hash);
        saveFileSessions();
        dbRun('DELETE FROM mf_panel_sessions WHERE token_hash = $1', [hash]);
        return null;
    }
    return { token, hash, session: s };
}

/* ---------------- публичное API ---------------- */

function clientIp(req) {
    if (process.env.PANEL_TRUST_PROXY === 'true' && req.headers['x-forwarded-for']) {
        return `${req.headers['x-forwarded-for']}`.split(',')[0].trim();
    }
    return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function checkRate(ip) {
    const now = Date.now();
    const entry = fails.get(ip);
    if (entry && entry.resetTs > now && entry.count >= MAX_FAILS) {
        return Math.ceil((entry.resetTs - now) / 1000);
    }
    return 0;
}

function registerFail(ip) {
    const now = Date.now();
    let entry = fails.get(ip);
    if (!entry || entry.resetTs <= now) entry = { count: 0, resetTs: now + FAIL_WINDOW_MS };
    entry.count += 1;
    fails.set(ip, entry);
    if (fails.size > 5000) {
        for (const [key, value] of fails) if (value.resetTs <= now) fails.delete(key);
    }
    return Math.max(0, MAX_FAILS - entry.count);
}

/* Логин: { ok, cookie } | { ok:false, status, retryAfter?, left? } */
function login(req, password) {
    const ip = clientIp(req);
    const wait = checkRate(ip);
    if (wait > 0) return { ok: false, status: 429, retryAfter: wait };

    if (typeof password !== 'string' || password.length === 0 || password.length > 200 ||
        !safeEqual(password, getPassword())) {
        const left = registerFail(ip);
        if (left === 0) return { ok: false, status: 429, retryAfter: Math.ceil(FAIL_WINDOW_MS / 1000) };
        return { ok: false, status: 401, left: left };
    }

    fails.delete(ip);
    const token = Crypto.randomBytes(32).toString('base64url');
    const hash = tokenHash(token);
    const now = Date.now();
    const ua = `${req.headers['user-agent'] || ''}`.slice(0, 200);
    const s = { created: now, seen: now, expires: now + SESSION_TTL_MS, pw: passwordFingerprint(), ip: ip, ua: ua };
    sessions.set(hash, s);
    prune();
    saveFileSessions();
    dbRun('INSERT INTO mf_panel_sessions (token_hash, expires_at, pw_fp, ip, user_agent) VALUES ($1, $2, $3, $4, $5) ' +
        'ON CONFLICT (token_hash) DO NOTHING',
        [hash, new Date(s.expires), s.pw, ip, ua]);

    return { ok: true, cookie: buildCookie(req, `${token}.${hmac(token)}`, Math.floor(SESSION_TTL_MS / 1000)) };
}

/* Проверка HTTP-запроса. Возвращает { ok, setCookie? } - setCookie при продлении сессии. */
function authenticate(req) {
    const found = verifyCookieHeader(req.headers.cookie);
    if (found === null) return { ok: false };
    const now = Date.now();
    const s = found.session;
    if (now - s.seen > RENEW_AFTER_MS) {
        s.seen = now;
        s.expires = now + SESSION_TTL_MS;
        saveFileSessions();
        dbRun('UPDATE mf_panel_sessions SET last_seen = now(), expires_at = $2 WHERE token_hash = $1',
            [found.hash, new Date(s.expires)]);
        return {
            ok: true,
            setCookie: buildCookie(req, `${found.token}.${hmac(found.token)}`, Math.floor(SESSION_TTL_MS / 1000))
        };
    }
    return { ok: true };
}

function logout(req) {
    const token = readSessionToken(req.headers.cookie);
    if (token !== null) {
        const hash = tokenHash(token);
        sessions.delete(hash);
        saveFileSessions();
        dbRun('DELETE FROM mf_panel_sessions WHERE token_hash = $1', [hash]);
    }
    return buildCookie(req, '', 0);
}

module.exports = {
    DEFAULT_PASSWORD: DEFAULT_PASSWORD,
    COOKIE_NAME: COOKIE_NAME,
    init: init,
    login: login,
    logout: logout,
    authenticate: authenticate,
    verifyCookieHeader: verifyCookieHeader,
    isDefaultPassword: isDefaultPassword,
    clientIp: clientIp,
    stats: () => ({ storage: useDb ? 'database' : 'file', sessions: sessions.size }),
    _parseCookies: parseCookies
};
