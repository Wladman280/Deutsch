// Звук, системные уведомления и таймер, работающий в свёрнутом окне.
(function () {
    "use strict";
    var audio = null, registration = null;
    var Context = window.AudioContext || window.webkitAudioContext;
    if (navigator.serviceWorker) {
        navigator.serviceWorker.register('sw.js').then(function (r) { registration = r; }).catch(function () {});
    }
    // браузер разрешает звук только после нажатия на странице
    function unlock() {
        if (!Context) return;
        if (!audio) audio = new Context();
        if (audio.state !== 'running') audio.resume().catch(function () {});
    }
    ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'].forEach(function (type) { document.addEventListener(type, unlock, true); });

    function beep(from, length, pitch) {
        var tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime + from;
        tone.frequency.value = pitch;
        volume.gain.setValueAtTime(0.0001, at);
        volume.gain.exponentialRampToValueAtTime(0.3, at + 0.02);
        volume.gain.exponentialRampToValueAtTime(0.0001, at + length);
        tone.connect(volume);
        volume.connect(audio.destination);
        tone.start(at);
        tone.stop(at + length);
    }
    // выбор пользователя запоминается на этом устройстве: '1' включены, '0' выключены
    var PREF = 'de_notify', pref = null;
    try { pref = localStorage.getItem(PREF); } catch (e) { pref = null; }
    function choose(value) {
        pref = value;
        try { localStorage.setItem(PREF, value); } catch (e) { /* действует до перезагрузки */ }
    }
    function state() {
        if (pref === '0') return 'off';
        if (window.Notification && Notification.permission === 'denied') return 'denied';
        if (window.Notification ? Notification.permission === 'granted' : pref === '1') return 'on';
        return 'off';
    }

    // как снять запрет: браузер хранит его для каждого сайта отдельно, из страницы его снять нельзя
    function help() {
        var ua = navigator.userAgent;
        var apple = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        var home = window.navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
        if (apple) return home
            ? 'iPhone: Настройки → Уведомления → Кабинет → включите «Допуск уведомлений». Потом откройте кабинет заново.'
            : 'iPhone: сначала «Поделиться» → «На экран Домой», откройте кабинет с нового значка, войдите и нажмите 🔔.';
        if (/Android/.test(ua)) return 'Android: нажмите значок замка или настроек слева от адреса → «Разрешения» (или «Настройки сайта») → «Уведомления» → «Разрешить». Потом обновите страницу. Если значка нет: Chrome → ⋮ → Настройки → Настройки сайтов → Уведомления → de29.ru → «Разрешить».';
        if (/Firefox/.test(ua)) return 'Firefox: нажмите значок замка слева от адреса → «Разрешения» → у пункта «Отправлять уведомления» уберите запрет. Потом обновите страницу.';
        if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) return 'Safari: меню Safari → Настройки → Веб-сайты → Уведомления → de29.ru → «Разрешить». Потом обновите страницу.';
        return 'Компьютер: нажмите значок замка слева от адреса → «Настройки сайта» → «Уведомления» → «Разрешить». Потом обновите страницу.';
    }
    // можно ли вообще спрашивать: только по https, у iPhone ещё и со значка «Домой»
    function problem() {
        if (!window.isSecureContext) return 'Страница открыта не по https, браузер не даёт уведомления.';
        if (!window.Notification) return 'Этот браузер не умеет показывать уведомления. На iPhone добавьте кабинет на экран «Домой» и откройте с него.';
        return '';
    }

    window.notify = {
        unlock: unlock,
        help: help,
        problem: problem,
        state: state,
        // нажатие на переключатель: включить или выключить
        toggle: function () {
            if (state() === 'on') {
                choose('0');
                return Promise.resolve('off');
            }
            unlock();
            // вопрос задаём сразу в нажатии: иначе браузер его не покажет
            var ask = window.Notification && Notification.permission === 'default'
                ? new Promise(function (done) {
                    var r = Notification.requestPermission(done);
                    if (r && r.then) r.then(done, done);
                }) : Promise.resolve();
            return ask.then(function () {
                // если браузер запретил, выбор «включить» не запоминаем
                if (window.Notification && Notification.permission === 'denied') return state();
                choose('1');
                if (audio) audio.resume().then(function () { window.notify.sound('message'); }).catch(function () {});
                return state();
            });
        },
        // 'call' — гудки вызова, иначе короткий сигнал сообщения
        sound: function (kind) {
            if (pref === '0' || !audio || audio.state !== 'running') return false;
            if (kind === 'call') [0, 0.45, 0.9].forEach(function (t) { beep(t, 0.35, 880); beep(t, 0.35, 660); });
            else { beep(0, 0.15, 740); beep(0.18, 0.25, 990); }
            if (navigator.vibrate && kind === 'call') navigator.vibrate([400, 200, 400]);
            return true;
        },
        // системное уведомление, когда окно кабинета не на виду
        show: function (title, text, tag) {
            if (pref === '0' || !window.Notification || Notification.permission !== 'granted') return;
            if (!document.hidden && document.hasFocus()) return;
            var options = { body: text, tag: tag, renotify: true };
            if (registration && registration.showNotification) return registration.showNotification(title, options).catch(function () {});
            try {
                var n = new Notification(title, options);
                n.onclick = function () { window.focus(); n.close(); };
            } catch (e) { /* на этом устройстве только через service worker */ }
        },
        // для кнопки «Проверить»: подаёт сигнал и сообщает, что разрешено на этом устройстве
        test: function () {
            if (pref === '0') return Promise.resolve('Уведомления выключены кнопкой вверху кабинета. Включите их и проверьте снова.');
            unlock();
            var wait = audio ? audio.resume().catch(function () {}) : Promise.resolve();
            var ask = window.Notification && Notification.permission === 'default'
                ? Promise.resolve(Notification.requestPermission()) : Promise.resolve();
            return Promise.all([wait, ask]).then(function () {
                var lines = [window.notify.sound('call') ? 'Звук: сигнал подан. Не слышно — проверьте громкость и беззвучный режим.'
                    : 'Звук: браузер не разрешил.'];
                if (problem()) {
                    lines.push('Уведомления: ' + problem());
                    return lines.join('\n');
                }
                if (Notification.permission !== 'granted') {
                    lines.push(Notification.permission === 'denied'
                        ? 'Уведомления: запрещены для этого сайта. ' + help()
                        : 'Уведомления: разрешение не выдано. Нажмите «Разрешить» в вопросе браузера или включите колокольчик вверху.');
                    return lines.join('\n');
                }
                var options = { body: 'Так будет выглядеть уведомление', tag: 'test' };
                var shown = navigator.serviceWorker
                    ? navigator.serviceWorker.ready.then(function (r) { return r.showNotification('Проверка', options); })
                    : Promise.resolve().then(function () { new Notification('Проверка', options); });
                return shown.then(function () { return 'Уведомление: отправлено.'; }, function (e) { return 'Уведомление не показано: ' + e.message; })
                    .then(function (line) { return lines.concat(line).join('\n'); });
            });
        },
        every: function (ms, step) {
            try {
                var worker = new Worker('tick.js');
                worker.onmessage = step;
                worker.postMessage(ms);
            } catch (e) {
                setInterval(step, ms);
            }
        }
    };
})();
