-- Статус «занят» во время звонка. Выполнить в SQL Editor после presence.sql. Повторный запуск безопасен.
begin;
alter table public.presence add column if not exists busy_until timestamptz;

-- отметка гаснет сама через минуту, если страницу закрыли или пропала связь
create or replace function public.set_busy(p_busy boolean) returns void
language sql security definer set search_path = '' as $$
  insert into public.presence (user_id, busy_until)
  select auth.uid(), case when p_busy then now() + interval '60 seconds' end where public.is_active()
  on conflict (user_id) do update set busy_until = excluded.busy_until
$$;

-- у функции появляется новая колонка, поэтому её нужно пересоздать
drop function if exists public.presence_list();
create function public.presence_list()
returns table (user_id uuid, ago int, online boolean, busy boolean)
language sql stable security definer set search_path = '' as $$
  select s.user_id, extract(epoch from now() - s.seen_at)::int,
         s.online and s.seen_at > now() - interval '90 seconds',
         coalesce(s.busy_until > now(), false)
    from public.presence s join public.profiles p on p.id = s.user_id
   where public.is_active() and s.user_id <> auth.uid()
     and (public.is_teacher() or p.role in ('admin','teacher'))
$$;
revoke execute on function public.set_busy(boolean), public.presence_list() from public, anon;
grant execute on function public.set_busy(boolean), public.presence_list() to authenticated;
commit;
notify pgrst, 'reload schema';
