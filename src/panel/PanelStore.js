/*
    MF CLNX - данные веб-панели (сессии входа, общие таймеры, история событий).

    Хранится в data/panel.json. Каталог data/ зеркалируется в БД слоем
    src/persistence/Persistence.js, поэтому всё это переживает деплои.
*/

const Fs = require('fs');
const Path = require('path');

const DIR = Path.join(__dirname, '..', '..', 'data');
const FILE = Path.join(DIR, 'panel.json');
const SAVE_DEBOUNCE_MS = 400;

let data = { v: 1, sessions: {}, timers: [], events: [] };
let saveTimer = null;

function load() {
    try {
        if (Fs.existsSync(FILE)) {
            const parsed = JSON.parse(Fs.readFileSync(FILE, 'utf8'));
            data = {
                v: 1,
                sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
                timers: Array.isArray(parsed.timers) ? parsed.timers : [],
                events: Array.isArray(parsed.events) ? parsed.events : []
            };
        }
    }
    catch (e) {
        console.log(`[panel-store] cannot read ${FILE}: ${e}`);
    }
    return data;
}

function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
        Fs.mkdirSync(DIR, { recursive: true });
        const tmp = `${FILE}.tmp`;
        Fs.writeFileSync(tmp, JSON.stringify(data));
        Fs.renameSync(tmp, FILE);
        require('../persistence/Persistence.js').touch();
    }
    catch (e) {
        console.log(`[panel-store] cannot write ${FILE}: ${e}`);
    }
}

function save() {
    if (saveTimer !== null) return;
    saveTimer = setTimeout(saveNow, SAVE_DEBOUNCE_MS);
    if (saveTimer.unref) saveTimer.unref();
}

module.exports = {
    load: load,
    save: save,
    saveNow: saveNow,
    get data() { return data; }
};
