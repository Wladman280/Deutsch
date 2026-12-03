// Отзыв на проверку: готовит письмо учителю. На сайт сам ничего не добавляет.
(function () {
    "use strict";
    var MAIL = 'delanguage29@mail.ru';
    var form = document.getElementById('review-form');
    var status = document.getElementById('review-status');

    function letter() {
        return 'Имя: ' + form.elements.author.value.trim() + '\n\nОтзыв:\n' +
            form.elements.text.value.trim() +
            '\n\nСогласие на публикацию имени и отзыва на сайте: да';
    }

    // проверяет, что всё заполнено и согласие отмечено
    function ready() {
        var empty = !form.elements.author.value.trim() || !form.elements.text.value.trim();
        if (!form.reportValidity()) return false;
        status.textContent = empty ? 'Напишите имя и отзыв.' : '';
        return !empty;
    }

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!ready()) return;
        window.location.href = 'mailto:' + MAIL + '?subject=' + encodeURIComponent('Отзыв на проверку') +
            '&body=' + encodeURIComponent(letter());
    });

    document.getElementById('review-copy').addEventListener('click', function () {
        if (!ready()) return;
        var failed = function () { status.textContent = 'Не удалось скопировать. Выделите текст отзыва вручную.'; };
        if (!navigator.clipboard) return failed();
        navigator.clipboard.writeText(letter()).then(function () {
            status.textContent = 'Скопировано. Вставьте в письмо на ' + MAIL;
        }, failed);
    });
})();
