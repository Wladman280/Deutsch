-- Подключение уже работающего TURN-сервера с постоянным логином и паролем.
-- Замените ЛОГИН_TURN и ПАРОЛЬ_TURN в конце. Настоящие значения в GitHub не сохраняйте.
begin;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.turn_static (
  id boolean primary key default true check (id),
  urls text[] not null,
  username text not null,
  credential text not null
);
create or replace function public.turn_credentials() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object('urls', t.urls, 'username', t.username, 'credential', t.credential)
  from private.turn_static t where public.is_active()
$$;
revoke execute on function public.turn_credentials() from public, anon;
grant execute on function public.turn_credentials() to authenticated;

insert into private.turn_static (urls, username, credential) values (
  array['turn:191.44.62.231:3478', 'turn:191.44.62.231:3478?transport=tcp',
        'turns:turn.de29.ru:443?transport=tcp'],
  'ЛОГИН_TURN', 'ПАРОЛЬ_TURN')
on conflict (id) do update set urls = excluded.urls, username = excluded.username, credential = excluded.credential;
commit;
