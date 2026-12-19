// Подключение к базе deutsch-cabinet.
// KEY: только публичный ключ (anon или publishable) из Studio → Project Settings → API Keys.
// Ключ service_role (secret) сюда вставлять НЕЛЬЗЯ: файл виден всем.
window.CABINET = {
    URL: 'https://b9a2523710f7c1f5caa443037e56b143.supa.tatcloud.ru',
    KEY: 'sb_publishable_fuZlV97AiH5h9g5XuJLIjAjeJD9e',
    // адрес воркера уведомлений (Cloudflare), см. worker/push.js; пусто — уведомления только при открытом кабинете
    PUSH: ''
};
