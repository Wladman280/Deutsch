-- Удаление переписки учителем и админом. Выполнить в SQL Editor после chat.sql.
-- Повторный запуск безопасен.
begin;
grant delete on public.messages to authenticated;
drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages for delete to authenticated
  using (public.is_teacher());          -- is_teacher() включает и админа
drop policy if exists chat_files_delete on storage.objects;
create policy chat_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'chat' and public.is_teacher());
commit;
