/* MF CLNX - экран входа. Пароль проверяется только на сервере. */
(function () {
    'use strict';
    const form = document.getElementById('form');
    const input = document.getElementById('password');
    const button = document.getElementById('submit');
    const msg = document.getElementById('msg');
    const toggle = document.getElementById('toggle');
    let lockedUntil = 0;
    let lockTimer = null;

    function nextUrl() {
        const next = new URLSearchParams(location.search).get('next') || '/';
        /* только относительные пути своего сайта */
        return /^\/(?!\/)[^\s]*$/.test(next) && !next.startsWith('/login') ? next : '/';
    }

    function setMessage(text, info) {
        msg.textContent = text;
        msg.className = info ? 'msg info' : 'msg';
    }

    function shake() {
        form.classList.remove('shake');
        void form.offsetWidth;
        form.classList.add('shake');
    }

    function busy(on) {
        button.disabled = on;
        button.innerHTML = on ? '<span class="spin" aria-hidden="true"></span>Проверка…' : 'Войти';
    }

    function startLock(seconds) {
        lockedUntil = Date.now() + seconds * 1000;
        clearInterval(lockTimer);
        const tick = () => {
            const left = Math.ceil((lockedUntil - Date.now()) / 1000);
            if (left <= 0) {
                clearInterval(lockTimer);
                button.disabled = false;
                setMessage('');
                return;
            }
            button.disabled = true;
            const m = Math.floor(left / 60);
            const s = left % 60;
            setMessage(`Слишком много попыток. Повторите через ${m ? `${m} мин ` : ''}${s} с`);
        };
        tick();
        lockTimer = setInterval(tick, 1000);
    }

    toggle.addEventListener('click', () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        toggle.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
        toggle.title = toggle.getAttribute('aria-label');
        input.focus();
    });

    input.addEventListener('input', () => {
        form.classList.remove('shake');
        if (Date.now() >= lockedUntil) setMessage('');
    });

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (Date.now() < lockedUntil) return;
        const password = input.value;
        if (!password) {
            setMessage('Введите пароль');
            shake();
            input.focus();
            return;
        }
        busy(true);
        try {
            const res = await fetch('/api/login', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password: password })
            });
            const body = await res.json().catch(() => ({}));
            if (res.ok && body.ok) {
                setMessage('Доступ разрешён', true);
                const msg = document.getElementById('msg');
                if (msg) { msg.classList.remove('info'); msg.classList.add('ok'); }
                document.body.classList.add('granted');
                form.classList.add('granted');
                setTimeout(() => document.body.classList.add('leaving'), 350);
                setTimeout(() => location.replace(nextUrl()), 750);
                return;
            }
            busy(false);
            if (body.error === 'too_many_attempts') {
                startLock(body.retryAfter || 60);
            }
            else if (body.error === 'wrong_password') {
                setMessage(typeof body.left === 'number' && body.left <= 3 ?
                    `Неверный пароль. Осталось попыток: ${body.left}` : 'Неверный пароль');
                shake();
                input.select();
            }
            else {
                setMessage('Не удалось войти. Попробуйте ещё раз');
                shake();
            }
        }
        catch (e) {
            busy(false);
            setMessage('Нет связи с сервером');
            shake();
        }
    });
}());
