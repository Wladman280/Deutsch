// Видео- и аудиозвонок учитель ↔ ученик внутри кабинета: в чате экран собеседника плавает поверх кабинета.
// Коды соединения передаются через таблицу calls, видео идёт напрямую или через TURN-сервер (WebRTC).
(function () {
    "use strict";
    var ICE = [{ urls: ['stun:stun.l.google.com:19302'] }];
    // Пароль ретранслятора выдаёт база. Если среди адресов нет порта 443, добавляем его: через 443 проходят сети,
    // где разрешён только веб-трафик. Если сервер порт не слушает, лишний адрес просто не ответит и ничему не мешает.
    function widen(turn) {
        if (!turn || !turn.urls) return turn;
        var urls = [].concat(turn.urls), host = '';
        for (var i = 0; i < urls.length; i++) {
            var m = /^turns?:(\[[^\]]+\]|[^:?\/]+)(?::(\d+))?/.exec(urls[i]);
            if (!m) continue;
            if (m[2] === '443') return turn; // уже есть
            host = host || m[1];
        }
        if (!host) return turn;
        var named = /[a-z]/i.test(host) && host.charAt(0) !== '[';
        urls.push((named ? 'turns:' : 'turn:') + host + ':443?transport=tcp'); // с доменом можно шифровать, по IP нет
        return { urls: urls, username: turn.username, credential: turn.credential };
    }
    var me = null, hooks = {};
    var pc = null, stream = null, timer = null;
    var attempt = 0; // растёт при каждом новом или завершённом звонке
    var facing = 'user'; // 'user' передняя камера, 'environment' задняя
    var current = null; // идущий вызов: { callId, student, name, video, outgoing }
    var relayState = ''; // '' ретранслятор отвечает, иначе причина, почему нет
    var watchdog = null;
    var heavy = 0; // сколько файлов сейчас передаётся в чате: пока >0, видео экономит канал
    var bye = null, lossTimer = null; // служебный канал собеседника; отсчёт до начала восстановления
    var RECOVER_MS = 90000, ROUND_MS = 25000; // сколько всего держим попытки и сколько ждём один круг
    var ui = true, uiTimer = null; // видны ли кнопки поверх видео
    var sharing = null; // идущая демонстрация моего экрана: { track, camera: была ли включена камера, had: была ли она }
    var swapped = false; // true: на весь экран я, а собеседник в маленьком окне
    var pipSpot = { x: 1, y: 1 }, pipDrag = null, pipMoved = false, PIP_EDGE = 14; // угол маленького окна: 0 левый/верхний, 1 правый/нижний
    var meter = null, stats = null; // замер трафика идущего звонка
    // ?relay=1: проверка, что звонок идёт через TURN (читаем сразу, потом адрес меняется)
    var forceRelay = new URLSearchParams(location.search).get('relay') === '1';
    var $ = function (id) { return document.getElementById(id); };
    function status(text) { $('callstatus').textContent = text; }
    function teacher() { return me.role !== 'student'; }

    // повторять step, пока он не вернёт true или звонок не сменится
    function poll(step) {
        var mine = attempt;
        clearTimeout(timer);
        (function again() {
            step().catch(function () { if (mine === attempt) status('Нет связи с базой, повторяю…'); return false; }).then(function (done) {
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
    // --- демонстрация экрана: видеодорожка камеры заменяется экраном, новое соединение не нужно ---
    // отправитель видео есть всегда: в видеозвонке без камеры его создаёт пустой transceiver
    function videoSender(conn) {
        var t = conn.getTransceivers().filter(function (x) { return x.receiver.track && x.receiver.track.kind === 'video'; })[0];
        return t && t.sender;
    }
    // собеседник узнаёт о показе экрана по служебному каналу и перестаёт обрезать картинку по краям
    function announce() {
        if (!bye || bye.readyState !== 'open') return;
        try { bye.send(sharing ? 'screen:on' : 'screen:off'); } catch (e) {}
    }
    function remoteScreen(on) {
        $('remote').classList.toggle('screen', on);
        if (current && current.connected) status(on ? 'Собеседник показывает экран.' : 'Соединено.');
        // на телефоне своё окно закрывает часть чужого экрана: прячем его, вернуть можно кнопкой
        $('hideself').hidden = !on;
        hideSelf(on && isPhone());
    }
    function isPhone() {
        var ua = navigator.userAgent || '';
        return (navigator.userAgentData && navigator.userAgentData.mobile) || /Android|iPhone|iPod|Mobile/i.test(ua);
    }
    function hideSelf(value) {
        if (value && swapped) swap(); // иначе спрятали бы весь экран собеседника
        $('callview').classList.toggle('noself', !!value);
        $('hideself').textContent = value ? '🙂 Показать себя' : '🙈 Скрыть себя';
    }
    // как выглядит моё окно: экран целиком и без зеркала, камера — как в зеркале
    function look() {
        $('local').classList.toggle('screen', !!sharing);
        $('local').classList.toggle('mirror', !sharing && facing === 'user');
        $('share').textContent = sharing ? '🖥 Остановить показ' : '🖥 Показать экран';
        $('share').classList.toggle('on', !!sharing);
        $('cam').hidden = !!sharing || !(current && current.video);
        if (sharing) $('flip').hidden = true;
    }
    // телефоны и планшеты (iPad под видом компьютера тоже) экран показывать не умеют, хотя браузер иногда заявляет обратное
    function canShare() {
        var ua = navigator.userAgent || '';
        var touchMac = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
        var phone = (navigator.userAgentData && navigator.userAgentData.mobile) || /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua) || touchMac;
        return !phone && !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
    }
    function share() {
        if (sharing) return unshare();
        var mine = attempt, s = stream, conn = pc;
        var sender = conn && videoSender(conn);
        if (!s || !sender) return;
        $('share').disabled = true;
        navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }).then(function (got) {
            var track = got.getVideoTracks()[0];
            if (mine !== attempt || !track) { if (track) track.stop(); return; }
            var old = s.getVideoTracks()[0];
            if (old) { s.removeTrack(old); old.stop(); } // камеру отпускаем: её индикатор не должен гореть
            if ('contentHint' in track) track.contentHint = 'detail'; // чёткость текста важнее плавности
            s.addTrack(track);
            sharing = { track: track, camera: old ? old.enabled : true, had: !!old };
            track.onended = function () { if (mine === attempt && sharing && sharing.track === track) unshare(); }; // кнопка «Прекратить доступ» в браузере
            look();
            $('local').srcObject = s;
            $('local').play().catch(function () {});
            announce();
            minimize(); // окно звонка уходит в угол и не закрывает показываемый экран
            return (pc && videoSender(pc) || sender).replaceTrack(track);
        }).catch(function (e) {
            if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return; // человек передумал
            status('Не удалось показать экран.');
        }).then(function () { $('share').disabled = false; });
    }
    function unshare() {
        var mine = attempt, s = stream, sh = sharing;
        if (!sh || !s) return;
        sharing = null;
        s.removeTrack(sh.track);
        sh.track.stop();
        look();
        announce();
        var back = sh.had
            ? navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } }).then(function (got) { return got.getVideoTracks()[0]; }).catch(function () { status('Камера недоступна.'); return null; })
            : Promise.resolve(null);
        return back.then(function (track) {
            if (mine !== attempt) { if (track) track.stop(); return; }
            if (track) { track.enabled = sh.camera; s.addTrack(track); }
            $('local').srcObject = s;
            $('local').play().catch(function () {});
            look();
            offerFlip(mine);
            var sender = pc && videoSender(pc);
            return sender && sender.replaceTrack(track);
        }).catch(function () {});
    }
    // --- окно поверх всех: видео собеседника (или его экран) в системном окошке, когда браузер свёрнут ---
    function canFloat() {
        var v = $('remote');
        return !!(document.pictureInPictureEnabled && v.requestPictureInPicture || v.webkitSupportsPresentationMode && v.webkitSupportsPresentationMode('picture-in-picture'));
    }
    function floating() {
        var v = $('remote');
        return document.pictureInPictureElement === v || v.webkitPresentationMode === 'picture-in-picture';
    }
    function float() {
        var v = $('remote');
        if (floating()) {
            if (document.pictureInPictureElement) return document.exitPictureInPicture().catch(function () {});
            return v.webkitSetPresentationMode('inline');
        }
        if (!v.srcObject || !v.videoWidth) return status('Видео собеседника ещё не появилось.');
        var open = v.requestPictureInPicture ? v.requestPictureInPicture() : Promise.resolve(v.webkitSetPresentationMode('picture-in-picture'));
        open.catch(function () { status('Окно поверх не открылось.'); });
    }
    // Chrome сам открывает окно, когда уходишь из вкладки во время звонка; из окошка можно выключить микрофон и завершить звонок
    function mediaKeys(on) {
        if (!navigator.mediaSession) return;
        var actions = {
            enterpictureinpicture: function () { if (current && current.video && !floating()) float(); },
            togglemicrophone: function () { toggle($('mic'), 'audio', 'микрофон'); },
            hangup: function () { hangup(); }
        };
        Object.keys(actions).forEach(function (name) {
            try { navigator.mediaSession.setActionHandler(name, on ? actions[name] : null); } catch (e) {} // не все браузеры знают эти действия
        });
    }
    function connected(conn) { return conn.connectionState === 'connected'; }
    // сколько адресов каждого вида в описании связи: прямые (host), внешние (srflx), через сервер (relay)
    function kinds(desc) {
        var n = { host: 0, srflx: 0, relay: 0 };
        ((desc && desc.sdp) || '').split('\n').forEach(function (line) {
            var m = /^a=candidate:.* typ (host|srflx|relay)/.exec(line);
            if (m) n[m[1]]++;
        });
        return n;
    }
    // короткая справка для сообщения об ошибке: по ней видно, на чьей стороне не хватает адресов
    function diag(conn) {
        if (!conn) return '';
        var a = kinds(conn.localDescription), b = kinds(conn.remoteDescription);
        return 'у вас адресов: прямых ' + a.host + ', внешних ' + a.srflx + ', через сервер ' + a.relay +
            '; у собеседника: ' + b.host + ', ' + b.srflx + ', ' + b.relay + '; проверка связи: ' + conn.iceConnectionState;
    }
    function why(conn) {
        var d = diag(conn);
        return 'Не удалось соединиться. ' + (relayState || 'Попробуйте другую сеть или Телемост.') + (d ? ' (' + d + ')' : '');
    }
    // пока чат передаёт файлы, видео уходит с пониженным битрейтом, чтобы голос и картинка не рвались
    var SLIM_BITRATE = 250000;
    function shape() {
        if (!pc || !pc.getSenders) return;
        pc.getSenders().forEach(function (sender) {
            if (!sender.track || sender.track.kind !== 'video' || !sender.getParameters) return;
            var params = sender.getParameters();
            if (!params.encodings || !params.encodings.length) params.encodings = [{}];
            params.encodings.forEach(function (e) {
                if (heavy) e.maxBitrate = SLIM_BITRATE;
                else delete e.maxBitrate;
            });
            sender.setParameters(params).catch(function () {});
        });
    }
    // сетевое соединение; камера и микрофон (s) от него не зависят, поэтому при обрыве его можно собрать заново
    function makePc(mine, video, s, turn) {
        var config = { iceServers: turn ? ICE.concat([turn]) : ICE };
        if (forceRelay) config.iceTransportPolicy = 'relay';
        var conn = pc = new RTCPeerConnection(config);
        s.getTracks().forEach(function (t) { conn.addTrack(t, s); });
        // видеозвонок без своей камеры: чужое видео всё равно принимаем
        if (video && !s.getVideoTracks().length) conn.addTransceiver('video');
        conn.ontrack = function (e) {
            if ($('remote').srcObject !== e.streams[0]) $('remote').srcObject = e.streams[0];
            $('remote').play().catch(function () { $('remote').controls = true; });
        };
        conn.onconnectionstatechange = function () {
            if (mine !== attempt) return;
            var state = conn.connectionState, was = current && current.connected;
            $('callview').classList.toggle('live', state === 'connected' && video);
            setUi(true); // при любой смене состояния кнопки видны; в идущем видеозвонке спрячутся сами через 4 секунды
            if (state === 'connected') { clearTimeout(watchdog); recovered(); status('Соединено.'); measure(conn, mine); if (heavy) shape(); }
            // после первого соединения обрыв не конец звонка: пробуем восстановить
            else if (state === 'failed') { if (was) lost(true); else status(why(conn)); }
            else if (state === 'disconnected') { if (was) lost(false); else status('Связь прервалась или собеседник вышел.'); }
        };
        return conn;
    }
    function prepare(video) {
        var mine = ++attempt;
        clearTimeout(timer);
        $('callview').hidden = false;
        expand();
        if (hooks.changed) hooks.changed();
        $('callname').textContent = current.name;
        $('calltime').textContent = $('callnet').textContent = $('callwaiting').textContent = '';
        $('netbtn').hidden = $('netinfo').hidden = true;
        $('netinfo').textContent = '';
        $('mic').textContent = 'Выключить микрофон';
        $('cam').textContent = 'Выключить камеру';
        $('cam').hidden = !video;
        $('flip').hidden = true;
        sharing = null;
        $('share').hidden = true;
        $('float').hidden = true;
        $('share').disabled = false;
        $('remote').classList.remove('screen');
        $('hideself').hidden = true;
        hideSelf(false);
        look();
        facing = 'user';
        $('local').classList.add('mirror');
        document.querySelector('.videos').classList.toggle('audio', !video);
        $('callview').classList.toggle('voice', !video);
        $('callview').classList.remove('live');
        swapped = false;
        pipSpot = { x: 1, y: 1 };
        $('callview').classList.remove('swapped');
        setUi(true);
        status('Разрешите доступ к ' + (video ? 'камере и микрофону…' : 'микрофону…'));
        // пароль ретранслятора (TURN) выдаёт база; без него пробуем соединиться напрямую
        var relay = api('/rest/v1/rpc/turn_credentials', 'POST', {}).then(widen).catch(function () { return null; });
        return Promise.all([media(video), relay]).then(function (got) {
            var s = got[0], turn = got[1];
            if (mine !== attempt) {
                release(s);
                throw new Error('cancelled');
            }
            stream = s;
            $('local').srcObject = s;
            $('local').play().catch(function () {});
            placePip();
            offerFlip(mine);
            // показать экран можно в видеозвонке и только там, где браузер это умеет (компьютер; телефоны чаще нет)
            $('share').hidden = !(video && canShare());
            $('float').hidden = !(video && canFloat());
            mediaKeys(video);
            relayState = turn ? '' : 'Сервер-ретранслятор (TURN) не настроен в базе: сообщите администратору.';
            makePc(mine, video, s, turn);
            return mine;
        });
    }
    // служебный канал: трубку собеседник кладёт сообщением «bye». Закрытие канала без него: обрыв сети
    // или собеседник пересобирает соединение, поэтому после первого соединения это не конец звонка
    function hangupSignal(channel, mine) {
        bye = channel;
        channel.onmessage = function (e) {
            if (mine !== attempt) return;
            if (e.data === 'bye') finish('Собеседник завершил звонок.');
            else if (e.data === 'screen:on' || e.data === 'screen:off') remoteScreen(e.data === 'screen:on');
        };
        channel.onopen = announce; // после восстановления связи собеседник снова узнаёт, показываю ли я экран
        channel.onclose = function () {
            if (mine !== attempt) return;
            if (current && current.connected) return lost(true);
            finish('Собеседник завершил звонок.');
        };
    }
    function healthy() {
        return !!(pc && connected(pc) && bye && bye.readyState === 'open');
    }
    function goodbye() {
        if (!bye || bye.readyState !== 'open') return false;
        try { bye.send('bye'); return true; } catch (e) { return false; }
    }
    function expect(conn, mine) {
        clearTimeout(watchdog);
        watchdog = setTimeout(function () {
            if (mine === attempt && !connected(conn)) status(why(conn));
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
        var ping = function (value) { window.pushPing({ kind: 'call', student_id: call.student }); return value; };
        if (!teacher()) return api('/rest/v1/rpc/student_call', 'POST', { p_offer: offer }).then(ping);
        return api('/rest/v1/calls?student_id=eq.' + call.student, 'DELETE').then(function () {
            // учитель звонит админу из собственной комнаты: вызов помечен как «от ученика», чтобы админ его увидел
            return api('/rest/v1/calls', 'POST', { student_id: call.student, offer: offer, from_student: call.student === me.id },
                { Prefer: 'return=representation' });
        }).then(function (created) { ping(); return created[0].call_id; });
    }

    // student: чей звонок (для ученика это он сам), name: кого показать на экране
    function start(video, student, name) {
        if (current) return expand();
        var call = current = { student: student, name: name, callId: null, video: video, outgoing: true };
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
                status('Ждём ответа: ' + (call.name || 'собеседник') + '…'); // имя того, кому звоним, а не угадывание по своей роли
                var started = Date.now();
                poll(function () {
                    if (Date.now() - started > 5 * 60000) {
                        status('Никто не ответил. Нажмите «Завершить» и позвоните снова.');
                        return Promise.resolve(true);
                    }
                    return api('/rest/v1/calls?select=answer&call_id=eq.' + id).then(function (rows) {
                        if (mine !== attempt) return true;
                        if (!rows[0]) { call.declined = true; finish('Звонок отклонён или отменён.'); return true; }
                        if (!rows[0].answer) return false;
                        call.answered = true;
                        status('Соединяю…');
                        return conn.setRemoteDescription(JSON.parse(rows[0].answer)).then(function () {
                            expect(conn, mine);
                            watchGone(call, conn, mine, started); // строку не удаляем: по её исчезновению поймём, что собеседник сбросил звонок
                            return true;
                        });
                    });
                });
            });
        }).catch(function (e) { if (current === call) fail(e); });
    }
    function answer(found, name) {
        if (!found || current) return;
        var video = /(^|\n)m=video /.test(JSON.parse(found.offer).sdp);
        var call = current = { student: found.student_id, name: name, callId: found.call_id, video: video, outgoing: false };
        prepare(video).then(function (mine) {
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
                .then(function () {
                    expect(conn, mine);
                    watchGone(call, conn, mine, Date.parse(found.created_at) || Date.now());
                });
        }).catch(function (e) { if (current === call) fail(e); });
    }
    // пока связь не установилась, собеседник мог сбросить звонок: его «bye» ещё некуда идти, зато строка вызова
    // в базе исчезает. Ученик видит строку только 5 минут после создания, поэтому старые вызовы не проверяем
    function watchGone(call, conn, mine, since) {
        if (Date.now() - since > 4 * 60000) return;
        var ticks = 0, id = setInterval(function () {
            if (mine !== attempt || connected(conn) || ++ticks > 20) return clearInterval(id);
            api('/rest/v1/calls?select=call_id&call_id=eq.' + call.callId).then(function (rows) {
                if (mine !== attempt || connected(conn) || rows.length) return;
                clearInterval(id);
                finish('Собеседник завершил звонок.');
            }).catch(function () {});
        }, 2000);
    }


    // --- восстановление после обрыва сети ---
    // Как только связь прервалась, звонивший заново отправляет предложение через ту же таблицу calls,
    // а второй собеседник сам находит его и отвечает: без нового «входящего звонка». Камера и микрофон остаются.
    function dropPc() {
        if (bye) { bye.onclose = bye.onmessage = null; bye = null; }
        if (pc) {
            pc.onconnectionstatechange = pc.ontrack = pc.ondatachannel = null;
            pc.close();
            pc = null;
        }
    }
    function turnCreds() {
        return api('/rest/v1/rpc/turn_credentials', 'POST', {}).then(widen).catch(function () { return null; });
    }
    function giveUp() {
        finish('Связь потеряна. Позвоните снова.');
        return Promise.resolve(true);
    }
    // связь прервалась (fast: уже точно, иначе ждём 4 секунды: короткий обрыв браузер часто лечит сам)
    function lost(fast) {
        var call = current;
        if (!call || !call.connected) return;
        if (!call.recovering) {
            call.recovering = true;
            call.lostAt = Date.now();
            $('callview').classList.remove('live');
            setUi(true);
            status(navigator.onLine === false ? 'Нет интернета. Жду, чтобы продолжить звонок…' : 'Связь прервалась, восстанавливаю…');
        }
        if (call.rounds) return; // круг уже идёт, он сам повторится
        clearTimeout(lossTimer);
        lossTimer = setTimeout(recover, fast ? 0 : 4000);
    }
    // связь вернулась
    function recovered() {
        var call = current;
        clearTimeout(lossTimer);
        if (!call || !call.recovering) return;
        call.recovering = call.rounds = false;
        call.lostAt = 0;
    }
    function waitFor(conn, mine) {
        clearTimeout(watchdog);
        watchdog = setTimeout(function () {
            if (mine === attempt && current && !connected(conn)) recover();
        }, ROUND_MS);
    }
    // один круг: собрать соединение заново и обменяться предложением и ответом
    function recover() {
        var call = current;
        if (!call || !call.connected || !stream) return;
        clearTimeout(lossTimer);
        if (!call.rounds && healthy()) { // сеть вернулась сама
            recovered();
            $('callview').classList.toggle('live', call.video);
            status('Соединено.');
            return setUi(true);
        }
        if (Date.now() - call.lostAt > RECOVER_MS) return giveUp();
        var mine = ++attempt, video = call.video, conn = null, placed = 0;
        clearTimeout(timer);
        clearTimeout(watchdog);
        call.rounds = true;
        dropPc();
        status('Связь прервалась, восстанавливаю…');
        // звонивший отправляет новое предложение и ждёт ответ
        function redial() {
            if (conn) {
                if (Date.now() - placed > ROUND_MS) { recover(); return Promise.resolve(true); }
                return api('/rest/v1/calls?select=answer&call_id=eq.' + call.callId).then(function (rows) {
                    if (mine !== attempt) return true;
                    if (!rows[0]) { finish('Собеседник завершил звонок.'); return true; }
                    if (!rows[0].answer) return false;
                    return conn.setRemoteDescription(JSON.parse(rows[0].answer)).then(function () {
                        waitFor(conn, mine);
                        forget(call);
                        return true;
                    });
                });
            }
            dropPc();
            return turnCreds().then(function (turn) {
                still(mine);
                var c = makePc(mine, video, stream, turn);
                hangupSignal(c.createDataChannel('bye'), mine);
                return c.createOffer().then(function (o) { return describe(c, o); }).then(function (offer) {
                    still(mine);
                    return place(offer, call);
                }).then(function (id) {
                    call.callId = id;
                    if (mine !== attempt) { forget(call); still(mine); }
                    conn = c;
                    placed = Date.now();
                    return false;
                });
            });
        }
        // второй собеседник ищет свежее предложение и отвечает на него
        function listen() {
            var query = '/rest/v1/calls?select=*&answer=is.null&student_id=eq.' + call.student +
                (!teacher() || call.student === me.id ? '&from_student=is.false' : '&from_student=is.true');
            return api(query).then(function (rows) {
                if (mine !== attempt) return true;
                var found = rows.filter(function (r) { return r.call_id !== call.callId; })[0];
                if (!found) return false;
                dropPc();
                return turnCreds().then(function (turn) {
                    still(mine);
                    var c = makePc(mine, video, stream, turn);
                    c.ondatachannel = function (e) { hangupSignal(e.channel, mine); };
                    return c.setRemoteDescription(JSON.parse(found.offer))
                        .then(function () { return c.createAnswer(); })
                        .then(function (a) { return describe(c, a); })
                        .then(function (answer) {
                            still(mine);
                            if (!teacher()) return api('/rest/v1/rpc/answer_call', 'POST', { p_call_id: found.call_id, p_answer: answer });
                            return api('/rest/v1/calls?answer=is.null&call_id=eq.' + found.call_id, 'PATCH', { answer: answer },
                                { Prefer: 'return=representation' }).then(function (done) {
                                if (!done.length) throw new Error('taken');
                            });
                        }).then(function () {
                            call.callId = found.call_id;
                            waitFor(c, mine);
                            return true;
                        });
                });
            });
        }
        poll(function () {
            if (Date.now() - call.lostAt > RECOVER_MS) return giveUp();
            if (navigator.onLine === false) { status('Нет интернета. Жду, чтобы продолжить звонок…'); return Promise.resolve(false); }
            return call.outgoing ? redial() : listen();
        });
    }
    window.addEventListener('offline', function () { lost(false); });
    window.addEventListener('online', function () { if (current && current.recovering) lost(true); });


    // --- трафик ---
    function bytes(n) {
        return n < 1048576 ? Math.round(n / 1024) + ' КБ' : (n / 1048576).toFixed(1).replace('.', ',') + ' МБ';
    }
    function clock(seconds) {
        var h = Math.floor(seconds / 3600), m = Math.floor(seconds / 60) % 60, s = seconds % 60;
        return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }
    var NETWORKS = { wifi: 'Wi-Fi', cellular: 'мобильная сеть', ethernet: 'кабель', vpn: 'VPN' };
    // пара адресов, по которой сейчас идут данные
    function selected(report) {
        var pair = null;
        report.forEach(function (r) {
            if (r.type === 'transport' && r.selectedCandidatePairId) pair = report.get(r.selectedCandidatePairId) || pair;
        });
        if (pair) return pair;
        report.forEach(function (r) {
            if (r.type === 'candidate-pair' && (r.selected || (r.nominated && r.state === 'succeeded'))) pair = r;
        });
        return pair;
    }
    function sample(conn, mine) {
        return conn.getStats().then(function (report) {
            var pair = mine === attempt && stats && selected(report);
            if (!pair) return;
            var local = report.get(pair.localCandidateId) || {}, remote = report.get(pair.remoteCandidateId) || {};
            // при смене сети появляется новая пара: складываем все
            stats.pairs[pair.id] = { sent: pair.bytesSent || 0, received: pair.bytesReceived || 0 };
            var sent = 0, received = 0, now = Date.now();
            Object.keys(stats.pairs).forEach(function (id) {
                sent += stats.pairs[id].sent;
                received += stats.pairs[id].received;
            });
            var passed = (now - stats.at) / 1000;
            var up = passed > 0 ? Math.max(0, sent - stats.sent) * 8 / 1000 / passed : 0;
            var down = passed > 0 ? Math.max(0, received - stats.received) * 8 / 1000 / passed : 0;
            Object.assign(stats, { sent: sent, received: received, at: now });
            stats.route = local.candidateType === 'relay' || remote.candidateType === 'relay' ? 'relay' : 'direct';
            stats.protocol = (local.candidateType === 'relay' && local.relayProtocol) || local.protocol || '';
            stats.network = local.networkType || (navigator.connection && navigator.connection.type) || '';
            if (stats.network === 'unknown') stats.network = '';
            show(up, down);
            if (now - stats.saved >= 30000) save();
        }).catch(function () {});
    }
    // таймер виден всем, а сведения о соединении только админу
    function show(up, down) {
        $('calltime').textContent = clock(Math.round((Date.now() - stats.started) / 1000));
        // способ соединения виден всем; объём трафика и подробности только админу
        var route = stats.route === 'relay' ? 'Через сервер' : 'Напрямую';
        $('callnet').textContent = (stats.route === 'relay' ? '🔁 ' : '🔗 ') + route;
        if (me.role !== 'admin') return;
        var total = bytes(stats.sent + stats.received);
        $('netbtn').hidden = false;
        $('netbtn').textContent = '📊 ' + total;
        $('callnet').textContent = (stats.route === 'relay' ? '🔁 ' : '🔗 ') + route + ' · ' + total;
        $('netinfo').textContent = [
            'Соединение: ' + (stats.route === 'relay' ? 'через сервер (TURN)' : 'напрямую'),
            'Протокол: ' + (stats.protocol.toUpperCase() || 'неизвестен'),
            'Ваша сеть: ' + (NETWORKS[stats.network] || 'браузер не сообщает'),
            'Отправлено: ' + bytes(stats.sent) + ' (' + Math.round(up) + ' кбит/с)',
            'Получено: ' + bytes(stats.received) + ' (' + Math.round(down) + ' кбит/с)',
            'Всего: ' + total
        ].join('\n');
    }
    // журнал ведёт только устройство учителя или админа: в каждом звонке он участвует
    function save() {
        if (!stats || !teacher()) return;
        stats.saved = Date.now();
        api('/rest/v1/rpc/log_call', 'POST', {
            p_id: stats.id, p_student: stats.student, p_video: stats.video, p_outgoing: stats.outgoing,
            p_seconds: Math.round((Date.now() - stats.started) / 1000),
            p_route: stats.route, p_protocol: stats.protocol, p_network: stats.network.slice(0, 20),
            p_sent: stats.sent, p_received: stats.received
        }).catch(function () {}); // пока не выполнен db/traffic.sql, журнала нет
    }
    function measure(conn, mine) {
        if (stats) { // соединение собрано заново: счётчики продолжаются
            current.connected = true;
            clearInterval(meter);
            meter = setInterval(function () { sample(conn, mine); }, 2000);
            return;
        }
        current.connected = true;
        var now = Date.now();
        stats = {
            id: crypto.randomUUID(), student: current.student, video: current.video, outgoing: current.outgoing,
            started: now, at: now, saved: 0, pairs: {}, sent: 0, received: 0, route: '', protocol: '', network: ''
        };
        var first = true;
        var step = function () {
            sample(conn, mine).then(function () {
                if (first && mine === attempt && stats && stats.route) { first = false; save(); }
            });
        };
        step();
        meter = setInterval(step, 2000);
    }

    // --- запись о звонке в чате ---
    // пишет только звонивший, поэтому запись одна; обычное сообщение, отдельной таблицы не нужно
    function record() {
        var call = current;
        if (!call || !call.outgoing || !call.callId) return Promise.resolve();
        var icon = call.video ? '🎥 ' : '📞 ', text;
        if (call.connected) {
            var s = Math.max(1, Math.round((Date.now() - stats.started) / 1000));
            text = (call.video ? 'Видеозвонок' : 'Аудиозвонок') + ', ' + (s < 60 ? s + ' с' : Math.round(s / 60) + ' мин') +
                (stats.route ? (stats.route === 'relay' ? ', через сервер' : ', напрямую') : '');
        } else if (call.declined) {
            text = call.video ? 'Видеозвонок отклонён' : 'Звонок отклонён';
        } else if (call.answered) {
            text = 'Не удалось соединиться';
        } else {
            text = call.video ? 'Пропущенный видеозвонок' : 'Пропущенный звонок';
        }
        return api('/rest/v1/messages', 'POST', { student_id: call.student, body: icon + text }).catch(function () {});
    }

    // --- окно звонка ---
    // доли свободного места: 1, 0 — правый верхний угол; так окно не пропадает при смене размеров экрана
    var spot = { x: 1, y: 0 }, drag = null, dragged = false, EDGE = 8;
    // видимая часть экрана: клавиатура телефона уменьшает её и сдвигает страницу
    function area() {
        var v = window.visualViewport, page = document.documentElement;
        var left = v ? v.offsetLeft : 0, top = v ? v.offsetTop : 0;
        var width = v ? v.width : page.clientWidth, height = v ? v.height : page.clientHeight;
        var box = $('callview');
        return {
            left: left + EDGE, top: top + EDGE,
            width: Math.max(0, width - box.offsetWidth - 2 * EDGE),
            height: Math.max(0, height - box.offsetHeight - 2 * EDGE)
        };
    }
    function dock() {
        var box = $('callview');
        if (box.hidden || !box.classList.contains('mini')) return;
        var a = area();
        box.style.left = a.left + spot.x * a.width + 'px';
        box.style.top = a.top + spot.y * a.height + 'px';
    }
    function undock() {
        drag = null;
        $('callview').classList.remove('mini');
        $('callview').style.left = $('callview').style.top = '';
    }
    // кнопки и шапка поверх видео: по нажатию на экран появляются, через 4 секунды прячутся (только в идущем видеозвонке)
    function setUi(on) {
        clearTimeout(uiTimer);
        ui = on;
        $('callview').classList.toggle('ui', on);
        if (on && $('callview').classList.contains('live') && !$('callview').classList.contains('mini')) {
            uiTimer = setTimeout(function () { setUi(false); }, 4000);
        }
        placePip();
    }
    // маленькое окно: своё видео (или собеседника, если экраны поменяли местами) в одном из четырёх углов
    function placePip() {
        var view = $('callview'), videos = document.querySelector('.videos');
        var local = $('local'), remote = $('remote');
        var alone = view.hidden || view.classList.contains('mini') || view.classList.contains('voice') ||
            !stream || !stream.getVideoTracks().length;
        var pip = swapped ? remote : local, other = swapped ? local : remote;
        other.classList.remove('pip');
        other.style.left = other.style.top = '';
        if (alone) {
            pip.classList.remove('pip');
            pip.style.left = pip.style.top = '';
            return;
        }
        pip.classList.add('pip');
        var top = document.querySelector('.call-top'), bar = document.querySelector('.call-controls');
        // пока кнопки видны, окно держится от них подальше; когда спрятаны, остаётся только отступ под вырез и полосу жестов
        var insetTop = ui ? top.offsetHeight : parseFloat(getComputedStyle(top).paddingTop) || 0;
        var insetBottom = ui ? bar.offsetHeight : parseFloat(getComputedStyle(bar).paddingBottom) || 0;
        var minTop = insetTop + PIP_EDGE, minLeft = PIP_EDGE;
        var maxLeft = videos.clientWidth - pip.offsetWidth - PIP_EDGE;
        var maxTop = videos.clientHeight - pip.offsetHeight - PIP_EDGE - insetBottom;
        pip.style.left = Math.max(minLeft, pipSpot.x ? maxLeft : minLeft) + 'px';
        pip.style.top = Math.max(minTop, pipSpot.y ? maxTop : minTop) + 'px';
    }
    // нажатие на маленькое окно меняет экраны местами, как в WhatsApp
    function swap() {
        swapped = !swapped;
        $('callview').classList.toggle('swapped', swapped);
        placePip();
    }
    function expand() {
        undock();
        document.body.classList.add('call-full');
        setUi(true);
    }
    function minimize() {
        if (!current) return;
        $('callview').classList.add('mini');
        clearTimeout(uiTimer);
        placePip();
        $('netinfo').hidden = true;
        document.body.classList.remove('call-full');
        if (hooks.minimized) hooks.minimized(current.student);
        dock();
    }
    function stop() {
        attempt++;
        clearTimeout(timer);
        clearTimeout(watchdog);
        clearInterval(meter);
        clearTimeout(lossTimer);
        heavy = 0;
        save();
        var written = record();
        var graceful = bye && bye.readyState === 'open', old = pc;
        bye = null;
        if (old) {
            if (graceful) setTimeout(function () { old.close(); }, 300); // чтобы «bye» успел уйти
            else old.close();
        }
        if (stream) release(stream);
        pc = stream = current = stats = sharing = null;
        $('remote').srcObject = $('local').srcObject = null;
        $('remote').controls = false;
        $('flip').hidden = true;
        $('share').hidden = true;
        $('float').hidden = true;
        mediaKeys(false);
        if (document.pictureInPictureElement) document.exitPictureInPicture().catch(function () {});
        $('remote').classList.remove('screen');
        $('local').classList.remove('screen');
        $('hideself').hidden = true;
        $('callview').classList.remove('noself');
        $('callview').hidden = true;
        undock();
        clearTimeout(uiTimer);
        swapped = false;
        $('callview').classList.remove('swapped', 'ui', 'live');
        placePip();
        document.body.classList.remove('call-full');
        if (hooks.changed) hooks.changed();
        return written;
    }
    // завершить и вернуться в чат с тем, с кем говорили
    function finish(text) {
        var peer = current && current.student;
        forget(current); // убрать вызов из базы (если уже убран, ничего не случится)
        stop();
        if (hooks.ended) hooks.ended(peer, text);
    }
    function hangup() {
        if (!current) return;
        forget(current);
        goodbye(); // говорим собеседнику «bye», иначе он примет это за обрыв сети и будет восстанавливать звонок
        finish('Звонок завершён.');
    }
    function toggle(button, kind, word) {
        if (!stream) return;
        stream.getTracks().filter(function (t) { return t.kind === kind; }).forEach(function (t) {
            t.enabled = !t.enabled;
            button.textContent = (t.enabled ? 'Выключить ' : 'Включить ') + word;
        });
    }
    $('end').onclick = hangup;
    $('mic').onclick = function () { toggle(this, 'audio', 'микрофон'); };
    $('cam').onclick = function () { toggle(this, 'video', 'камеру'); };
    $('flip').onclick = flip;
    $('share').onclick = share;
    $('float').onclick = float;
    $('hideself').onclick = function () { hideSelf(!$('callview').classList.contains('noself')); };
    $('callback').onclick = minimize;
    $('netbtn').onclick = function () { $('netinfo').hidden = !$('netinfo').hidden; };
    // нажатие на свёрнутый звонок разворачивает его, а перетаскивание двигает
    $('callview').addEventListener('click', function (e) {
        if (this.classList.contains('mini')) {
            if (!dragged && !e.target.closest('button')) expand();
            return;
        }
        if (pipMoved || e.target.closest('button, pre, .call-top, .call-controls')) return;
        if (e.target.classList.contains('pip')) return swap();
        // в видеозвонке нажатие на экран показывает или прячет кнопки; пока связи нет, они всегда на месте
        if (this.classList.contains('live')) setUi(!ui);
    });
    // перетаскивание маленького окна: отпустили — оно прилипает к ближайшему углу
    var videos = document.querySelector('.videos');
    videos.addEventListener('pointerdown', function (e) {
        pipMoved = false;
        if (!e.target.classList.contains('pip') || e.button) return;
        pipDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: e.target.offsetLeft, top: e.target.offsetTop, el: e.target };
    });
    videos.addEventListener('pointermove', function (e) {
        if (!pipDrag || e.pointerId !== pipDrag.id) return;
        var dx = e.clientX - pipDrag.x, dy = e.clientY - pipDrag.y;
        if (!pipMoved && Math.abs(dx) + Math.abs(dy) < 8) return; // дрожание пальца — это ещё нажатие
        var el = pipDrag.el;
        if (!pipMoved) {
            el.setPointerCapture(e.pointerId);
            el.classList.add('dragging');
        }
        pipMoved = true;
        el.style.left = Math.min(videos.clientWidth - el.offsetWidth, Math.max(0, pipDrag.left + dx)) + 'px';
        el.style.top = Math.min(videos.clientHeight - el.offsetHeight, Math.max(0, pipDrag.top + dy)) + 'px';
    });
    ['pointerup', 'pointercancel'].forEach(function (type) {
        videos.addEventListener(type, function () {
            if (!pipDrag) return;
            var el = pipDrag.el;
            pipDrag = null;
            el.classList.remove('dragging');
            if (!pipMoved) return;
            pipSpot = {
                x: el.offsetLeft + el.offsetWidth / 2 > videos.clientWidth / 2 ? 1 : 0,
                y: el.offsetTop + el.offsetHeight / 2 > videos.clientHeight / 2 ? 1 : 0
            };
            placePip();
        });
    });
    $('callview').addEventListener('pointerdown', function (e) {
        dragged = false;
        if (!this.classList.contains('mini') || e.target.closest('button') || e.button) return;
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: this.offsetLeft, top: this.offsetTop };
    });
    $('callview').addEventListener('pointermove', function (e) {
        if (!drag || e.pointerId !== drag.id) return;
        var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!dragged && Math.abs(dx) + Math.abs(dy) < 8) return; // дрожание пальца — это ещё нажатие
        if (!dragged) this.setPointerCapture(e.pointerId);
        dragged = true;
        var a = area();
        var share = function (at, from, size) { return size ? Math.min(1, Math.max(0, (at - from) / size)) : 0; };
        spot = { x: share(drag.left + dx, a.left, a.width), y: share(drag.top + dy, a.top, a.height) };
        dock();
    });
    ['pointerup', 'pointercancel'].forEach(function (type) {
        $('callview').addEventListener(type, function () { drag = null; });
    });
    // касание плавающего экрана не должно убирать клавиатуру, пока пишут сообщение
    $('callview').addEventListener('mousedown', function (e) {
        if (this.classList.contains('mini')) e.preventDefault();
    });
    window.addEventListener('resize', function () { dock(); placePip(); });
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', dock);
        window.visualViewport.addEventListener('scroll', dock);
    }
    // окно меняет высоту, когда появляются время и строки состояния
    if (window.ResizeObserver) new ResizeObserver(function () { dock(); placePip(); }).observe($('callview'));
    // случайное закрытие или переход на другую страницу оборвали бы разговор
    window.addEventListener('beforeunload', function (e) {
        if (!current) return;
        e.preventDefault();
        e.returnValue = '';
    });

    // вкладку закрыли или перешли на другую страницу: собеседнику не нужно ждать восстановления связи
    window.addEventListener('pagehide', goodbye);

    window.calls = {
        // events: minimized(student), ended(student, text), changed() — звонок начался или кончился
        init: function (profile, events) { me = profile; hooks = events; },
        active: function () { return current; },
        supported: function () { return !!(window.RTCPeerConnection && navigator.mediaDevices); },
        start: start,
        answer: answer,
        expand: expand,
        // завершить без перехода в чат: перед другим звонком или выходом из кабинета
        drop: function () {
            if (!current) return Promise.resolve();
            goodbye();
            var done = forget(current);
            return Promise.all([done, stop()]);
        },
        // чат начал или закончил передачу файла: на это время видео экономит канал
        load: function (on) {
            var before = heavy;
            heavy = Math.max(0, heavy + (on ? 1 : -1));
            if (!heavy !== !before) shape();
        },
        // кто-то ещё звонит во время разговора: тихая строка без гудков
        waiting: function (text) { $('callwaiting').textContent = text; }
    };
})();
