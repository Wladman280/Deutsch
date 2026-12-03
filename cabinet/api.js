// Общее для страниц кабинета: вход по нику и запросы к базе.
(function () {
    "use strict";
    var CFG = window.CABINET, KEY = 'de_session', session = null;
    try { session = JSON.parse(sessionStorage.getItem(KEY)); } catch (e) { session = null; }
    function keep(s) {
        session = s;
        try {
            if (s) sessionStorage.setItem(KEY, JSON.stringify(s));
            else sessionStorage.removeItem(KEY);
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
    // токен живёт около часа: при отказе обновляем и повторяем
    function api(path, method, body, headers) {
        var send = function () { return request(path, method, body, headers, session && session.access_token); };
        return send().catch(function (e) {
            if (e.status !== 401 || !session) throw e;
            return token('refresh_token', { refresh_token: session.refresh_token }).then(send);
        });
    }
    function me() {
        return api('/rest/v1/profiles?select=*&id=eq.' + session.user.id).then(function (rows) { return rows[0]; });
    }
    window.api = api;
    window.account = {
        // ник без @ превращается в служебный адрес; почта тоже принимается
        login: function (name, password) {
            name = name.trim().toLowerCase();
            var email = name.indexOf('@') === -1 ? name + '@nick.deutsch.local' : name;
            return token('password', { email: email, password: password }).then(me);
        },
        restore: function () { return session ? me() : Promise.resolve(null); },
        password: function (value) { return api('/auth/v1/user', 'PUT', { password: value }); },
        logout: function () { keep(null); location.reload(); }
    };
})();
