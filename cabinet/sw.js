// Уведомления с сервера приходят, даже когда кабинет закрыт или телефон заблокирован.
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
        return looking && !apple && d.tag !== 'call' ? null : show();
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
