/* MF CLNX - калькулятор рейда */
(function () {
    'use strict';
    const { svg, esc, itemIcon, TARGET_ICON, toast, copyText, store, stepper, fetchJson } = window.MF;
    const { fmt, fmtTime, plural } = window.RustCalc;

    let data = null;
    let calc = null;
    const picked = new Map();          /* targetKey -> count */
    let group = 'building';
    let tier = 'all';
    let query = '';

    const TIER_LABEL = { all: 'Все', twig: 'Солома', wood: 'Дерево', stone: 'Камень', metal: 'Металл', hqm: 'МВК' };

    /* ---------- состояние в URL и localStorage ---------- */
    function serialize() {
        return Array.from(picked.entries()).map(([k, v]) => `${k}:${v}`).join(',');
    }

    function deserialize(text) {
        picked.clear();
        for (const part of `${text || ''}`.split(',')) {
            const [key, count] = part.split(':');
            const n = Math.min(999, Math.max(0, parseInt(count, 10) || 0));
            if (key && n > 0 && calc.targetsByKey[key]) picked.set(key, n);
        }
    }

    function saveState() {
        const t = serialize();
        const url = new URL(location.href);
        if (t) url.searchParams.set('t', t);
        else url.searchParams.delete('t');
        history.replaceState(null, '', url.pathname + (url.search ? url.search : ''));
        store.set('raid', t);
    }

    /* ---------- цели ---------- */
    function renderGroups() {
        const groups = data.targetGroups;
        document.getElementById('groups').innerHTML = Object.keys(groups).map(g =>
            `<button class="chip${g === group && !query ? ' active' : ''}" type="button" data-g="${g}">${esc(groups[g])}</button>`).join('');
        document.getElementById('tiers').innerHTML = group === 'building' && !query ?
            Object.keys(TIER_LABEL).map(t =>
                `<button class="chip${t === tier ? ' active' : ''}" type="button" data-tier="${t}">${TIER_LABEL[t]}</button>`).join('') : '';
    }

    function matches(t) {
        if (query) {
            const q = query.toLowerCase().replace(/ё/g, 'е');
            const hay = `${t.ru} ${t.en}`.toLowerCase().replace(/ё/g, 'е');
            const alias = q.replace('бронедвер', 'бронированная двер').replace('мвк', 'мвк').replace('мвк-', 'мвк');
            return q.split(/\s+/).every(w => hay.includes(w)) || hay.includes(alias);
        }
        if (t.group !== group) return false;
        if (group === 'building' && tier !== 'all' && t.tier !== tier) return false;
        return true;
    }

    function renderTargets() {
        const list = data.targets.filter(matches);
        const box = document.getElementById('targets');
        if (list.length === 0) {
            box.innerHTML = `<div class="empty">${svg('target')}<b>Ничего не найдено</b>Попробуйте другое слово.</div>`;
            return;
        }
        box.innerHTML = list.map(t => {
            const n = picked.get(t.key) || 0;
            const c4 = t.cost['explosive.timed'];
            const rockets = t.cost['ammo.rocket.basic'];
            const hint = [c4 ? `${c4} C4` : '', rockets ? `${rockets} ${plural(rockets, 'ракета', 'ракеты', 'ракет')}` : '']
                .filter(Boolean).join(' · ');
            return `<div class="list-item target-row${n ? ' picked' : ''}" data-key="${esc(t.key)}">` +
                `<span class="icon">${svg(TARGET_ICON[t.group] || 'target')}</span>` +
                `<div class="grow"><div class="title">${esc(t.ru)}</div><div class="sub">${esc(hint)}</div></div>` +
                stepper(n, `aria-label="Количество: ${esc(t.ru)}" data-count="${esc(t.key)}"`) + '</div>';
        }).join('');
    }

    function renderSelected() {
        const box = document.getElementById('selected');
        box.innerHTML = Array.from(picked.entries()).map(([k, n]) =>
            `<span class="sel-chip"><b>${n}×</b>${esc(calc.targetsByKey[k].ru)}` +
            `<button type="button" data-remove="${esc(k)}" aria-label="Убрать">×</button></span>`).join('');
    }

    function setCount(key, n) {
        n = Math.min(999, Math.max(0, Math.floor(n) || 0));
        if (n > 0) picked.set(key, n);
        else picked.delete(key);
        saveState();
        renderSelected();
        const row = document.querySelector(`.target-row[data-key="${CSS.escape(key)}"]`);
        if (row) {
            row.classList.toggle('picked', n > 0);
            const input = row.querySelector('input');
            if (input && document.activeElement !== input) input.value = n;
        }
        renderResults();
    }

    /* ---------- результат ---------- */
    function label(key) {
        const ex = data.explosives.find(e => e.key === key);
        return ex ? ex.label : calc.name(key);
    }

    function list() {
        return Array.from(picked.entries()).map(([key, count]) => ({ key, count }));
    }

    function resCell(key, value) {
        return `<div class="res">${itemIcon(key)}<div><div class="v">${fmt(value)}</div><div class="n">${esc(calc.shortName(key))}</div></div></div>`;
    }

    function renderResults() {
        const targets = list();
        const best = document.getElementById('best');
        const table = document.getElementById('table');
        if (targets.length === 0) {
            best.innerHTML = `<div class="empty">${svg('target')}<b>Выберите цели слева</b>Например, «Бронированная дверь» и «МВК: стена».</div>`;
            table.innerHTML = '';
            document.getElementById('notes').textContent = '';
            return;
        }

        const rows = calc.raidTable(targets);
        const craftable = rows.filter(r => r.available && r.craftable);
        const minSulfur = craftable.length ? Math.min(...craftable.map(r => r.sulfur)) : null;

        table.innerHTML =
            '<thead><tr><th>Взрывчатка</th><th class="num">Штук</th><th class="num">Сера</th>' +
            '<th class="num">Порох</th><th class="num">Фраги</th><th class="num">Тех.&nbsp;мусор</th>' +
            '<th class="num hide-sm">Крафт</th></tr></thead><tbody>' +
            rows.map(r => {
                if (!r.available) {
                    return `<tr class="off"><td><div class="item-cell">${itemIcon(r.key)}${esc(r.label)}</div></td>` +
                        '<td class="muted" colspan="6">не берёт эти цели</td></tr>';
                }
                if (!r.craftable) {
                    return `<tr><td><div class="item-cell">${itemIcon(r.key)}${esc(r.label)}</div></td>` +
                        `<td class="num">${fmt(r.qty)}</td><td class="muted" colspan="5">только лут, не крафтится</td></tr>`;
                }
                const isBest = r.sulfur === minSulfur;
                return `<tr${isBest ? ' class="best"' : ''}><td><div class="item-cell">${itemIcon(r.key)}${esc(r.label)}` +
                    `${isBest ? ' <span class="badge accent">дешевле</span>' : ''}</div></td>` +
                    `<td class="num"><b>${fmt(r.qty)}</b></td><td class="num">${fmt(r.sulfur)}</td>` +
                    `<td class="num">${fmt(r.gunpowder)}</td><td class="num">${fmt(r.metal)}</td>` +
                    `<td class="num">${fmt(r.techparts)}</td>` +
                    `<td class="num hide-sm">${fmtTime(r.time)}</td></tr>`;
            }).join('') + '</tbody>';

        document.getElementById('notes').textContent =
            'Порох и сера считаются с учётом кратности крафта (порох — по 10 шт.). Время — базовое, без бонуса высокого верстака. ' +
            `Данные: ${data.source.replace('Таблицы ', 'таблицы ')}, версия ${data.version}.`;

        const mix = calc.cheapestMix(targets);
        if (!mix) {
            best.innerHTML = '<div class="empty"><b>Нет крафтовой взрывчатки для этих целей</b></div>';
            return;
        }
        const keys = Object.keys(mix.mix).sort((a, b) => mix.mix[b] - mix.mix[a]);
        const single = craftable.reduce((acc, r) => (acc === null || r.sulfur < acc.sulfur ? r : acc), null);
        const saved = single ? single.sulfur - mix.sulfur : 0;
        best.innerHTML =
            '<div class="best-mix">' + keys.map(k =>
                `<div class="mix-item">${itemIcon(k, 'lg')}<div><b>${fmt(mix.mix[k])}</b><br><span>${esc(label(k))}</span></div></div>`).join('') +
            '</div>' +
            '<div class="res-grid">' +
            resCell('sulfur', mix.sulfur) + resCell('gunpowder', mix.gunpowder) + resCell('charcoal', mix.charcoal) +
            resCell('metal.fragments', mix.metal) + resCell('techparts', mix.techparts) +
            (mix.leaves.cloth ? resCell('cloth', mix.leaves.cloth) : '') +
            (mix.leaves['fat.animal'] ? resCell('fat.animal', mix.leaves['fat.animal']) : '') +
            (mix.leaves.rope ? resCell('rope', mix.leaves.rope) : '') +
            (mix.leaves.metalpipe ? resCell('metalpipe', mix.leaves.metalpipe) : '') +
            '</div>' +
            (saved > 0 ? `<p class="savings">Экономия ${fmt(saved)} серы по сравнению с «только ${esc(single.label)}».</p>` :
                `<p class="muted small" style="margin-top:12px">Время крафта: ≈ ${fmtTime(mix.time)}.</p>`) +
            (targets.length > 1 || targets[0].count > 1 ? '<details style="margin-top:10px"><summary class="muted small" style="cursor:pointer">По целям</summary>' +
                '<div class="list" style="margin-top:6px">' + mix.perTarget.map(p =>
                    `<div class="list-item"><div class="grow"><div class="title">${p.count}× ${esc(calc.targetsByKey[p.key].ru)}</div>` +
                    `<div class="sub">на одну: ${Object.keys(p.mix).map(k => `${p.mix[k]} ${esc(calc.shortName(k))}`).join(' + ')}</div></div></div>`
                ).join('') + '</div></details>' : '');
    }

    /* ---------- Discord ---------- */
    function discordText() {
        const targets = list();
        if (targets.length === 0) return '';
        const rows = calc.raidTable(targets).filter(r => r.available && r.craftable);
        const mix = calc.cheapestMix(targets);
        const lines = [];
        lines.push('**💥 Рейд-план — MF CLNX**');
        lines.push(`**Цели:** ${targets.map(t => `${t.count}× ${calc.targetsByKey[t.key].ru}`).join(', ')}`);
        lines.push('');
        if (mix) {
            const parts = Object.keys(mix.mix).map(k => `${mix.mix[k]} × ${label(k)}`).join(' + ');
            lines.push(`✅ **Дешевле всего:** ${parts}`);
            lines.push(`> Сера: **${fmt(mix.sulfur)}** · Порох: ${fmt(mix.gunpowder)} · Фраги: ${fmt(mix.metal)} · Тех. мусор: ${fmt(mix.techparts)}`);
            lines.push('');
        }
        lines.push('**Варианты:**');
        for (const r of rows) {
            lines.push(`• ${r.label}: **${fmt(r.qty)}** шт — ${fmt(r.sulfur)} серы`);
        }
        lines.push('');
        lines.push(`<${location.href}>`);
        return lines.join('\n').replace(/ /g, ' ');
    }

    /* ---------- события ---------- */
    function bind() {
        document.getElementById('groups').addEventListener('click', (e) => {
            const b = e.target.closest('[data-g]');
            if (!b) return;
            group = b.dataset.g;
            tier = 'all';
            query = '';
            document.getElementById('search').value = '';
            renderGroups();
            renderTargets();
        });
        document.getElementById('tiers').addEventListener('click', (e) => {
            const b = e.target.closest('[data-tier]');
            if (!b) return;
            tier = b.dataset.tier;
            renderGroups();
            renderTargets();
        });
        document.getElementById('search').addEventListener('input', (e) => {
            query = e.target.value.trim();
            renderGroups();
            renderTargets();
        });

        const targetsBox = document.getElementById('targets');
        targetsBox.addEventListener('click', (e) => {
            const b = e.target.closest('[data-step]');
            if (!b) return;
            const row = b.closest('.target-row');
            const key = row.dataset.key;
            setCount(key, (picked.get(key) || 0) + Number(b.dataset.step));
        });
        targetsBox.addEventListener('input', (e) => {
            const input = e.target.closest('[data-count]');
            if (!input) return;
            const n = parseInt(input.value.replace(/\D/g, ''), 10) || 0;
            setCount(input.dataset.count, n);
        });
        targetsBox.addEventListener('focusin', (e) => {
            if (e.target.matches('[data-count]')) e.target.select();
        });

        document.getElementById('selected').addEventListener('click', (e) => {
            const b = e.target.closest('[data-remove]');
            if (!b) return;
            setCount(b.dataset.remove, 0);
            renderTargets();
        });
        document.getElementById('clear-btn').addEventListener('click', () => {
            picked.clear();
            saveState();
            renderSelected();
            renderTargets();
            renderResults();
        });

        const copyBtn = document.getElementById('copy-btn');
        copyBtn.innerHTML = `${svg('copy')}Скопировать для Discord`;
        copyBtn.addEventListener('click', async () => {
            const text = discordText();
            if (!text) { toast('Сначала выберите цели', 'bad'); return; }
            toast(await copyText(text) ? 'Текст для Discord скопирован' : 'Не удалось скопировать', 'ok');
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
            document.getElementById('load-state').innerHTML =
                `${svg('alert')}<b>Не удалось загрузить данные</b>Обновите страницу.`;
            return;
        }
        calc = window.RustCalc.create(data);
        const params = new URLSearchParams(location.search);
        deserialize(params.has('t') ? params.get('t') : store.get('raid', 'door.armored:1'));
        if (picked.size > 0) {
            const first = calc.targetsByKey[picked.keys().next().value];
            group = first.group;
        }
        document.getElementById('load-state').classList.add('hidden');
        document.getElementById('app').classList.remove('hidden');
        bind();
        renderGroups();
        renderTargets();
        renderSelected();
        renderResults();
        saveState();
    })();
}());
