-- Кнопка «Сбросить» на вкладке «Трафик». Выполнить в SQL Editor после traffic.sql. Повторный запуск безопасен.
-- Звонки не удаляются: запоминается только, с какого момента считать. У каждого учителя свои отметки.
begin;
create table if not exists public.call_reset (
  user_id uuid not null references public.profiles(id) on delete cascade,
  counter text not null check (counter in ('relay','direct')),
  reset_at timestamptz not null default now(),
  primary key (user_id, counter)
);
alter table public.call_reset enable row level security;
revoke all on public.call_reset from anon, authenticated;
grant select on public.call_reset to authenticated;
drop policy if exists call_reset_read on public.call_reset;
create policy call_reset_read on public.call_reset for select to authenticated
  using (user_id = auth.uid() and public.is_teacher());

create or replace function public.reset_call_counter(p_counter text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_teacher() then raise exception 'Недостаточно прав'; end if;
  insert into public.call_reset (user_id, counter) values (auth.uid(), p_counter)
  on conflict (user_id, counter) do update set reset_at = now();
end $$;
revoke execute on function public.reset_call_counter(text) from public, anon;
grant execute on function public.reset_call_counter(text) to authenticated;
commit;
notify pgrst, 'reload schema';
