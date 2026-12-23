-- Отметки «прочитано» в чате: ✓ отправлено, ✓✓ собеседник прочитал.
-- Выполнить один раз в SQL Editor. Повторный запуск безопасен.
begin;

-- до какого сообщения каждый участник дочитал переписку; читает и пишет только через функции ниже
create table if not exists public.chat_reads (
  room    uuid not null references public.profiles(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_id bigint not null default 0,
  primary key (room, user_id)
);
alter table public.chat_reads enable row level security;
revoke all on public.chat_reads from anon, authenticated;

-- «я дочитал до сообщения p_id» (только в чате, который мне доступен)
create or replace function public.mark_read(p_room uuid, p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (public.is_teacher() or (p_room = auth.uid() and public.is_active())) then
    raise exception 'Недоступно';
  end if;
  insert into public.chat_reads (room, user_id, last_id) values (p_room, auth.uid(), p_id)
  on conflict (room, user_id) do update set last_id = greatest(public.chat_reads.last_id, excluded.last_id);
end $$;

-- до какого сообщения дочитал собеседник:
-- ученик видит, дочитал ли кто-то из учителей и админов; учитель и админ видят, дочитал ли хозяин чата
create or replace function public.read_by_others(p_room uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(max(r.last_id), 0)
    from public.chat_reads r
   where r.room = p_room
     and r.user_id <> auth.uid()
     and (public.is_teacher() or (p_room = auth.uid() and public.is_active()))
     and (case when p_room = auth.uid()
               then exists (select 1 from public.profiles p where p.id = r.user_id and p.role in ('admin','teacher'))
               else r.user_id = p_room end)
$$;

revoke execute on function public.mark_read(uuid, bigint), public.read_by_others(uuid) from public, anon;
grant execute on function public.mark_read(uuid, bigint), public.read_by_others(uuid) to authenticated;
commit;
notify pgrst, 'reload schema';
