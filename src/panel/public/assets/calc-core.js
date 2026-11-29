/*
    MF CLNX - ядро калькуляторов рейда и крафта.
    Чистые функции без DOM: работает в браузере (window.RustCalc) и в Node (тесты).
    Данные: src/staticFiles/tools/data/rust-data.json
*/
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.RustCalc = factory();
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const EPS = 1e-9;

    function create(data) {
        const items = data.items;
        const defaultExpand = new Set(data.expandDefault || []);
        const targetsByKey = {};
        for (const t of data.targets) targetsByKey[t.key] = t;

        function recipe(key) {
            return items[key] && items[key].recipe ? items[key].recipe : null;
        }

        function name(key) {
            return items[key] ? items[key].ru : key;
        }

        function shortName(key) {
            return items[key] ? (items[key].short || items[key].ru) : key;
        }

        /* Глубина предмета в дереве (для порядка шагов крафта) */
        function depth(key, expand, cache) {
            if (cache[key] !== undefined) return cache[key];
            cache[key] = 0;
            const r = recipe(key);
            let d = 0;
            if (r) {
                for (const ing of Object.keys(r.ingredients)) {
                    if (recipe(ing) && expand.has(ing)) d = Math.max(d, depth(ing, expand, cache) + 1);
                }
            }
            cache[key] = d;
            return d;
        }

        /**
         * Разворачивает заказ в дерево ресурсов.
         * requests: [{ key, qty }]  - что нужно скрафтить (корневые предметы всегда крафтятся)
         * opts.expand: Set ключей, которые крафтим из сырья (иначе берём как есть)
         * opts.inventory: { key: qty } - что уже есть (тратится в первую очередь)
         * Возвращает: { demand, crafts, leaves, used, missing, leftover, steps, totalTime, workbench }
         */
        function resolve(requests, opts) {
            opts = opts || {};
            const expand = opts.expand || defaultExpand;
            const stock = Object.assign({}, opts.inventory || {});
            const demand = {};      /* сколько всего потребовалось каждого предмета */
            const crafts = {};      /* key -> { crafts, produced } */
            const used = {};        /* взято из инвентаря */
            const missing = {};     /* не хватает (сырьё/лут, которые не крафтим) */
            let guard = 0;

            function need(key, qty, isRoot) {
                if (qty <= 0) return;
                if (++guard > 100000) throw new Error('recipe loop');
                demand[key] = (demand[key] || 0) + qty;
                let rem = qty;
                if (!isRoot) {
                    const take = Math.min(stock[key] || 0, rem);
                    if (take > 0) {
                        stock[key] -= take;
                        used[key] = (used[key] || 0) + take;
                        rem -= take;
                    }
                }
                if (rem <= 0) return;
                const r = recipe(key);
                if (r && (isRoot || expand.has(key))) {
                    const n = Math.ceil(rem / r.yield - EPS);
                    const produced = n * r.yield;
                    const c = crafts[key] || (crafts[key] = { crafts: 0, produced: 0 });
                    c.crafts += n;
                    c.produced += produced;
                    stock[key] = (stock[key] || 0) + produced - rem;
                    for (const ing of Object.keys(r.ingredients)) need(ing, r.ingredients[ing] * n, false);
                }
                else {
                    missing[key] = (missing[key] || 0) + rem;
                }
            }

            for (const req of requests) need(req.key, Math.max(0, Math.floor(req.qty)), true);

            /* Сырьё/лут (то, что не крафтили): из инвентаря + недостающее */
            const leaves = {};
            for (const key of Object.keys(demand)) {
                if (crafts[key]) continue;
                const total = (used[key] || 0) + (missing[key] || 0);
                if (total > 0) leaves[key] = total;
            }

            /* Остатки от кратности крафта */
            const leftover = {};
            for (const key of Object.keys(crafts)) {
                const extra = crafts[key].produced - (demand[key] - (used[key] || 0));
                if (extra > 0) leftover[key] = extra;
            }

            const depthCache = {};
            const steps = Object.keys(crafts)
                .map((key) => {
                    const r = recipe(key);
                    return {
                        key: key,
                        crafts: crafts[key].crafts,
                        produced: crafts[key].produced,
                        time: crafts[key].crafts * r.time,
                        workbench: r.workbench,
                        depth: depth(key, expand, depthCache)
                    };
                })
                .sort((a, b) => a.depth - b.depth || b.produced - a.produced);

            let totalTime = 0;
            let workbench = 0;
            for (const s of steps) {
                totalTime += s.time;
                workbench = Math.max(workbench, s.workbench);
            }

            return { demand, crafts, leaves, used, missing, leftover, steps, totalTime, workbench };
        }

        function hasMissing(result) {
            return Object.keys(result.missing).length > 0;
        }

        /* Максимум предмета из инвентаря: { max, bottleneck: {key: нехватка для max+1}, plan } */
        function maxCraftable(key, inventory, opts) {
            opts = opts || {};
            if (!recipe(key)) return { max: 0, bottleneck: {}, plan: null, notCraftable: true };
            const run = (n) => resolve([{ key, qty: n }], { expand: opts.expand, inventory });
            const r = recipe(key);
            let lo = 0;
            let hi = r.yield;
            while (!hasMissing(run(hi))) {
                lo = hi;
                hi *= 2;
                if (hi > 1e7) break;
            }
            /* ищем максимум, кратный выходу одного крафта */
            let a = Math.floor(lo / r.yield);
            let b = Math.floor(hi / r.yield);
            while (b - a > 1) {
                const mid = Math.floor((a + b) / 2);
                if (hasMissing(run(mid * r.yield))) b = mid;
                else a = mid;
            }
            const max = a * r.yield;
            const next = run((a + 1) * r.yield);
            return { max, bottleneck: next.missing, plan: max > 0 ? run(max) : null };
        }

        /* Сера на единицу (линейная, без кратности) - для оптимизации смесей */
        const unitCostCache = {};
        function unitSulfur(key) {
            if (unitCostCache[key] !== undefined) return unitCostCache[key];
            const r = recipe(key);
            let value = null;
            if (r) {
                const n = r.yield * 1000;
                const res = resolve([{ key, qty: n }]);
                value = (res.leaves.sulfur || 0) / n;
            }
            unitCostCache[key] = value;
            return value;
        }

        /* Затраты на qty штук взрывчатки (с учётом кратности крафта) */
        function explosiveTotals(key, qty, expand) {
            const res = resolve([{ key, qty }], { expand: expand });
            return {
                qty: qty,
                sulfur: res.leaves.sulfur || 0,
                gunpowder: res.demand.gunpowder || 0,
                charcoal: res.leaves.charcoal || 0,
                metal: res.leaves['metal.fragments'] || 0,
                hqm: res.leaves['metal.refined'] || 0,
                techparts: res.leaves.techparts || 0,
                cloth: res.leaves.cloth || 0,
                fat: res.leaves['fat.animal'] || 0,
                scrap: res.leaves.scrap || 0,
                explosives: res.demand.explosives || 0,
                lgf: res.demand.lowgradefuel || 0,
                rope: res.leaves.rope || 0,
                pipes: res.demand.metalpipe || 0,
                time: res.totalTime,
                workbench: res.workbench,
                leaves: res.leaves
            };
        }

        /* Сколько штук каждой взрывчатки на список целей [{ key, count }] */
        function raidTable(list, opts) {
            opts = opts || {};
            const rows = [];
            for (const ex of data.explosives) {
                let qty = 0;
                let ok = list.length > 0;
                for (const t of list) {
                    const target = targetsByKey[t.key];
                    const per = target && target.cost[ex.key];
                    if (!per) { ok = false; break; }
                    qty += per * t.count;
                }
                if (!ok) {
                    rows.push({ key: ex.key, label: ex.label, available: false, craftable: ex.craftable });
                    continue;
                }
                const row = { key: ex.key, label: ex.label, available: true, craftable: ex.craftable, qty: qty };
                if (ex.craftable) Object.assign(row, explosiveTotals(ex.key, qty, opts.expand));
                rows.push(row);
            }
            return rows;
        }

        /* Самая дешёвая по сере комбинация для ОДНОЙ цели.
           Доля урона одной единицы = 1/q (консервативно, никогда не занижает количество). */
        const mixCache = {};
        const NOT_IN_OPTIMUM = new Set(['ammo.rocket.fire']);   /* огонь можно потушить - не рассчитываем на него */
        function cheapestMixForTarget(targetKey, allowed) {
            const cacheKey = `${targetKey}|${allowed ? Array.from(allowed).sort().join(',') : '*'}`;
            if (mixCache[cacheKey] !== undefined) return mixCache[cacheKey];
            const result = computeMix(targetKey, allowed);
            mixCache[cacheKey] = result;
            return result;
        }

        function computeMix(targetKey, allowed) {
            const target = targetsByKey[targetKey];
            if (!target) return null;
            const opts = [];
            for (const key of Object.keys(target.cost)) {
                if (allowed ? !allowed.has(key) : NOT_IN_OPTIMUM.has(key)) continue;
                const c = unitSulfur(key);
                if (c === null) continue;   /* не крафтится (MLRS, 40-мм) */
                opts.push({ key, q: target.cost[key], c });
            }
            if (opts.length === 0) return null;

            let best = null;
            const consider = (mix) => {
                let cost = 0;
                for (const k of Object.keys(mix)) cost += mix[k] * opts.find(o => o.key === k).c;
                if (best === null || cost < best.cost - EPS ||
                    (Math.abs(cost - best.cost) < EPS && Object.keys(mix).length < Object.keys(best.mix).length)) {
                    best = { mix: Object.assign({}, mix), cost };
                }
            };
            const fill = (base, frac, f) => {
                const rem = 1 - frac;
                const mix = Object.assign({}, base);
                if (rem > EPS) mix[f.key] = (mix[f.key] || 0) + Math.ceil(rem * f.q - EPS);
                for (const k of Object.keys(mix)) if (!mix[k]) delete mix[k];
                consider(mix);
            };

            for (const f of opts) fill({}, 0, f);
            const big = opts.filter(o => o.q <= 120);
            for (const a of big) {
                for (let na = 1; na < a.q; na++) {
                    for (const f of opts) if (f !== a) fill({ [a.key]: na }, na / a.q, f);
                    for (const b of big) {
                        if (b.key <= a.key) continue;
                        for (let nb = 1; nb < b.q; nb++) {
                            const frac = na / a.q + nb / b.q;
                            if (frac >= 1 - EPS) { consider({ [a.key]: na, [b.key]: nb }); break; }
                            for (const f of opts) if (f !== a && f !== b) fill({ [a.key]: na, [b.key]: nb }, frac, f);
                        }
                    }
                }
            }
            return best;
        }

        /* Оптимум по сере на весь список целей: { mix: {key: qty}, totals, perTarget } */
        function cheapestMix(list, opts) {
            opts = opts || {};
            const mix = {};
            const perTarget = [];
            for (const t of list) {
                const best = cheapestMixForTarget(t.key, opts.allowed);
                if (best === null) return null;
                perTarget.push({ key: t.key, count: t.count, mix: best.mix });
                for (const k of Object.keys(best.mix)) mix[k] = (mix[k] || 0) + best.mix[k] * t.count;
            }
            const requests = Object.keys(mix).map(k => ({ key: k, qty: mix[k] }));
            const res = resolve(requests, { expand: opts.expand });
            return {
                mix,
                perTarget,
                sulfur: res.leaves.sulfur || 0,
                gunpowder: res.demand.gunpowder || 0,
                metal: res.leaves['metal.fragments'] || 0,
                techparts: res.leaves.techparts || 0,
                charcoal: res.leaves.charcoal || 0,
                time: res.totalTime,
                leaves: res.leaves
            };
        }

        /* Сколько целей пробьём тем, что есть. Для каждой цели - лучший вариант по одному типу взрывчатки. */
        function raidCapacity(inventory, targetKeys, opts) {
            opts = opts || {};
            const units = {};
            for (const ex of data.explosives) {
                const have = inventory[ex.key] || 0;
                const inv = Object.assign({}, inventory);
                delete inv[ex.key];
                const craftable = ex.craftable ? maxCraftable(ex.key, inv, opts).max : 0;
                units[ex.key] = { have, craftable, total: have + craftable };
            }
            const result = [];
            for (const key of targetKeys) {
                const target = targetsByKey[key];
                if (!target) continue;
                let best = { count: 0, via: null };
                const options = [];
                for (const ex of data.explosives) {
                    const per = target.cost[ex.key];
                    if (!per || units[ex.key].total <= 0) continue;
                    const count = Math.floor(units[ex.key].total / per);
                    options.push({ key: ex.key, count, per });
                    if (count > best.count) best = { count, via: ex.key };
                }
                result.push({ key, best, options });
            }
            return { units, targets: result };
        }

        return {
            data, name, shortName, recipe, resolve, maxCraftable, unitSulfur, explosiveTotals,
            raidTable, cheapestMixForTarget, cheapestMix, raidCapacity, targetsByKey
        };
    }

    /* ---------- форматирование ---------- */

    function fmt(n) {
        if (n === null || n === undefined || Number.isNaN(n)) return '—';
        return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    }

    function fmtTime(sec) {
        sec = Math.round(sec);
        if (sec < 60) return `${sec} с`;
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        if (h > 0) return `${h} ч ${m} мин`;
        return s ? `${m} мин ${s} с` : `${m} мин`;
    }

    /* Ввод количества: "5000", "5к", "5k", "1.5к", "2 500" */
    function parseQty(text) {
        if (typeof text === 'number') return Math.max(0, Math.floor(text));
        const s = `${text || ''}`.trim().toLowerCase().replace(/\s+/g, '').replace(',', '.');
        const m = s.match(/^(\d+(?:\.\d+)?)(к|k|тыс)?$/);
        if (!m) return 0;
        const v = parseFloat(m[1]) * (m[2] ? 1000 : 1);
        return Math.max(0, Math.floor(v + EPS));
    }

    function plural(n, one, few, many) {
        const n10 = n % 10;
        const n100 = n % 100;
        if (n10 === 1 && n100 !== 11) return one;
        if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
        return many;
    }

    return { create, fmt, fmtTime, parseQty, plural };
}));
