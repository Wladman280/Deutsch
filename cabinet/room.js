// Видеозвонок учитель ↔ ученик. Коды соединения передаются через таблицу calls,
// видео идёт напрямую или через TURN-сервер (WebRTC).
(function () {
    "use strict";
    var CFG = window.CABINET;
    var ICE = [{ urls: 'stun:stun.l.google.com:19302' }];
    var session = null, me = null, incoming = null;
    var pc = null, stream = null, timer = null;
    var attempt = 0; // растёт при каждом новом или завершённом звонке
    var $ = function (id) { return document.getElementById(id); };
    function status(text) { $('status').textContent = text; }

    // --- запросы к базе ---
    function request(path, method, body, headers) {
        var h = Object.assign({ apikey: CFG.KEY, 'Content-Type': 'application/json' }, headers);
        if (session) h.Authorization = 'Bearer ' + session.access_token;
        return fetch(CFG.URL + path, { method: method || 'GET', headers: h, body: body && JSON.stringify(body) })
            .then(function (r) {
                return r.text().then(function (t) {
                    if (!r.ok) throw Object.assign(new Error(t), { status: r.status });
                    return t ? JSON.parse(t) : null;
                });
            });
    }
    function token(grant, body) {
        var old = session;
        session = null;
        return request('/auth/v1/token?grant_type=' + grant, 'POST', body).then(function (s) {
            session = s;
        }, function (e) {
            session = old;
            throw e;
        });
    }
    // токен живёт около часа: при отказе обновляем и повторяем
    function api(path, method, body, headers) {
        return request(path, method, body, headers).catch(function (e) {
            if (e.status !== 401) throw e;
            return token('refresh_token', { refresh_token: session.refresh_token }).then(function () {
                return request(path, method, body, headers);
            });
        });
    }

    // --- вход ---
    $('login').onsubmit = function (e) {
        e.preventDefault();
        status('Вхожу…');
        token('password', { email: $('email').value.trim(), password: $('password').value }).then(function () {
            return api('/rest/v1/profiles?select=id,name,role,active&id=eq.' + session.user.id);
        }).then(function (rows) {
            me = rows[0];
            if (!me || !me.active) return status('Доступ ещё не включён. Напишите учителю.');
            $('password').value = '';
            $('login').hidden = true;
            $('who').textContent = 'Вы вошли: ' + me.name;
            lobby();
        }).catch(function (err) {
            status(err.status === 400 ? 'Неверная почта или пароль.' : 'Нет связи с базой. Попробуйте ещё раз.');
        });
    };

    function lobby() {
        $('stage').hidden = true;
        $('lobby').hidden = false;
        $('join').hidden = true;
        if (me.role === 'teacher') {
            $('teacher').hidden = false;
            api('/rest/v1/profiles?select=id,name&role=eq.student&active=eq.true&order=name').then(function (list) {
                $('student').textContent = '';
                list.forEach(function (s) { $('student').add(new Option(s.name, s.id)); });
                $('call').disabled = !list.length;
                status(list.length ? '' : 'Пока нет учеников с включённым доступом.');
            }).catch(function () { status('Не удалось получить список учеников.'); });
        } else {
            status('Ждём вызов учителя…');
            poll(function () {
                return api('/rest/v1/calls?select=call_id,offer&answer=is.null&student_id=eq.' + me.id).then(function (rows) {
                    incoming = rows[0] || null;
                    $('join').hidden = !incoming;
                    status(incoming ? 'Учитель звонит.' : 'Ждём вызов учителя…');
                });
            });
        }
    }

    // повторять step, пока он не вернёт true или звонок не сменится
    function poll(step) {
        var mine = attempt;
        clearTimeout(timer);
        (function again() {
            step().catch(function () { status('Нет связи с базой, повторяю…'); return false; }).then(function (done) {
                if (!done && mine === attempt) timer = setTimeout(again, 2000);
            });
        })();
    }

    // --- звонок ---
    function prepare() {
        var mine = ++attempt;
        clearTimeout(timer);
        $('lobby').hidden = true;
        $('stage').hidden = false;
        $('mic').textContent = 'Выключить микрофон';
        $('cam').textContent = 'Выключить камеру';
        status('Разрешите доступ к камере и микрофону…');
        // временный пароль TURN; если сервер не настроен, пробуем соединиться напрямую
        var relay = api('/rest/v1/rpc/turn_credentials', 'POST', {}).catch(function () { return null; });
        return Promise.all([navigator.mediaDevices.getUserMedia({ video: true, audio: true }), relay]).then(function (got) {
            var s = got[0], turn = got[1];
            if (mine !== attempt) {
                s.getTracks().forEach(function (t) { t.stop(); });
                throw new Error('cancelled');
            }
            stream = s;
            $('local').srcObject = s;
            var config = { iceServers: turn ? ICE.concat([turn]) : ICE };
            // room.html?relay=1: проверка, что звонок идёт через TURN
            if (location.search.indexOf('relay=1') !== -1) config.iceTransportPolicy = 'relay';
            pc = new RTCPeerConnection(config);
            s.getTracks().forEach(function (t) { pc.addTrack(t, s); });
            pc.ontrack = function (e) { $('remote').srcObject = e.streams[0]; };
            pc.onconnectionstatechange = function () {
                var state = this.connectionState;
                if (state === 'connected') status('Соединено.');
                else if (state === 'failed') status('Не удалось соединиться. Попробуйте другую сеть или Телемост.');
                else if (state === 'disconnected') status('Связь прервалась или собеседник вышел.');
            };
            return mine;
        });
    }

    // ждём, пока соберутся адреса (не дольше 4 секунд)
    function gathered(conn) {
        return new Promise(function (done) {
            if (conn.iceGatheringState === 'complete') return done();
            conn.addEventListener('icegatheringstatechange', function () {
                if (conn.iceGatheringState === 'complete') done();
            });
            setTimeout(done, 4000);
        });
    }
    function describe(conn, desc) {
        return conn.setLocalDescription(desc).then(function () { return gathered(conn); })
            .then(function () { return JSON.stringify(conn.localDescription); });
    }
    function still(mine) {
        if (mine !== attempt) throw new Error('cancelled');
    }
    function fail(e) {
        if (e.message === 'cancelled') return;
        var media = e.name === 'NotAllowedError' || e.name === 'NotFoundError' || e.name === 'NotReadableError';
        stop();
        lobby();
        status(media ? 'Не получилось включить камеру или микрофон. Проверьте разрешения.'
            : 'Звонок не удался. Попробуйте ещё раз.');
    }

    $('call').onclick = function () {
        var student = $('student').value;
        var row = '/rest/v1/calls?student_id=eq.' + student;
        prepare().then(function (mine) {
            var conn = pc;
            status('Звоню…');
            return conn.createOffer().then(function (o) { return describe(conn, o); }).then(function (offer) {
                still(mine);
                return api(row, 'DELETE').then(function () {
                    return api('/rest/v1/calls', 'POST', { student_id: student, offer: offer }, { Prefer: 'return=representation' });
                });
            }).then(function (created) {
                still(mine);
                status('Ждём, пока ученик ответит…');
                var started = Date.now();
                poll(function () {
                    if (Date.now() - started > 5 * 60000) {
                        status('Ученик не ответил. Нажмите «Завершить» и позвоните снова.');
                        return Promise.resolve(true);
                    }
                    return api('/rest/v1/calls?select=answer&call_id=eq.' + created[0].call_id).then(function (rows) {
                        if (mine !== attempt || !rows[0] || !rows[0].answer) return false;
                        status('Соединяю…');
                        return conn.setRemoteDescription(JSON.parse(rows[0].answer))
                            .then(function () { return api(row, 'DELETE'); }) // сетевые адреса больше не нужны
                            .then(function () { return true; });
                    });
                });
            });
        }).catch(fail);
    };

    $('join').onclick = function () {
        var call = incoming;
        prepare().then(function (mine) {
            var conn = pc;
            status('Соединяю…');
            return conn.setRemoteDescription(JSON.parse(call.offer))
                .then(function () { return conn.createAnswer(); })
                .then(function (a) { return describe(conn, a); })
                .then(function (answer) {
                    still(mine);
                    return api('/rest/v1/rpc/answer_call', 'POST', { p_call_id: call.call_id, p_answer: answer });
                });
        }).catch(fail);
    };

    function stop() {
        attempt++;
        clearTimeout(timer);
        if (pc) pc.close();
        if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
        pc = stream = null;
        $('remote').srcObject = $('local').srcObject = null;
    }
    $('end').onclick = function () {
        stop();
        if (me.role === 'teacher') api('/rest/v1/calls?student_id=eq.' + $('student').value, 'DELETE').catch(function () {});
        lobby();
    };
    function toggle(button, kind, word) {
        if (!stream) return;
        stream.getTracks().filter(function (t) { return t.kind === kind; }).forEach(function (t) {
            t.enabled = !t.enabled;
            button.textContent = (t.enabled ? 'Выключить ' : 'Включить ') + word;
        });
    }
    $('mic').onclick = function () { toggle(this, 'audio', 'микрофон'); };
    $('cam').onclick = function () { toggle(this, 'video', 'камеру'); };

    // защита от случайной вставки секретного ключа
    function secret(key) {
        if (key.indexOf('sb_secret_') === 0) return true;
        try {
            return JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role';
        } catch (e) {
            return false;
        }
    }
    if (!/^[\x21-\x7e]+$/.test(CFG.KEY)) {
        $('login').hidden = true;
        status('Звонок ещё не настроен: в cabinet/config.js не вставлен публичный ключ.');
    } else if (secret(CFG.KEY)) {
        $('login').hidden = true;
        status('В config.js вставлен секретный ключ. Удалите его и замените ключи в базе.');
    } else if (!window.RTCPeerConnection || !navigator.mediaDevices) {
        $('login').hidden = true;
        status('Этот браузер не поддерживает звонок. Обновите его или используйте Телемост.');
    }
})();
