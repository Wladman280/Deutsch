// Нажатие на уведомление открывает кабинет.
self.addEventListener('notificationclick', function (e) {
    e.notification.close();
    e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        return list.length ? list[0].focus() : self.clients.openWindow('./');
    }));
});
