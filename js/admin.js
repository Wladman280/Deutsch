// Редактор отзывов: читает и сохраняет data/reviews.json через GitHub API
(function () {
    "use strict";
    var REPO = 'Wladman280/Deutsch2', BRANCH = 'main', FILE = 'data/reviews.json';
    var token = '', sha = '', items = [], dirty = false;
    var $ = function (id) { return document.getElementById(id); };

    function status(text) { $('status').textContent = text; }

    function api(path, body) {
        var url = 'https://api.github.com/repos/' + REPO + '/contents/' +
            path.split('/').map(encodeURIComponent).join('/');
        return fetch(body ? url : url + '?ref=' + BRANCH, {
            method: body ? 'PUT' : 'GET',
            cache: 'no-store',
            headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
            body: body ? JSON.stringify(body) : undefined
        }).then(function (r) {
            if (r.ok) return r.json();
            var messages = {
                401: 'Ключ не подходит или истёк.',
                403: 'У ключа нет права на изменение (Contents: Read and write).',
                404: 'Нет доступа к репозиторию или файл не найден.',
                409: 'Отзывы изменили в другом месте. Скопируйте свои правки и обновите страницу.'
            };
            throw new Error(messages[r.status] || 'Ошибка GitHub: ' + r.status);
        });
    }

    function toBase64(text) {
        var bytes = new TextEncoder().encode(text), s = '';
        bytes.forEach(function (b) { s += String.fromCharCode(b); });
        return btoa(s);
    }

    function fromBase64(data) {
        var s = atob(data.replace(/\s/g, ''));
        return new TextDecoder().decode(Uint8Array.from(s, function (c) { return c.charCodeAt(0); }));
    }

    // уменьшает фото до 400 px и переводит в JPEG
    function shrink(file) {
        return createImageBitmap(file).then(function (img) {
            var k = Math.min(1, 400 / Math.max(img.width, img.height));
            var c = document.createElement('canvas');
            c.width = Math.round(img.width * k);
            c.height = Math.round(img.height * k);
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            return new Promise(function (done) { c.toBlob(done, 'image/jpeg', 0.85); });
        });
    }

    function el(parent, tag, props) {
        var node = Object.assign(document.createElement(tag), props || {});
        parent.appendChild(node);
        return node;
    }

    function move(i, step) {
        var j = i + step;
        if (j < 0 || j >= items.length) return;
        items.splice(j, 0, items.splice(i, 1)[0]);
        dirty = true;
        render();
    }

    function render() {
        var list = $('list');
        list.textContent = '';
        items.forEach(function (item, i) {
            var box = el(list, 'div', { className: 'item' });
            if (item.preview || item.photo) {
                el(box, 'img', {
                    alt: '',
                    src: item.preview || 'https://raw.githubusercontent.com/' + REPO + '/' + BRANCH + '/' + encodeURI(item.photo)
                });
            }
            var name = el(el(box, 'label', { textContent: 'Имя' }), 'input', { value: item.name });
            name.oninput = function () { item.name = name.value; dirty = true; };
            var text = el(el(box, 'label', { textContent: 'Отзыв' }), 'textarea', { value: item.text });
            text.oninput = function () { item.text = text.value; dirty = true; };
            var photo = el(el(box, 'label', { textContent: 'Новое фото' }), 'input', { type: 'file', accept: 'image/*' });
            photo.onchange = function () {
                if (!photo.files[0]) return;
                shrink(photo.files[0]).then(function (blob) {
                    item.blob = blob;
                    item.preview = URL.createObjectURL(blob);
                    dirty = true;
                    render();
                }).catch(function () { status('Не удалось открыть это фото. Выберите JPG или PNG.'); });
            };
            el(box, 'button', { type: 'button', className: 'plain', textContent: '↑ Выше' }).onclick = function () { move(i, -1); };
            el(box, 'button', { type: 'button', className: 'plain', textContent: '↓ Ниже' }).onclick = function () { move(i, 1); };
            el(box, 'button', { type: 'button', className: 'plain', textContent: 'Удалить' }).onclick = function () {
                if (!confirm('Удалить отзыв «' + (item.name || 'без имени') + '»?')) return;
                items.splice(i, 1);
                dirty = true;
                render();
            };
        });
    }

    function uploadPhoto(item) {
        if (!item.blob) return Promise.resolve();
        var path = 'img/review-' + Date.now() + '-' + Math.floor(Math.random() * 10000) + '.jpg';
        return new Promise(function (done, fail) {
            var reader = new FileReader();
            reader.onload = function () { done(reader.result.split(',')[1]); };
            reader.onerror = fail;
            reader.readAsDataURL(item.blob);
        }).then(function (content) {
            return api(path, { message: 'Фото для отзыва', content: content, branch: BRANCH });
        }).then(function () {
            item.photo = path;
            delete item.blob;
        });
    }

    $('login').onsubmit = function (e) {
        e.preventDefault();
        token = $('token').value.trim();
        status('Загружаю…');
        api(FILE).then(function (file) {
            sha = file.sha;
            items = JSON.parse(fromBase64(file.content));
            $('token').value = '';
            $('login').hidden = true;
            $('editor').hidden = false;
            render();
            status('');
        }).catch(function (err) { status(err.message); });
    };

    $('add').onclick = function () {
        items.unshift({ name: '', photo: '', text: '' });
        dirty = true;
        render();
    };

    $('save').onclick = function () {
        if (items.some(function (i) { return !i.name.trim() || !i.text.trim(); })) {
            status('У каждого отзыва должны быть имя и текст.');
            return;
        }
        // на время сохранения блокируем редактор
        var lock = function (on) {
            document.querySelectorAll('#editor button, #editor input, #editor textarea')
                .forEach(function (n) { n.disabled = on; });
        };
        lock(true);
        status('Сохраняю…');
        items.reduce(function (chain, item) {
            return chain.then(function () { return uploadPhoto(item); });
        }, Promise.resolve()).then(function () {
            var data = items.map(function (i) {
                return { name: i.name.trim(), photo: i.photo, text: i.text.trim() };
            });
            return api(FILE, {
                message: 'Обновление отзывов',
                content: toBase64(JSON.stringify(data, null, 2) + '\n'),
                sha: sha,
                branch: BRANCH
            });
        }).then(function (result) {
            sha = result.content.sha;
            dirty = false;
            status('Сохранено. Сайт обновится через несколько минут.');
        }).catch(function (err) {
            status('Не сохранено. ' + err.message);
        }).then(function () { lock(false); });
    };

    $('logout').onclick = function () {
        if (dirty && !confirm('Есть несохранённые изменения. Выйти?')) return;
        dirty = false;
        location.reload();
    };

    window.addEventListener('beforeunload', function (e) {
        if (dirty) { e.preventDefault(); e.returnValue = ''; }
    });
})();
