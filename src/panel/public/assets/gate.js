/*
    MF CLNX - экран входа по паролю (общий для панели и калькуляторов).

    MFGate.require(callback)  - показывает экран пароля, пока нет действующей сессии;
                                после входа вызывает callback.
    MFGate.token()            - токен сессии (для socket.io: auth: { token }).
    MFGate.logout()           - выйти (забыть сессию на этом устройстве).

    Пароль проверяет сервер (POST /api/login), в браузере сохраняется только токен сессии.
*/
(function () {
    'use strict';

    var KEY = 'mf-clnx-panel-token';

    function getToken() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
    function setToken(v) { try { localStorage.setItem(KEY, v); } catch (e) { /* приватный режим */ } }
    function clearToken() { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } }

    /* Старые ссылки вида /?token=... */
    try {
        var m = /[?&]token=([^&#]+)/.exec(location.search);
        if (m) {
            setToken(decodeURIComponent(m[1]));
            history.replaceState(null, '', location.pathname + location.hash);
        }
    } catch (e) { /* ignore */ }

    var CSS = '' +
        '.mfg{position:fixed;inset:0;z-index:2147483600;display:flex;align-items:center;justify-content:center;' +
        'padding:20px;background:radial-gradient(1200px 600px at 20% -10%,#f3773833,transparent 60%),' +
        'radial-gradient(900px 500px at 110% 110%,#f3773822,transparent 55%),#0b0a08;' +
        'font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#f4f1ee;' +
        'animation:mfgIn .35s ease}' +
        '@keyframes mfgIn{from{opacity:0}to{opacity:1}}' +
        '.mfg-card{width:100%;max-width:400px;background:#141210;border:1px solid #ffffff18;border-radius:22px;' +
        'padding:30px 26px 24px;text-align:center;box-shadow:0 30px 80px #000a,0 0 0 1px #f3773811,0 0 60px #f3773814}' +
        '.mfg-logo{width:74px;height:74px;margin:0 auto 14px;border-radius:20px;display:block;object-fit:contain;' +
        'background:#201e1b;padding:10px;box-shadow:0 0 30px #f3773833}' +
        '.mfg-brand{font-weight:800;letter-spacing:.08em;font-size:13px;color:#f37738;margin-bottom:6px}' +
        '.mfg-title{font-size:21px;font-weight:800;margin:0 0 6px;line-height:1.25}' +
        '.mfg-sub{margin:0 0 20px;color:#8d8883;font-size:13.5px}' +
        '.mfg-field{position:relative}' +
        '.mfg-input{width:100%;background:#201e1b;color:#f4f1ee;border:1px solid #ffffff1c;border-radius:13px;' +
        'padding:14px 46px 14px 16px;font:inherit;font-size:16px;outline:none;letter-spacing:.04em;' +
        'transition:border-color .15s,box-shadow .15s}' +
        '.mfg-input:focus{border-color:#f37738;box-shadow:0 0 0 4px #f3773822}' +
        '.mfg-eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);background:none;border:0;' +
        'color:#8d8883;font-size:18px;cursor:pointer;padding:8px 10px;border-radius:10px}' +
        '.mfg-btn{margin-top:14px;width:100%;border:0;border-radius:13px;padding:14px;font:inherit;font-weight:800;' +
        'font-size:15px;cursor:pointer;color:#1a0e06;background:linear-gradient(180deg,#ff9150,#f37738);' +
        'box-shadow:0 8px 24px #f3773833;transition:transform .1s,opacity .15s}' +
        '.mfg-btn:active{transform:scale(.98)}.mfg-btn:disabled{opacity:.55;cursor:wait}' +
        '.mfg-err{min-height:20px;margin-top:12px;font-size:13.5px;color:#f87171}' +
        '.mfg-foot{margin-top:14px;font-size:12px;color:#6c6761}' +
        '.mfg-shake{animation:mfgShake .4s}' +
        '@keyframes mfgShake{20%,60%{transform:translateX(-7px)}40%,80%{transform:translateX(7px)}}';

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text) e.textContent = text;
        return e;
    }

    function showGate(onDone) {
        var style = document.createElement('style');
        style.textContent = CSS;
        document.head.appendChild(style);

        var wrap = el('div', 'mfg');
        var card = el('form', 'mfg-card');
        card.setAttribute('autocomplete', 'off');

        var logo = el('img', 'mfg-logo');
        logo.src = '/logo.svg'; logo.alt = 'MF CLNX';
        logo.onerror = function () { logo.style.display = 'none'; };

        var field = el('div', 'mfg-field');
        var input = el('input', 'mfg-input');
        input.type = 'password'; input.placeholder = 'Пароль';
        input.setAttribute('autocomplete', 'current-password');
        input.setAttribute('autocapitalize', 'off'); input.spellcheck = false;
        input.maxLength = 120;
        var eye = el('button', 'mfg-eye', '👁');
        eye.type = 'button'; eye.title = 'Показать пароль';
        eye.addEventListener('click', function () {
            input.type = input.type === 'password' ? 'text' : 'password';
            input.focus();
        });
        field.appendChild(input); field.appendChild(eye);

        var btn = el('button', 'mfg-btn', 'Войти');
        btn.type = 'submit';
        var err = el('div', 'mfg-err');

        card.appendChild(logo);
        card.appendChild(el('div', 'mfg-brand', 'MF CLNX'));
        card.appendChild(el('h1', 'mfg-title', 'Введите пароль для доступа в сайт'));
        card.appendChild(el('p', 'mfg-sub', 'Пароль знают только участники клана. Вводить его нужно один раз — это устройство запомнится.'));
        card.appendChild(field); card.appendChild(btn); card.appendChild(err);
        card.appendChild(el('div', 'mfg-foot', 'Rust • Клановая панель'));
        wrap.appendChild(card);
        document.body.appendChild(wrap);
        setTimeout(function () { input.focus(); }, 50);

        function fail(message) {
            err.textContent = message;
            card.classList.remove('mfg-shake'); void card.offsetWidth; card.classList.add('mfg-shake');
            btn.disabled = false; btn.textContent = 'Войти';
            input.select();
        }

        card.addEventListener('submit', function (ev) {
            ev.preventDefault();
            var pw = input.value.trim();
            if (!pw) return fail('Введите пароль');
            btn.disabled = true; btn.textContent = 'Проверяем…'; err.textContent = '';

            fetch('/api/login', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password: pw })
            }).then(function (r) {
                return r.json().catch(function () { return {}; }).then(function (body) { return { status: r.status, body: body }; });
            }).then(function (res) {
                if (res.status === 200 && res.body.token) {
                    setToken(res.body.token);
                    if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
                    onDone();
                }
                else if (res.status === 429) {
                    fail('Слишком много попыток. Подождите ' + (res.body.retryAfter || 60) + ' сек.');
                }
                else {
                    fail('Неверный пароль');
                }
            }).catch(function () { fail('Нет связи с ботом. Попробуйте ещё раз.'); });
        });
    }

    window.MFGate = {
        token: getToken,
        logout: function () {
            var t = getToken();
            clearToken();
            try { fetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + t } }); } catch (e) { /* ignore */ }
            location.reload();
        },
        require: function (callback) {
            var started = false;
            function go() { if (started) return; started = true; callback(); }
            var t = getToken();
            if (!t) { showGate(go); return; }
            fetch('/api/session', { headers: { Authorization: 'Bearer ' + t }, cache: 'no-store' })
                .then(function (r) {
                    if (r.status === 200) go();
                    else { clearToken(); showGate(go); }
                })
                .catch(function () { go(); });     /* бот недоступен: UI сам покажет статус связи */
        }
    };
})();
