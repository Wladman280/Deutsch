-- Фото участников (кружочки). Выполнить в SQL Editor после roles.sql. Повторный запуск безопасен.
-- Фото уменьшается в браузере и хранится прямо в таблице, файловое хранилище не нужно.
begin;
create table if not exists public.avatars (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  image text not null check (length(image) <= 100000 and image ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$')
);
alter table public.avatars enable row level security;

create or replace function public.is_staff(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = p_user and role in ('admin','teacher'))
$$;
-- своё фото меняет каждый; учитель ещё фото учеников, админ ещё и учителей
create or replace function public.can_set_avatar(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active() and (p_user = auth.uid()
    or public.can_manage((select role from public.profiles where id = p_user)))
$$;
revoke execute on function public.is_staff(uuid), public.can_set_avatar(uuid) from public, anon;
grant execute on function public.is_staff(uuid), public.can_set_avatar(uuid) to authenticated;

-- ученик видит своё фото и фото учителей, но не других учеников
drop policy if exists avatars_read on public.avatars;
create policy avatars_read on public.avatars for select to authenticated
  using (public.is_active() and (user_id = auth.uid() or public.is_teacher() or public.is_staff(user_id)));
drop policy if exists avatars_write on public.avatars;
create policy avatars_write on public.avatars for all to authenticated
  using (public.can_set_avatar(user_id)) with check (public.can_set_avatar(user_id));

revoke all on public.avatars from anon, authenticated;
grant select, insert, update, delete on public.avatars to authenticated;
commit;
notify pgrst, 'reload schema';
