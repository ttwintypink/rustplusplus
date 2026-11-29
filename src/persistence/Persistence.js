/*
    MF CLNX - постоянное хранилище (переживает деплои и перезапуски).

    Бот хранит состояние в JSON-файлах (instances/, credentials/, data/). На хостингах с
    временной файловой системой каждый деплой стирает их, и бот "слетает".

    Если задан DATABASE_URL (PostgreSQL), база - основное хранилище:
      - при старте (ДО входа в Discord и подключения к Rust+) применяются миграции схемы
        (таблица mf_schema_version), затем файлы восстанавливаются из базы;
      - каждое изменение (setInstance, credentials, сессии/таймеры панели) записывается
        в базу с debounce PERSIST_DEBOUNCE_MS (по умолчанию 1500 мс);
      - раз в PERSIST_INTERVAL_MS (30 с) - страховочный скан;
      - на SIGTERM/SIGINT - финальная запись и закрытие пула (src/util/shutdown.js).

    Без DATABASE_URL - файлы в volume и явное предупреждение в логе.

    Пока восстановление не удалось, запись в базу ЗАПРЕЩЕНА, чтобы свежее пустое
    состояние не затёрло сохранённое.

    Переменные:
      DATABASE_URL          postgres://user:pass@host:5432/db
      DATABASE_SSL          true | false (по умолчанию: true, если в URL есть sslmode=require)
      PERSIST_DEBOUNCE_MS   задержка записи после изменения (1500)
      PERSIST_INTERVAL_MS   страховочный скан (30000)
*/

const Crypto = require('crypto');
const Fs = require('fs');
const Path = require('path');

const Shutdown = require('../util/shutdown.js');

const ROOT = Path.join(__dirname, '..', '..');
const DIRS = ['instances', 'credentials', 'data'];
const TABLE = 'mf_files';
const RESTORE_RETRY_MS = 30000;

/* Миграции схемы: только добавлять новые в конец, старые не менять. */
const MIGRATIONS = [
    {
        version: 1,
        name: 'files mirror',
        sql: [`CREATE TABLE IF NOT EXISTS ${TABLE} (` +
            'path TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())']
    },
    {
        version: 2,
        name: 'panel sessions',
        sql: ['CREATE TABLE IF NOT EXISTS mf_panel_sessions (' +
            'token_hash TEXT PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), ' +
            'last_seen TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL, ' +
            "pw_fp TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '')",
            'CREATE INDEX IF NOT EXISTS mf_panel_sessions_expires ON mf_panel_sessions (expires_at)']
    }
];

const state = {
    pool: null,
    enabled: false,
    restored: false,
    schemaVersion: 0,
    known: new Map(),        /* rel path -> sha1 последнего записанного/восстановленного содержимого */
    timer: null,
    debounce: null,
    scanning: null,
    rescan: false,
    log: (msg) => console.log(`[persistence] ${msg}`),
    stats: { restored: 0, saved: 0, deleted: 0, lastError: null, lastSaveTs: null, lastOkTs: null }
};

function sha1(text) {
    return Crypto.createHash('sha1').update(text).digest('hex');
}

function isSafeRelPath(rel) {
    if (typeof rel !== 'string' || !rel.endsWith('.json')) return false;
    const parts = rel.split('/');
    if (parts.length !== 2) return false;
    if (!DIRS.includes(parts[0])) return false;
    return /^[A-Za-z0-9._-]+$/.test(parts[1]) && !parts[1].startsWith('.');
}

function localPath(rel) {
    return Path.join(ROOT, ...rel.split('/'));
}

/* Атомарная запись: сначала во временный файл, потом rename - файл никогда не бывает "наполовину". */
function writeFileAtomic(file, content) {
    Fs.mkdirSync(Path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    Fs.writeFileSync(tmp, content);
    Fs.renameSync(tmp, file);
}

function buildPoolConfig(url) {
    const wantSsl = process.env.DATABASE_SSL === 'true' ||
        (process.env.DATABASE_SSL !== 'false' && /[?&]sslmode=(require|verify-ca|verify-full)/.test(url));
    /* sslmode убираем из строки: SSL задаём явно, чтобы не зависеть от версии pg */
    const cleanUrl = url.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, '');
    return {
        connectionString: cleanUrl,
        ssl: wantSsl ? { rejectUnauthorized: false } : false,
        max: 4,
        connectionTimeoutMillis: 10000,
        idleTimeoutMillis: 30000
    };
}

async function migrate() {
    await state.pool.query('CREATE TABLE IF NOT EXISTS mf_schema_version (' +
        'version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    const res = await state.pool.query('SELECT COALESCE(MAX(version), 0) AS v FROM mf_schema_version');
    let current = parseInt(res.rows[0].v, 10) || 0;

    for (const m of MIGRATIONS) {
        if (m.version <= current) continue;
        const db = await state.pool.connect();
        try {
            await db.query('BEGIN');
            for (const sql of m.sql) await db.query(sql);
            await db.query('INSERT INTO mf_schema_version (version, name) VALUES ($1, $2) ' +
                'ON CONFLICT (version) DO NOTHING', [m.version, m.name]);
            await db.query('COMMIT');
            current = m.version;
            state.log(`migration ${m.version} (${m.name}) applied`);
        }
        catch (e) {
            await db.query('ROLLBACK').catch(() => { });
            throw e;
        }
        finally {
            db.release();
        }
    }
    state.schemaVersion = current;
}

async function connect() {
    if (state.pool === null) {
        const Pool = require('pg').Pool;
        state.pool = new Pool(buildPoolConfig(process.env.DATABASE_URL));
        state.pool.on('error', (e) => { state.stats.lastError = `${e}`; });
    }
    await migrate();
}

/* Восстановление: из базы в файлы (отсутствующие локально или более старые) */
async function restore() {
    const res = await state.pool.query(`SELECT path, content, updated_at FROM ${TABLE}`);
    let count = 0;

    for (const row of res.rows) {
        if (!isSafeRelPath(row.path)) continue;
        const file = localPath(row.path);
        const dbTs = new Date(row.updated_at).getTime();

        let needWrite = !Fs.existsSync(file);
        if (!needWrite) {
            const localTs = Fs.statSync(file).mtimeMs;
            const sameContent = sha1(Fs.readFileSync(file, 'utf8')) === sha1(row.content);
            needWrite = !sameContent && localTs + 2000 < dbTs;
        }

        if (needWrite) {
            writeFileAtomic(file, row.content);
            count += 1;
        }
        state.known.set(row.path, sha1(row.content));
    }

    state.stats.restored += count;
    state.stats.lastOkTs = Date.now();
    state.restored = true;
    state.log(`restore OK: ${res.rows.length} file(s) in DB, ${count} written to disk (schema v${state.schemaVersion})`);
}

/* Запись: из файлов в базу (только изменившиеся). Параллельные вызовы склеиваются. */
async function scanOnce() {
    const present = new Set();

    for (const dir of DIRS) {
        const abs = Path.join(ROOT, dir);
        if (!Fs.existsSync(abs)) continue;
        for (const name of Fs.readdirSync(abs)) {
            const rel = `${dir}/${name}`;
            if (!isSafeRelPath(rel)) continue;
            present.add(rel);

            let content;
            try { content = Fs.readFileSync(Path.join(abs, name), 'utf8'); }
            catch (e) { continue; }
            if (content.length === 0) continue;

            const hash = sha1(content);
            if (state.known.get(rel) === hash) continue;
            try { JSON.parse(content); }
            catch (e) { continue; }      /* файл повреждён или пишется - не портим базу */

            await state.pool.query(
                `INSERT INTO ${TABLE} (path, content, updated_at) VALUES ($1, $2, now()) ` +
                'ON CONFLICT (path) DO UPDATE SET content = EXCLUDED.content, updated_at = now()',
                [rel, content]);
            state.known.set(rel, hash);
            state.stats.saved += 1;
            state.stats.lastSaveTs = Date.now();
        }
    }

    /* Файл удалён самим ботом (например, сервер удалён) -> удаляем и из базы */
    for (const rel of Array.from(state.known.keys())) {
        if (present.has(rel)) continue;
        await state.pool.query(`DELETE FROM ${TABLE} WHERE path = $1`, [rel]);
        state.known.delete(rel);
        state.stats.deleted += 1;
    }
    state.stats.lastOkTs = Date.now();
}

async function scan() {
    if (!state.enabled || !state.restored) return;
    if (state.scanning) {
        state.rescan = true;
        return state.scanning;
    }
    state.scanning = (async () => {
        do {
            state.rescan = false;
            try {
                await scanOnce();
                state.stats.lastError = null;
            }
            catch (e) {
                state.stats.lastError = `${e}`;
                state.log(`save error: ${e}`);
            }
        } while (state.rescan);
    })();
    try { await state.scanning; }
    finally { state.scanning = null; }
}

async function tryRestoreLoop() {
    try {
        await connect();
        await restore();
        await scan();
    }
    catch (e) {
        state.stats.lastError = `${e}`;
        state.log(`restore failed (${e}); DB writes stay disabled, retry in ${RESTORE_RETRY_MS / 1000}s`);
        setTimeout(tryRestoreLoop, RESTORE_RETRY_MS).unref();
    }
}

module.exports = {
    /* Вызывать ДО входа в Discord. Никогда не бросает исключение. */
    init: async function (logFn) {
        if (typeof logFn === 'function') state.log = (m) => logFn(`[persistence] ${m}`);

        if (!process.env.DATABASE_URL) {
            state.log('WARNING: DATABASE_URL is not set - FILE MODE. State lives only in ./instances, ' +
                './credentials and ./data. Mount them as volumes, otherwise a redeploy wipes servers, ' +
                'pairing and settings.');
            return false;
        }

        state.enabled = true;
        for (let attempt = 1; attempt <= 5 && !state.restored; attempt++) {
            try {
                await connect();
                await restore();
            }
            catch (e) {
                state.stats.lastError = `${e}`;
                state.log(`restore attempt ${attempt}/5 failed: ${e}`);
                if (attempt < 5) await new Promise(r => setTimeout(r, 2000 * attempt));
            }
        }
        if (!state.restored) {
            state.log('WARNING: DB is unreachable - starting from local files; DB writes are disabled ' +
                'until restore succeeds.');
            setTimeout(tryRestoreLoop, RESTORE_RETRY_MS).unref();
        }

        const interval = parseInt(process.env.PERSIST_INTERVAL_MS || '30000', 10);
        state.timer = setInterval(scan, interval);
        state.timer.unref();

        Shutdown.register('persistence flush', () => scan(), 90);
        Shutdown.register('db pool close', async () => {
            clearInterval(state.timer);
            if (state.pool) await state.pool.end();
        }, 100);
        return state.restored;
    },

    /* Вызывать после каждого изменения состояния: запись в базу через debounce. */
    touch: function () {
        if (!state.enabled || !state.restored) return;
        if (state.debounce) return;
        const ms = parseInt(process.env.PERSIST_DEBOUNCE_MS || '1500', 10);
        state.debounce = setTimeout(() => {
            state.debounce = null;
            scan();
        }, ms);
        state.debounce.unref();
    },

    flush: async function () {
        if (state.debounce) {
            clearTimeout(state.debounce);
            state.debounce = null;
        }
        await scan();
    },

    /* Прямой доступ к базе для модулей с собственными таблицами (сессии панели). */
    isDbReady: () => state.enabled && state.restored && state.pool !== null,
    query: (sql, params) => state.pool.query(sql, params),

    writeFileAtomic: writeFileAtomic,

    ping: async function () {
        if (!state.enabled) return { ok: true, mode: 'files' };
        if (!state.pool) return { ok: false, mode: 'database', error: 'no pool' };
        try {
            await state.pool.query('SELECT 1');
            return { ok: state.restored, mode: 'database', restored: state.restored };
        }
        catch (e) {
            return { ok: false, mode: 'database', error: `${e.message || e}` };
        }
    },

    status: function () {
        return {
            mode: state.enabled ? 'database' : 'files',
            restored: state.restored,
            schemaVersion: state.schemaVersion,
            files: state.known.size,
            ...state.stats
        };
    },

    _state: state
};
