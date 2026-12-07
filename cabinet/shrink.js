// Сжатие фото перед отправкой во время звонка: снимок с телефона весит несколько мегабайт,
// и его выгрузка забивает канал, нужный видео. После сжатия фото легко читается и весит в разы меньше.
(function () {
    "use strict";
    var MAX_SIDE = 1280, QUALITY = 0.75, MIN_BYTES = 250 * 1024;
    // возвращает Promise с файлом: сжатым, если это дало выигрыш, иначе исходным
    window.shrink = function (file) {
        var type = (file.type || '').split(';')[0];
        if (!/^image\/(jpeg|png|webp)$/.test(type) || file.size < MIN_BYTES || !window.createImageBitmap) {
            return Promise.resolve(file);
        }
        return createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bitmap) {
            var k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
            var w = Math.max(1, Math.round(bitmap.width * k)), h = Math.max(1, Math.round(bitmap.height * k));
            var canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff'; // у PNG бывает прозрачный фон, в JPEG его нет
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(bitmap, 0, 0, w, h);
            if (bitmap.close) bitmap.close();
            return new Promise(function (done) { canvas.toBlob(done, 'image/jpeg', QUALITY); });
        }).then(function (blob) {
            if (!blob || blob.size >= file.size) return file;
            var base = (file.name || 'Фото').replace(/\.[a-z0-9]{1,8}$/i, '');
            return new File([blob], base + '.jpg', { type: 'image/jpeg' });
        }).catch(function () { return file; });
    };
})();
