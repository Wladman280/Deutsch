# Уведомления при закрытом кабинете

Нужен сервер, который шлёт Web Push. Два готовых варианта без VPS:

- `push-yandex.js`: Yandex Cloud Functions (Node.js 18+, обработчик `index.handler`, публичная функция).
- `push.js`: Cloudflare Workers.

Общее: выполнить в Supabase SQL Editor `db/push.sql`, затем `db/push-worker.sql`; задать переменные
`SUPABASE_URL` и `SERVICE_KEY` (ключ secret/service_role); адрес функции вписать в `cabinet/config.js`, поле `PUSH`.
