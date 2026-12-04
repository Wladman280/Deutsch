-- Файлы в чате и звонок ученика учителю.
-- Выполнить один раз в SQL Editor (после schema.sql, calls.sql и roles.sql).
-- Повторный запуск безопасен.
begin;

-- ---------- файлы в чате ----------
alter table public.messages add column if not exists file_path text;
alter table public.messages add column if not exists file_name text check (length(file_name) <= 255);
alter table public.messages add column if not exists file_type text check (length(file_type) <= 150);
alter table public.messages add column if not exists file_size bigint;
-- к сообщению можно приложить только файл из этого же чата
alter table public.messages drop constraint if exists messages_file_own;
alter table public.messages add constraint messages_file_own
  check (file_path is null or file_path like student_id::text || '/%');

-- закрытое хранилище, файл до 20 МБ; первая папка пути = id ученика
insert into storage.buckets (id, name, public, file_size_limit)
values ('chat', 'chat', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists chat_files_read on storage.objects;
create policy chat_files_read on storage.objects for select to authenticated
  using (bucket_id = 'chat' and (public.is_teacher()
    or (public.is_active() and split_part(name, '/', 1) = auth.uid()::text)));
drop policy if exists chat_files_send on storage.objects;
create policy chat_files_send on storage.objects for insert to authenticated
  with check (bucket_id = 'chat' and (public.is_teacher()
    or (public.is_active() and split_part(name, '/', 1) = auth.uid()::text)));

-- ---------- звонок от ученика ----------
alter table public.calls add column if not exists from_student boolean not null default false;

-- ученик отвечает только на вызов учителя, не на свой собственный
create or replace function public.answer_call(p_call_id uuid, p_answer text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.calls set answer = p_answer
   where call_id = p_call_id and student_id = auth.uid() and answer is null and not from_student
     and created_at > now() - interval '5 minutes' and public.is_active();
  if not found then raise exception 'Вызов недоступен'; end if;
end $$;

create or replace function public.student_call(p_offer text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := gen_random_uuid();
begin
  if not public.is_active() or public.is_teacher() then raise exception 'Звонок недоступен'; end if;
  -- не затираем свежий вызов учителя, на который ещё не ответили
  if exists (select 1 from public.calls where student_id = auth.uid() and not from_student
             and answer is null and created_at > now() - interval '1 minute') then
    raise exception 'Учитель уже звонит вам';
  end if;
  insert into public.calls (student_id, call_id, offer, from_student)
  values (auth.uid(), v_id, p_offer, true)
  on conflict (student_id) do update
    set call_id = v_id, offer = excluded.offer, answer = null, from_student = true, created_at = now();
  return v_id;
end $$;

create or replace function public.student_end_call(p_call_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.calls where call_id = p_call_id and student_id = auth.uid()
$$;

revoke execute on function public.student_call(text), public.student_end_call(uuid) from public, anon;
grant execute on function public.student_call(text), public.student_end_call(uuid) to authenticated;

commit;
-- чтобы API сразу увидел новые колонки и функции
notify pgrst, 'reload schema';
