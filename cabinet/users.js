// Регистрация и доступ. Права проверяет база (db/roles.sql), страница только показывает кнопки.
(function () {
    "use strict";
    var me = null;
    var ROLES = { admin: 'Админ', teacher: 'Учитель', student: 'Ученик' };
    var $ = function (id) { return document.getElementById(id); };
    function status(text) { $('status').textContent = text; }
    function el(parent, tag, text) {
        var n = document.createElement(tag);
        if (text) n.textContent = text;
        parent.appendChild(n);
        return n;
    }
    function rpc(name, body) { return api('/rest/v1/rpc/' + name, 'POST', body); }
    function failed(e) { status('Не получилось: ' + (e.message || 'нет связи с базой')); }
    // без похожих знаков (0 и O, 1 и l), чтобы пароль было легко переписать
    function password() {
        var set = 'abcdefghijkmnpqrstuvwxyz23456789';
        return Array.from(crypto.getRandomValues(new Uint32Array(10)), function (n) { return set[n % set.length]; }).join('');
    }

    function enter(profile) {
        me = profile;
        if (!me || !me.active) return status('Доступ не включён. Напишите учителю.');
        $('login').hidden = true;
        $('panel').hidden = $('exit').hidden = false;
        $('who').textContent = me.name + ' · ' + ROLES[me.role];
        status('');
        if (me.role === 'student') return;
        $('manage').hidden = false;
        $('rolebox').hidden = me.role !== 'admin';
        $('newpass').value = password();
        load();
    }

    function invite(title, login, pass) {
        var box = $('invite');
        var text = 'Кабинет: ' + new URL('users.html', location.href).href + '\nНик: ' + login + '\nПароль: ' + pass;
        box.textContent = '';
        box.hidden = false;
        el(box, 'h3', title);
        el(box, 'p', text);
        el(box, 'p', 'Отправьте эти данные. Позже пароль посмотреть нельзя.');
        var copy = el(box, 'button', 'Скопировать');
        copy.type = 'button';
        copy.onclick = function () {
            navigator.clipboard.writeText(text).then(function () { status('Скопировано.'); },
                function () { status('Выделите и скопируйте вручную.'); });
        };
        box.scrollIntoView({ block: 'nearest' });
    }

    function load() {
        api('/rest/v1/profiles?select=id,name,login,role,active&order=role,name').then(function (rows) {
            $('list').textContent = '';
            rows.filter(function (u) {
                return u.role === 'student' || (me.role === 'admin' && u.role === 'teacher');
            }).forEach(row);
        }).catch(failed);
    }

    function row(u) {
        var card = el($('list'), 'div');
        card.className = 'card';
        el(card, 'h3', u.name);
        el(card, 'p', ROLES[u.role] + (u.login ? ' · ник: ' + u.login : '') + (u.active ? '' : ' · доступ отключён'));
        function action(text, run) {
            var b = el(card, 'button', text);
            b.type = 'button';
            b.className = 'plain';
            b.onclick = run;
        }
        function update(name, active) {
            rpc('update_user', { p_user: u.id, p_name: name, p_active: active }).then(load).catch(failed);
        }
        action('Переименовать', function () {
            var name = window.prompt('Новое имя', u.name);
            if (name && name.trim()) update(name.trim(), u.active);
        });
        action('Новый пароль', function () {
            if (!window.confirm('Задать новый пароль для «' + u.name + '»? Старый перестанет работать.')) return;
            var pass = password();
            rpc('set_password', { p_user: u.id, p_password: pass })
                .then(function () { invite('Пароль изменён: ' + u.name, u.login || '(вход по почте)', pass); })
                .catch(failed);
        });
        action(u.active ? 'Отключить доступ' : 'Включить доступ', function () { update(u.name, !u.active); });
    }

    $('login').onsubmit = function (e) {
        e.preventDefault();
        status('Вхожу…');
        account.login($('name').value, $('password').value).then(enter).catch(function (err) {
            status(err.status === 400 ? 'Неверный ник или пароль.' : 'Нет связи с базой.');
        });
    };
    $('add').onsubmit = function (e) {
        e.preventDefault();
        var button = this.querySelector('button');
        var login = $('newlogin').value.trim().toLowerCase(), pass = $('newpass').value;
        var role = me.role === 'admin' ? $('newrole').value : 'student';
        button.disabled = true;
        status('Создаю…');
        rpc('create_user', { p_login: login, p_password: pass, p_name: $('newname').value, p_role: role }).then(function () {
            status('');
            invite('Добавлен: ' + $('newname').value, login, pass);
            $('add').reset();
            $('newpass').value = password();
            load();
        }).catch(failed).then(function () { button.disabled = false; });
    };
    $('own').onsubmit = function (e) {
        e.preventDefault();
        account.password($('ownpass').value).then(function () {
            $('own').reset();
            status('Пароль изменён.');
        }).catch(failed);
    };
    $('exit').onclick = account.logout;
    account.restore().then(function (p) { if (p) enter(p); }).catch(function () {});
})();
