-- Кабинет учителя и учеников. Выполнить один раз в SQL Editor.
begin;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default 'Ученик',
  role text not null default 'student' check (role in ('teacher','student')),
  active boolean not null default false   -- доступ включает учитель
);

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
-- для пользователей, созданных до запуска скрипта
insert into public.profiles (id) select id from auth.users on conflict do nothing;

create function public.is_teacher() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'teacher' and active)
$$;
create function public.is_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active)
$$;

create table public.lessons (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (length(title) between 1 and 200),
  body text not null default '' check (length(body) <= 10000),
  created_at timestamptz not null default now()
);
create table public.tasks (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (length(title) between 1 and 200),
  body text not null default '' check (length(body) <= 10000),
  answer text not null default '' check (length(answer) <= 10000),
  comment text not null default '' check (length(comment) <= 10000),
  created_at timestamptz not null default now()
);
-- student_id = чей это личный чат с учителем
create table public.messages (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.profiles(id) on delete cascade,
  sender_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create table public.call_links (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  url text not null check (url ~ '^https://telemost(\.360)?\.yandex\.ru/')
);

alter table public.profiles   enable row level security;
alter table public.lessons    enable row level security;
alter table public.tasks      enable row level security;
alter table public.messages   enable row level security;
alter table public.call_links enable row level security;

create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_teacher());
create policy profiles_teacher on public.profiles for update to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

create policy lessons_read on public.lessons for select to authenticated
  using (public.is_teacher() or (student_id = auth.uid() and public.is_active()));
create policy lessons_teacher on public.lessons for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

create policy tasks_read on public.tasks for select to authenticated
  using (public.is_teacher() or (student_id = auth.uid() and public.is_active()));
create policy tasks_teacher on public.tasks for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

create policy messages_read on public.messages for select to authenticated
  using (public.is_teacher() or (student_id = auth.uid() and public.is_active()));
create policy messages_send on public.messages for insert to authenticated
  with check (sender_id = auth.uid()
    and (public.is_teacher() or (student_id = auth.uid() and public.is_active())));

create policy links_read on public.call_links for select to authenticated
  using (public.is_teacher() or (student_id = auth.uid() and public.is_active()));
create policy links_teacher on public.call_links for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

-- ученик не меняет задание напрямую, только сдаёт ответ
create function public.submit_answer(task_id bigint, answer_text text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks set answer = answer_text
   where id = task_id and student_id = auth.uid() and comment = '' and public.is_active();
  if not found then raise exception 'Задание недоступно'; end if;
end $$;

revoke all on public.profiles, public.lessons, public.tasks, public.messages, public.call_links from anon, authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.lessons, public.tasks, public.call_links to authenticated;
grant select, insert on public.messages to authenticated;
revoke execute on function public.submit_answer(bigint, text) from public, anon;
grant execute on function public.submit_answer(bigint, text) to authenticated;

-- новые сообщения в реальном времени
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

commit;
