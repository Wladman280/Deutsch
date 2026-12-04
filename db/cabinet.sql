-- Пароли учеников в кабинете учителя. Выполнить в SQL Editor после roles.sql.
-- Внимание: пароли учеников, выданные учителем, хранятся в базе открытым текстом.
begin;
create schema if not exists private;          -- схема недоступна через API
revoke all on schema private from public, anon, authenticated;
create table if not exists private.passwords (
  user_id uuid primary key references auth.users(id) on delete cascade,
  password text not null
);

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
  if p_role = 'student' then
    insert into private.passwords (user_id, password) values (v_id, p_password);
  end if;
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
  if (select role from public.profiles where id = p_user) = 'student' then
    insert into private.passwords (user_id, password) values (p_user, p_password)
    on conflict (user_id) do update set password = excluded.password;
  end if;
  delete from auth.sessions where user_id = p_user;   -- старые входы перестают продлеваться
end $$;

-- только учителю и админу, только по ученикам; устаревший пароль не показывается
create or replace function public.student_passwords()
returns table (user_id uuid, password text)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_teacher() then raise exception 'Недостаточно прав'; end if;
  return query
    select s.user_id,
           case when extensions.crypt(s.password, u.encrypted_password) = u.encrypted_password then s.password end
      from private.passwords s
      join auth.users u on u.id = s.user_id
      join public.profiles p on p.id = s.user_id
     where p.role = 'student';
end $$;
revoke execute on function public.student_passwords() from public, anon;
grant execute on function public.student_passwords() to authenticated;
commit;
