-- Ученик видит только учителей (фото и «в сети»), а админа не видит.
-- Админ и учитель по-прежнему видят всех. Выполнить в SQL Editor после presence.sql и avatars.sql. Повторный запуск безопасен.
begin;

create or replace function public.is_teacher_user(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = p_user and role = 'teacher')
$$;
revoke execute on function public.is_teacher_user(uuid) from public, anon;
grant execute on function public.is_teacher_user(uuid) to authenticated;

-- фото: ученик видит своё и фото учителей (не админа)
drop policy if exists avatars_read on public.avatars;
create policy avatars_read on public.avatars for select to authenticated
  using (public.is_active() and (user_id = auth.uid() or public.is_teacher() or public.is_teacher_user(user_id)));

-- столбец для статуса «занят» (если busy.sql не выполняли, добавится пустым и ничего не изменит)
alter table public.presence add column if not exists busy_until timestamptz;

-- «в сети»: ученику приходят только учителя
drop function if exists public.presence_list();
create function public.presence_list()
returns table (user_id uuid, ago int, online boolean, busy boolean)
language sql stable security definer set search_path = '' as $$
  select s.user_id, extract(epoch from now() - s.seen_at)::int,
         s.online and s.seen_at > now() - interval '90 seconds',
         coalesce(s.busy_until > now(), false)
    from public.presence s join public.profiles p on p.id = s.user_id
   where public.is_active() and s.user_id <> auth.uid()
     and (public.is_teacher() or p.role = 'teacher')
$$;
revoke execute on function public.presence_list() from public, anon;
grant execute on function public.presence_list() to authenticated;

commit;
notify pgrst, 'reload schema';
