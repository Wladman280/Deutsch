-- Роли: админ, учитель, ученик. Вход по нику.
-- Выполнить в SQL Editor после schema.sql и calls.sql.
begin;
create extension if not exists pgcrypto with schema extensions;

alter table public.profiles add column if not exists login text unique;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin','teacher','student'));

-- админ имеет все права учителя, поэтому старые правила доступа менять не нужно
create or replace function public.is_teacher() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('admin','teacher') and active)
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and active)
$$;

-- профили меняются только функциями ниже (иначе учитель мог бы сделать себя админом)
drop policy if exists profiles_teacher on public.profiles;
revoke insert, update, delete on public.profiles from anon, authenticated;

-- админ управляет учителями и учениками, учитель только учениками
create or replace function public.can_manage(p_role text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((public.is_admin() and p_role in ('teacher','student'))
      or (public.is_teacher() and p_role = 'student'), false)
$$;

create or replace function public.create_user(p_login text, p_password text, p_name text, p_role text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
  v_login text := lower(trim(p_login));
  v_email text := lower(trim(p_login)) || '@nick.deutsch.local';  -- служебный адрес, письма не шлются
begin
  if not public.can_manage(p_role) then raise exception 'Недостаточно прав'; end if;
  if v_login is null or v_login !~ '^[a-z0-9_.-]{3,30}$' or v_login like '.%' or v_login like '%.' or v_login like '%..%' then
    raise exception 'Ник: 3–30 знаков, латинские буквы, цифры, _ . -';
  end if;
  if p_password is null or length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception 'Пароль: от 8 знаков';
  end if;
  if coalesce(length(trim(p_name)), 0) not between 1 and 100 then raise exception 'Укажите имя'; end if;
  if exists (select 1 from auth.users where email = v_email) then raise exception 'Такой ник уже занят'; end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
      extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
      'email', now(), now(), now());
  update public.profiles set login = v_login, name = trim(p_name), role = p_role, active = true where id = v_id;
  return v_id;
end $$;

create or replace function public.set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage((select role from public.profiles where id = p_user)) then
    raise exception 'Недостаточно прав';
  end if;
  if p_password is null or length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception 'Пароль: от 8 знаков';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
         updated_at = now() where id = p_user;
  delete from auth.sessions where user_id = p_user;   -- старые входы перестают продлеваться
end $$;

create or replace function public.update_user(p_user uuid, p_name text, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage((select role from public.profiles where id = p_user)) then
    raise exception 'Недостаточно прав';
  end if;
  if coalesce(length(trim(p_name)), 0) not between 1 and 100 or p_active is null then
    raise exception 'Укажите имя';
  end if;
  update public.profiles set name = trim(p_name), active = p_active where id = p_user;
end $$;

revoke execute on function public.is_admin(), public.can_manage(text),
  public.create_user(text, text, text, text), public.set_password(uuid, text),
  public.update_user(uuid, text, boolean) from public, anon;
grant execute on function public.is_admin(),
  public.create_user(text, text, text, text), public.set_password(uuid, text),
  public.update_user(uuid, text, boolean) to authenticated;

-- главный админ
update public.profiles set role = 'admin', active = true, name = 'Админ'
 where id = (select id from auth.users where email = 'delanguage29@mail.ru');
commit;

-- проверка: должна появиться одна строка
select name, role from public.profiles where role = 'admin';
