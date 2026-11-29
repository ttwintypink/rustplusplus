/*
    MF CLNX - генератор данных для калькуляторов веб-панели (рейд + крафт).

    Берёт статику бота (src/staticFiles/*.json, данные RustLabs) и собирает
    компактный src/panel/public/tools/data.json, чтобы страница не тянула 19 МБ
    таблицы урона целиком.

    Запуск:  node scripts/buildToolsData.js     (или npm run build:tools)
*/

const Fs = require('fs');
const Path = require('path');

const STATIC = Path.join(__dirname, '..', 'src', 'staticFiles');
const OUT = Path.join(__dirname, '..', 'src', 'panel', 'public', 'tools', 'data.json');

const read = (name) => JSON.parse(Fs.readFileSync(Path.join(STATIC, name), 'utf8'));
const items = read('items.json');
const craft = read('rustlabsCraftData.json');
const durability = read('rustlabsDurabilityData.json');

/* Взрывчатка, которую имеет смысл считать для рейда (огонь и торпеды не берём) */
const EXPLOSIVE_TOOLS = new Set([
    '1248356124',   /* Timed Explosive Charge (C4) */
    '-742865266',   /* Rocket */
    '-1878475007',  /* Satchel Charge */
    '1840822026',   /* Beancan Grenade */
    '-1321651331',  /* Explosive 5.56 Rifle Ammo */
    '-1841918730',  /* High Velocity Rocket */
    '143803535',    /* F1 Grenade */
    '349762871',    /* 40mm HE Grenade */
    '-1843426638'   /* MLRS Rocket */
]);

/* Сколько штук даёт один крафт. В данных RustLabs этого нет, поэтому берём
   проверенные значения (сверены с таблицей серы из rustlabsDurabilityData.json):
   без них порох/топливо/патроны считались бы в 4-10 раз дороже. Для остальных = 1. */
const CRAFT_YIELDS = {
    '-265876753': 10,   /* Gun Powder: 30 угля + 20 серы -> 10 пороха */
    '-946369541': 4,    /* Low Grade Fuel: 3 жира + 1 ткань -> 4 топлива */
    '-1321651331': 2    /* Explosive 5.56 Rifle Ammo -> 2 патрона */
};

const usedItems = new Set();
const useItem = (id) => { usedItems.add(`${id}`); return `${id}`; };

/* --- Рецепты --- */
const recipes = new Object();
for (const [id, recipe] of Object.entries(craft)) {
    useItem(id);
    recipes[id] = {
        i: recipe.ingredients.map(x => [useItem(x.id), x.quantity]),
        w: recipe.workbench ? useItem(recipe.workbench) : null,
        t: recipe.time || 0,
        ...(CRAFT_YIELDS[id] ? { y: CRAFT_YIELDS[id] } : {})
    };
}

/* --- Цели рейда --- */
function buildMethods(list) {
    const methods = new Array();
    for (const e of list) {
        if (e.group !== 'explosive' || !EXPLOSIVE_TOOLS.has(`${e.toolId}`)) continue;
        if (typeof e.quantity !== 'number') continue;
        methods.push({
            t: useItem(e.toolId),
            s: e.which === 'hard' ? 'h' : (e.which === 'soft' ? 's' : 'b'),
            q: e.quantity,
            time: e.time === null || e.time === undefined ? null : e.time
        });
    }
    return methods;
}

const targets = new Array();

for (const [name, list] of Object.entries(durability.buildingBlocks)) {
    const methods = buildMethods(list);
    if (methods.length > 0) targets.push({ id: `block:${name}`, name: name, kind: 'block', m: methods });
}

for (const [id, list] of Object.entries(durability.items)) {
    if (!items[id]) continue;
    const methods = buildMethods(list);
    if (methods.length > 0) targets.push({ id: `item:${id}`, name: items[id].name, kind: 'item', m: methods });
}

for (const [name, list] of Object.entries(durability.other)) {
    const methods = buildMethods(list);
    if (methods.length > 0) targets.push({ id: `other:${name}`, name: name, kind: 'other', m: methods });
}

/* --- Названия предметов (только нужные) --- */
const itemNames = new Object();
for (const id of usedItems) {
    if (items[id]) itemNames[id] = [items[id].name, items[id].shortname];
}

const data = {
    generatedAt: new Date().toISOString(),
    items: itemNames,
    recipes: recipes,
    targets: targets
};

Fs.mkdirSync(Path.dirname(OUT), { recursive: true });
Fs.writeFileSync(OUT, JSON.stringify(data));
console.log(`tools data: ${Object.keys(recipes).length} recipes, ${targets.length} raid targets, ` +
    `${Object.keys(itemNames).length} items, ${(Fs.statSync(OUT).size / 1024).toFixed(0)} KB -> ${OUT}`);
