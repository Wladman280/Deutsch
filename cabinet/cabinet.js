// Личный кабинет. Все права проверяет база, страница только показывает нужные разделы.
(function () {
    "use strict";
    var me = null, tab = '', chatWith = '', chatTimer = null, shown = 0;
    var ROLES = { admin: 'Админ', teacher: 'Учитель', student: 'Ученик' };
    var $ = function (id) { return document.getElementById(id); };
    function status(text) { $('status').textContent = text || ''; }
    function failed(e) { status('Не получилось: ' + ((e && e.message) || 'нет связи с базой')); }
    function rest(path, method, body, headers) { return api('/rest/v1/' + path, method, body, headers); }
    function rpc(name, body) { return rest('rpc/' + name, 'POST', body || {}); }
    function teacher() { return me.role !== 'student'; }

    function el(parent, tag, text, cls) {
        var n = document.createElement(tag);
        if (text) n.textContent = text;
        if (cls) n.className = cls;
        parent.appendChild(n);
        return n;
    }
    function button(parent, text, action, cls) {
        var b = el(parent, 'button', text, cls);
        b.type = 'button';
        b.onclick = action;
        return b;
    }
    function link(parent, text, href, cls) {
        var a = el(parent, 'a', text, cls);
        a.href = href;
        return a;
    }
    // fields: [ключ, подпись, тег, настройки]; done(значения) возвращает обещание
    function form(parent, title, fields, label, done) {
        var f = el(parent, 'form', '', 'card'), inputs = {};
        if (title) el(f, 'h3', title);
        fields.forEach(function (d) {
            var i = el(el(f, 'label', d[1]), d[2] || 'input');
            Object.assign(i, { required: true }, d[3]);
            inputs[d[0]] = i;
        });
        var send = el(f, 'button', label);
        f.onsubmit = function (e) {
            e.preventDefault();
            var values = {};
            Object.keys(inputs).forEach(function (k) { values[k] = inputs[k].value.trim(); });
            if (!Object.keys(values).every(function (k) { return values[k] || !inputs[k].required; })) return;
            send.disabled = true;
            status('');
            done(values).then(function () { f.reset(); }).catch(failed).then(function () { send.disabled = false; });
        };
        return inputs;
    }
    // без похожих знаков (0 и O, 1 и l), чтобы пароль было легко переписать
    function password() {
        var set = 'abcdefghijkmnpqrstuvwxyz23456789';
        return Array.from(crypto.getRandomValues(new Uint32Array(10)), function (n) { return set[n % set.length]; }).join('');
    }
    function address() { return location.origin + location.pathname; }
    function copy(text) {
        var manual = function () { window.prompt('Скопируйте вручную', text); };
        if (!navigator.clipboard) return manual();
        navigator.clipboard.writeText(text).then(function () { status('Скопировано.'); }, manual);
    }
    function invite(login, pass) { return 'Кабинет: ' + address() + '\nЛогин: ' + login + '\nПароль: ' + pass; }

    function people() {
        return rest('profiles?select=id,name,login,role,active&order=name').then(function (rows) {
            return rows.filter(function (u) { return u.id !== me.id; });
        });
    }
    function students() {
        return people().then(function (rows) {
            return rows.filter(function (u) { return u.role === 'student'; });
        });
    }
    // с кем переписывается сотрудник: ученики и коллега (админ видит учителей, учитель видит админа).
    // Личный чат хранится под id того, кто не админ, поэтому у учителя переписка с админом лежит под его собственным id
    function contacts() {
        return people().then(function (rows) {
            return rows.filter(function (u) {
                return u.role === 'student' || (me.role === 'admin' ? u.role === 'teacher' : u.role === 'admin');
            }).map(function (u) {
                u.room = u.role === 'admin' ? me.id : u.id;
                return u;
            });
        });
    }
    function names(list) {
        var map = {};
        list.forEach(function (u) { map[u.id] = u.name; });
        return map;
    }
    function picker(parent, list, value, change) {
        var s = el(el(parent, 'label', 'Ученик'), 'select');
        list.forEach(function (u) { s.add(new Option(u.name, u.id)); });
        if (value) s.value = value;
        s.onchange = function () { change(s.value); };
        return s;
    }

    // ---------- фото участников ----------
    var photos = null; // id пользователя → картинка; загружается один раз
    function loadPhotos() {
        if (photos) return Promise.resolve();
        return rest('avatars?select=*').then(function (rows) {
            photos = {};
            rows.forEach(function (r) { photos[r.user_id] = r.image; });
        }).catch(function () {}); // пока не выполнен db/avatars.sql, показываем буквы
    }
    // кружок с фото, а без фото с первой буквой имени
    function avatar(parent, id, name, cls) {
        var a = el(parent, 'span', '', 'avatar' + (cls ? ' ' + cls : ''));
        a.setAttribute('aria-hidden', 'true');
        if (photos && photos[id]) {
            a.style.backgroundImage = 'url("' + photos[id] + '")';
        } else {
            a.textContent = (name || '?').trim().charAt(0).toUpperCase();
            var sum = String(id).split('').reduce(function (n, c) { return n + c.charCodeAt(0); }, 0);
            a.style.backgroundColor = 'hsl(' + (sum * 47 % 360) + ', 45%, 42%)';
        }
        return a;
    }
    // обрезаем по центру и уменьшаем: в базе лежит маленькая картинка
    function shrink(file) {
        return new Promise(function (done, fail) {
            var img = new Image(), url = URL.createObjectURL(file);
            img.onload = function () {
                var side = Math.min(img.naturalWidth, img.naturalHeight);
                var canvas = document.createElement('canvas');
                canvas.width = canvas.height = 192;
                var g = canvas.getContext('2d');
                g.fillStyle = '#fff';
                g.fillRect(0, 0, 192, 192);
                g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
                URL.revokeObjectURL(url);
                done(canvas.toDataURL('image/jpeg', 0.8));
            };
            img.onerror = function () {
                URL.revokeObjectURL(url);
                fail(new Error('это не похоже на фото, выберите JPG или PNG'));
            };
            img.src = url;
        });
    }
    function photoButtons(parent, id) {
        var failedPhoto = function (e) {
            failed(/avatars|schema cache/i.test(e.message) ? new Error('выполните в базе db/avatars.sql') : e);
        };
        var done = function () { photos = null; render(); };
        var input = el(parent, 'input');
        input.type = 'file';
        input.accept = 'image/*';
        input.hidden = true;
        input.onchange = function () {
            if (!input.files[0]) return;
            status('Загружаю фото…');
            shrink(input.files[0]).then(function (image) {
                return rest('avatars', 'POST', { user_id: id, image: image }, { Prefer: 'resolution=merge-duplicates' });
            }).then(done).catch(failedPhoto);
            input.value = '';
        };
        button(parent, photos && photos[id] ? 'Сменить фото' : 'Загрузить фото', function () { input.click(); }, 'plain');
        if (photos && photos[id]) {
            button(parent, 'Убрать фото', function () {
                rest('avatars?user_id=eq.' + id, 'DELETE').then(done).catch(failedPhoto);
            }, 'plain');
        }
    }

    // ---------- разделы ----------
    var pages = {};

    // ---------- чат ----------
    var urls = [];          // адреса скачанных файлов, освобождаются при смене раздела
    var refresh = null;     // сверить открытый чат с базой
    var recorder = null;    // идущая запись голосового сообщения
    var MAX_FILE = 20 * 1024 * 1024;
    var LIGHT_FILE = 150 * 1024; // вложения легче этого загружаются сразу, даже во время звонка
    var chatDrafts = {};    // id ученика → набранный текст
    var SETUP = 'Файлы пока не настроены: выполните в базе db/chat.sql.';

    function wide() { return window.matchMedia('(min-width: 720px)').matches; }
    function icon(parent, symbol, label, action, cls) {
        var b = button(parent, symbol, action, 'icon' + (cls ? ' ' + cls : ''));
        b.title = label;
        b.setAttribute('aria-label', label);
        return b;
    }
    function size(n) {
        return n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' КБ' : (n / 1024 / 1024).toFixed(1) + ' МБ';
    }
    // показываем в чате только безопасные виды; всё остальное только скачивается
    function kind(type) {
        if (/^image\/(jpeg|png|gif|webp)$/.test(type)) return 'img';
        if (/^audio\//.test(type)) return 'audio';
        if (/^video\//.test(type)) return 'video';
        return '';
    }
    function fetched(m, show) {
        return storage('authenticated/chat/' + m.file_path).then(function (blob) {
            var type = kind(m.file_type) ? m.file_type : 'application/octet-stream';
            var url = URL.createObjectURL(new Blob([blob], { type: type }));
            urls.push(url);
            show(url);
        });
    }
    function attachment(bubble, m, bottom) {
        var type = kind(m.file_type || '');
        if (type === 'img' || type === 'audio') {
            var media = el(bubble, type);
            if (type === 'audio') media.controls = true;
            else media.alt = m.file_name;
            media.onload = media.onloadedmetadata = bottom;
            var load = function () {
                media.hidden = false;
                calls.load(true);
                fetched(m, function (url) {
                    media.src = url;
                    if (type === 'img') media.onclick = function () { view(url, m.file_name); };
                }).catch(function () { el(bubble, 'span', 'Файл не загрузился: ' + m.file_name); })
                    .then(function () { calls.load(false); });
            };
            // во время звонка крупные вложения не качаются сами: загрузка забивает канал и рвёт связь
            if (calls.active() && (m.file_size || 0) > LIGHT_FILE) {
                media.hidden = true;
                var ask = button(bubble, (type === 'img' ? '🖼 Показать фото' : '🎧 Загрузить запись') + ' · ' + size(m.file_size), function () {
                    ask.remove();
                    load();
                }, 'file');
            } else load();
        } else {
            var b = button(bubble, '📄 ' + m.file_name + (m.file_size ? ' · ' + size(m.file_size) : ''), function () {
                b.disabled = true;
                fetched(m, function (url) { save(url, m.file_name); }).catch(failed).then(function () { b.disabled = false; });
            }, 'file');
        }
    }
    // фото открывается сразу поверх чата, как в мессенджерах; скачать можно кнопкой
    function view(url, name) {
        var box = document.createElement('div');
        box.className = 'viewer';
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-label', name || 'Фото');
        var close = function () {
            box.remove();
            document.removeEventListener('keydown', onKey);
        };
        var onKey = function (e) { if (e.key === 'Escape') close(); };
        var bar = document.createElement('div');
        bar.className = 'viewer-bar';
        var down = document.createElement('button');
        down.type = 'button';
        down.textContent = 'Скачать';
        down.onclick = function (e) { e.stopPropagation(); save(url, name); };
        var shut = document.createElement('button');
        shut.type = 'button';
        shut.textContent = '✕';
        shut.setAttribute('aria-label', 'Закрыть');
        shut.onclick = function (e) { e.stopPropagation(); close(); };
        bar.appendChild(down);
        bar.appendChild(shut);
        var img = document.createElement('img');
        img.src = url;
        img.alt = name || '';
        img.onclick = function (e) { e.stopPropagation(); };
        box.onclick = close;
        box.appendChild(bar);
        box.appendChild(img);
        document.body.appendChild(box);
        document.addEventListener('keydown', onKey);
    }
    function save(url, name) {
        var a = link(document.body, '', url);
        a.download = name;
        a.click();
        a.remove();
    }
    function upload(room, file, name) {
        if (file.size > MAX_FILE) return Promise.reject(new Error('файл «' + name + '» больше 20 МБ'));
        var ext = (/\.[a-z0-9]{1,8}$/i.exec(name) || [''])[0].toLowerCase();
        var path = room + '/' + crypto.randomUUID() + ext;
        return storage('chat/' + path, file).then(function () {
            return rest('messages', 'POST', {
                student_id: room, body: name.slice(0, 255), file_path: path,
                file_name: name.slice(-255), file_type: (file.type || '').split(';')[0].slice(0, 150), file_size: file.size
            });
        }).catch(function (e) {
            throw /bucket|file_|schema cache/i.test(e.message) ? new Error(SETUP) : e;
        });
    }
    function dropRecording() {
        if (recorder) recorder.cancel();
    }

    // Файл удаляется по одному: хранилище не принимает удаление пачкой (MissingContentMD5).
    // Если файл удалить не вышло, сообщение всё равно удаляем; возвращает true, когда файл убран.
    function removeFile(path) {
        return storage('chat/' + path, null, 'DELETE').then(function () { return true; }, function (e) {
            return /object not found/i.test(e.message);
        });
    }
    var LEFT = 'Удалено из чата, но часть файлов осталась в хранилище.';
    // порциями: сначала файлы, затем сами сообщения; в конце всё без файлов
    function wipe(room, left) {
        var chat = 'messages?student_id=eq.' + room;
        return rest(chat + '&select=id,file_path&file_path=not.is.null&limit=100').then(function (rows) {
            if (!rows.length) return rest(chat, 'DELETE').then(function () { return left; });
            var ids = rows.map(function (m) { return m.id; });
            return rows.reduce(function (queue, m) {
                return queue.then(function () {
                    return removeFile(m.file_path).then(function (ok) { left = left || !ok; });
                });
            }, Promise.resolve())
                .then(function () { return rest(chat + '&id=in.(' + ids.join() + ')', 'DELETE'); })
                .then(function () { return wipe(room, left); });
        });
    }

    function dialog(parent, room, title, peer) {
        var other_id = peer || room; // с кем говорим: у ученика это он сам, у учителя с админом комната учителя, а собеседник админ
        var bar = el(parent, 'div', '', 'bar');
        if (teacher()) icon(bar, '‹', 'К списку учеников', function () { chatWith = ''; render(); }, 'back');
        var other = teacher() ? other_id : Object.keys(photos || {}).filter(function (id) { return id !== me.id; })[0];
        var head = avatar(bar, other || 'teacher', title);
        var heading = el(bar, 'div', '', 'title');
        el(heading, 'strong', title);
        var here = presence(heading, teacher() ? other_id : 'teacher');
        // ученик не знает, кто из сотрудников его учитель: собеседником считаем того, кто писал ему последним
        var lately = function (id) {
            if (teacher() || !id || id === me.id || here.dataset.user === id) return;
            // ученик видит только учителей: если о сотруднике нет ни фото, ни статуса (например, админ), его не подставляем
            if (!seen[id] && !(photos && photos[id])) return;
            here.dataset.user = id;
            var fresh = avatar(document.createElement('span'), id, title);
            head.className = fresh.className;
            head.style.cssText = fresh.style.cssText;
            head.textContent = fresh.textContent;
            paint();
        };
        var call = function (video) { startCall(video, room, title); };
        icon(bar, '', 'Аудиозвонок', function () { call(false); }, 'go phone');
        icon(bar, '', 'Видеозвонок', function () { call(true); }, 'go camera');
        if (teacher()) {
            var trash = icon(bar, '🗑', 'Удалить переписку', function () {
                if (!window.confirm('Удалить всю переписку с «' + title + '» вместе с файлами? Вернуть её будет нельзя.')) return;
                trash.disabled = true;
                status('Удаляю…');
                wipe(room, false).then(function (left) { render(); if (left) setTimeout(status, 500, LEFT); }).catch(function (e) {
                    trash.disabled = false;
                    failed(/permission denied/i.test(e.message) ? new Error('выполните в базе db/chat-delete.sql') : e);
                });
            });
        }

        var log = el(parent, 'div', '', 'log'), last = 0, busy = false, day = '';
        var mine = shown;
        var shownMessages = {}, ticks = 0, editing = null;
        // отметки «прочитано»: ✓ отправлено, ✓✓ собеседник дочитал (нужен db/chat-reads.sql; без него отметок просто нет)
        var readUpTo = null, marked = 0, reading = true;
        function paint(item) {
            if (!item.tick || readUpTo === null) return;
            var done = item.message.id <= readUpTo;
            item.tick.textContent = done ? '✓✓' : '✓';
            item.tick.title = done ? 'Прочитано' : 'Отправлено';
            item.tick.classList.toggle('seen', done);
        }
        function readState() {
            if (!reading || mine !== shown) return Promise.resolve();
            return rpc('read_by_others', { p_room: room }).then(function (n) {
                if (mine !== shown) return;
                readUpTo = +n || 0;
                Object.keys(shownMessages).forEach(function (id) { paint(shownMessages[id]); });
            }).catch(function (e) { if (/read_by_others|schema cache|not found/i.test(e.message)) reading = false; });
        }
        // я смотрю этот чат: сообщаю базе, что дочитал до последнего сообщения
        function markRead() {
            if (!reading || last <= marked || mine !== shown || tab !== 'chat' || document.hidden) return;
            if (teacher() && room !== chatWith) return;
            var id = last;
            marked = id;
            rpc('mark_read', { p_room: room, p_id: id }).catch(function (e) {
                marked = 0;
                if (/mark_read|schema cache|not found/i.test(e.message)) reading = false;
            });
        }
        var bottom = function () { log.scrollTop = log.scrollHeight; };
        // текст и время: перерисовываются, когда сообщение изменили
        function content(item) {
            var m = item.message;
            if (!m.file_path) {
                item.body.textContent = '';
                rich(item.body, m.body);
            }
            item.time.textContent = (m.edited_at ? 'изменено · ' : '') +
                new Date(m.created_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        }
        // убрать сообщение с экрана вместе с датой, под которой ничего не осталось
        function drop(id) {
            if (!shownMessages[id]) return;
            shownMessages[id].node.remove();
            delete shownMessages[id];
            if (editing && editing.id === +id) stopEditing();
            Array.from(log.querySelectorAll('.day')).forEach(function (d) {
                if (d.nextElementSibling && d.nextElementSibling.classList.contains('msg')) return;
                if (d.textContent === day) day = '';
                d.remove();
            });
        }
        function add(m) {
            var own = m.sender_id === me.id;
            var date = new Date(m.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
            if (date !== day) el(log, 'div', day = date, 'day');
            var b = el(log, 'div', '', 'msg' + (own ? ' mine' : ''));
            if (!own && teacher() && m.sender_id !== room && m.sender_id !== other_id) el(b, 'small', 'Другой учитель');
            if (!own) lately(m.sender_id);
            avatar(b, m.sender_id, own ? me.name : m.sender_id === other_id ? title : 'Учитель', 'side');
            var item = shownMessages[m.id] = { node: b, message: m, body: el(b, 'div') };
            if (m.file_path) attachment(item.body, m, bottom);
            var foot = el(b, 'div', '', 'foot');
            item.time = el(foot, 'time');
            if (own) { item.tick = el(foot, 'span', '', 'tick'); paint(item); }
            if (teacher()) actions(item, foot, own);
            content(item);
        }
        function actions(item, foot, own) {
            var menu = el(item.node, 'div', '', 'actions');
            menu.hidden = true;
            var toggle = function () { menu.hidden = !menu.hidden; };
            button(foot, '⋯', toggle, 'more').setAttribute('aria-label', 'Действия с сообщением');
            // нажатие на само сообщение открывает меню; ссылки, файлы и выделение текста не мешаем
            item.node.classList.add('tappable');
            item.node.onclick = function (e) {
                if (e.target.closest('a, button, audio, video, img') || String(window.getSelection())) return;
                toggle();
            };
            if (own && !item.message.file_path) {
                button(menu, '✏️ Изменить', function () {
                    menu.hidden = true;
                    startEditing(item.message);
                }, 'plain');
            }
            button(menu, '🗑 Удалить', function () {
                if (!window.confirm('Удалить это сообщение? Вернуть его будет нельзя.')) return;
                var m = item.message;
                var removed = true;
                var file = m.file_path ? removeFile(m.file_path) : Promise.resolve(true);
                file.then(function (ok) {
                    removed = ok;
                    return rest('messages?id=eq.' + m.id, 'DELETE', null, { Prefer: 'return=representation' });
                }).then(function (rows) {
                        // пустой ответ: либо уже удалено другим, либо база не разрешила удалять
                        return rows && rows.length ? rows : rest('messages?select=id&id=eq.' + m.id).then(function (left) {
                            if (left.length) throw new Error('permission denied');
                        });
                    })
                    .then(function () { drop(m.id); status(removed ? '' : LEFT); })
                    .catch(function (e) {
                        failed(/permission denied/i.test(e.message) ? new Error('выполните в базе db/chat-delete.sql') : e);
                    });
            }, 'plain');
        }
        // изменения и удаления, сделанные на другом устройстве
        function sync() {
            return rest('messages?select=*&student_id=eq.' + room + '&order=id.desc&limit=100').then(function (rows) {
                if (mine !== shown) return;
                var fresh = {}, oldest = rows.length < 100 ? 0 : rows[rows.length - 1].id;
                rows.forEach(function (m) { fresh[m.id] = m; });
                Object.keys(shownMessages).forEach(function (id) {
                    var item = shownMessages[id], m = fresh[id];
                    if (!m) {
                        if (+id >= oldest && +id <= last) drop(id);
                    } else if (m.body !== item.message.body || m.edited_at !== item.message.edited_at) {
                        item.message = Object.assign(item.message, m);
                        content(item);
                    }
                });
            });
        }
        var load = function () {
            if (busy || mine !== shown) return Promise.resolve();
            busy = true;
            return rest('messages?select=*&student_id=eq.' + room + '&id=gt.' + last +
                '&order=id.' + (last ? 'asc&limit=100' : 'desc&limit=100')).then(function (rows) {
                if (mine !== shown) return;
                if (!last) rows.reverse();
                var stick = !last || log.scrollHeight - log.scrollTop - log.clientHeight < 80;
                rows.forEach(function (m) {
                    add(m);
                    last = m.id;
                });
                if (rows.length && stick) bottom();
                markRead();
            }).catch(failed).then(function () { busy = false; });
        };
        var sent = function () { return load().then(bottom); };

        var note = el(parent, 'div', '', 'editing');
        note.hidden = true;
        el(note, 'span', '✏️ Изменение сообщения');
        button(note, 'Отмена', function () { stopEditing(); }, 'plain');
        var composer = el(parent, 'form', '', 'composer');
        var picked = el(composer, 'input');
        picked.type = 'file';
        picked.multiple = true;
        picked.hidden = true;
        var clip = icon(composer, '📎', 'Отправить файл', function () { picked.click(); });
        var text = el(composer, 'textarea');
        text.rows = 1;
        text.maxLength = 4000;
        text.placeholder = 'Сообщение';
        text.setAttribute('aria-label', 'Сообщение');
        var mic = icon(composer, '🎤', 'Записать голосовое', record);
        var cancel = icon(composer, '✕', 'Отменить запись', dropRecording);
        var send = icon(composer, '➤', 'Отправить', null, 'send');
        send.type = 'submit';
        // как в мессенджерах: пока поле пустое, вместо «Отправить» микрофон; как только начали писать, появляется «Отправить»
        function layout() {
            var typing = !!editing || !!text.value.trim(), rec = !!recorder;
            clip.hidden = rec || !!editing;
            mic.hidden = typing && !rec;
            send.hidden = rec || !typing;
            cancel.hidden = !rec;
        }
        layout();

        function sendFiles(files) {
            if (!files.length) return;
            clip.disabled = true;
            status('Отправляю файл…');
            // во время звонка выгрузка фото в полном размере рвёт связь: фото сжимаем, видео на это время экономит канал
            calls.load(true);
            files.reduce(function (queue, f) {
                return queue.then(function () {
                    return (calls.active() ? shrink(f) : Promise.resolve(f)).then(function (g) {
                        return upload(room, g, g.name || 'файл');
                    });
                });
            }, Promise.resolve()).then(function () { status(''); }, failed).then(function () {
                calls.load(false);
                clip.disabled = false;
                return sent();
            });
        }
        picked.onchange = function () {
            sendFiles(Array.from(picked.files));
            picked.value = '';
        };
        // картинку из буфера обмена можно просто вставить
        text.onpaste = function (e) {
            var files = Array.from((e.clipboardData && e.clipboardData.files) || []);
            if (files.length) { e.preventDefault(); sendFiles(files); }
        };

        function record() {
            if (recorder) return recorder.send();
            // вторая запись с микрофона на телефоне может заглушить разговор
            if (calls.active()) return status('Во время звонка голосовые не записываются: напишите текстом.');
            if (!window.MediaRecorder || !navigator.mediaDevices) return status('Этот браузер не умеет записывать голосовые.');
            mic.disabled = true;
            navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
                var release = function () { stream.getTracks().forEach(function (t) { t.stop(); }); };
                mic.disabled = false;
                if (mine !== shown || calls.active()) return release();
                var type = ['audio/mp4', 'audio/webm', 'audio/ogg'].filter(function (t) { return MediaRecorder.isTypeSupported(t); })[0];
                var media = new MediaRecorder(stream, type ? { mimeType: type } : {});
                var parts = [], keepIt = false;
                var idle = function () {
                    recorder = null;
                    mic.textContent = '🎤';
                    layout();
                };
                media.ondataavailable = function (e) { parts.push(e.data); };
                media.onstop = function () {
                    release();
                    if (!keepIt) return;
                    var real = (media.mimeType || type || 'audio/webm').split(';')[0];
                    var blob = new Blob(parts, { type: real });
                    sendFiles([new File([blob], 'Голосовое.' + (real === 'audio/mp4' ? 'm4a' : real.split('/')[1]), { type: real })]);
                };
                recorder = {
                    send: function () { keepIt = true; idle(); media.stop(); },
                    cancel: function () { idle(); media.stop(); status(''); }
                };
                media.start();
                mic.textContent = '⏹';
                layout();
                status('Идёт запись… ⏹ отправить, ✕ отменить.');
            }).catch(function () {
                mic.disabled = false;
                status('Нет доступа к микрофону. Проверьте разрешения.');
            });
        }

        var grow = function () {
            text.style.height = 'auto';
            text.style.height = Math.min(text.scrollHeight + 2, 140) + 'px';
        };
        // недописанное не пропадает при переходе между чатами и после звонка
        text.value = chatDrafts[room] || '';
        layout();
        text.oninput = function () {
            if (!editing) chatDrafts[room] = text.value;
            grow();
            layout();
        };
        var draft = '';
        function startEditing(m) {
            dropRecording();
            if (!editing) draft = text.value;
            editing = m;
            note.hidden = false;
            text.value = m.body;
            layout();
            grow();
            text.focus();
        }
        function stopEditing() {
            editing = null;
            note.hidden = true;
            text.value = draft;
            layout();
            grow();
        }
        // на компьютере Enter отправляет, Shift+Enter переносит строку
        text.onkeydown = function (e) {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer: fine)').matches) {
                e.preventDefault();
                composer.requestSubmit();
            }
        };
        composer.onsubmit = function (e) {
            e.preventDefault();
            var body = text.value.trim();
            if (!body || send.disabled) return;
            send.disabled = true;
            status('');
            var target = editing;
            var done = target
                ? rest('messages?id=eq.' + target.id, 'PATCH', { body: body, edited_at: new Date().toISOString() },
                    { Prefer: 'return=representation' }).then(function (rows) {
                    if (!rows.length) throw new Error('сообщение уже удалено или его нельзя изменить');
                    var item = shownMessages[target.id];
                    if (item) { item.message = rows[0]; content(item); }
                    stopEditing();
                })
                : rest('messages', 'POST', { student_id: room, body: body }).then(function () {
                    text.value = '';
                    delete chatDrafts[room];
                    layout();
                    grow();
                    return sent();
                });
            done.catch(function (e) {
                failed(/permission denied|edited_at/i.test(e.message) ? new Error('выполните в базе db/chat-edit.sql') : e);
            }).then(function () { send.disabled = false; });
        };
        if (text.value) setTimeout(grow);
        load().then(readState);
        refresh = function () { load().then(sync).catch(failed); };
        chatTimer = setInterval(function () {
            if (document.hidden) return;
            load().then(function () { markRead(); readState(); if (++ticks % 2 === 0) return sync(); }).catch(failed);
        }, 3000);
    }

    pages.chat = function (box) {
        box.className = 'chat';
        if (!teacher()) {
            chatWith = me.id;
            dialog(el(box, 'section', '', 'dialog'), me.id, 'Учитель');
            return Promise.resolve();
        }
        var mine = shown;
        return contacts().then(function (list) {
            if (mine !== shown) return;
            if (!list.length) return el(box, 'p', 'Пока нет учеников. Добавьте их в разделе «Регистрация».');
            if (!list.some(function (u) { return u.room === chatWith; })) chatWith = wide() ? list[0].room : '';
            box.classList.toggle('opened', !!chatWith);
            var side = el(box, 'aside', '', 'contacts');
            list.forEach(function (u) {
                var b = button(side, '', function () { chatWith = u.room; render(); });
                avatar(b, u.id, u.name);
                var info = el(b, 'span', '', 'title');
                el(info, 'span', u.name + (u.role === 'student' ? '' : ' · ' + ROLES[u.role].toLowerCase()));
                presence(info, u.id);
                badge(b, u.room);
                if (u.room === chatWith) b.setAttribute('aria-current', 'true');
            });
            var user = list.filter(function (u) { return u.room === chatWith; })[0];
            if (user) dialog(el(box, 'section', '', 'dialog'), user.room, user.role === 'admin' ? 'Администратор' : user.name, user.id);
        });
    };

    // ---------- файлы в заданиях и материалах ----------
    var drafts = {}; // набранный, но не отправленный ответ не пропадает при загрузке файла
    function attachments() { // null, пока в базе не выполнен db/files.sql
        return rest('attachments?select=*&order=id.asc').catch(function (e) {
            if (/attachments|schema cache/i.test(e.message)) return null;
            throw e;
        });
    }
    function tooBig(files) {
        var big = files.filter(function (f) { return f.size > MAX_FILE; })[0];
        return big ? new Error('файл «' + big.name + '» больше 20 МБ') : null;
    }
    // owner: { student_id, task_id или lesson_id }; файлы загружаются по очереди
    function addFiles(owner, files) {
        var error = tooBig(files);
        if (error) return Promise.reject(error);
        return files.reduce(function (queue, file) {
            return queue.then(function () {
                status('Загружаю «' + file.name + '»…');
                var ext = (/\.[a-z0-9]{1,8}$/i.exec(file.name) || [''])[0].toLowerCase();
                var path = owner.student_id + (teacher() ? '/files/' : '/answers/') + crypto.randomUUID() + ext;
                return storage('chat/' + path, file).then(function () {
                    return rest('attachments', 'POST', Object.assign({
                        by_student: !teacher(), file_path: path, file_name: file.name.slice(-255),
                        file_type: (file.type || '').split(';')[0].slice(0, 150), file_size: file.size
                    }, owner));
                });
            });
        }, Promise.resolve());
    }
    // перерисовать раздел и, если была ошибка, показать её после перерисовки
    function finish(e) { render(); if (e) failed(e); }
    function filePicker(parent) {
        var input = el(parent, 'input');
        input.type = 'file';
        input.multiple = true;
        return input;
    }
    function attachButton(card, owner, label) {
        var input = filePicker(card);
        input.hidden = true;
        var b = button(el(card, 'p', '', 'row'), label, function () { input.click(); }, 'plain');
        input.onchange = function () {
            var files = Array.from(input.files);
            input.value = '';
            if (!files.length) return;
            b.disabled = true;
            addFiles(owner, files).then(function () { finish(); }, finish);
        };
    }
    function showFiles(card, files, removable) {
        files.forEach(function (f) {
            var line = el(card, 'div', '', 'row attach');
            attachment(line, f, function () {});
            if (f.file_type && /^(image|audio)\//.test(f.file_type)) el(line, 'small', f.file_name);
            if (!removable(f)) return;
            button(line, 'Убрать файл', function () {
                if (!window.confirm('Убрать файл «' + f.file_name + '»?')) return;
                removeFile(f.file_path).then(function (ok) {
                    if (!ok) throw new Error('файл не удалился из хранилища');
                    return rest('attachments?id=eq.' + f.id, 'DELETE');
                }).then(function () { finish(); }).catch(finish);
            }, 'plain');
        });
    }
    function remove(card, table, id, what, files) {
        button(card, 'Удалить ' + what, function () {
            if (!window.confirm('Удалить ' + what + (files.length ? ' вместе с файлами' : '') + '?')) return;
            // сначала файлы из хранилища: вместе со строкой пропали бы и их адреса
            files.reduce(function (queue, f) {
                return queue.then(function () { return removeFile(f.file_path); }).then(function (ok) {
                    if (!ok) throw new Error('файл «' + f.file_name + '» не удалился из хранилища');
                });
            }, Promise.resolve()).then(function () { return rest(table + '?id=eq.' + id, 'DELETE'); })
                .then(function () { finish(); }).catch(finish);
        }, 'plain');
    }
    // форма «выдать ученику» для заданий и материалов
    function give(box, list, title, table, label, withFiles) {
        if (!list.length) return el(box, 'p', 'Пока нет учеников.');
        var picked;
        var inputs = form(box, title, [
            ['student_id', 'Кому', 'select'],
            ['title', 'Название', 'input', { maxLength: 200 }],
            ['body', 'Текст и ссылки', 'textarea', { rows: 4, maxLength: 10000, required: false }]
        ], label, function (v) {
            var files = picked ? Array.from(picked.files) : [];
            var error = tooBig(files);
            if (error) return Promise.reject(error);
            return rest(table, 'POST', v, { Prefer: 'return=representation' }).then(function (rows) {
                var owner = { student_id: v.student_id };
                owner[table === 'tasks' ? 'task_id' : 'lesson_id'] = rows[0].id;
                // запись уже создана: при сбое файла не повторяем её, а показываем в списке
                return addFiles(owner, files).then(function () { finish(); }, finish);
            });
        });
        var f = inputs.title.form;
        if (withFiles) {
            var wrap = el(f, 'label', 'Файлы (до 20 МБ каждый)');
            picked = filePicker(wrap);
            f.insertBefore(wrap, wrap.previousElementSibling); // перед кнопкой отправки
        }
        list.forEach(function (u) { inputs.student_id.add(new Option(u.name, u.id)); });
    }
    var NO_FILES = 'Файлы пока не настроены: выполните в базе db/files.sql.';
    // текст со ссылками: https-адреса становятся кликабельными
    function rich(parent, text) {
        var p = el(parent, 'p');
        text.split(/(https:\/\/[^\s]+)/).forEach(function (part, i) {
            if (i % 2) {
                var a = link(p, part, part);
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
            } else {
                p.appendChild(document.createTextNode(part));
            }
        });
    }

    pages.tasks = function (box) {
        return Promise.all([rest('tasks?select=*&order=id.desc'), teacher() ? students() : [], attachments()]).then(function (got) {
            var list = got[1], who = names(list), all = got[2];
            if (teacher() && !all) el(box, 'p', NO_FILES, 'warn');
            if (teacher()) give(box, list, 'Новое задание', 'tasks', 'Выдать задание', !!all);
            if (!got[0].length) el(box, 'p', 'Заданий пока нет.');
            got[0].forEach(function (t) {
                var c = el(box, 'div', '', 'card');
                var files = (all || []).filter(function (f) { return f.task_id === t.id; });
                var given = files.filter(function (f) { return !f.by_student; });
                var sent = files.filter(function (f) { return f.by_student; });
                var answered = !!(t.answer || sent.length);
                var owner = { student_id: t.student_id, task_id: t.id };
                el(c, 'h3', t.title + ' · ' + (t.comment ? 'Проверено преподавателем' : answered ? 'Ожидает проверки' : 'Не отправлено'));
                if (teacher()) el(c, 'p', 'Кому: ' + (who[t.student_id] || '—'));
                rich(c, t.body);
                showFiles(c, given, teacher);
                if (t.answer) rich(c, 'Ответ: ' + t.answer);
                if (sent.length) el(c, 'p', 'Файлы ученика:');
                showFiles(c, sent, function () { return teacher() || !t.comment; });
                if (t.comment) rich(c, 'Комментарий: ' + t.comment);
                if (!teacher() && !t.comment) {
                    if (all) attachButton(c, owner, 'Прикрепить файл к ответу');
                    var i = form(c, '', [['a', t.answer ? 'Исправить ответ' : 'Ваш ответ', 'textarea', { rows: 3, maxLength: 10000 } ]], 'Отправить ответ', function (v) {
                        return rpc('submit_answer', { task_id: t.id, answer_text: v.a }).then(function () {
                            delete drafts[t.id];
                            render();
                        });
                    });
                    i.a.value = t.id in drafts ? drafts[t.id] : t.answer;
                    i.a.oninput = function () { drafts[t.id] = i.a.value; };
                }
                if (teacher()) {
                    if (all) attachButton(c, owner, 'Прикрепить файл');
                    if (answered && !t.comment) {
                        form(c, '', [['c', 'Комментарий', 'textarea', { rows: 2, maxLength: 10000 }]], 'Проверено', function (v) {
                            return rest('tasks?id=eq.' + t.id, 'PATCH', { comment: v.c }).then(render);
                        });
                    }
                    remove(c, 'tasks', t.id, 'задание', files);
                }
            });
        });
    };

    pages.materials = function (box) {
        return Promise.all([rest('lessons?select=*&order=id.desc'), teacher() ? students() : [], attachments()]).then(function (got) {
            var list = got[1], who = names(list), all = got[2];
            if (teacher() && !all) el(box, 'p', NO_FILES, 'warn');
            if (teacher()) give(box, list, 'Новый материал', 'lessons', 'Добавить', !!all);
            if (!got[0].length) el(box, 'p', 'Материалов пока нет.');
            got[0].forEach(function (l) {
                var c = el(box, 'div', '', 'card');
                var files = (all || []).filter(function (f) { return f.lesson_id === l.id; });
                el(c, 'h3', l.title);
                if (teacher()) el(c, 'p', 'Ученик: ' + (who[l.student_id] || '—'));
                rich(c, l.body);
                showFiles(c, files, teacher);
                if (teacher()) {
                    if (all) attachButton(c, { student_id: l.student_id, lesson_id: l.id }, 'Прикрепить файл');
                    remove(c, 'lessons', l.id, 'материал', files);
                }
            });
        });
    };

    var openCards = {}; // раскрытые карточки остаются раскрытыми после перерисовки списка
    pages.people = function (box) {
        return Promise.all([people(), rpc('student_passwords').catch(function () { return null; })]).then(function (got) {
            var known = {};
            (got[1] || []).forEach(function (p) { known[p.user_id] = p.password; });
            if (!got[1]) el(box, 'p', 'Пароли не показываются: выполните в базе db/cabinet.sql.', 'warn');
            var list = got[0].filter(function (u) {
                return u.role === 'student' || (me.role === 'admin' && u.role === 'teacher');
            });
            var search = el(el(box, 'label', 'Поиск по имени или нику'), 'input');
            search.type = 'search';
            if (!list.length) el(box, 'p', 'Пока никого нет.');
            var cards = list.map(function (u) {
                var c = el(box, 'div', '', 'card student-card' + (u.active ? '' : ' off'));
                var toggle = button(c, '', function () {
                    var expanded = !detailsPanel.hidden;
                    detailsPanel.hidden = expanded;
                    toggle.setAttribute('aria-expanded', String(!expanded));
                    toggle.classList.toggle('expanded', !expanded);
                    openCards[u.id] = !expanded;
                }, 'student-card-toggle');
                var head = el(toggle, 'div', '', 'head');
                var pic = avatar(head, u.id, u.name, 'big');
                // нажатие на фото открывает чат с этим учеником (чат есть только с учениками)
                pic.classList.add('to-chat');
                pic.title = u.role === 'student' ? 'Открыть чат с учеником' : 'Открыть чат с учителем';
                pic.onclick = function (e) { e.stopPropagation(); toChat(u.id); };
                var info = el(head, 'div', '', 'title');
                el(info, 'h3', u.name);
                if (u.role !== 'student') el(el(info, 'div', '', 'student-details'), 'span', ROLES[u.role]);
                var chevron = el(head, 'span', '⌄', 'student-chevron');
                chevron.setAttribute('aria-hidden', 'true');

                var detailsPanel = el(c, 'div', '', 'student-edit');
                detailsPanel.hidden = !openCards[u.id];
                toggle.setAttribute('aria-expanded', String(!!openCards[u.id]));
                toggle.classList.toggle('expanded', !!openCards[u.id]);
                if (!u.active) el(detailsPanel, 'p', 'Доступ отключён');
                var login = el(detailsPanel, 'p', '', 'row student-login');
                el(login, 'span', 'Логин: ' + (u.login || 'вход по почте'));
                if (u.role === 'student' && got[1]) {
                    var pass = known[u.id];
                    var row = el(detailsPanel, 'p', '', 'row');
                    if (pass) {
                        var value = el(row, 'span', 'Пароль: ••••••••');
                        button(row, 'Показать', function () {
                            var hide = this.textContent === 'Скрыть';
                            value.textContent = 'Пароль: ' + (hide ? '••••••••' : pass);
                            this.textContent = hide ? 'Показать' : 'Скрыть';
                        }, 'plain');
                        if (u.login) button(row, 'Скопировать данные для входа', function () {
                            copy(invite(u.login, pass));
                        }, 'plain');
                    } else {
                        el(row, 'span', 'Пароль недоступен: ученик сменил его или он был задан ранее. Чтобы выдать новый, нажмите «Новый пароль».');
                    }
                }
                photoButtons(el(detailsPanel, 'p', '', 'row'), u.id);
                var actions = el(detailsPanel, 'div', '', 'row student-actions');
                var update = function (name, active) {
                    rpc('update_user', { p_user: u.id, p_name: name, p_active: active }).then(render).catch(failed);
                };
                button(actions, 'Переименовать', function () {
                    var name = window.prompt('Новое имя', u.name);
                    if (name && name.trim()) update(name.trim(), u.active);
                }, 'plain');
                button(actions, 'Новый пароль', function () {
                    if (!window.confirm('Задать новый пароль для «' + u.name + '»? Старый перестанет работать.')) return;
                    var suggested = password();
                    var next = window.prompt('Введите свой пароль или отредактируйте предложенный (не короче 8 знаков):', suggested);
                    if (next === null) return;
                    next = next.trim();
                    if (next.length < 8 || next.length > 72) {
                        status('Пароль должен содержать от 8 до 72 знаков.');
                        return;
                    }
                    rpc('set_password', { p_user: u.id, p_password: next }).then(function () {
                        window.alert('Новый пароль для «' + u.name + '»: ' + next);
                        render();
                    }).catch(failed);
                }, 'plain');
                button(actions, u.active ? 'Отключить доступ' : 'Включить доступ', function () {
                    update(u.name, !u.active);
                }, 'plain');
                return { node: c, text: (u.name + ' ' + (u.login || '')).toLowerCase() };
            });
            search.oninput = function () {
                var q = search.value.trim().toLowerCase();
                cards.forEach(function (c) { c.node.hidden = c.text.indexOf(q) === -1; });
            };
        });
    };

    pages.register = function (box) {
        var done = el(box, 'div', '', 'card');
        done.hidden = true;
        var fields = [
            ['name', 'Имя', 'input', { maxLength: 100 }],
            ['login', 'Логин (латиницей)', 'input', { minLength: 3, maxLength: 30, autocapitalize: 'none', autocomplete: 'off' }],
            ['pass', 'Пароль (не короче 8 знаков)', 'input', { minLength: 8, maxLength: 72, autocapitalize: 'none', autocomplete: 'off' }]
        ];
        if (me.role === 'admin') fields.push(['role', 'Роль', 'select']);
        var inputs = form(box, 'Новый пользователь', fields, 'Зарегистрировать', function (v) {
            var login = v.login.toLowerCase();
            return rpc('create_user', { p_login: login, p_password: v.pass, p_name: v.name, p_role: v.role || 'student' }).then(function () {
                var text = invite(login, v.pass);
                done.textContent = '';
                done.hidden = false;
                el(done, 'h3', 'Добавлен: ' + v.name);
                el(done, 'p', text);
                button(done, 'Скопировать', function () { copy(text); });
                setTimeout(function () { inputs.pass.value = password(); });
                done.scrollIntoView({ block: 'nearest' });
            });
        });
        if (inputs.role) {
            inputs.role.add(new Option('Ученик', 'student'));
            inputs.role.add(new Option('Учитель', 'teacher'));
        }
        inputs.pass.value = password();
        return Promise.resolve();
    };

    // ---------- трафик звонков ----------
    var DAYS_STEP = 14, trafficDays = DAYS_STEP, openDays = {};
    var COUNTERS = [['relay', 'TURN Свой сервер', 'по тарифу сервера'], ['direct', 'Напрямую', '']];
    function volume(n) {
        var mb = n / 1e6;
        var show = function (v, digits) { return v.toLocaleString('ru-RU', { maximumFractionDigits: digits }); };
        return mb >= 1000 ? show(mb / 1000, 2) + ' ГБ' : show(mb, mb < 10 ? 1 : 0) + ' МБ';
    }
    function duration(s) { return s < 60 ? s + ' сек.' : Math.round(s / 60) + ' мин.'; }
    function traffic(list) {
        return list.reduce(function (n, r) { return n + Number(r.bytes_sent) + Number(r.bytes_received); }, 0);
    }
    function pathName(r) { return r.route === 'relay' ? 'TURN Свой сервер' : 'Напрямую'; }
    function clockTime(value) { return new Date(value).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); }
    function dayTitle(value) {
        var date = new Date(value), now = new Date(), before = new Date();
        before.setDate(now.getDate() - 1);
        if (date.toDateString() === now.toDateString()) return 'Сегодня';
        if (date.toDateString() === before.toDateString()) return 'Вчера';
        return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long',
            year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
    }
    // база отдаёт не больше 1000 строк за раз
    function loadCalls(list) {
        return rest('call_log?select=*&order=started_at.desc,id&limit=1000&offset=' + list.length).then(function (rows) {
            list = list.concat(rows);
            return rows.length < 1000 ? list : loadCalls(list);
        });
    }
    function counters(box, rows, resets) {
        el(box, 'h3', 'Счётчики');
        COUNTERS.forEach(function (c) {
            var since = resets && resets[c[0]];
            var counted = rows.filter(function (r) {
                return r.route === c[0] && (!since || new Date(r.started_at) > new Date(since));
            });
            var line = el(box, 'div', '', 'counter');
            var title = el(line, 'div', c[1], 'title');
            el(title, 'small', (since ? 'с ' + new Date(since).toLocaleString('ru-RU',
                { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'за всё время') +
                (c[2] ? ' · ' + c[2] : ''), 'note');
            el(line, 'strong', volume(traffic(counted)));
            var reset = button(line, 'Сбросить', function () {
                if (!window.confirm('Сбросить счётчик «' + c[1] + '» до нуля? История по дням сохранится.')) return;
                reset.disabled = true;
                rpc('reset_call_counter', { p_counter: c[0] }).then(render).catch(function (e) {
                    reset.disabled = false;
                    failed(/reset_call_counter|schema cache/i.test(e.message) ? new Error('выполните в базе db/traffic-reset.sql') : e);
                });
            }, 'plain');
            reset.setAttribute('aria-label', 'Сбросить: ' + c[1]);
        });
        el(box, 'p', 'Это оценка по данным устройства учителя или админа, хостинг может считать иначе ' +
            '(через сервер — примерно вдвое больше). Когда начнётся новый расчётный период, нажмите «Сбросить».', 'note');
    }
    function trafficHistory(box, rows, who) {
        el(box, 'h3', 'По дням');
        if (!rows.length) return el(box, 'p', 'Записей пока нет.');
        var days = [], byDay = {};
        rows.forEach(function (r) {
            var key = new Date(r.started_at).toDateString();
            if (!byDay[key]) days.push(byDay[key] = []);
            byDay[key].push(r);
        });
        days.slice(0, trafficDays).forEach(function (calls, i) {
            var key = new Date(calls[0].started_at).toDateString();
            var d = el(box, 'details', '', 'day-traffic');
            d.open = key in openDays ? openDays[key] : i === 0;
            d.ontoggle = function () { openDays[key] = d.open; };
            var head = el(d, 'summary');
            el(head, 'strong', dayTitle(calls[0].started_at));
            head.appendChild(document.createTextNode(' · ' + volume(traffic(calls))));
            el(head, 'small', 'Звонков: ' + calls.length + ' · ' +
                duration(calls.reduce(function (n, r) { return n + r.seconds; }, 0)), 'note');
            COUNTERS.forEach(function (c) {
                var list = calls.filter(function (r) { return r.route === c[0]; });
                if (list.length) el(head, 'small', c[1] + ': ' + volume(traffic(list)), 'note');
            });
            calls.forEach(function (r) {
                var item = el(d, 'div', '', 'call-item');
                el(item, 'div', who[r.student_id] || 'Ученик');
                el(item, 'small', clockTime(r.started_at) + ' · ' + (r.video ? 'видео' : 'аудио') + ' · ' + duration(r.seconds) +
                    (me.role === 'admin' && r.staff_id !== me.id ? ' · ' + (who[r.staff_id] || '—') : ''), 'note');
                el(item, 'small', pathName(r) + (r.protocol ? ' (' + r.protocol.toUpperCase() + ')' : '') + ' · ' + volume(traffic([r])), 'note');
            });
        });
        if (days.length > trafficDays) {
            button(box, 'Показать ещё', function () { trafficDays += DAYS_STEP; render(); }, 'plain');
        }
    }
    pages.traffic = function (box) {
        var mine = shown;
        var resets = rest('call_reset?select=*').then(function (list) {
            var map = {};
            list.forEach(function (r) { map[r.counter] = r.reset_at; });
            return map;
        }).catch(function () { return null; }); // пока не выполнен db/traffic-reset.sql
        return Promise.all([loadCalls([]), people(), resets]).then(function (got) {
            if (mine !== shown) return;
            var who = names(got[1]);
            who[me.id] = me.name;
            var card = el(box, 'div', '', 'card traffic');
            el(card, 'h2', 'Трафик звонков');
            counters(card, got[0], got[2]);
            trafficHistory(card, got[0], who);
            button(el(card, 'p'), 'Обновить', render, 'plain');
        }).catch(function (e) {
            if (!/call_log|schema cache/i.test(e.message)) throw e;
            el(box, 'p', 'Журнал звонков ещё не настроен: выполните в базе db/traffic.sql.', 'warn');
        });
    };

    pages.profile = function (box) {
        var c = el(box, 'div', '', 'card');
        var head = el(c, 'div', '', 'head');
        avatar(head, me.id, me.name, 'big');
        el(head, 'h3', me.name);
        photoButtons(el(c, 'p', '', 'row'), me.id);
        el(c, 'p', ROLES[me.role] + (me.login ? ' · ник: ' + me.login : ''));
        var check = el(box, 'div', '', 'card');
        el(check, 'h3', 'Звук и уведомления');
        var result;
        button(check, 'Проверить', function () {
            result.textContent = 'Проверяю…';
            notify.test().then(function (text) {
                result.textContent = text;
                return pushOn().then(function (line) { result.textContent = text + '\nУведомления при свёрнутом кабинете: ' + line + '.'; });
            });
        });
        var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        var installed = window.navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
        if (ios && !installed) el(check, 'p', 'На iPhone уведомления при свёрнутом кабинете работают, только если добавить его на экран «Домой»: кнопка «Поделиться» → «На экран “Домой”», затем откройте кабинет с этой иконки и включите колокольчик.', 'warn');
        result = el(check, 'p');
        form(box, 'Смена пароля', [
            ['a', 'Новый пароль (не короче 8 знаков)', 'input', { type: 'password', minLength: 8, maxLength: 72, autocomplete: 'new-password' }],
            ['b', 'Повторите пароль', 'input', { type: 'password', autocomplete: 'new-password' }]
        ], 'Изменить пароль', function (v) {
            if (v.a !== v.b) return Promise.reject(new Error('пароли не совпадают'));
            return account.password(v.a).then(function () { status('Пароль изменён.'); });
        });
        if (teacher()) {
            var more = el(box, 'div', '', 'card');
            el(more, 'h3', 'Сайт');
            link(more, 'Редактировать отзывы', '../admin.html', 'link');
        }
        return Promise.resolve();
    };

    // главная кабинета: разделы крупными кнопками
    pages.home = function (box) {
        box.className = 'home';
        menu().forEach(function (item) {
            var b = button(box, item[1], function () { open(item[0]); });
            if (item[0] === 'chat') badge(b);
        });
        return Promise.resolve();
    };

    // ---------- оболочка ----------
    function menu() {
        return teacher()
            ? [['chat', 'Чат'], ['tasks', 'Задания'], ['materials', 'Материалы'], ['people', 'Ученики'], ['register', 'Регистрация'], ['traffic', 'Трафик'], ['profile', 'Профиль']]
            : [['chat', 'Чат'], ['tasks', 'Задания'], ['materials', 'Материалы'], ['profile', 'Профиль']];
    }
    function open(name) {
        tab = name;
        history.replaceState(null, '', name === 'home' ? location.pathname : '#' + name);
        render();
    }
    function render() {
        clearInterval(chatTimer);
        refresh = null;
        shown++;
        dropRecording();
        urls.forEach(function (u) { URL.revokeObjectURL(u); });
        urls = [];
        document.body.classList.toggle('chatting', tab === 'chat');
        status('');
        $('tabs').textContent = '';
        var home = tab === 'home';
        $('who').hidden = !home;
        $('tabs').hidden = home;
        $('back').textContent = home ? '← На сайт' : '← В кабинет';
        menu().forEach(function (item) {
            var b = button($('tabs'), item[1], function () { open(item[0]); });
            if (item[0] === tab) b.setAttribute('aria-current', 'page');
            if (item[0] === 'chat') badge(b);
        });
        // новый контейнер: поздний ответ старого раздела не попадёт в новый
        $('view').textContent = '';
        var box = el($('view'), 'div'), page = tab, mine = shown;
        loadPhotos().then(function () { if (mine === shown) return pages[page](box); }).then(function () {
            if (me) paint();
        }).catch(failed);
    }
    // ---------- в сети, звонки и новые сообщения ----------
    var seen = {};            // id → { online, at }
    var unread = {};          // id ученика → число непрочитанных
    var latest = {};          // таблица → последний виденный id
    var call = null, ticks = 0, checking = false, rung = '';
    var TITLE = document.title;

    function presenceText(id) {
        var p = seen[id];
        if (!p) return '';
        if (p.busy) return 'занят(а): идёт звонок';
        if (p.online) return 'в сети';
        var when = new Date(p.at), now = new Date();
        var time = when.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        var day = when.toDateString() === now.toDateString() ? 'сегодня'
            : when.toDateString() === new Date(now - 864e5).toDateString() ? 'вчера'
            : when.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
        return 'был(а) в сети ' + day + ' в ' + time;
    }
    // для ученика «Учитель» — свободный из тех, кто в сети, иначе тот, кто был позже всех
    function staffId() {
        return Object.keys(seen).sort(function (a, b) { return (seen[b].online - seen[a].online) || (seen[a].busy - seen[b].busy) || (seen[b].at - seen[a].at); })[0];
    }
    function presence(parent, id) {
        var n = el(parent, 'small', '', 'presence');
        n.dataset.user = id;
        return n;
    }
    // обновить на месте статусы и счётчики непрочитанного
    function paint() {
        Array.from(document.querySelectorAll('.presence')).forEach(function (n) {
            var id = n.dataset.user === 'teacher' ? staffId() : n.dataset.user;
            n.textContent = presenceText(id);
            n.classList.toggle('on', !!(seen[id] && seen[id].online && !seen[id].busy));
            n.classList.toggle('busy', !!(seen[id] && seen[id].busy));
        });
        if (tab === 'chat' && !document.hidden && chatWith) delete unread[chatWith];
        var total = 0;
        Object.keys(unread).forEach(function (id) { total += unread[id].length; });
        Array.from(document.querySelectorAll('.badge')).forEach(function (n) {
            var count = n.dataset.user ? (unread[n.dataset.user] || []).length : total;
            n.textContent = count || '';
            n.hidden = !count;
        });
        document.title = (total ? '(' + total + ') ' : '') + TITLE;
        // число на значке установленного приложения (где это поддерживается)
        if (navigator.setAppBadge) (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(function () {});
        // то же число запоминаем для сервис-воркера: он прибавляет к нему новые сообщения при закрытом кабинете
        try { if (window.caches) caches.open('badge').then(function (c) { c.put('n', new Response(String(total))); }).catch(function () {}); } catch (e) { /* не страшно */ }
    }
    function badge(parent, id) {
        var n = el(parent, 'span', '', 'badge');
        if (id) n.dataset.user = id;
        n.hidden = true;
    }
    function lookAround() {
        return rpc('presence_list').then(function (rows) {
            seen = {};
            rows.forEach(function (r) { seen[r.user_id] = { online: r.online, busy: !!r.busy, at: Date.now() - r.ago * 1000 }; });
            paint();
        }).catch(function () {}); // пока не выполнен db/presence.sql, статусов нет
    }

    // входящий вызов: ученику от учителя, учителю от ученика
    function ring() {
        var fresh = '&created_at=gt.' + new Date(Date.now() - 5 * 60000).toISOString();
        // учителю звонят ученики и админ (его вызов лежит под id учителя), админу звонят ученики и учителя
        var staffQuery = '&or=(from_student.is.true,and(student_id.eq.' + me.id + ',from_student.is.false))' + fresh;
        return rest('calls?select=*&answer=is.null' + (teacher() ? staffQuery : '&student_id=eq.' + me.id)).then(function (rows) {
            var busy = calls.active();
            call = rows.filter(function (c) {
                // предложение того же собеседника во время восстановления связи принимает сам звонок, это не новый вызов
                var same = busy && (c.call_id === busy.callId || (busy.recovering && c.student_id === busy.student));
                return (teacher() ? !(c.student_id === me.id && c.from_student) : !c.from_student) && !same;
            })[0] || null;
            $('ring').hidden = !call;
            if (!call) { rung = ''; calls.waiting(''); return; }
            $('answer').textContent = busy ? 'Завершить текущий и ответить' : 'Ответить';
            var found = call;
            var fromAdmin = teacher() && found.student_id === me.id; // админ звонит учителю
            var name = !teacher() || fromAdmin ? Promise.resolve(null) : rest('profiles?select=name&id=eq.' + found.student_id);
            return name.then(function (p) {
                var text = fromAdmin ? 'Звонит администратор' : teacher() ? 'Звонит ' + ((p && p[0] && p[0].name) || 'ученик') : 'Учитель звонит';
                $('caller').textContent = text;
                found.name = fromAdmin ? 'Администратор' : teacher() ? (p && p[0] && p[0].name) || 'Ученик' : 'Учитель';
                // во время разговора без гудков, чтобы не мешать собеседнику
                if (calls.active()) return calls.waiting(text);
                notify.sound('call');
                if (rung !== found.call_id) {
                    rung = found.call_id;
                    notify.show('Входящий звонок', text, 'call');
                }
            });
        }).catch(function () {}); // пока не выполнен db/chat.sql, у учителя запрос не проходит
    }
    function decline() {
        if (!call) return;
        var done = teacher() ? rest('calls?call_id=eq.' + call.call_id, 'DELETE') : rpc('student_end_call', { p_call_id: call.call_id });
        done.then(function () { call = null; $('ring').hidden = true; }).catch(failed);
    }

    // ---------- свой звонок ----------
    function canCall() {
        if (calls.supported()) return true;
        status('Этот браузер не поддерживает звонок. Обновите его или используйте Телемост.');
        return false;
    }
    function startCall(video, room, name) {
        var busy = calls.active();
        if (busy) {
            if (busy.student === room) return calls.expand();
            return status('Сначала завершите текущий звонок.');
        }
        if (!canCall()) return;
        dropRecording();
        status('');
        calls.start(video, room, name);
    }
    function answerCall() {
        var found = call;
        if (!found || !found.name || !canCall()) return;
        dropRecording();
        calls.drop();
        $('ring').hidden = true;
        calls.answer(found, found.name);
    }
    // в чат с тем, с кем идёт или только что был разговор
    function toChat(student) {
        if (student && teacher()) chatWith = student;
        open('chat');
    }
    // отметка «занят» живёт в базе минуту и продлевается, пока идёт звонок
    function setBusy(value) {
        return rpc('set_busy', { p_busy: value }).catch(function () {}); // пока не выполнен db/busy.sql, статуса нет
    }
    var callEvents = {
        changed: function () { setBusy(!!calls.active()); },
        minimized: toChat,
        ended: function (student, text) {
            toChat(student);
            status(text);
        }
    };

    // новые строки таблицы с прошлой проверки; первый раз только запоминаем, где остановились
    function news(table, fields) {
        var first = latest[table] === undefined;
        var query = first ? '?select=id&order=id.desc&limit=1' : '?select=' + fields + '&id=gt.' + latest[table] + '&order=id.asc&limit=100';
        return rest(table + query).then(function (rows) {
            if (first) { latest[table] = rows[0] ? rows[0].id : 0; return []; }
            if (rows.length) latest[table] = rows[rows.length - 1].id;
            return rows;
        });
    }
    function inbox() {
        return news('messages', 'id,student_id,sender_id,body').then(function (rows) {
            var mine = rows.filter(function (m) {
                return m.sender_id !== me.id && (!teacher() || m.sender_id === m.student_id || m.student_id === me.id) &&
                    !/^(📞|🎥) ((Аудио|Видео)звонок, |(Звонок|Видеозвонок) отклонён)/.test(m.body);
            });
            if (!mine.length) return;
            mine.forEach(function (m) { (unread[m.student_id] = unread[m.student_id] || []).push(m.id); });
            var last = mine[mine.length - 1];
            var fromAdmin = teacher() && last.student_id === me.id; // админ пишет в чат учителя
            var from = !teacher() || fromAdmin ? Promise.resolve(null) : rest('profiles?select=name&id=eq.' + last.student_id);
            return from.then(function (p) {
                if (!calls.active()) notify.sound('message');
                notify.show(fromAdmin ? 'Администратор' : teacher() ? (p && p[0] && p[0].name) || 'Ученик' : 'Учитель', last.body.slice(0, 120), 'message');
                paint();
            });
        });
    }
    // кто-то удалил сообщения: убираем их из счётчиков
    function forgetDeleted() {
        var ids = [].concat.apply([], Object.keys(unread).map(function (k) { return unread[k]; }));
        if (!ids.length) return Promise.resolve();
        return rest('messages?select=id&id=in.(' + ids.join() + ')').then(function (rows) {
            var alive = rows.map(function (r) { return r.id; });
            Object.keys(unread).forEach(function (k) {
                unread[k] = unread[k].filter(function (id) { return ids.indexOf(id) === -1 || alive.indexOf(id) !== -1; });
                if (!unread[k].length) delete unread[k];
            });
        });
    }
    function homework() {
        return Promise.all([['tasks', 'Новое задание'], ['lessons', 'Новый материал']].map(function (kind) {
            return news(kind[0], 'id,title').then(function (rows) {
                if (!rows.length) return;
                if (!calls.active()) notify.sound('message');
                notify.show(kind[1], rows[rows.length - 1].title, kind[0]);
                status(kind[1] + ': ' + rows[rows.length - 1].title);
            });
        }));
    }
    // переключатель всегда на виду и показывает, что сейчас
    function bell() {
        var now = notify.state();
        $('bell').hidden = false;
        $('bell').textContent = now === 'on' ? '🔔 Включены' : now === 'denied' ? '🔕 Запрещены' : '🔕 Выключены';
        $('bell').className = now === 'on' ? 'on' : '';
        $('bell').setAttribute('aria-label', 'Звук и уведомления: ' + (now === 'on' ? 'включены' : 'выключены'));
    }
    // каждые 3 секунды, в том числе в свёрнутом окне
    // --- забытая вкладка ученика: реже спрашиваем базу, а через несколько часов выходим из кабинета ---
    // учителя это не касается: ему нужно слышать входящие звонки весь день
    var SLOW_AFTER = 30 * 60 * 1000, SLOW_EVERY = 30 * 1000, ASK_AFTER = 3 * 60 * 60 * 1000, ASK_WAIT = 2 * 60 * 1000;
    var lastActive = Date.now(), lastRun = 0, asking = null;
    function forgotten() { return !!me && !teacher() && !calls.active(); }
    function stopAsking() {
        if (asking) asking.box.remove();
        asking = null;
    }
    function ask() {
        var box = document.createElement('div');
        box.className = 'idle-ask';
        box.setAttribute('role', 'alertdialog');
        el(box, 'p', 'Вы ещё здесь?');
        el(box, 'span', 'Из-за долгого бездействия кабинет закроется через 2 минуты.');
        button(box, 'Я здесь', function () {});
        document.body.appendChild(box);
        asking = { since: Date.now(), box: box };
    }
    function seen() {
        var gap = Date.now() - lastActive;
        lastActive = Date.now();
        stopAsking();
        if (gap > SLOW_AFTER && me) tick(); // вернулись: сразу узнаём новое, не ждём
    }
    ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll', 'mousemove', 'focus'].forEach(function (name) {
        window.addEventListener(name, seen, { passive: true, capture: true });
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) seen(); });

    function tick() {
        var now = Date.now();
        if (forgotten()) {
            var idle = now - lastActive;
            if (asking && now - asking.since > ASK_WAIT) { stopAsking(); $('exit').onclick(); return; }
            if (idle > ASK_AFTER && !asking) ask();
            // в фоне и без движения: база опрашивается раз в полминуты, а не раз в три секунды
            if (document.hidden && idle > SLOW_AFTER && now - lastRun < SLOW_EVERY) return;
        }
        lastRun = now;
        if (checking) return;
        checking = true;
        var n = ticks++;
        if (n % 10 === 0) {
            rpc('ping').catch(function () {});
            account.restore().then(function (profile) {
                if (!profile && me) { account.forget(); location.reload(); }
            }).catch(function () {});
        }
        var work = [ring(), inbox()];
        // только пока идёт звонок: другая открытая вкладка не должна снимать отметку
        if (calls.active() && n % 5 === 0) work.push(setBusy(true));
        if (n % 5 === 0) work.push(lookAround(), forgetDeleted());
        if (!teacher() && n % 5 === 0) work.push(homework());
        Promise.all(work).catch(function () {}).then(function () {
            checking = false;
            bell();
            paint();
        });
    }

    // --- уведомления с сервера (Web Push): приходят и при свёрнутом кабинете ---
    function keyBytes(text) {
        var raw = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4));
        return Uint8Array.from(raw, function (c) { return c.charCodeAt(0); });
    }
    // оформить подписку этого устройства; результат — короткий текст для проверки
    function pushOn() {
        if (!navigator.serviceWorker || !window.PushManager || !window.Notification) return Promise.resolve('не поддерживается этим браузером');
        if (Notification.permission !== 'granted') return Promise.resolve('нет разрешения на уведомления');
        return navigator.serviceWorker.ready.then(function (reg) {
            return rpc('push_key').then(function (key) {
                if (!key) return 'сервер уведомлений ещё не подключён (нужны db/push.sql и server/setup-push.sh)';
                return reg.pushManager.getSubscription().then(function (sub) {
                    return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
                }).then(function (sub) {
                    return rpc('save_push', { p_sub: sub.toJSON() }).then(function () { return 'подключены'; });
                });
            });
        }).catch(function (e) {
            return /save_push|push_key|schema cache/i.test(e.message) ? 'в базе не выполнен db/push.sql' : 'не удалось: ' + e.message;
        });
    }
    function pushOff() {
        if (!navigator.serviceWorker || !window.PushManager) return Promise.resolve();
        return navigator.serviceWorker.ready.then(function (reg) {
            return reg.pushManager.getSubscription().then(function (sub) {
                if (!sub) return;
                var end = sub.endpoint;
                return rpc('drop_push', { p_endpoint: end }).catch(function () {}).then(function () { return sub.unsubscribe(); });
            });
        }).catch(function () {});
    }
    function enter(profile) {
        me = profile;
        if (!me || !me.active) {
            account.forget();
            $('login').hidden = false;
            return status('Доступ не включён. Напишите учителю.');
        }
        $('password').value = '';
        $('login').hidden = true;
        calls.init(me, callEvents);
        $('app').hidden = $('exit').hidden = false;
        $('who').textContent = 'Здравствуйте, ' + me.name + '!';
        var wanted = location.hash.slice(1);
        tab = menu().some(function (i) { return i[0] === wanted; }) ? wanted : 'home';
        render();
        bell();
        if (notify.state() === 'on') pushOn(); // подписка обновляется при каждом входе
        tick();
        notify.every(3000, tick);
    }

    $('login').onsubmit = function (e) {
        e.preventDefault();
        status('Вхожу…');
        account.login($('name').value, $('password').value).then(function (p) { status(''); enter(p); }).catch(function (err) {
            status(err.status === 400 ? 'Неверный ник или пароль.' : 'Нет связи с базой. Попробуйте ещё раз.');
        });
    };
    $('exit').onclick = function () {
        if (calls.active() && !window.confirm('Выйти из кабинета? Звонок будет завершён.')) return;
        calls.drop().then(function () { return pushOff(); }).then(function () { return rpc('ping', { p_online: false }); }).catch(function () {}).then(account.logout);
    };
    $('answer').onclick = answerCall;
    $('bell').onclick = function () {
        // iPhone присылает уведомления только сайту, открытому со значка на экране «Домой»
        var apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        var home = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
        if (apple && !home) return status('На iPhone: «Поделиться» → «На экран Домой», откройте кабинет с нового значка, войдите и нажмите 🔔.');
        notify.toggle().then(function (now) {
            bell();
            if (now === 'on') pushOn(); else if (now === 'off') pushOff();
            if (now === 'denied') status('Уведомления запрещены: разрешите их для этого сайта в настройках браузера или телефона.');
            else status(now === 'on' ? 'Звук и уведомления включены.' : 'Звук и уведомления выключены.');
        });
    };
    $('decline').onclick = decline;
    // вернулись в окно: сразу снимаем счётчик
    var back = function () {
        if (document.hidden || !me || !me.active) return;
        if (refresh) refresh();
        paint();
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    // внутри раздела стрелка ведёт в кабинет, на главной кабинета и до входа на сайт
    $('back').onclick = function (e) {
        // уход на сайт оборвал бы звонок: сайт открываем в новой вкладке, а кабинет с разговором остаётся
        if (window.calls && window.calls.active()) {
            e.preventDefault();
            window.open(this.href, '_blank', 'noopener');
            return;
        }
        if (!me || !me.active || tab === 'home') return;
        e.preventDefault();
        open('home');
    };
    // форму входа показываем, только когда ясно, что сохранённого входа нет
    account.restore().then(function (p) {
        if (p) enter(p);
        else $('login').hidden = false;
    }).catch(function () {
        $('login').hidden = false;
        status('Нет связи с базой. Обновите страницу.');
    });
})();
