-- Уведомления без отдельного сервера: база вызывает Edge Function «push».
-- Выполнить один раз в SQL Editor ПОСЛЕ db/push.sql. Повторный запуск безопасен.
begin;

-- расширение pg_net (запросы из базы) включается в Studio: Database → Extensions → pg_net.
-- Здесь только проверяем, что оно есть, и не падаем, если прав на создание нет.
do $$
begin
  begin
    create extension if not exists pg_net;
  exception when others then
    null;
  end;
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    raise notice 'pg_net не включён: включите его в Studio (Database → Extensions) и запустите этот файл ещё раз';
  end if;
end $$;

-- закрытый ключ VAPID создаёт и хранит сама функция
alter table public.push_config add column if not exists private_key text;

-- адрес функции и секрет, по которому она узнаёт вызов от базы
create table if not exists public.push_hook (
  id int primary key default 1 check (id = 1),
  url text not null,
  secret text not null
);
alter table public.push_hook enable row level security;
revoke all on public.push_hook from anon, authenticated;
insert into public.push_hook (id, url, secret)
values (1, 'https://b9a2523710f7c1f5caa443037e56b143.supa.tatcloud.ru/functions/v1/push',
        replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (id) do nothing;
grant select, insert, update, delete on public.push_hook to service_role;
grant select, insert, update, delete on public.push_config to service_role;

create or replace function public.push_fire() returns trigger
language plpgsql security definer set search_path = '' as $$
declare h record;
begin
  -- звонок: пуш только на новый вызов без ответа, не на каждое обновление
  if tg_table_name = 'calls' and (new.answer is not null
     or (tg_op = 'UPDATE' and old.call_id is not distinct from new.call_id)) then
    return new;
  end if;
  begin
    select url, secret into h from public.push_hook where id = 1;
    perform net.http_post(
      url := h.url,
      body := jsonb_build_object('table', tg_table_name, 'record', to_jsonb(new)),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', h.secret)
    );
  exception when others then
    null; -- сообщение должно сохраниться, даже если уведомление не ушло
  end;
  return new;
end $$;
revoke execute on function public.push_fire() from public, anon, authenticated;

drop trigger if exists push_on_message on public.messages;
create trigger push_on_message after insert on public.messages
  for each row execute function public.push_fire();

drop trigger if exists push_on_call on public.calls;
create trigger push_on_call after insert or update on public.calls
  for each row execute function public.push_fire();

commit;
notify pgrst, 'reload schema';
