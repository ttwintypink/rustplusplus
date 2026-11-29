/* MF CLNX - калькулятор крафта: «Хочу сделать» и «Что у меня есть» */
(function () {
    'use strict';
    const { svg, esc, itemIcon, toast, copyText, store, stepper, fetchJson } = window.MF;
    const { fmt, fmtTime, parseQty } = window.RustCalc;

    let data = null;
    let calc = null;
    let mode = 'want';
    let orders = [];                 /* [{ key, qty }] */
    let expand = new Set();
    let inventory = {};
    let planKey = 'explosive.timed';
    let planQty = 0;                 /* 0 = максимум */

    const EXPANDABLE = ['gunpowder', 'explosives', 'lowgradefuel', 'grenade.beancan', 'stash.small', 'metalpipe',
        'gears', 'metalspring', 'sewingkit', 'roadsigns', 'metalblade'];

    const INVENTORY_KEYS = ['sulfur', 'charcoal', 'gunpowder', 'metal.fragments', 'metal.refined', 'cloth',
        'fat.animal', 'lowgradefuel', 'explosives', 'techparts', 'scrap', 'rope', 'metalpipe', 'stash.small',
        'grenade.beancan', 'explosive.timed', 'ammo.rocket.basic', 'explosive.satchel', 'ammo.rifle.explosive'];

    const MAX_ITEMS = ['explosive.timed', 'ammo.rocket.basic', 'explosive.satchel', 'ammo.rifle.explosive',
        'grenade.beancan', 'ammo.rocket.hv', 'grenade.f1', 'explosives', 'gunpowder', 'lowgradefuel'];

    const CAP_TARGETS = ['stone.wall', 'metal.wall', 'hqm.wall', 'door.metal', 'door.garage', 'door.armored',
        'window.armored', 'turret.auto', 'tc'];

    /* ---------- состояние ---------- */
    function saveState() {
        const url = new URL(location.href);
        url.search = '';
        url.searchParams.set('mode', mode);
        if (mode === 'want') {
            url.searchParams.set('o', orders.filter(o => o.qty > 0).map(o => `${o.key}:${o.qty}`).join(','));
            url.searchParams.set('x', Array.from(expand).join(','));
        }
        else {
            const inv = Object.keys(inventory).filter(k => inventory[k] > 0).map(k => `${k}:${inventory[k]}`).join(',');
            if (inv) url.searchParams.set('i', inv);
            url.searchParams.set('p', `${planKey}:${planQty}`);
        }
        history.replaceState(null, '', url.pathname + url.search);
        store.set('craft', { mode, orders, expand: Array.from(expand), inventory, planKey, planQty });
    }

    function parsePairs(text, valid) {
        const out = [];
        for (const part of `${text || ''}`.split(',')) {
            const [key, qty] = part.split(':');
            const n = Math.min(10000000, Math.max(0, parseInt(qty, 10) || 0));
            if (key && valid(key)) out.push({ key, qty: n });
        }
        return out;
    }

    function loadState() {
        const params = new URLSearchParams(location.search);
        const saved = store.get('craft', null);
        const isItem = (k) => Boolean(data.items[k]);
        const isCraftable = (k) => Boolean(data.items[k] && data.items[k].recipe);

        mode = params.get('mode') === 'have' ? 'have' : (params.get('mode') === 'want' ? 'want' : (saved && saved.mode) || 'want');
        if (params.has('o')) orders = parsePairs(params.get('o'), isCraftable);
        else if (saved && Array.isArray(saved.orders)) orders = saved.orders.filter(o => isCraftable(o.key));
        if (orders.length === 0) orders = [{ key: 'explosive.timed', qty: 1 }];

        const x = params.has('x') ? params.get('x').split(',') : (saved && saved.expand) || data.expandDefault;
        expand = new Set(x.filter(k => EXPANDABLE.includes(k)));

        inventory = {};
        if (params.has('i')) for (const p of parsePairs(params.get('i'), isItem)) inventory[p.key] = p.qty;
        else if (saved && saved.inventory) for (const k of Object.keys(saved.inventory)) if (isItem(k)) inventory[k] = Number(saved.inventory[k]) || 0;

        const p = params.has('p') ? params.get('p').split(':') : [saved && saved.planKey, saved && saved.planQty];
        if (p[0] && isCraftable(p[0])) planKey = p[0];
        planQty = Math.max(0, parseInt(p[1], 10) || 0);
    }

    /* ---------- общий вывод ресурсов ---------- */
    const RES_ORDER = ['sulfur', 'charcoal', 'gunpowder', 'metal.fragments', 'metal.refined', 'cloth', 'fat.animal',
        'lowgradefuel', 'explosives', 'techparts', 'scrap', 'wood', 'stones', 'leather', 'rope', 'metalpipe'];

    function sortRes(keys) {
        return keys.sort((a, b) => {
            const ia = RES_ORDER.indexOf(a);
            const ib = RES_ORDER.indexOf(b);
            return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || calc.name(a).localeCompare(calc.name(b));
        });
    }

    function resCell(key, value, lack) {
        return `<div class="res${lack ? ' lack' : ''}">${itemIcon(key)}<div style="min-width:0">` +
            `<div class="v">${lack ? '−' : ''}${fmt(value)}</div><div class="n">${esc(calc.name(key))}</div></div></div>`;
    }

    const WB = ['без верстака', 'верстак 1', 'верстак 2', 'верстак 3'];

    function stepsHtml(res) {
        if (res.steps.length === 0) return '<div class="empty small">Крафт не нужен.</div>';
        return res.steps.map(s => {
            const r = calc.recipe(s.key);
            const extra = res.leftover[s.key] ? ` · остаток ${fmt(res.leftover[s.key])}` : '';
            const ings = Object.keys(r.ingredients).map(k => `${fmt(r.ingredients[k] * s.crafts)} ${calc.shortName(k)}`).join(', ');
            return `<div class="step">${itemIcon(s.key)}<div class="grow"><div><b>Сделай ${fmt(s.produced)} × ${esc(calc.name(s.key))}</b></div>` +
                `<div class="sub">${fmt(s.crafts)} ${s.crafts === 1 ? 'крафт' : 'крафтов'} · ${WB[s.workbench]} · ≈ ${fmtTime(s.time)}${extra}</div>` +
                `<div class="sub">Расход: ${esc(ings)}</div></div></div>`;
        }).join('');
    }

    /* ---------- режим «Хочу сделать» ---------- */
    function itemOptions(selected) {
        const byCat = {};
        for (const c of data.catalog) (byCat[c.cat] = byCat[c.cat] || []).push(c.key);
        return Object.keys(data.categories).map(cat => byCat[cat] ? `<optgroup label="${esc(data.categories[cat])}">` +
            byCat[cat].map(k => `<option value="${esc(k)}"${k === selected ? ' selected' : ''}>${esc(calc.name(k))}</option>`).join('') +
            '</optgroup>' : '').join('');
    }

    function renderOrders() {
        const box = document.getElementById('orders');
        box.innerHTML = orders.map((o, i) =>
            `<div class="order-row" data-i="${i}">` +
            `<select class="select" data-order-item aria-label="Предмет">${itemOptions(o.key)}</select>` +
            stepper(o.qty, 'data-order-qty aria-label="Количество"') +
            `<div class="row" style="gap:4px"><span class="quick"><button type="button" data-mul="10">×10</button><button type="button" data-mul="100">×100</button></span>` +
            (orders.length > 1 ? `<button class="btn ghost sm danger" type="button" data-del aria-label="Убрать строку">${svg('trash')}</button>` : '') +
            '</div></div>').join('');
    }

    function renderExpand() {
        document.getElementById('expand').innerHTML = EXPANDABLE.map(k =>
            `<label class="check"><input type="checkbox" value="${esc(k)}"${expand.has(k) ? ' checked' : ''}>${esc(calc.name(k))}</label>`).join('');
    }

    function treeHtml(key, qty, depth, seen) {
        const r = calc.recipe(key);
        const isRoot = depth === 0;
        const craftIt = r && (isRoot || expand.has(key));
        let html = `<li><span class="q">${fmt(qty)}</span>${esc(calc.name(key))}`;
        if (craftIt && depth < 6 && !seen.has(key)) {
            const n = Math.ceil(qty / r.yield - 1e-9);
            const next = new Set(seen);
            next.add(key);
            if (r.yield > 1) html += ` <span class="muted small">(${n} × по ${r.yield})</span>`;
            html += '<ul>' + Object.keys(r.ingredients).map(k => treeHtml(k, r.ingredients[k] * n, depth + 1, next)).join('') + '</ul>';
        }
        return html + '</li>';
    }

    function renderWant() {
        const requests = orders.filter(o => o.qty > 0);
        const resBox = document.getElementById('want-res');
        const stepsBox = document.getElementById('want-steps');
        const treeBox = document.getElementById('want-tree');
        if (requests.length === 0) {
            resBox.innerHTML = '<div class="empty" style="grid-column:1/-1">Укажите количество.</div>';
            stepsBox.innerHTML = '';
            treeBox.innerHTML = '';
            document.getElementById('want-meta').textContent = '';
            document.getElementById('want-time').textContent = '';
            return;
        }
        const res = calc.resolve(requests, { expand });
        resBox.innerHTML = sortRes(Object.keys(res.leaves)).map(k => resCell(k, res.leaves[k])).join('');
        document.getElementById('want-meta').textContent = res.workbench ? `нужен ${WB[res.workbench]}` : 'без верстака';
        document.getElementById('want-time').textContent = `≈ ${fmtTime(res.totalTime)}`;
        stepsBox.innerHTML = stepsHtml(res);
        treeBox.innerHTML = '<ul>' + requests.map(o => treeHtml(o.key, o.qty, 0, new Set())).join('') + '</ul>';
    }

    /* ---------- режим «Что у меня есть» ---------- */
    function renderInventory() {
        document.getElementById('inventory').innerHTML = INVENTORY_KEYS.map(k =>
            `<div class="inv${inventory[k] ? ' has' : ''}" data-key="${esc(k)}">${itemIcon(k)}` +
            `<div class="name">${esc(calc.name(k))}</div><div class="ctl">` +
            stepper(inventory[k] || 0, `data-inv="${esc(k)}" aria-label="${esc(calc.name(k))}"`) +
            '<span class="quick"><button type="button" data-add="100">+100</button><button type="button" data-add="1000">+1к</button>' +
            '<button type="button" data-mul="10">×10</button><button type="button" data-mul="100">×100</button></span></div></div>').join('');
    }

    function lackText(missing) {
        const keys = Object.keys(missing);
        if (keys.length === 0) return '';
        return keys.map(k => `${calc.name(k)} (ещё ${fmt(missing[k])})`).join(', ');
    }

    function renderHave() {
        /* максимум по каждому предмету */
        const rows = MAX_ITEMS.map(key => ({ key, m: calc.maxCraftable(key, inventory, { expand: new Set(data.expandDefault) }) }));
        document.getElementById('max-table').innerHTML =
            '<thead><tr><th>Предмет</th><th class="num">Можно</th><th>Узкое место</th></tr></thead><tbody>' +
            rows.map(({ key, m }) =>
                `<tr${key === planKey ? ' class="best"' : ''} data-plan="${esc(key)}" style="cursor:pointer">` +
                `<td><div class="item-cell">${itemIcon(key)}${esc(calc.name(key))}</div></td>` +
                `<td class="num"><b>${fmt(m.max)}</b></td>` +
                `<td style="white-space:normal;min-width:130px" class="small ${m.max ? 'muted' : ''}">${esc(lackText(m.bottleneck)) || '—'}</td></tr>`
            ).join('') + '</tbody>';

        /* план */
        const select = document.getElementById('plan-item');
        select.innerHTML = itemOptions(planKey);
        const m = calc.maxCraftable(planKey, inventory, { expand: new Set(data.expandDefault) });
        const qty = planQty > 0 ? planQty : m.max;
        document.getElementById('plan-qty-box').innerHTML = stepper(qty, 'id="plan-qty" aria-label="Сколько сделать"') +
            ` <button class="btn ghost sm" type="button" id="plan-max">макс. ${fmt(m.max)}</button>`;
        const stepsBox = document.getElementById('plan-steps');
        const lackBox = document.getElementById('plan-lack');
        if (qty <= 0) {
            stepsBox.innerHTML = `<div class="empty">${svg('box')}<b>Из этого склада не получится ни одного</b>` +
                (lackText(m.bottleneck) ? `Не хватает: ${esc(lackText(m.bottleneck))}` : '') + '</div>';
            lackBox.innerHTML = '';
        }
        else {
            const res = calc.resolve([{ key: planKey, qty }], { inventory, expand: new Set(data.expandDefault) });
            stepsBox.innerHTML = stepsHtml(res) +
                `<p class="muted small" style="margin-top:4px">Всего ≈ ${fmtTime(res.totalTime)}, ${res.workbench ? WB[res.workbench] : 'без верстака'}.</p>`;
            const lack = Object.keys(res.missing);
            lackBox.innerHTML = lack.length ? '<h3 style="margin-bottom:8px;color:#f08a7f">Не хватает</h3><div class="res-grid">' +
                sortRes(lack).map(k => resCell(k, res.missing[k], true)).join('') + '</div>' : '';
        }

        /* связка с рейдом */
        const cap = calc.raidCapacity(inventory, CAP_TARGETS, { expand: new Set(data.expandDefault) });
        const labels = {};
        for (const e of data.explosives) labels[e.key] = e.label;
        document.getElementById('cap-table').innerHTML =
            '<thead><tr><th>Цель</th><th class="num">Пробьём</th><th>Чем</th></tr></thead><tbody>' +
            cap.targets.map(t => `<tr><td>${esc(calc.targetsByKey[t.key].ru)}</td>` +
                `<td class="num"><b>${fmt(t.best.count)}</b></td>` +
                `<td class="small muted">${t.best.via ? `${esc(labels[t.best.via])} (по ${t.options.find(o => o.key === t.best.via).per} шт.)` : 'не хватает'}</td></tr>`).join('') +
            '</tbody>';
    }

    /* ---------- переключение режимов ---------- */
    function renderMode() {
        for (const b of document.querySelectorAll('#mode [data-mode]')) {
            b.classList.toggle('active', b.dataset.mode === mode);
            b.setAttribute('aria-selected', b.dataset.mode === mode);
        }
        document.getElementById('want').classList.toggle('hidden', mode !== 'want');
        document.getElementById('have').classList.toggle('hidden', mode !== 'have');
        if (mode === 'want') {
            renderOrders();
            renderExpand();
            renderWant();
        }
        else {
            renderInventory();
            renderHave();
        }
        saveState();
    }

    function stepValue(current, dir) {
        const v = Number(current) || 0;
        return Math.max(0, v + dir);
    }

    /* ---------- события ---------- */
    function bind() {
        document.getElementById('mode').addEventListener('click', (e) => {
            const b = e.target.closest('[data-mode]');
            if (!b || b.dataset.mode === mode) return;
            mode = b.dataset.mode;
            renderMode();
        });

        /* заказы */
        const ordersBox = document.getElementById('orders');
        ordersBox.addEventListener('change', (e) => {
            const sel = e.target.closest('[data-order-item]');
            if (!sel) return;
            orders[Number(sel.closest('.order-row').dataset.i)].key = sel.value;
            renderWant();
            saveState();
        });
        ordersBox.addEventListener('input', (e) => {
            const input = e.target.closest('[data-order-qty]');
            if (!input) return;
            orders[Number(input.closest('.order-row').dataset.i)].qty = Math.min(1000000, parseQty(input.value));
            renderWant();
            saveState();
        });
        ordersBox.addEventListener('click', (e) => {
            const row = e.target.closest('.order-row');
            if (!row) return;
            const o = orders[Number(row.dataset.i)];
            const step = e.target.closest('[data-step]');
            const mul = e.target.closest('[data-mul]');
            if (step) o.qty = stepValue(o.qty, Number(step.dataset.step));
            else if (mul) o.qty = Math.min(1000000, Math.max(1, o.qty) * Number(mul.dataset.mul));
            else if (e.target.closest('[data-del]')) orders.splice(Number(row.dataset.i), 1);
            else return;
            renderOrders();
            renderWant();
            saveState();
        });
        ordersBox.addEventListener('focusin', (e) => { if (e.target.matches('[data-order-qty]')) e.target.select(); });

        const addBtn = document.getElementById('add-row');
        addBtn.innerHTML = `${svg('plus')}Добавить`;
        addBtn.addEventListener('click', () => {
            if (orders.length >= 12) { toast('Не больше 12 строк', 'bad'); return; }
            orders.push({ key: 'ammo.rocket.basic', qty: 1 });
            renderOrders();
            renderWant();
            saveState();
        });

        document.getElementById('expand').addEventListener('change', (e) => {
            if (e.target.type !== 'checkbox') return;
            if (e.target.checked) expand.add(e.target.value);
            else expand.delete(e.target.value);
            renderWant();
            saveState();
        });

        /* склад */
        const invBox = document.getElementById('inventory');
        const setInv = (key, value, rerenderInput) => {
            inventory[key] = Math.min(10000000, Math.max(0, Math.floor(value) || 0));
            if (!inventory[key]) delete inventory[key];
            const card = invBox.querySelector(`.inv[data-key="${CSS.escape(key)}"]`);
            if (card) {
                card.classList.toggle('has', Boolean(inventory[key]));
                if (rerenderInput) card.querySelector('input').value = inventory[key] || 0;
            }
            renderHave();
            saveState();
        };
        invBox.addEventListener('input', (e) => {
            const input = e.target.closest('[data-inv]');
            if (input) setInv(input.dataset.inv, parseQty(input.value), false);
        });
        invBox.addEventListener('click', (e) => {
            const card = e.target.closest('.inv');
            if (!card) return;
            const key = card.dataset.key;
            const cur = inventory[key] || 0;
            const step = e.target.closest('[data-step]');
            const add = e.target.closest('[data-add]');
            const mul = e.target.closest('[data-mul]');
            if (step) setInv(key, stepValue(cur, Number(step.dataset.step)), true);
            else if (add) setInv(key, cur + Number(add.dataset.add), true);
            else if (mul) setInv(key, Math.max(1, cur) * Number(mul.dataset.mul), true);
        });
        invBox.addEventListener('focusin', (e) => { if (e.target.matches('[data-inv]')) e.target.select(); });
        document.getElementById('inv-clear').addEventListener('click', () => {
            inventory = {};
            renderInventory();
            renderHave();
            saveState();
        });

        /* план */
        document.getElementById('plan-item').addEventListener('change', (e) => {
            planKey = e.target.value;
            planQty = 0;
            renderHave();
            saveState();
        });
        document.getElementById('max-table').addEventListener('click', (e) => {
            const row = e.target.closest('[data-plan]');
            if (!row) return;
            planKey = row.dataset.plan;
            planQty = 0;
            renderHave();
            saveState();
        });
        const qtyBox = document.getElementById('plan-qty-box');
        qtyBox.addEventListener('click', (e) => {
            const step = e.target.closest('[data-step]');
            if (step) {
                const input = document.getElementById('plan-qty');
                planQty = Math.max(1, stepValue(input.value, Number(step.dataset.step)));
            }
            else if (e.target.closest('#plan-max')) planQty = 0;
            else return;
            renderHave();
            saveState();
        });
        qtyBox.addEventListener('change', (e) => {
            if (e.target.id !== 'plan-qty') return;
            planQty = Math.min(1000000, parseQty(e.target.value));
            renderHave();
            saveState();
        });

        const shareBtn = document.getElementById('share-btn');
        shareBtn.innerHTML = `${svg('link')}Ссылка`;
        shareBtn.addEventListener('click', async () => {
            toast(await copyText(location.href) ? 'Ссылка скопирована — отправьте соклану' : 'Не удалось скопировать', 'ok');
        });
    }

    /* ---------- старт ---------- */
    (async () => {
        try {
            data = await fetchJson('/data/rust-data.json');
        }
        catch (e) {
            if (`${e.message}` === 'unauthorized') return;
            document.getElementById('load-state').innerHTML = `${svg('alert')}<b>Не удалось загрузить данные</b>Обновите страницу.`;
            return;
        }
        calc = window.RustCalc.create(data);
        loadState();
        document.getElementById('load-state').classList.add('hidden');
        bind();
        renderMode();
    })();
}());
