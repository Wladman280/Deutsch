-- Журнал звонков и трафика для вкладки «Трафик». Выполнить в SQL Editor после roles.sql. Повторный запуск безопасен.
begin;
create table if not exists public.call_log (
  id uuid primary key,
  staff_id uuid references public.profiles(id) on delete set null,
  student_id uuid references public.profiles(id) on delete set null,
  video boolean not null,
  outgoing boolean not null,             -- true: звонил учитель или админ
  started_at timestamptz not null default now(),
  seconds int not null check (seconds between 0 and 86400),
  route text not null check (route in ('direct','relay','')),
  protocol text not null check (length(protocol) <= 10),
  network text not null check (length(network) <= 20),
  bytes_sent bigint not null check (bytes_sent >= 0),
  bytes_received bigint not null check (bytes_received >= 0)
);
create index if not exists call_log_started on public.call_log (started_at desc);

alter table public.call_log enable row level security;
revoke all on public.call_log from anon, authenticated;
grant select on public.call_log to authenticated;
-- админ видит все звонки, учитель только свои, ученик ничего
drop policy if exists call_log_read on public.call_log;
create policy call_log_read on public.call_log for select to authenticated
  using (public.is_admin() or (public.is_teacher() and staff_id = auth.uid()));

-- запись идёт только через функцию: во время звонка она обновляется, чужую запись изменить нельзя
create or replace function public.log_call(p_id uuid, p_student uuid, p_video boolean, p_outgoing boolean,
  p_seconds int, p_route text, p_protocol text, p_network text, p_sent bigint, p_received bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_teacher() then raise exception 'Недостаточно прав'; end if;
  insert into public.call_log as c (id, staff_id, student_id, video, outgoing, started_at, seconds,
      route, protocol, network, bytes_sent, bytes_received)
  values (p_id, auth.uid(), p_student, p_video, p_outgoing, now() - make_interval(secs => p_seconds), p_seconds,
      p_route, p_protocol, p_network, p_sent, p_received)
  on conflict (id) do update set seconds = greatest(c.seconds, excluded.seconds),
      route = excluded.route, protocol = excluded.protocol, network = excluded.network,
      bytes_sent = greatest(c.bytes_sent, excluded.bytes_sent),
      bytes_received = greatest(c.bytes_received, excluded.bytes_received)
    where c.staff_id = auth.uid();
end $$;
revoke execute on function public.log_call(uuid, uuid, boolean, boolean, int, text, text, text, bigint, bigint) from public, anon;
grant execute on function public.log_call(uuid, uuid, boolean, boolean, int, text, text, text, bigint, bigint) to authenticated;
commit;
notify pgrst, 'reload schema';
