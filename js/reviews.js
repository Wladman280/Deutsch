// Выводит отзывы из data/reviews.json
(function () {
    "use strict";
    var box = document.getElementById('reviews');

    function add(parent, tag, className, text) {
        var el = document.createElement(tag);
        el.className = className;
        if (text) el.textContent = text;
        parent.appendChild(el);
        return el;
    }

    fetch('data/reviews.json', { cache: 'no-cache' })
        .then(function (r) {
            if (!r.ok) throw new Error(r.status);
            return r.json();
        })
        .then(function (items) {
            items.forEach(function (item) {
                var card = add(add(box, 'div', 'review'), 'div', 'card');
                if (item.photo) {
                    var img = add(card, 'img', 'profile');
                    img.loading = 'lazy';
                    img.width = img.height = 96;
                    img.alt = item.name;
                    img.src = item.photo;
                }
                add(card, 'div', 'name', item.name);
                add(card, 'div', 'testimonial', item.text);
                var more = add(card, 'button', 'more', 'Читать полностью');
                more.type = 'button';
                more.setAttribute('aria-expanded', 'false');
            });
        })
        .catch(function () {
            add(box, 'p', 'reviews-error', 'Не удалось загрузить отзывы. Обновите страницу.');
        });
})();
