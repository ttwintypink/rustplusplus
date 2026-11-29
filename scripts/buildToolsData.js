/*
    MF CLNX - сборка игровых данных калькуляторов.

    Источник: таблицы RustLabs, которые уже лежат в проекте и используются ботом
    (src/staticFiles/items.json, rustlabsCraftData.json, rustlabsDurabilityData.json).
    Результат: src/staticFiles/tools/data/rust-data.json - ЕДИНСТВЕННЫЙ файл игровых данных сайта.

    Запуск: npm run build:tools
*/

const Fs = require('fs');
const Path = require('path');

const ROOT = Path.join(__dirname, '..');
const STATIC = Path.join(ROOT, 'src', 'staticFiles');
const OUT = Path.join(STATIC, 'tools', 'data', 'rust-data.json');

const items = JSON.parse(Fs.readFileSync(Path.join(STATIC, 'items.json'), 'utf8'));
const craft = JSON.parse(Fs.readFileSync(Path.join(STATIC, 'rustlabsCraftData.json'), 'utf8'));
const durability = JSON.parse(Fs.readFileSync(Path.join(STATIC, 'rustlabsDurabilityData.json'), 'utf8'));

const DATA_VERSION = '2026.11.29';

const idByShort = {};
for (const id of Object.keys(items)) idByShort[items[id].shortname] = id;

const WORKBENCH = {
    [idByShort.workbench1]: 1,
    [idByShort.workbench2]: 2,
    [idByShort.workbench3]: 3
};

/* Выход за один крафт. RustLabs-таблицы в проекте его не содержат.
   verified: подтверждено расчётом по таблицам рейда (сера на штуку совпадает с RustLabs).
   game: значение из игры, онлайн-сверка из этой среды недоступна. */
const YIELDS = {
    'gunpowder': { qty: 10, check: 'verified' },
    'ammo.rifle.explosive': { qty: 2, check: 'verified' },
    'lowgradefuel': { qty: 4, check: 'game' },
    'ammo.rifle': { qty: 3, check: 'game' },
    'ammo.rifle.hv': { qty: 3, check: 'game' },
    'ammo.rifle.incendiary': { qty: 3, check: 'game' },
    'ammo.pistol': { qty: 4, check: 'game' },
    'ammo.shotgun': { qty: 2, check: 'game' },
    'ammo.shotgun.slug': { qty: 2, check: 'game' },
    'arrow.wooden': { qty: 2, check: 'game' }
};

/* Ресурсы (не крафтятся или добываются) */
const RESOURCES = {
    'sulfur': { ru: 'Сера', short: 'Сера' },
    'charcoal': { ru: 'Уголь', short: 'Уголь' },
    'metal.fragments': { ru: 'Металлические фрагменты', short: 'Фраги' },
    'metal.refined': { ru: 'МВК', short: 'МВК' },
    'cloth': { ru: 'Ткань', short: 'Ткань' },
    'fat.animal': { ru: 'Животный жир', short: 'Жир' },
    'techparts': { ru: 'Тех. мусор', short: 'Тех. мусор' },
    'scrap': { ru: 'Скрап', short: 'Скрап' },
    'wood': { ru: 'Дерево', short: 'Дерево' },
    'stones': { ru: 'Камень', short: 'Камень' },
    'leather': { ru: 'Кожа', short: 'Кожа' },
    'rope': { ru: 'Верёвка', short: 'Верёвка' },
    'sheetmetal': { ru: 'Листовой металл', short: 'Лист. металл' },
    'tarp': { ru: 'Брезент', short: 'Брезент' },
    'riflebody': { ru: 'Корпус винтовки', short: 'Корпус винт.' },
    'semibody': { ru: 'Корпус полуавтомата', short: 'Корпус п/а' },
    'smgbody': { ru: 'Корпус ПП', short: 'Корпус ПП' },
    'bone.fragments': { ru: 'Костяные фрагменты', short: 'Кости' },
    'electric.rf.broadcaster': { ru: 'RF-передатчик', short: 'RF-передатчик' },
    'targeting.computer': { ru: 'Компьютер наведения', short: 'Комп. наведения' },
    'cctv.camera': { ru: 'Камера видеонаблюдения', short: 'Камера' },
    'propanetank': { ru: 'Пропановый баллон', short: 'Пропан' },
    'metalpipe': { ru: 'Металлическая труба', short: 'Труба' },
    'gears': { ru: 'Шестерни', short: 'Шестерни' },
    'metalspring': { ru: 'Пружина', short: 'Пружина' },
    'sewingkit': { ru: 'Набор для шитья', short: 'Шитьё' },
    'roadsigns': { ru: 'Дорожные знаки', short: 'Знаки' },
    'metalblade': { ru: 'Металлическое лезвие', short: 'Лезвие' },
    'lowgradefuel': { ru: 'Низкосортное топливо (ТНК)', short: 'ТНК' },
    'gunpowder': { ru: 'Порох', short: 'Порох' },
    'explosives': { ru: 'Взрывчатка', short: 'Взрывчатка' },
    'grenade.beancan': { ru: 'Бобовая граната', short: 'Бобовка' },
    'stash.small': { ru: 'Маленький тайник', short: 'Тайник' },
    'glue': { ru: 'Клей', short: 'Клей' },
    'ladder.wooden.wall': { ru: 'Деревянная лестница', short: 'Лестница' },
    'semiautobody': { ru: 'Корпус полуавтомата', short: 'Корпус п/а' }
};

/* Промежуточные предметы, которые калькулятор "разворачивает" до сырья.
   Компоненты из лута (трубы, шестерни, пружины...) по умолчанию берутся как есть -
   их тоже можно скрафтить, но обычно их находят/покупают. */
const EXPAND_DEFAULT = ['gunpowder', 'explosives', 'lowgradefuel', 'grenade.beancan', 'stash.small'];

/* Каталог калькулятора крафта (русские названия) */
const CATALOG = [
    /* Рейд */
    ['explosive.timed', 'C4 (взрывчатка с таймером)', 'raid'],
    ['ammo.rocket.basic', 'Ракета', 'raid'],
    ['ammo.rocket.hv', 'Скоростная ракета (HV)', 'raid'],
    ['ammo.rocket.fire', 'Зажигательная ракета', 'raid'],
    ['explosive.satchel', 'Сэтчел', 'raid'],
    ['grenade.beancan', 'Бобовая граната', 'raid'],
    ['grenade.f1', 'Граната F1', 'raid'],
    ['ammo.rifle.explosive', 'Разрывной патрон 5.56', 'raid'],
    ['grenade.molotov', 'Коктейль Молотова', 'raid'],
    ['surveycharge', 'Геологический заряд', 'raid'],
    /* Промежуточные */
    ['gunpowder', 'Порох', 'parts'],
    ['explosives', 'Взрывчатка', 'parts'],
    ['lowgradefuel', 'Низкосортное топливо (ТНК)', 'parts'],
    ['metalpipe', 'Металлическая труба', 'parts'],
    ['gears', 'Шестерни', 'parts'],
    ['metalspring', 'Пружина', 'parts'],
    ['sewingkit', 'Набор для шитья', 'parts'],
    ['roadsigns', 'Дорожные знаки', 'parts'],
    ['metalblade', 'Металлическое лезвие', 'parts'],
    ['stash.small', 'Маленький тайник', 'parts'],
    /* Патроны */
    ['ammo.rifle', 'Патрон 5.56', 'ammo'],
    ['ammo.rifle.hv', 'Скоростной патрон 5.56', 'ammo'],
    ['ammo.rifle.incendiary', 'Зажигательный патрон 5.56', 'ammo'],
    ['ammo.pistol', 'Пистолетный патрон', 'ammo'],
    ['ammo.shotgun', 'Картечь 12 калибра', 'ammo'],
    ['ammo.shotgun.slug', 'Пуля 12 калибра', 'ammo'],
    ['arrow.wooden', 'Деревянная стрела', 'ammo'],
    /* Оружие */
    ['rifle.ak', 'Штурмовая винтовка (АК)', 'weapons'],
    ['rifle.bolt', 'Болтовая винтовка', 'weapons'],
    ['rifle.semiauto', 'Полуавтоматическая винтовка', 'weapons'],
    ['smg.mp5', 'MP5A4', 'weapons'],
    ['smg.thompson', 'Томпсон', 'weapons'],
    ['smg.2', 'Самодельный ПП', 'weapons'],
    ['pistol.python', 'Револьвер «Питон»', 'weapons'],
    ['pistol.semiauto', 'Полуавтоматический пистолет', 'weapons'],
    ['pistol.revolver', 'Револьвер', 'weapons'],
    ['shotgun.pump', 'Помповый дробовик', 'weapons'],
    ['shotgun.double', 'Двуствольный дробовик', 'weapons'],
    ['shotgun.waterpipe', 'Самодельный дробовик', 'weapons'],
    ['rocket.launcher', 'Ракетница', 'weapons'],
    ['hmlmg', 'HMLMG', 'weapons'],
    ['flamethrower', 'Огнемёт', 'weapons'],
    ['crossbow', 'Арбалет', 'weapons'],
    ['bow.compound', 'Блочный лук', 'weapons'],
    ['bow.hunting', 'Охотничий лук', 'weapons'],
    /* Броня */
    ['metal.facemask', 'Металлическая маска', 'armor'],
    ['metal.plate.torso', 'Металлический нагрудник', 'armor'],
    ['roadsign.jacket', 'Куртка из дорожных знаков', 'armor'],
    ['roadsign.kilt', 'Килт из дорожных знаков', 'armor'],
    ['coffeecan.helmet', 'Шлем из банки', 'armor'],
    ['hoodie', 'Толстовка', 'armor'],
    ['pants', 'Штаны', 'armor'],
    ['shoes.boots', 'Ботинки', 'armor'],
    ['hazmatsuit', 'Костюм химзащиты', 'armor'],
    /* Строительство и защита */
    ['door.hinged.wood', 'Деревянная дверь', 'build'],
    ['door.hinged.metal', 'Листовая дверь', 'build'],
    ['door.hinged.toptier', 'Бронированная дверь', 'build'],
    ['door.double.hinged.wood', 'Двойная деревянная дверь', 'build'],
    ['door.double.hinged.metal', 'Двойная листовая дверь', 'build'],
    ['door.double.hinged.toptier', 'Двойная бронированная дверь', 'build'],
    ['wall.frame.garagedoor', 'Гаражная дверь', 'build'],
    ['floor.ladder.hatch', 'Люк с лестницей', 'build'],
    ['wall.window.bars.metal', 'Металлическая решётка', 'build'],
    ['wall.window.bars.toptier', 'Бронированное окно', 'build'],
    ['wall.window.glass.reinforced', 'Укреплённое стекло', 'build'],
    ['wall.external.high', 'Высокая деревянная стена', 'build'],
    ['wall.external.high.stone', 'Высокая каменная стена', 'build'],
    ['gates.external.high.stone', 'Высокие каменные ворота', 'build'],
    ['lock.code', 'Кодовый замок', 'build'],
    ['cupboard.tool', 'Шкаф (ТС)', 'build'],
    ['autoturret', 'Автотурель', 'build'],
    ['flameturret', 'Огнемётная турель', 'build'],
    ['guntrap', 'Дробовик-ловушка', 'build'],
    ['trap.landmine', 'Самодельная мина', 'build'],
    /* Базовое */
    ['workbench1', 'Верстак 1 уровня', 'base'],
    ['workbench2', 'Верстак 2 уровня', 'base'],
    ['workbench3', 'Верстак 3 уровня', 'base'],
    ['furnace', 'Печь', 'base'],
    ['furnace.large', 'Большая печь', 'base'],
    ['small.oil.refinery', 'Малый нефтеперерабатывающий завод', 'base'],
    ['box.wooden.large', 'Большой ящик', 'base'],
    ['sleepingbag', 'Спальник', 'base'],
    ['bed', 'Кровать', 'base'],
    /* Медицина */
    ['syringe.medical', 'Шприц', 'meds'],
    ['largemedkit', 'Большая аптечка', 'meds'],
    ['bandage', 'Бинт', 'meds']
];

const CATEGORIES = {
    raid: 'Рейд', parts: 'Компоненты', ammo: 'Патроны', weapons: 'Оружие', armor: 'Броня',
    build: 'Защита базы', base: 'База', meds: 'Медицина'
};

/* Взрывчатка для калькулятора рейда (порядок - в таблице) */
const EXPLOSIVES = [
    ['explosive.timed', 'C4', 'C4'],
    ['ammo.rocket.basic', 'Ракета', 'Ракеты'],
    ['explosive.satchel', 'Сэтчел', 'Сэтчелы'],
    ['ammo.rifle.explosive', 'Разрывной 5.56', 'Разрывные'],
    ['grenade.beancan', 'Бобовка', 'Бобовки'],
    ['ammo.rocket.hv', 'HV-ракета', 'HV-ракеты'],
    ['grenade.f1', 'F1', 'F1'],
    ['ammo.rocket.fire', 'Зажиг. ракета', 'Зажиг. ракеты'],
    ['ammo.grenadelauncher.he', '40-мм HE', '40-мм HE'],
    ['ammo.rocket.mlrs', 'Ракета MLRS', 'MLRS']
];

/* Цели рейда: [ключ, название RustLabs, русское название, группа, уровень] */
const TIERS = [
    ['twig', 'Twig', 'Солома'],
    ['wood', 'Wooden', 'Дерево'],
    ['stone', 'Stone', 'Камень'],
    ['metal', 'Metal', 'Металл'],
    ['hqm', 'Armored', 'МВК']
];
const BLOCKS = [
    ['wall', 'Wall', 'стена'],
    ['foundation', 'Foundation', 'фундамент'],
    ['floor', 'Floor', 'потолок'],
    ['doorway', 'Doorway', 'дверной проём'],
    ['window', 'Window', 'оконный проём'],
    ['halfwall', 'Half Wall', 'полустена']
];
const TARGETS = [];
for (const [blockKey, blockEn, blockRu] of BLOCKS) {
    for (const [tierKey, tierEn, tierRu] of TIERS) {
        TARGETS.push([`${tierKey}.${blockKey}`, `${tierEn} ${blockEn}`, `${tierRu}: ${blockRu}`, 'building', tierKey]);
    }
}
TARGETS.push(
    ['door.wood', 'Wooden Door', 'Деревянная дверь', 'door'],
    ['door.metal', 'Sheet Metal Door', 'Листовая дверь', 'door'],
    ['door.garage', 'Garage Door', 'Гаражная дверь', 'door'],
    ['door.armored', 'Armored Door', 'Бронированная дверь', 'door'],
    ['door.wood.double', 'Wood Double Door', 'Двойная деревянная дверь', 'door'],
    ['door.metal.double', 'Sheet Metal Double Door', 'Двойная листовая дверь', 'door'],
    ['door.armored.double', 'Armored Double Door', 'Двойная бронированная дверь', 'door'],
    ['hatch', 'Ladder Hatch', 'Люк с лестницей', 'door'],
    ['bars.wood', 'Wooden Window Bars', 'Деревянная решётка', 'window'],
    ['bars.metal', 'Metal Window Bars', 'Металлическая решётка', 'window'],
    ['glass.strengthened', 'Strengthened Glass Window', 'Укреплённое стекло', 'window'],
    ['window.armored', 'Reinforced Glass Window', 'Бронированное окно', 'window'],
    ['embrasure.h', 'Metal horizontal embrasure', 'Металлическая бойница (гориз.)', 'window'],
    ['shopfront.metal', 'Metal Shop Front', 'Металлическая витрина', 'window'],
    ['floor.grill', 'Floor grill', 'Решётчатый пол', 'window'],
    ['gate.wood', 'High External Wooden Gate', 'Высокие деревянные ворота', 'gate'],
    ['gate.stone', 'High External Stone Gate', 'Высокие каменные ворота', 'gate'],
    ['ext.wood', 'High External Wooden Wall', 'Высокая деревянная стена', 'gate'],
    ['ext.stone', 'High External Stone Wall', 'Высокая каменная стена', 'gate'],
    ['gate.cell', 'Prison Cell Gate', 'Тюремная решётка-дверь', 'gate'],
    ['gate.chainlink', 'Chainlink Fence Gate', 'Ворота сетки-рабицы', 'gate'],
    ['turret.auto', 'Auto Turret', 'Автотурель', 'deployable'],
    ['turret.sam', 'SAM Site', 'ПВО (SAM)', 'deployable'],
    ['turret.flame', 'Flame Turret', 'Огнемётная турель', 'deployable'],
    ['trap.shotgun', 'Shotgun Trap', 'Дробовик-ловушка', 'deployable'],
    ['tc', 'Tool Cupboard', 'Шкаф (ТС)', 'deployable'],
    ['box.large', 'Large Wood Box', 'Большой ящик', 'deployable'],
    ['vending', 'Vending Machine', 'Торговый автомат', 'deployable'],
    ['wb3', 'Workbench Level 3', 'Верстак 3 уровня', 'deployable']
);

const TARGET_GROUPS = {
    building: 'Строительные блоки', door: 'Двери и люки', window: 'Окна и решётки',
    gate: 'Ворота и внешние стены', deployable: 'Турели и предметы'
};

/* ------------------------------------------------------------------ */

function shortOf(id) {
    return items[id] ? items[id].shortname : null;
}

function recipeOf(short) {
    const id = idByShort[short];
    const r = id ? craft[id] : null;
    if (!r) return null;
    const ingredients = {};
    for (const ing of r.ingredients) {
        const s = shortOf(ing.id);
        if (!s) throw new Error(`Unknown ingredient ${ing.id} in ${short}`);
        ingredients[s] = (ingredients[s] || 0) + ing.quantity;
    }
    return {
        workbench: r.workbench ? (WORKBENCH[r.workbench] || 0) : 0,
        time: r.time,
        yield: YIELDS[short] ? YIELDS[short].qty : 1,
        ingredients
    };
}

const out = {
    version: DATA_VERSION,
    updated: new Date().toISOString().slice(0, 10),
    game: 'Rust (vanilla, рейты ×1)',
    source: 'Таблицы RustLabs из проекта: items.json, rustlabsCraftData.json, rustlabsDurabilityData.json',
    notes: [
        'Время крафта - базовое из RustLabs; на более высоком верстаке крафт идёт быстрее.',
        'Количество взрывчатки - для внешней (твёрдой) стороны, если в таблице есть разделение сторон.',
        'Смешанные комбинации считаются консервативно: доля урона одной единицы = 1 / (штук на цель).'
    ],
    yieldsCheck: Object.fromEntries(Object.entries(YIELDS).map(([k, v]) => [k, v.check])),
    categories: CATEGORIES,
    targetGroups: TARGET_GROUPS,
    expandDefault: EXPAND_DEFAULT,
    items: {},
    catalog: [],
    explosives: [],
    targets: []
};

/* Предметы: всё, что встречается в каталоге, взрывчатке и их рецептах (рекурсивно) */
function addItem(short, ruName) {
    if (out.items[short]) {
        if (ruName) out.items[short].ru = ruName;
        return;
    }
    const id = idByShort[short];
    if (!id) throw new Error(`Unknown item ${short}`);
    const recipe = recipeOf(short);
    const res = RESOURCES[short];
    out.items[short] = {
        id: Number(id),
        en: items[id].name,
        ru: ruName || (res ? res.ru : items[id].name),
        short: res ? res.short : undefined,
        recipe: recipe
    };
    if (recipe) for (const ing of Object.keys(recipe.ingredients)) addItem(ing);
}

for (const [short, ru, cat] of CATALOG) {
    addItem(short, ru);
    out.catalog.push({ key: short, cat });
}
for (const [short, ru, plural] of EXPLOSIVES) {
    addItem(short);
    if (!out.items[short].ru || out.items[short].ru === out.items[short].en) out.items[short].ru = ru;
    out.explosives.push({ key: short, label: ru, plural: plural, craftable: out.items[short].recipe !== null });
}
for (const short of Object.keys(RESOURCES)) {
    if (idByShort[short]) addItem(short);
}

/* Цели рейда */
const explosiveIds = new Set(out.explosives.map(e => String(idByShort[e.key])));
for (const [key, en, ru, group, tier] of TARGETS) {
    let list = durability.buildingBlocks[en];
    if (!list) {
        const id = Object.keys(items).find(i => items[i].name === en);
        list = id ? durability.items[id] : null;
    }
    if (!list) throw new Error(`No durability data for ${en}`);

    const cost = {};
    for (const row of list) {
        if (row.group !== 'explosive' || !explosiveIds.has(String(row.toolId))) continue;
        if (row.which === 'soft') continue;   /* рейдят снаружи - твёрдая сторона */
        const short = shortOf(row.toolId);
        if (cost[short] === undefined || row.which === 'hard') cost[short] = row.quantity;
    }
    if (Object.keys(cost).length === 0) throw new Error(`No explosive data for ${en}`);
    out.targets.push({ key, en, ru, group, tier: tier || null, cost });
}

/* require() из панели - запасной путь, если файла данных нет в сборке: отдаём объект без записи на диск */
module.exports = out;

if (require.main === module) {
    Fs.mkdirSync(Path.dirname(OUT), { recursive: true });
    Fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
    console.log(`rust-data.json: ${Object.keys(out.items).length} items, ${out.catalog.length} in catalog, ` +
        `${out.explosives.length} explosives, ${out.targets.length} targets -> ${Path.relative(ROOT, OUT)}`);
}
