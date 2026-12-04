-- Кто в сети и когда был в последний раз. Выполнить в SQL Editor после roles.sql. Повторный запуск безопасен.
begin;
create table if not exists public.presence (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  seen_at timestamptz not null default now(),
  online boolean not null default true
);
alter table public.presence enable row level security;   -- напрямую таблица закрыта
revoke all on public.presence from anon, authenticated;

-- время ставит база, поэтому часы на устройствах не важны
create or replace function public.ping(p_online boolean default true) returns void
language sql security definer set search_path = '' as $$
  insert into public.presence (user_id, seen_at, online)
  select auth.uid(), now(), p_online where public.is_active()
  on conflict (user_id) do update set seen_at = now(), online = excluded.online
$$;
-- учитель видит всех, ученик только учителей
create or replace function public.presence_list()
returns table (user_id uuid, ago int, online boolean)
language sql stable security definer set search_path = '' as $$
  select s.user_id, extract(epoch from now() - s.seen_at)::int,
         s.online and s.seen_at > now() - interval '90 seconds'
    from public.presence s join public.profiles p on p.id = s.user_id
   where public.is_active() and s.user_id <> auth.uid()
     and (public.is_teacher() or p.role in ('admin','teacher'))
$$;
revoke execute on function public.ping(boolean), public.presence_list() from public, anon;
grant execute on function public.ping(boolean), public.presence_list() to authenticated;
commit;
notify pgrst, 'reload schema';
