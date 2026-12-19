-- Для воркера уведомлений (worker/push.js). Выполнить один раз в SQL Editor ПОСЛЕ db/push.sql.
-- Повторный запуск безопасен.
begin;
-- закрытый ключ VAPID создаёт и хранит сам воркер; клиентам таблица недоступна
alter table public.push_config add column if not exists private_key text;
grant select, insert, update, delete on public.push_subs, public.push_config to service_role;
grant select on public.profiles, public.messages, public.calls to service_role;
commit;
notify pgrst, 'reload schema';
