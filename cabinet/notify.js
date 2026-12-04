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
    ['pointerdown', 'keydown'].forEach(function (type) { document.addEventListener(type, unlock, true); });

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
    window.notify = {
        unlock: unlock,
        // 'call' — гудки вызова, иначе короткий сигнал сообщения
        sound: function (kind) {
            if (!audio || audio.state !== 'running') return false;
            if (kind === 'call') [0, 0.45, 0.9].forEach(function (t) { beep(t, 0.35, 880); beep(t, 0.35, 660); });
            else { beep(0, 0.15, 740); beep(0.18, 0.25, 990); }
            if (navigator.vibrate && kind === 'call') navigator.vibrate([400, 200, 400]);
            return true;
        },
        needed: function () {
            return (window.Notification && Notification.permission === 'default') || !!(Context && (!audio || audio.state !== 'running'));
        },
        enable: function () {
            unlock();
            if (window.Notification && Notification.permission === 'default') return Promise.resolve(Notification.requestPermission());
            return Promise.resolve();
        },
        // системное уведомление, когда окно кабинета не на виду
        show: function (title, text, tag) {
            if (!window.Notification || Notification.permission !== 'granted') return;
            if (!document.hidden && document.hasFocus()) return;
            var options = { body: text, tag: tag, renotify: true };
            if (registration && registration.showNotification) return registration.showNotification(title, options).catch(function () {});
            try {
                var n = new Notification(title, options);
                n.onclick = function () { window.focus(); n.close(); };
            } catch (e) { /* на этом устройстве только через service worker */ }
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
