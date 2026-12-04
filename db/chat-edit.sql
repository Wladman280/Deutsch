-- Изменение своих сообщений учителем и админом. Выполнить после chat-delete.sql.
-- Повторный запуск безопасен.
begin;
alter table public.messages add column if not exists edited_at timestamptz;
-- менять можно только текст и отметку об изменении, и только в своём сообщении
grant update (body, edited_at) on public.messages to authenticated;
drop policy if exists messages_edit on public.messages;
create policy messages_edit on public.messages for update to authenticated
  using (public.is_teacher() and sender_id = auth.uid())
  with check (public.is_teacher() and sender_id = auth.uid());
commit;
notify pgrst, 'reload schema';
