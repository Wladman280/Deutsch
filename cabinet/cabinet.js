// Демо кабинетов. Всё хранится в памяти страницы; позже db заменит сервер.
(function () {
    "use strict";
    var db = {
        students: ['Ученик 1', 'Ученик 2'],
        lessons: [{ student: 'Ученик 1', title: 'Артикли', text: 'der, die, das: правила и примеры.', file: 'artikel.pdf' }],
        tasks: [{ student: 'Ученик 1', title: 'Мой день', text: 'Напишите 5 предложений о своём дне.', answer: '', comment: '' }],
        chats: { 'Ученик 1': [{ from: 'Учитель', text: 'Hallo! Wie geht\'s?' }], 'Ученик 2': [] }
    };
    var HOSTS = ['telemost.yandex.ru', 'telemost.360.yandex.ru'];
    var links = {};   // ученик -> ссылка на урок
    var TEACHER = 'Учитель', user = null, tab = '', room = '';
    var view = document.getElementById('view'), tabs = document.getElementById('tabs');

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
    // форма: fields = [[подпись, тип, варианты]]
    function form(parent, fields, label, done) {
        var f = el(parent, 'form', '', 'card');
        var inputs = fields.map(function (d) {
            var l = el(f, 'label', d[0]);
            var i = el(l, d[1]);
            (d[2] || []).forEach(function (o) { el(i, 'option', o); });
            i.required = true;
            return i;
        });
        el(f, 'button', label);
        f.onsubmit = function (e) {
            e.preventDefault();
            var values = inputs.map(function (i) { return i.value.trim(); });
            if (values.every(Boolean)) { done(values); render(); }
        };
    }
    function card(title, lines) {
        var c = el(view, 'div', '', 'card');
        el(c, 'h3', title);
        lines.filter(Boolean).forEach(function (t) { el(c, 'p', t); });
        return c;
    }

    // только ссылки Яндекс Телемоста; иначе пустая строка
    function telemost(text) {
        try {
            var url = new URL(text);
            return url.protocol === 'https:' && HOSTS.indexOf(url.hostname) !== -1 ? url.href : '';
        } catch (e) {
            return '';
        }
    }
    function open(url) { window.open(url, '_blank', 'noopener,noreferrer'); }

    var pages = {
        'Чат': function () {
            if (user === TEACHER) {
                db.students.forEach(function (name) {
                    button(view, name, function () { room = name; render(); }, name === room ? '' : 'plain');
                });
            }
            db.chats[room].forEach(function (m) {
                var box = el(view, 'div', m.text, 'msg' + (m.from === user ? ' mine' : ''));
                box.prepend(Object.assign(document.createElement('small'), { textContent: m.from }));
            });
            form(view, [['Сообщение', 'textarea']], 'Отправить', function (v) {
                db.chats[room].push({ from: user, text: v[0] });
            });
        },
        'Уроки': function () {
            db.lessons.filter(function (l) { return user === TEACHER || l.student === user; }).forEach(function (l) {
                card(l.title, [user === TEACHER && 'Ученик: ' + l.student, l.text, l.file && 'Файл: ' + l.file]);
            });
            if (user === TEACHER) {
                form(view, [['Ученик', 'select', db.students], ['Тема урока', 'input'], ['Описание и ссылки', 'textarea']], 'Добавить урок', function (v) {
                    db.lessons.push({ student: v[0], title: v[1], text: v[2] });
                });
            }
            el(view, 'p', 'Загрузка файлов появится после подключения сервера.');
        },
        'Задания': function () {
            db.tasks.filter(function (t) { return user === TEACHER || t.student === user; }).forEach(function (t) {
                var state = t.comment ? 'Проверено' : t.answer ? 'На проверке' : 'Не сдано';
                var c = card(t.title + ' · ' + state, [
                    user === TEACHER && 'Кому: ' + t.student, t.text,
                    t.answer && 'Ответ: ' + t.answer, t.comment && 'Комментарий: ' + t.comment]);
                if (user !== TEACHER && !t.answer) form(c, [['Ваш ответ', 'textarea']], 'Сдать', function (v) { t.answer = v[0]; });
                if (user === TEACHER && t.answer && !t.comment) form(c, [['Комментарий', 'textarea']], 'Проверено', function (v) { t.comment = v[0]; });
            });
            if (user === TEACHER) {
                form(view, [['Кому', 'select', db.students], ['Название', 'input'], ['Задание', 'textarea']], 'Выдать задание', function (v) {
                    db.tasks.push({ student: v[0], title: v[1], text: v[2], answer: '', comment: '' });
                });
            }
        },
        'Звонок': function () {
            var first = card('Способ 1. Яндекс Телемост', []);
            if (user !== TEACHER && links[user]) {
                el(first, 'p', 'Учитель прислал ссылку на урок.');
                button(first, 'Войти на урок', function () { open(links[user]); });
            }
            var f = el(first, 'form');
            var student;
            if (user === TEACHER) {
                el(f, 'p', 'Создайте встречу в Телемосте, скопируйте ссылку и вставьте сюда.');
                button(f, 'Открыть Телемост', function () { open('https://telemost.yandex.ru/'); }, 'plain');
                student = el(el(f, 'label', 'Ученик'), 'select');
                db.students.forEach(function (name) { el(student, 'option', name); });
            }
            var input = el(el(f, 'label', 'Ссылка на урок'), 'input');
            input.type = 'url';
            input.required = true;
            el(f, 'button', user === TEACHER ? 'Передать ученику (демо)' : 'Перейти по ссылке');
            var status = el(f, 'p');
            f.onsubmit = function (e) {
                e.preventDefault();
                var url = telemost(input.value.trim());
                if (!url) {
                    status.textContent = 'Это не ссылка Телемоста. Скопируйте её целиком.';
                } else if (user === TEACHER) {
                    links[student.value] = url;
                    status.textContent = 'В демо ссылка видна только здесь. Настоящему ученику отправьте её сообщением.';
                } else {
                    open(url);
                }
            };
            var account = card('Звонок по входу в аккаунт', ['Для учителя и учеников с паролем.']);
            button(account, 'Открыть видеоурок', function () { open('room.html?v=4'); });
            button(account, 'Люди и доступ', function () { open('users.html?v=1'); }, 'plain');
            var second = card('Способ 2. Прямой звонок (пробный)', ['Без сервера: собеседники один раз обмениваются кодами.']);
            button(second, 'Открыть видеозвонок', function () { open('call.html?v=3'); });
        },
        'Ученики': function () {
            db.students.forEach(function (s) { card(s, []); });
            form(view, [['Псевдоним нового ученика', 'input']], 'Добавить', function (v) {
                if (v[0] === TEACHER || db.chats[v[0]]) return;
                db.students.push(v[0]);
                db.chats[v[0]] = [];
            });
        }
    };

    function render() {
        tabs.textContent = '';
        view.textContent = '';
        document.getElementById('exit').hidden = !user;
        if (!user) {
            el(view, 'h2', 'Кто вы?');
            [TEACHER].concat(db.students).forEach(function (name) {
                button(el(view, 'p'), 'Войти как «' + name + '»', function () {
                    user = name;
                    room = name === TEACHER ? db.students[0] : name;
                    tab = 'Чат';
                    render();
                });
            });
            return;
        }
        var names = ['Чат', 'Уроки', 'Задания', 'Звонок'].concat(user === TEACHER ? ['Ученики'] : []);
        names.forEach(function (name) {
            var b = button(tabs, name, function () { tab = name; render(); });
            if (name === tab) b.setAttribute('aria-current', 'page');
        });
        el(view, 'h2', user);
        pages[tab]();
        if (user === TEACHER && tab === 'Ученики') {
            var a = el(el(view, 'p'), 'a', 'Редактировать отзывы на сайте');
            a.href = '../admin.html';
            a.className = 'link';
        }
    }

    document.getElementById('exit').onclick = function () { user = null; render(); };
    render();
})();
