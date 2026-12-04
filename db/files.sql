-- Файлы в заданиях и материалах. Выполнить в SQL Editor после chat.sql.
-- Повторный запуск безопасен. Файлы лежат в том же закрытом хранилище chat:
--   <id ученика>/files/...    приложил преподаватель
--   <id ученика>/answers/...  приложил ученик к ответу
begin;

create table if not exists public.attachments (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.profiles(id) on delete cascade,
  task_id bigint references public.tasks(id) on delete cascade,
  lesson_id bigint references public.lessons(id) on delete cascade,
  by_student boolean not null default false,
  file_path text not null unique,
  file_name text not null check (length(file_name) <= 255),
  file_type text not null default '' check (length(file_type) <= 150),
  file_size bigint,
  created_at timestamptz not null default now(),
  check (num_nonnulls(task_id, lesson_id) = 1),
  check (file_path like student_id::text || case when by_student then '/answers/%' else '/files/%' end)
);
alter table public.attachments enable row level security;
revoke all on public.attachments from anon, authenticated;
grant select, insert, delete on public.attachments to authenticated;

drop policy if exists attachments_read on public.attachments;
create policy attachments_read on public.attachments for select to authenticated
  using (public.is_teacher() or (student_id = auth.uid() and public.is_active()));

-- преподаватель: к заданию или материалу того же ученика
drop policy if exists attachments_teacher_add on public.attachments;
create policy attachments_teacher_add on public.attachments for insert to authenticated
  with check (public.is_teacher() and not by_student and (
    exists (select 1 from public.tasks t where t.id = task_id and t.student_id = attachments.student_id)
    or exists (select 1 from public.lessons l where l.id = lesson_id and l.student_id = attachments.student_id)));

-- ученик: только к своему ещё не проверенному заданию
drop policy if exists attachments_student_add on public.attachments;
create policy attachments_student_add on public.attachments for insert to authenticated
  with check (by_student and student_id = auth.uid() and public.is_active()
    and exists (select 1 from public.tasks t where t.id = task_id and t.student_id = auth.uid() and t.comment = ''));

drop policy if exists attachments_remove on public.attachments;
create policy attachments_remove on public.attachments for delete to authenticated
  using (public.is_teacher() or (by_student and student_id = auth.uid() and public.is_active()
    and exists (select 1 from public.tasks t where t.id = task_id and t.comment = '')));

-- удаление самих файлов: преподаватель любые вложения, ученик свои до проверки
drop policy if exists attachment_files_delete on storage.objects;
create policy attachment_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'chat' and split_part(name, '/', 2) in ('files', 'answers') and (public.is_teacher()
    or (public.is_active() and split_part(name, '/', 1) = auth.uid()::text and exists (
      select 1 from public.attachments a join public.tasks t on t.id = a.task_id
       where a.file_path = name and a.by_student and t.comment = ''))));

commit;
-- чтобы API сразу увидел новую таблицу
notify pgrst, 'reload schema';
