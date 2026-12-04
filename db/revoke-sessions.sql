-- Немедленная блокировка старых JWT после смены пароля.
-- Выполнить один раз в Supabase SQL Editor после schema.sql и roles.sql.
begin;

create or replace function public.has_live_session() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from auth.sessions s
     where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
       and s.user_id = auth.uid()
  )
$$;

create or replace function public.is_teacher() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_live_session() and exists (
    select 1 from public.profiles
     where id = auth.uid() and role in ('admin','teacher') and active
  )
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_live_session() and exists (
    select 1 from public.profiles
     where id = auth.uid() and role = 'admin' and active
  )
$$;

create or replace function public.is_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_live_session() and exists (
    select 1 from public.profiles where id = auth.uid() and active
  )
$$;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using ((id = auth.uid() and public.has_live_session()) or public.is_teacher());

revoke execute on function public.has_live_session() from public, anon;
grant execute on function public.has_live_session() to authenticated;

commit;
