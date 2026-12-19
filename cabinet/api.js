// Общее для страниц кабинета: вход по нику и запросы к базе.
(function () {
    "use strict";
    var CFG = window.CABINET, KEY = 'de_session', session = null;
    try { session = JSON.parse(localStorage.getItem(KEY)); } catch (e) { session = null; }
    function keep(s) {
        session = s;
        try {
            if (s) localStorage.setItem(KEY, JSON.stringify(s));
            else localStorage.removeItem(KEY);
        } catch (e) { /* без хранилища вход действует только на этой странице */ }
    }
    function request(path, method, body, headers, auth) {
        var h = Object.assign({ apikey: CFG.KEY, 'Content-Type': 'application/json' }, headers);
        if (auth) h.Authorization = 'Bearer ' + auth;
        return fetch(CFG.URL + path, { method: method || 'GET', headers: h, body: body && JSON.stringify(body) })
            .then(function (r) {
                return r.text().then(function (t) {
                    var data = null;
                    try { data = t ? JSON.parse(t) : null; } catch (e) { data = null; }
                    if (!r.ok) throw Object.assign(new Error((data && data.message) || t), { status: r.status });
                    return data;
                });
            });
    }
    function token(grant, body) {
        return request('/auth/v1/token?grant_type=' + grant, 'POST', body).then(keep);
    }
    var renewing = null; // один общий запрос обновления на все параллельные вызовы
    function renew() {
        if (!renewing) {
            renewing = token('refresh_token', { refresh_token: session.refresh_token }).then(function () {
                renewing = null;
            }, function (e) {
                renewing = null;
                if (e.status === 400 || e.status === 401) { keep(null); location.reload(); }
                throw e;
            });
        }
        return renewing;
    }
    // токен живёт около часа: при отказе обновляем и повторяем
    function api(path, method, body, headers) {
        var send = function () { return request(path, method, body, headers, session && session.access_token); };
        return send().catch(function (e) {
            if (e.status !== 401 || !session) throw e;
            return renew().then(send);
        });
    }
    function me() {
        if (!session || !session.user) return Promise.resolve(null);
        return api('/rest/v1/profiles?select=*&id=eq.' + session.user.id).then(function (rows) {
            if (rows[0]) return rows[0];
            keep(null);
            return null;
        });
    }
    // файлы хранилища: тело отправляется как есть, ответ при скачивании приходит файлом
    function storage(path, blob, method) {
        var send = function () {
            var h = { apikey: CFG.KEY, Authorization: 'Bearer ' + (session && session.access_token) };
            if (blob) h['Content-Type'] = blob.type || 'application/octet-stream';
            return fetch(CFG.URL + '/storage/v1/object/' + path, { method: method || (blob ? 'POST' : 'GET'), headers: h, body: blob })
                .then(function (r) {
                    if (r.ok) return blob || method ? null : r.blob();
                    return r.text().then(function (t) {
                        var data = null;
                        try { data = JSON.parse(t); } catch (e) { data = null; }
                        throw Object.assign(new Error((data && data.message) || t), { status: r.status });
                    });
                });
        };
        return send().catch(function (e) {
            // хранилище сообщает о просроченном входе не только кодом 401
            if (!session || (e.status !== 401 && !/exp|jwt/i.test(e.message))) throw e;
            return renew().then(send);
        });
    }
    // сообщает воркеру уведомлений о новом сообщении или звонке; ошибки не мешают работе кабинета
    window.pushCall = function (data) {
        if (!CFG.PUSH || !session) return Promise.resolve();
        var send = function () {
            return fetch(CFG.PUSH, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', apikey: CFG.KEY, Authorization: 'Bearer ' + session.access_token },
                body: JSON.stringify(data)
            }).then(function (r) { if (r.status === 401) throw Object.assign(new Error('401'), { status: 401 }); });
        };
        return send().catch(function (e) {
            if (e.status !== 401 || !session) return;
            return renew().then(send).catch(function () {});
        }).catch(function () {});
    };
    window.api = api;
    window.storage = storage;
    window.account = {
        // ник без @ превращается в служебный адрес; почта тоже принимается
        login: function (name, password) {
            name = name.trim().toLowerCase();
            var email = name.indexOf('@') === -1 ? name + '@nick.deutsch.local' : name;
            return token('password', { email: email, password: password }).then(me);
        },
        restore: function () { return session ? me() : Promise.resolve(null); },
        password: function (value) { return api('/auth/v1/user', 'PUT', { password: value }); },
        forget: function () { keep(null); },
        logout: function () {
            var end = function () { keep(null); location.href = location.pathname; };
            api('/auth/v1/logout?scope=local', 'POST').then(end, end);
        }
    };
})();
