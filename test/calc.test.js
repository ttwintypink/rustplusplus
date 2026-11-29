/* Юнит-тесты формул калькуляторов: node --test test/ */
const test = require('node:test');
const assert = require('node:assert');
const Path = require('path');

const RustCalc = require('../src/panel/public/assets/calc-core.js');
const data = require('../src/staticFiles/tools/data/rust-data.json');
const calc = RustCalc.create(data);

/* ---------- крафт ---------- */

test('C4 = 2200 серы, 1000 пороха, 20 взрывчатки', () => {
    const t = calc.explosiveTotals('explosive.timed', 1);
    assert.strictEqual(t.sulfur, 2200);
    assert.strictEqual(t.gunpowder, 1000);
    assert.strictEqual(t.explosives, 20);
    assert.strictEqual(t.techparts, 2);
    assert.strictEqual(t.charcoal, 3000);
});

test('Ракета = 1400 серы; сэтчел = 480; бобовка = 120', () => {
    assert.strictEqual(calc.explosiveTotals('ammo.rocket.basic', 1).sulfur, 1400);
    assert.strictEqual(calc.explosiveTotals('explosive.satchel', 1).sulfur, 480);
    assert.strictEqual(calc.explosiveTotals('grenade.beancan', 1).sulfur, 120);
});

test('Кратность крафта: 1 разрывной патрон крафтится парой (50 серы), 2 шт = 50 серы', () => {
    const one = calc.resolve([{ key: 'ammo.rifle.explosive', qty: 1 }]);
    assert.strictEqual(one.crafts['ammo.rifle.explosive'].crafts, 1);
    assert.strictEqual(one.leaves.sulfur, 50);
    assert.strictEqual(one.leftover['ammo.rifle.explosive'], 1);
    assert.strictEqual(calc.resolve([{ key: 'ammo.rifle.explosive', qty: 2 }]).leaves.sulfur, 50);
});

test('Порох крафтится по 10: 15 пороха = 2 крафта, 5 в остатке', () => {
    const r = calc.resolve([{ key: 'gunpowder', qty: 15 }]);
    assert.strictEqual(r.crafts.gunpowder.crafts, 2);
    assert.strictEqual(r.leftover.gunpowder, 5);
    assert.strictEqual(r.leaves.sulfur, 40);
    assert.strictEqual(r.leaves.charcoal, 60);
});

test('Порядок шагов: порох -> взрывчатка -> C4, верстак 3', () => {
    const r = calc.resolve([{ key: 'explosive.timed', qty: 2 }]);
    const order = r.steps.map(s => s.key);
    assert.ok(order.indexOf('gunpowder') < order.indexOf('explosives'));
    assert.ok(order.indexOf('explosives') < order.indexOf('explosive.timed'));
    assert.strictEqual(r.workbench, 3);
});

test('Инвентарь: готовая взрывчатка тратится до крафта новой', () => {
    const r = calc.resolve([{ key: 'explosive.timed', qty: 1 }], { inventory: { explosives: 20, cloth: 5, techparts: 2 } });
    assert.deepStrictEqual(r.missing, {});
    assert.strictEqual(r.crafts.explosives, undefined);
});

test('Максимум C4 из ресурсов и узкое место', () => {
    const inv = { sulfur: 10000, charcoal: 100000, 'metal.fragments': 10000, 'fat.animal': 1000, cloth: 1000, techparts: 3 };
    const m = calc.maxCraftable('explosive.timed', inv);
    assert.strictEqual(m.max, 1);                 /* тех. мусора хватает только на 1 C4 */
    assert.ok(m.bottleneck.techparts > 0);
    const m2 = calc.maxCraftable('explosive.timed', Object.assign({}, inv, { techparts: 100 }));
    assert.strictEqual(m2.max, 4);                /* 10000 серы / 2200 */
    assert.ok(m2.bottleneck.sulfur > 0);
});

/* ---------- рейд ---------- */

test('Таблица рейда: 2 бронедвери + 1 МВК-стена', () => {
    const rows = calc.raidTable([{ key: 'door.armored', count: 2 }, { key: 'hqm.wall', count: 1 }]);
    const c4 = rows.find(r => r.key === 'explosive.timed');
    const door = data.targets.find(t => t.key === 'door.armored').cost['explosive.timed'];
    const wall = data.targets.find(t => t.key === 'hqm.wall').cost['explosive.timed'];
    assert.strictEqual(c4.qty, door * 2 + wall);
    assert.strictEqual(c4.sulfur, c4.qty * 2200);
});

test('Дешевле всего по сере не дороже любого одиночного варианта', () => {
    for (const key of ['stone.wall', 'metal.wall', 'hqm.wall', 'door.armored', 'door.garage', 'door.metal']) {
        const best = calc.cheapestMixForTarget(key);
        const target = data.targets.find(t => t.key === key);
        for (const ex of Object.keys(target.cost)) {
            const unit = calc.unitSulfur(ex);
            if (unit === null) continue;
            assert.ok(best.cost <= target.cost[ex] * unit + 1e-6, `${key}: ${ex}`);
        }
        /* комбинация действительно разрушает цель */
        let frac = 0;
        for (const k of Object.keys(best.mix)) frac += best.mix[k] / target.cost[k];
        assert.ok(frac >= 1 - 1e-9, key);
    }
});

test('Каменная стена: оптимум 4400 серы или дешевле (2 C4 = 4400)', () => {
    const best = calc.cheapestMix([{ key: 'stone.wall', count: 1 }]);
    assert.ok(best.sulfur <= 4400);
    assert.ok(best.sulfur > 0);
});

test('Сколько пробьём: 4 C4 на складе -> 2 каменные стены', () => {
    const cap = calc.raidCapacity({ 'explosive.timed': 4 }, ['stone.wall']);
    assert.strictEqual(cap.targets[0].best.count, 2);
    assert.strictEqual(cap.targets[0].best.via, 'explosive.timed');
});

/* ---------- утилиты ---------- */

test('parseQty понимает 5к, 1.5k, пробелы', () => {
    assert.strictEqual(RustCalc.parseQty('5к'), 5000);
    assert.strictEqual(RustCalc.parseQty('1.5k'), 1500);
    assert.strictEqual(RustCalc.parseQty('2 500'), 2500);
    assert.strictEqual(RustCalc.parseQty('abc'), 0);
});

test('Данные: версия, дата и все цели имеют хотя бы C4 или ракету', () => {
    assert.ok(data.version && data.updated);
    for (const t of data.targets) {
        assert.ok(t.cost['explosive.timed'] || t.cost['ammo.rocket.basic'], t.key);
    }
    assert.ok(Path.basename(require.resolve('../src/staticFiles/tools/data/rust-data.json')) === 'rust-data.json');
});
