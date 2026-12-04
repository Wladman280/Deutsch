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
            if (!Object.keys(values).every(function (k) { return values[k]; })) return;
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
    function invite(login, pass) { return 'Кабинет: ' + address() + '\nНик: ' + login + '\nПароль: ' + pass; }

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

    // ---------- разделы ----------
    var pages = {};

    pages.chat = function (box) {
        var start = function (list) {
            if (teacher()) {
                if (!list.length) return el(box, 'p', 'Пока нет учеников. Добавьте их в разделе «Регистрация».');
                if (!list.some(function (u) { return u.id === chatWith; })) chatWith = list[0].id;
                picker(box, list, chatWith, function (id) { chatWith = id; render(); });
            } else {
                chatWith = me.id;
            }
            var room = chatWith, log = el(box, 'div', '', 'log'), last = 0, busy = false;
            var mine = shown;
            var load = function () {
                if (busy || mine !== shown) return Promise.resolve();
                busy = true;
                return rest('messages?select=*&student_id=eq.' + room + '&id=gt.' + last +
                    '&order=id.' + (last ? 'asc&limit=100' : 'desc&limit=100')).then(function (rows) {
                    if (!last) rows.reverse();
                    rows.forEach(function (m) {
                        var own = m.sender_id === me.id;
                        var b = el(log, 'div', '', 'msg' + (own ? ' mine' : ''));
                        el(b, 'small', (own ? 'Я' : teacher() ? (m.sender_id === room ? 'Ученик' : 'Учитель') : 'Учитель') +
                            ' · ' + new Date(m.created_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }));
                        el(b, 'span', m.body);
                        last = m.id;
                    });
                    if (rows.length) log.scrollTop = log.scrollHeight;
                }).catch(failed).then(function () { busy = false; });
            };
            form(box, '', [['body', 'Сообщение', 'textarea', { rows: 2, maxLength: 4000 }]], 'Отправить', function (v) {
                return rest('messages', 'POST', { student_id: room, body: v.body }).then(load);
            });
            load();
            chatTimer = setInterval(function () { if (!document.hidden) load(); }, 4000);
        };
        return teacher() ? students().then(start) : Promise.resolve(start());
    };

    function remove(card, table, id, what) {
        button(card, 'Удалить', function () {
            if (window.confirm('Удалить ' + what + '?')) rest(table + '?id=eq.' + id, 'DELETE').then(render).catch(failed);
        }, 'plain');
    }
    // форма «выдать ученику» для заданий и материалов
    function give(box, list, title, table, label) {
        if (!list.length) return el(box, 'p', 'Пока нет учеников.');
        form(box, title, [
            ['student_id', 'Кому', 'select'],
            ['title', 'Название', 'input', { maxLength: 200 }],
            ['body', 'Текст и ссылки', 'textarea', { rows: 4, maxLength: 10000 }]
        ], label, function (v) { return rest(table, 'POST', v).then(render); });
        var select = box.lastChild.querySelector('select');
        list.forEach(function (u) { select.add(new Option(u.name, u.id)); });
    }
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
        return Promise.all([rest('tasks?select=*&order=id.desc'), teacher() ? students() : []]).then(function (got) {
            var list = got[1], who = names(list);
            if (teacher()) give(box, list, 'Новое задание', 'tasks', 'Выдать задание');
            if (!got[0].length) el(box, 'p', 'Заданий пока нет.');
            got[0].forEach(function (t) {
                var c = el(box, 'div', '', 'card');
                el(c, 'h3', t.title + ' · ' + (t.comment ? 'Проверено' : t.answer ? 'На проверке' : 'Не сдано'));
                if (teacher()) el(c, 'p', 'Кому: ' + (who[t.student_id] || '—'));
                rich(c, t.body);
                if (t.answer) rich(c, 'Ответ: ' + t.answer);
                if (t.comment) rich(c, 'Комментарий: ' + t.comment);
                if (!teacher() && !t.comment) {
                    var i = form(c, '', [['a', t.answer ? 'Исправить ответ' : 'Ваш ответ', 'textarea', { rows: 3, maxLength: 10000 }]], 'Сдать', function (v) {
                        return rpc('submit_answer', { task_id: t.id, answer_text: v.a }).then(render);
                    });
                    i.a.value = t.answer;
                }
                if (teacher()) {
                    if (t.answer && !t.comment) {
                        form(c, '', [['c', 'Комментарий', 'textarea', { rows: 2, maxLength: 10000 }]], 'Проверено', function (v) {
                            return rest('tasks?id=eq.' + t.id, 'PATCH', { comment: v.c }).then(render);
                        });
                    }
                    remove(c, 'tasks', t.id, 'задание');
                }
            });
        });
    };

    pages.materials = function (box) {
        return Promise.all([rest('lessons?select=*&order=id.desc'), teacher() ? students() : []]).then(function (got) {
            var list = got[1], who = names(list);
            if (teacher()) give(box, list, 'Новый материал', 'lessons', 'Добавить');
            if (!got[0].length) el(box, 'p', 'Материалов пока нет.');
            got[0].forEach(function (l) {
                var c = el(box, 'div', '', 'card');
                el(c, 'h3', l.title);
                if (teacher()) el(c, 'p', 'Ученик: ' + (who[l.student_id] || '—'));
                rich(c, l.body);
                if (teacher()) remove(c, 'lessons', l.id, 'материал');
            });
        });
    };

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
                var c = el(box, 'div', '', 'card' + (u.active ? '' : ' off'));
                el(c, 'h3', u.name);
                el(c, 'p', ROLES[u.role] + (u.active ? '' : ' · доступ отключён'));
                el(c, 'p', 'Ник: ' + (u.login || 'вход по почте'));
                var row = el(c, 'p', '', 'row');
                if (u.role === 'student' && got[1]) {
                    var pass = known[u.id];
                    if (pass) {
                        var value = el(row, 'span', 'Пароль: ••••••••');
                        button(row, 'Показать', function () {
                            var hide = this.textContent === 'Скрыть';
                            value.textContent = 'Пароль: ' + (hide ? '••••••••' : pass);
                            this.textContent = hide ? 'Показать' : 'Скрыть';
                        }, 'plain');
                        if (u.login) button(row, 'Скопировать вход', function () { copy(invite(u.login, pass)); }, 'plain');
                    } else {
                        el(row, 'span', 'Пароль неизвестен: ученик сменил его сам или он задан раньше. Задайте новый.');
                    }
                }
                var actions = el(c, 'p', '', 'row');
                if (u.role === 'student') {
                    link(actions, 'Позвонить', 'room.html?v=5&student=' + u.id, 'button');
                    button(actions, 'Написать', function () { chatWith = u.id; open('chat'); }, 'plain');
                }
                var update = function (name, active) {
                    rpc('update_user', { p_user: u.id, p_name: name, p_active: active }).then(render).catch(failed);
                };
                button(actions, 'Переименовать', function () {
                    var name = window.prompt('Новое имя', u.name);
                    if (name && name.trim()) update(name.trim(), u.active);
                }, 'plain');
                button(actions, 'Новый пароль', function () {
                    if (!window.confirm('Задать новый пароль для «' + u.name + '»? Старый перестанет работать.')) return;
                    var next = password();
                    rpc('set_password', { p_user: u.id, p_password: next }).then(function () {
                        window.prompt('Новый пароль для «' + u.name + '»', next);
                        render();
                    }).catch(failed);
                }, 'plain');
                button(actions, u.active ? 'Отключить доступ' : 'Включить доступ', function () { update(u.name, !u.active); }, 'plain');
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
            ['login', 'Ник (латиницей)', 'input', { minLength: 3, maxLength: 30, autocapitalize: 'none', autocomplete: 'off' }],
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

    pages.profile = function (box) {
        var c = el(box, 'div', '', 'card');
        el(c, 'h3', me.name);
        el(c, 'p', ROLES[me.role] + (me.login ? ' · ник: ' + me.login : ''));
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

    // ---------- оболочка ----------
    function menu() {
        return teacher()
            ? [['chat', 'Чат'], ['people', 'Ученики'], ['register', 'Регистрация'], ['tasks', 'Задания'], ['materials', 'Материалы'], ['profile', 'Профиль']]
            : [['chat', 'Чат'], ['tasks', 'Задания'], ['materials', 'Материалы'], ['profile', 'Профиль']];
    }
    function open(name) {
        tab = name;
        history.replaceState(null, '', '#' + name);
        render();
    }
    function render() {
        clearInterval(chatTimer);
        shown++;
        status('');
        $('tabs').textContent = '';
        menu().forEach(function (item) {
            var b = button($('tabs'), item[1], function () { open(item[0]); });
            if (item[0] === tab) b.setAttribute('aria-current', 'page');
        });
        // новый контейнер: поздний ответ старого раздела не попадёт в новый
        $('view').textContent = '';
        pages[tab](el($('view'), 'div')).catch(failed);
    }
    function ring() {
        if (document.hidden) return;
        rest('calls?select=call_id&answer=is.null&student_id=eq.' + me.id).then(function (rows) {
            $('ring').hidden = !rows.length;
        }).catch(function () {});
    }
    function enter(profile) {
        me = profile;
        if (!me || !me.active) {
            account.forget();
            return status('Доступ не включён. Напишите учителю.');
        }
        $('password').value = '';
        $('login').hidden = true;
        $('app').hidden = $('exit').hidden = false;
        $('who').textContent = 'Здравствуйте, ' + me.name + '!';
        var wanted = location.hash.slice(1);
        tab = menu().some(function (i) { return i[0] === wanted; }) ? wanted : teacher() ? 'people' : 'chat';
        render();
        if (!teacher()) {
            ring();
            setInterval(ring, 5000);
        }
    }

    $('login').onsubmit = function (e) {
        e.preventDefault();
        status('Вхожу…');
        account.login($('name').value, $('password').value).then(function (p) { status(''); enter(p); }).catch(function (err) {
            status(err.status === 400 ? 'Неверный ник или пароль.' : 'Нет связи с базой. Попробуйте ещё раз.');
        });
    };
    $('exit').onclick = account.logout;
    account.restore().then(function (p) { if (p) enter(p); }).catch(function () {});
})();
