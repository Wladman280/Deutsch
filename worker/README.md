# Уведомления при закрытом кабинете (Cloudflare Workers, бесплатно)

1. В Supabase SQL Editor выполнить `db/push.sql`, затем `db/push-worker.sql`.
2. На dash.cloudflare.com: Workers & Pages → Create → Create Worker → имя `deutsch-push` → Deploy → Edit code,
   заменить код на `worker/push.js`, Deploy.
3. Worker → Settings → Variables and Secrets: `SUPABASE_URL` (как в cabinet/config.js, текст) и
   `SERVICE_KEY` (ключ secret/service_role из Studio, тип Secret).
4. Адрес воркера (вида `https://deutsch-push.ИМЯ.workers.dev`) вписать в `cabinet/config.js`, поле `PUSH`.
