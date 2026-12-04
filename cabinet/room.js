// Видео- и аудиозвонок учитель ↔ ученик, звонить может любая сторона. Коды соединения передаются через таблицу calls,
// видео идёт напрямую или через TURN-сервер (WebRTC).
(function () {
    "use strict";
    var CFG = window.CABINET;
    var ICE = [{ urls: ['stun:191.44.62.231:3478', 'stun:stun.l.google.com:19302'] }];
    var me = null, incoming = null;
    var pc = null, stream = null, timer = null;
    var attempt = 0; // растёт при каждом новом или завершённом звонке
    var facing = 'user'; // 'user' передняя камера, 'environment' задняя
    var current = null; // идущий вызов: { callId, student }
    var relayState = ''; // '' ретранслятор отвечает, иначе причина, почему нет
    var watchdog = null;
    var params = new URLSearchParams(location.search);
    var auto = { start: params.get('start'), answer: params.get('answer') };
    var $ = function (id) { return document.getElementById(id); };
    function status(text) { $('status').textContent = text; }

    // --- вход ---
    function enter(profile) {
        me = profile;
        if (!me || !me.active) {
            $('login').hidden = false;
            return status('Доступ ещё не включён. Напишите учителю.');
        }
        $('password').value = '';
        $('login').hidden = true;
        // во время звонка остаёмся «в сети»
        var ping = function () {
            api('/rest/v1/rpc/ping', 'POST', {}).catch(function () {});
            account.restore().then(function (profile) {
                if (!profile) { account.forget(); location.reload(); }
            }).catch(function () {});
        };
        ping();
        notify.every(30000, ping);
        $('who').textContent = 'Вы вошли: ' + me.name;
        lobby();
    }
    $('login').onsubmit = function (e) {
        e.preventDefault();
        status('Вхожу…');
        account.login($('name').value, $('password').value).then(enter).catch(function (err) {
            status(err.status === 400 ? 'Неверный ник или пароль.' : 'Нет связи с базой. Попробуйте ещё раз.');
        });
    };

    function teacher() { return me.role !== 'student'; }

    // вызовы, на которые можно ответить
    function waiting() {
        var fresh = '&created_at=gt.' + new Date(Date.now() - 5 * 60000).toISOString();
        return api('/rest/v1/calls?select=*&answer=is.null' +
            (teacher() ? '&from_student=is.true' + fresh : '&student_id=eq.' + me.id)).then(function (rows) {
            return rows.filter(function (c) { return teacher() || !c.from_student; });
        });
    }
    function listen() {
        var idle = teacher() ? '' : 'Можно позвонить учителю или дождаться вызова.';
        status(idle);
        poll(function () {
            return waiting().then(function (rows) {
                incoming = rows[0] || null;
                $('join').hidden = !incoming;
                var wanted = auto.answer;
                if (wanted) {
                    auto.answer = null;
                    if (incoming && incoming.call_id === wanted) { $('join').onclick(); return true; }
                    status('Этот вызов уже завершён.');
                    return false;
                }
                status(incoming ? (teacher() ? 'Вам звонит ученик.' : 'Вам звонит преподаватель.') : idle);
                if (incoming) {
                    notify.sound('call');
                    notify.show('Входящий звонок', $('status').textContent, 'call');
                }
            });
        });
    }
    function lobby() {
        $('stage').hidden = true;
        document.body.classList.remove('calling');
        $('lobby').hidden = false;
        $('join').hidden = true;
        $('title').textContent = 'Звонок';
        if (!teacher()) return autostart();
        $('pick').hidden = false;
        api('/rest/v1/profiles?select=id,name&role=eq.student&active=eq.true&order=name').then(function (list) {
            $('student').textContent = '';
            list.forEach(function (s) { $('student').add(new Option(s.name, s.id)); });
            var wanted = params.get('student');
            if (list.some(function (s) { return s.id === wanted; })) $('student').value = wanted;
            else if (wanted) auto.start = null;
            $('video').disabled = $('audio').disabled = !list.length;
            autostart();
            if (!list.length) status('Пока нет учеников с включённым доступом.');
        }).catch(function () { status('Не удалось получить список учеников.'); });
    }
    // пришли из чата по кнопке 📞 или 🎥: звоним сразу, но только один раз
    function autostart() {
        var type = auto.start;
        auto.start = null;
        if (!type) return listen();
        history.replaceState(null, '', location.pathname);
        start(type === 'video');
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
    function release(s) { s.getTracks().forEach(function (t) { t.stop(); }); }
    function media(video) {
        var audio = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        if (!video) return audio({ audio: true });
        // без камеры (или она занята) разговор всё равно состоится голосом
        return audio({ video: { facingMode: facing }, audio: true }).catch(function () { return audio({ audio: true }); });
    }
    // кнопка переворота нужна, только если камер больше одной
    function offerFlip(mine) {
        if (!stream.getVideoTracks().length || !navigator.mediaDevices.enumerateDevices) return;
        navigator.mediaDevices.enumerateDevices().then(function (list) {
            var cameras = list.filter(function (d) { return d.kind === 'videoinput'; });
            if (mine === attempt) $('flip').hidden = cameras.length < 2;
        }).catch(function () {});
    }
    // телефон не даёт открыть две камеры сразу: сначала отпускаем старую, потом берём другую
    function flip() {
        var mine = attempt, s = stream, conn = pc;
        var old = s && s.getVideoTracks()[0];
        if (!old || !conn) return;
        var enabled = old.enabled, next = facing === 'user' ? 'environment' : 'user';
        var sender = conn.getSenders().filter(function (x) { return x.track === old; })[0];
        var open = function (mode) {
            return navigator.mediaDevices.getUserMedia({ video: { facingMode: mode } })
                .then(function (got) { return got.getVideoTracks()[0]; });
        };
        var use = function (track, mode) {
            if (mine !== attempt) return track.stop(); // звонок уже завершён
            track.enabled = enabled;
            s.removeTrack(old);
            s.addTrack(track);
            facing = mode;
            $('local').classList.toggle('mirror', mode === 'user'); // себя в передней камере видим как в зеркале
            $('local').srcObject = s;
            $('local').play().catch(function () {});
            return sender && sender.replaceTrack(track);
        };
        $('flip').disabled = true;
        old.stop();
        open({ exact: next }).then(function (track) { return use(track, next); }).catch(function () {
            return open(facing).then(function (track) {
                use(track, facing);
                status('Не удалось переключить камеру.');
            });
        }).catch(function () { status('Камера недоступна. Завершите звонок и позвоните снова.'); })
            .then(function () { $('flip').disabled = false; });
    }
    function connected(conn) { return conn.connectionState === 'connected'; }
    function why() {
        return 'Не удалось соединиться. ' + (relayState || 'Попробуйте другую сеть или Телемост.');
    }
    function prepare(video) {
        var mine = ++attempt;
        clearTimeout(timer);
        $('lobby').hidden = true;
        $('stage').hidden = false;
        document.body.classList.add('calling');
        $('mic').textContent = 'Выключить микрофон';
        $('cam').textContent = 'Выключить камеру';
        $('cam').hidden = !video;
        $('flip').hidden = true;
        facing = 'user';
        $('local').classList.add('mirror');
        $('title').textContent = video ? 'Видеозвонок' : 'Аудиозвонок';
        document.querySelector('.videos').classList.toggle('audio', !video);
        status('Разрешите доступ к ' + (video ? 'камере и микрофону…' : 'микрофону…'));
        // пароль ретранслятора (TURN) выдаёт база; без него пробуем соединиться напрямую
        var relay = api('/rest/v1/rpc/turn_credentials', 'POST', {}).catch(function () { return null; });
        return Promise.all([media(video), relay]).then(function (got) {
            var s = got[0], turn = got[1];
            if (mine !== attempt) {
                release(s);
                throw new Error('cancelled');
            }
            stream = s;
            $('local').srcObject = s;
            $('local').play().catch(function () {});
            offerFlip(mine);
            relayState = turn ? '' : 'Сервер-ретранслятор (TURN) не настроен в базе: сообщите администратору.';
            var config = { iceServers: turn ? ICE.concat([turn]) : ICE };
            // room.html?relay=1: проверка, что звонок идёт через TURN
            if (params.get('relay') === '1') config.iceTransportPolicy = 'relay';
            pc = new RTCPeerConnection(config);
            s.getTracks().forEach(function (t) { pc.addTrack(t, s); });
            // видеозвонок без своей камеры: чужое видео всё равно принимаем
            if (video && !s.getVideoTracks().length) pc.addTransceiver('video');
            pc.ontrack = function (e) {
                if ($('remote').srcObject !== e.streams[0]) $('remote').srcObject = e.streams[0];
                $('remote').play().catch(function () { $('remote').controls = true; });
            };
            pc.onconnectionstatechange = function () {
                if (mine !== attempt) return;
                var state = this.connectionState;
                if (state === 'connected') { clearTimeout(watchdog); status('Соединено.'); }
                else if (state === 'failed') status(why());
                else if (state === 'disconnected') status('Связь прервалась или собеседник вышел.');
            };
            return mine;
        });
    }
    // служебный канал: когда собеседник кладёт трубку, он закрывается
    function hangupSignal(channel, mine) {
        channel.onclose = function () {
            if (mine !== attempt) return;
            finish('Собеседник завершил звонок.');
        };
    }
    function expect(conn, mine) {
        clearTimeout(watchdog);
        watchdog = setTimeout(function () {
            if (mine === attempt && !connected(conn)) status(why());
        }, 25000);
    }

    // ждём адреса: до конца сбора, чуть дольше первого адреса ретранслятора, но не больше 10 секунд
    function gathered(conn) {
        return new Promise(function (done) {
            var relay = false;
            if (conn.iceGatheringState === 'complete') return done();
            conn.addEventListener('icegatheringstatechange', function () {
                if (conn.iceGatheringState === 'complete') done();
            });
            conn.addEventListener('icecandidate', function (e) {
                if (relay || !e.candidate || e.candidate.candidate.indexOf(' typ relay') === -1) return;
                relay = true;
                setTimeout(done, 1500);
            });
            setTimeout(done, 10000);
        });
    }
    function describe(conn, desc) {
        return conn.setLocalDescription(desc).then(function () { return gathered(conn); }).then(function () {
            var sdp = conn.localDescription.sdp;
            if (!relayState && sdp.indexOf(' typ relay') === -1) {
                relayState = 'Сервер-ретранслятор (TURN) не отвечает или его пароль в базе неверный.';
            }
            return JSON.stringify(conn.localDescription);
        });
    }
    function still(mine) {
        if (mine !== attempt) throw new Error('cancelled');
    }
    function fail(e) {
        if (e.message === 'cancelled') return;
        var device = e.name === 'NotAllowedError' || e.name === 'NotFoundError' || e.name === 'NotReadableError';
        finish(device ? 'Не удалось получить доступ к камере или микрофону. Проверьте разрешения браузера и подключение устройств.'
            : /student_call|schema cache/.test(e.message) ? 'Звонок учителю ещё не настроен: нужно выполнить в базе db/chat.sql.'
            : /Учитель уже звонит/.test(e.message) ? 'Вам уже звонит преподаватель: нажмите «Ответить на вызов».'
            : 'Звонок не удался. Попробуйте ещё раз.');
    }

    // убрать вызов из базы (сетевые адреса больше не нужны)
    function forget(call) {
        if (!call || !call.callId) return Promise.resolve();
        var done = teacher() ? api('/rest/v1/calls?call_id=eq.' + call.callId, 'DELETE')
            : api('/rest/v1/rpc/student_end_call', 'POST', { p_call_id: call.callId });
        return done.catch(function () {});
    }
    function place(offer, call) {
        if (!teacher()) return api('/rest/v1/rpc/student_call', 'POST', { p_offer: offer });
        return api('/rest/v1/calls?student_id=eq.' + call.student, 'DELETE').then(function () {
            return api('/rest/v1/calls', 'POST', { student_id: call.student, offer: offer }, { Prefer: 'return=representation' });
        }).then(function (created) { return created[0].call_id; });
    }

    function start(video) {
        var call = current = { student: teacher() ? $('student').value : me.id, callId: null };
        prepare(video).then(function (mine) {
            var conn = pc;
            hangupSignal(conn.createDataChannel('bye'), mine);
            status('Звоню…');
            return conn.createOffer().then(function (o) { return describe(conn, o); }).then(function (offer) {
                still(mine);
                return place(offer, call);
            }).then(function (id) {
                call.callId = id;
                if (mine !== attempt) { forget(call); still(mine); }
                status(teacher() ? 'Ждём, пока ученик ответит…' : 'Ждём, пока учитель ответит…');
                var started = Date.now();
                poll(function () {
                    if (Date.now() - started > 5 * 60000) {
                        status('Никто не ответил. Нажмите «Завершить» и позвоните снова.');
                        return Promise.resolve(true);
                    }
                    return api('/rest/v1/calls?select=answer&call_id=eq.' + id).then(function (rows) {
                        if (mine !== attempt) return true;
                        if (!rows[0]) { finish('Звонок отклонён или отменён.'); return true; }
                        if (!rows[0].answer) return false;
                        status('Соединяю…');
                        return conn.setRemoteDescription(JSON.parse(rows[0].answer)).then(function () {
                            expect(conn, mine);
                            forget(call);
                            return true;
                        });
                    });
                });
            });
        }).catch(fail);
    }
    $('video').onclick = function () { start(true); };
    $('audio').onclick = function () { start(false); };

    $('join').onclick = function () {
        var found = incoming;
        if (!found) return;
        current = { student: found.student_id, callId: null };
        prepare(/(^|\n)m=video /.test(JSON.parse(found.offer).sdp)).then(function (mine) {
            var conn = pc;
            conn.ondatachannel = function (e) { hangupSignal(e.channel, mine); };
            status('Соединяю…');
            return conn.setRemoteDescription(JSON.parse(found.offer))
                .then(function () { return conn.createAnswer(); })
                .then(function (a) { return describe(conn, a); })
                .then(function (answer) {
                    still(mine);
                    if (!teacher()) return api('/rest/v1/rpc/answer_call', 'POST', { p_call_id: found.call_id, p_answer: answer });
                    return api('/rest/v1/calls?answer=is.null&call_id=eq.' + found.call_id, 'PATCH', { answer: answer },
                        { Prefer: 'return=representation' }).then(function (rows) {
                        if (!rows.length) throw new Error('taken');
                    });
                })
                .then(function () { expect(conn, mine); });
        }).catch(fail);
    };

    function stop() {
        attempt++;
        clearTimeout(timer);
        clearTimeout(watchdog);
        if (pc) pc.close();
        if (stream) release(stream);
        pc = stream = current = null;
        $('remote').srcObject = $('local').srcObject = null;
        $('remote').controls = false;
        $('flip').hidden = true;
        document.body.classList.remove('calling');
    }
    // завершить и вернуться к ожиданию, оставив на экране причину
    function finish(text) {
        stop();
        $('stage').hidden = true;
        $('lobby').hidden = false;
        $('join').hidden = true;
        $('title').textContent = 'Звонок';
        status(text);
        var mine = attempt;
        timer = setTimeout(function () { if (mine === attempt) listen(); }, 6000);
    }
    $('end').onclick = function () {
        var call = current;
        forget(call);
        finish('Звонок завершён.');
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
    $('flip').onclick = flip;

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
    else account.restore().then(function (p) {
        if (p) enter(p);
        else $('login').hidden = false;
    }).catch(function () {
        $('login').hidden = false;
        status('Нет связи с базой. Обновите страницу.');
    });
})();
