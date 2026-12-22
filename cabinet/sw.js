// Уведомления с сервера приходят, даже когда кабинет закрыт или телефон заблокирован.
// Число на значке: считаем новые сообщения в кэше 'badge'. Когда кабинет открыт, он сам записывает туда точное число.
function bump() {
    return self.caches.open('badge').then(function (c) {
        return c.match('n').then(function (r) { return r ? r.text() : '0'; }).then(function (t) {
            var n = (parseInt(t, 10) || 0) + 1;
            return c.put('n', new Response(String(n))).then(function () {
                if (self.navigator.setAppBadge) return self.navigator.setAppBadge(n);
            });
        });
    }).catch(function () {});
}
self.addEventListener('push', function (e) {
    var d = {};
    try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
    var show = function () {
        // тот же tag, что и у уведомлений самой страницы: два одинаковых не накапливаются
        return self.registration.showNotification(d.title || 'Кабинет', {
            body: d.body || '', tag: d.tag || 'message', renotify: true,
            icon: 'icon-192.png', badge: 'icon-192.png', data: { url: d.url || './' },
            vibrate: d.tag === 'call' ? [400, 200, 400, 200, 400] : [200],
            requireInteraction: d.tag === 'call'
        });
    };
    // Сервер шлёт пуш на все устройства. Если окно кабинета сейчас на виду, оно само всё показывает.
    // iPhone требует показывать каждое уведомление, поэтому там не пропускаем никогда.
    var apple = /iPhone|iPad|iPod/.test(self.navigator.userAgent);
    e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        var looking = list.some(function (w) { return w.visibilityState === 'visible' && w.focused; });
        if (looking && !apple && d.tag !== 'call') return null;
        // на значок идут только новые сообщения (не звонки и не «зашёл в кабинет»)
        return show().then(function () { return d.tag === 'message' ? bump() : null; });
    }, show));
});
// Нажатие на уведомление открывает кабинет.
self.addEventListener('notificationclick', function (e) {
    e.notification.close();
    var url = (e.notification.data && e.notification.data.url) || './';
    e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        return list.length ? list[0].focus() : self.clients.openWindow(url);
    }));
});
