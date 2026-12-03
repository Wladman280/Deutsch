-- Временные пароли для TURN-сервера. Выполнить в SQL Editor (после schema.sql).
-- Перед запуском замените ДВА значения в самом конце. Секрет в GitHub не сохраняйте.
begin;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;          -- схема недоступна через API
revoke all on schema private from public, anon, authenticated;

create table if not exists private.turn (
  id boolean primary key default true check (id),
  host text not null,
  secret text not null check (length(secret) >= 32)
);

-- выдаёт пароль на 4 часа только ученикам с включённым доступом и учителю
create or replace function public.turn_credentials() returns json
language sql volatile security definer set search_path = '' as $$
  select json_build_object(
    'urls', json_build_array('turn:' || t.host || ':3478?transport=udp',
                             'turn:' || t.host || ':3478?transport=tcp'),
    'username', u.name,
    'credential', encode(extensions.hmac(u.name, t.secret, 'sha1'), 'base64'))
  from private.turn t,
       (select (extract(epoch from now())::bigint + 14400) || ':' || auth.uid() as name) u
  where public.is_active()
$$;
revoke execute on function public.turn_credentials() from public, anon;
grant execute on function public.turn_credentials() to authenticated;

insert into private.turn (host, secret)
values ('IP_СЕРВЕРА', 'СЕКРЕТ_ИЗ_УСТАНОВКИ')
on conflict (id) do update set host = excluded.host, secret = excluded.secret;
commit;
