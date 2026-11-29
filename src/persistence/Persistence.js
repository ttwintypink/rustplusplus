/*
    MF CLNX - постоянное хранилище (переживает деплои и перезапуски).

    Проблема: бот хранит всё состояние в JSON-файлах (instances/, credentials/).
    На хостингах с временной файловой системой (Railway, Render, Heroku, Docker без
    volume) каждый деплой стирает эти файлы, и бот "слетает": теряет серверы, устройства,
    FCM-учётку, настройки.

    Решение: если задана переменная DATABASE_URL (PostgreSQL), все эти файлы
    зеркалируются в таблицу mf_files:
        - при старте (ДО входа в Discord) отсутствующие/устаревшие файлы
          восстанавливаются из базы;
        - дальше каждые несколько секунд и при остановке (SIGTERM при деплое)
          изменения записываются в базу.

    Без DATABASE_URL всё работает как раньше (файлы + volumes).

    Безопасность данных: пока восстановление не удалось, запись в базу ЗАПРЕЩЕНА,
    чтобы свежее пустое состояние не затёрло сохранённое.

    Переменные:
      DATABASE_URL      postgres://user:pass@host:5432/db
      DATABASE_SSL      true | false (по умолчанию: true, если в URL есть sslmode=require)
      PERSIST_INTERVAL_MS  период проверки изменений (по умолчанию 5000)
*/

const Crypto = require('crypto');
const Fs = require('fs');
const Path = require('path');

const ROOT = Path.join(__dirname, '..', '..');
const DIRS = ['instances', 'credentials', 'data'];
const TABLE = 'mf_files';
const RESTORE_RETRY_MS = 30000;

const state = {
    pool: null,
    enabled: false,
    restored: false,
    known: new Map(),        /* rel path -> sha1 последнего записанного/восстановленного содержимого */
    timer: null,
    scanning: false,
    log: (msg) => console.log(`[persistence] ${msg}`),
    stats: { restored: 0, saved: 0, deleted: 0, lastError: null, lastSaveTs: null }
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

function buildPoolConfig(url) {
    const wantSsl = process.env.DATABASE_SSL === 'true' ||
        (process.env.DATABASE_SSL !== 'false' && /[?&]sslmode=(require|verify-ca|verify-full)/.test(url));
    /* sslmode убираем из строки: SSL задаём явно, чтобы не зависеть от версии pg */
    const cleanUrl = url.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, '');
    return { connectionString: cleanUrl, ssl: wantSsl ? { rejectUnauthorized: false } : false, max: 3 };
}

async function connect() {
    if (state.pool !== null) return;
    let Pool;
    if (process.env.__MF_TEST_PG_FACTORY) {
        /* Тесты подменяют драйвер на pg-mem */
        state.pool = require(process.env.__MF_TEST_PG_FACTORY)();
    }
    else {
        Pool = require('pg').Pool;
        state.pool = new Pool(buildPoolConfig(process.env.DATABASE_URL));
        state.pool.on('error', (e) => { state.stats.lastError = `${e}`; });
    }
    await state.pool.query(
        `CREATE TABLE IF NOT EXISTS ${TABLE} (` +
        'path TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())');
}

/* Восстановление: из базы в файлы (только отсутствующие или более старые локально) */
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
            Fs.mkdirSync(Path.dirname(file), { recursive: true });
            Fs.writeFileSync(file, row.content);
            count += 1;
        }
        state.known.set(row.path, sha1(row.content));
    }

    state.stats.restored += count;
    state.restored = true;
    state.log(`restore OK: ${res.rows.length} file(s) in DB, ${count} written to disk`);
}

/* Запись: из файлов в базу (только изменившиеся) */
async function scan() {
    if (!state.enabled || !state.restored || state.scanning) return;
    state.scanning = true;
    try {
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
                if (content.length === 0) continue;      /* файл в процессе записи */

                const hash = sha1(content);
                if (state.known.get(rel) === hash) continue;

                await state.pool.query(
                    `INSERT INTO ${TABLE} (path, content, updated_at) VALUES ($1, $2, now()) ` +
                    'ON CONFLICT (path) DO UPDATE SET content = EXCLUDED.content, updated_at = now()',
                    [rel, content]);
                state.known.set(rel, hash);
                state.stats.saved += 1;
                state.stats.lastSaveTs = Date.now();
            }
        }

        /* Файл удалён самим ботом (например /reset) -> удаляем и из базы */
        for (const rel of Array.from(state.known.keys())) {
            if (present.has(rel)) continue;
            await state.pool.query(`DELETE FROM ${TABLE} WHERE path = $1`, [rel]);
            state.known.delete(rel);
            state.stats.deleted += 1;
        }
    }
    catch (e) {
        state.stats.lastError = `${e}`;
        state.log(`save error: ${e}`);
    }
    finally {
        state.scanning = false;
    }
}

async function tryRestoreLoop() {
    try {
        await connect();
        await restore();
    }
    catch (e) {
        state.stats.lastError = `${e}`;
        state.log(`restore failed (${e}); DB writes stay disabled, retry in ${RESTORE_RETRY_MS / 1000}s`);
        setTimeout(tryRestoreLoop, RESTORE_RETRY_MS).unref();
    }
}

function installShutdownHooks() {
    let shuttingDown = false;
    const handler = async (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;
        state.log(`${signal}: flushing to DB before exit`);
        const killer = setTimeout(() => process.exit(0), 5000);
        try { await scan(); } catch (e) { /* ignore */ }
        clearTimeout(killer);
        process.exit(0);
    };
    process.on('SIGTERM', () => handler('SIGTERM'));
    process.on('SIGINT', () => handler('SIGINT'));
}

module.exports = {
    /* Вызывать ДО входа в Discord. Никогда не бросает исключение. */
    init: async function (logFn) {
        if (typeof logFn === 'function') state.log = (m) => logFn(`[persistence] ${m}`);

        if (!process.env.DATABASE_URL && !process.env.__MF_TEST_PG_FACTORY) {
            state.log('DATABASE_URL is not set - file mode. State is lost if the host wipes the disk on deploy.');
            return false;
        }

        state.enabled = true;
        for (let attempt = 1; attempt <= 4 && !state.restored; attempt++) {
            try {
                await connect();
                await restore();
            }
            catch (e) {
                state.stats.lastError = `${e}`;
                state.log(`restore attempt ${attempt}/4 failed: ${e}`);
                if (attempt < 4) await new Promise(r => setTimeout(r, 2500));
            }
        }
        if (!state.restored) {
            state.log('DB is unreachable: starting without restore; DB writes are disabled until restore succeeds.');
            setTimeout(tryRestoreLoop, RESTORE_RETRY_MS).unref();
        }

        const interval = parseInt(process.env.PERSIST_INTERVAL_MS || '5000', 10);
        state.timer = setInterval(scan, interval);
        state.timer.unref();
        installShutdownHooks();
        return state.restored;
    },

    /* Ускорить запись после важного изменения (необязательно: есть периодический скан) */
    touch: function () {
        if (state.enabled && state.restored) setTimeout(scan, 300).unref();
    },

    flush: scan,

    status: function () {
        return {
            mode: state.enabled ? 'database' : 'files',
            restored: state.restored,
            files: state.known.size,
            ...state.stats
        };
    },

    _state: state
};
