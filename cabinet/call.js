// Прямой видеозвонок (WebRTC) без своего сервера: коды передаются вручную.
// STUN только подсказывает устройству его внешний адрес, видео через него не идёт.
(function () {
    "use strict";
    var ICE = [{ urls: 'stun:stun.l.google.com:19302' }];
    var pc = null, stream = null, caller = false;
    var $ = function (id) { return document.getElementById(id); };
    function status(text) { $('status').textContent = text; }

    // код = сжатое описание соединения, чтобы было короче
    function pipe(bytes, transform) {
        return new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer();
    }
    function encode(desc) {
        var bytes = new TextEncoder().encode(JSON.stringify(desc));
        return pipe(bytes, new CompressionStream('gzip')).then(function (buf) {
            return 'DE1.' + btoa(String.fromCharCode.apply(null, new Uint8Array(buf))) + '.END';
        });
    }
    // ошибка с понятным текстом для пользователя
    function problem(text) {
        var e = new Error(text);
        e.friendly = true;
        return e;
    }
    function decode(code, type) {
        // мессенджеры добавляют переносы, невидимые знаки, имя и время
        var clean = code.replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '');
        var found = clean.match(/DE1\.([A-Za-z0-9+\/=]+)\.END/);
        return Promise.resolve().then(function () {
            if (!clean) throw problem('Поле пустое: вставьте код собеседника.');
            if (!found) {
                throw problem(clean.indexOf('DE1.') !== -1
                    ? 'Код скопирован не до конца: в конце должно быть .END. Вставлено знаков: ' + clean.length + '.'
                    : 'Это не код звонка или у него отрезано начало (должно быть DE1.). Обновите страницу на обоих устройствах.');
            }
            var bytes = Uint8Array.from(atob(found[1]), function (c) { return c.charCodeAt(0); });
            return pipe(bytes, new DecompressionStream('gzip'));
        }).then(function (buf) {
            var desc = JSON.parse(new TextDecoder().decode(buf));
            if (desc.type !== type) {
                throw problem(type === 'answer'
                    ? 'Это код начала звонка, а нужен ответный. Собеседник должен нажать «Мне прислали код», а не «Я начинаю звонок».'
                    : 'Это ответный код, а нужен код начала звонка. Начинающий нажимает «Я начинаю звонок».');
            }
            return desc;
        });
    }

    // ждём, пока соберутся адреса (не дольше 4 секунд)
    function gathered() {
        return new Promise(function (done) {
            if (pc.iceGatheringState === 'complete') return done();
            pc.addEventListener('icegatheringstatechange', function () {
                if (pc.iceGatheringState === 'complete') done();
            });
            setTimeout(done, 4000);
        });
    }

    function prepare() {
        status('Разрешите доступ к камере и микрофону…');
        $('start').hidden = true;
        return navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(function (s) {
            stream = s;
            $('local').srcObject = s;
            $('controls').hidden = false;
            pc = new RTCPeerConnection({ iceServers: ICE });
            s.getTracks().forEach(function (t) { pc.addTrack(t, s); });
            pc.ontrack = function (e) { $('remote').srcObject = e.streams[0]; };
            pc.onconnectionstatechange = function () {
                if (pc.connectionState === 'connected') {
                    $('out').hidden = $('in').hidden = true;
                    status('Соединено.');
                } else if (pc.connectionState === 'failed') {
                    status('Не удалось соединиться напрямую. Попробуйте другую сеть или Телемост.');
                } else if (pc.connectionState === 'disconnected') {
                    status('Связь прервалась.');
                }
            };
        });
    }

    function showCode() {
        return gathered().then(function () { return encode(pc.localDescription.toJSON()); }).then(function (code) {
            $('mycode').value = code;
            $('out').hidden = false;
        });
    }

    function fail() {
        status('Не получилось включить камеру или микрофон. Проверьте разрешения и обновите страницу.');
    }

    $('create').onclick = function () {
        caller = true;
        prepare().then(function () {
            status('Готовлю код…');
            return pc.createOffer().then(function (o) { return pc.setLocalDescription(o); }).then(showCode);
        }).then(function () {
            $('in').hidden = false;
            status('1) Отправьте свой код. 2) Вставьте код, который пришлют в ответ.');
        }).catch(fail);
    };

    $('answer').onclick = function () {
        prepare().then(function () {
            $('in').hidden = false;
            status('Вставьте присланный код и нажмите «Соединить».');
        }).catch(fail);
    };

    $('connect').onclick = function () {
        var button = this;
        button.disabled = true;
        decode($('theircode').value.trim(), caller ? 'answer' : 'offer').then(function (desc) {
            return pc.setRemoteDescription(desc);
        }).then(function () {
            $('in').hidden = true;
            if (caller) {
                status('Соединяю…');
                return;
            }
            status('Готовлю ответный код…');
            return pc.createAnswer().then(function (a) { return pc.setLocalDescription(a); }).then(showCode).then(function () {
                if (pc.connectionState !== 'connected') status('Сразу отправьте ответный код собеседнику.');
            });
        }).catch(function (e) {
            button.disabled = false;
            status(e && e.friendly ? e.message
                : 'Код повреждён или не принят браузером (' + (e && e.name) + '). Начните звонок заново на обоих устройствах.');
        });
    };

    $('copy').onclick = function () {
        $('mycode').select();
        var manual = function () { status('Скопируйте выделенный код вручную.'); };
        if (!navigator.clipboard) return manual();
        navigator.clipboard.writeText($('mycode').value).then(function () { status('Код скопирован.'); }, manual);
    };

    function toggle(button, kind, word) {
        stream.getTracks().filter(function (t) { return t.kind === kind; }).forEach(function (t) {
            t.enabled = !t.enabled;
            button.textContent = (t.enabled ? 'Выключить ' : 'Включить ') + word;
        });
    }
    $('mic').onclick = function () { toggle(this, 'audio', 'микрофон'); };
    $('cam').onclick = function () { toggle(this, 'video', 'камеру'); };
    $('end').onclick = function () {
        if (pc) pc.close();
        if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
        location.reload();
    };

    if (!window.RTCPeerConnection || !window.CompressionStream || !navigator.mediaDevices) {
        $('start').hidden = true;
        status('Этот браузер не поддерживает звонок. Обновите его или используйте Телемост.');
    }
})();
