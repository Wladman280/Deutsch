// Открывает только ссылки Яндекс Телемоста, чтобы нельзя было увести на чужой сайт
(function () {
    "use strict";
    var HOSTS = ['telemost.yandex.ru', 'telemost.360.yandex.ru'];
    var status = document.getElementById('status');
    document.getElementById('join').addEventListener('submit', function (e) {
        e.preventDefault();
        var url;
        try { url = new URL(document.getElementById('link').value.trim()); } catch (err) { url = null; }
        if (!url || url.protocol !== 'https:' || HOSTS.indexOf(url.hostname) === -1) {
            status.textContent = 'Это не ссылка Телемоста. Проверьте, что скопировали её целиком.';
            return;
        }
        status.textContent = '';
        window.location.href = url.href;
    });
})();
