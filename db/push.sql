-- Уведомления на телефон, когда кабинет свёрнут или закрыт (Web Push).
-- Выполнить один раз в SQL Editor. Повторный запуск безопасен.
begin;

-- подписки устройств; читает и чистит их только сервер уведомлений (ключом service_role)
create table if not exists public.push_subs (
  endpoint text primary key check (length(endpoint) <= 2000),
  user_id uuid not null references public.profiles(id) on delete cascade,
  sub jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subs_user on public.push_subs (user_id);
alter table public.push_subs enable row level security;
revoke all on public.push_subs from anon, authenticated;

-- публичный ключ сервера уведомлений (его кладёт сам сервер при запуске)
create table if not exists public.push_config (
  id int primary key default 1 check (id = 1),
  public_key text not null
);
alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;

create or replace function public.push_key() returns text
language sql stable security definer set search_path = '' as $$
  select public_key from public.push_config where id = 1 and public.is_active()
$$;

create or replace function public.save_push(p_sub jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active() then raise exception 'Недоступно'; end if;
  if p_sub is null or coalesce(p_sub->>'endpoint', '') = '' then raise exception 'Нет адреса подписки'; end if;
  insert into public.push_subs (endpoint, user_id, sub) values (p_sub->>'endpoint', auth.uid(), p_sub)
  on conflict (endpoint) do update set user_id = auth.uid(), sub = excluded.sub;
end $$;

create or replace function public.drop_push(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subs where endpoint = p_endpoint and user_id = auth.uid()
$$;

revoke execute on function public.push_key(), public.save_push(jsonb), public.drop_push(text) from public, anon;
grant execute on function public.push_key(), public.save_push(jsonb), public.drop_push(text) to authenticated;
grant select, insert, update, delete on public.push_subs, public.push_config to service_role;
grant select on public.profiles, public.messages, public.calls, public.presence to service_role;
commit;
notify pgrst, 'reload schema';
