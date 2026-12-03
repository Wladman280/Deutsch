-- Звонки по входу в аккаунт. Выполнить один раз в SQL Editor (после schema.sql).
begin;

create table public.calls (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  call_id uuid not null default gen_random_uuid(),
  offer text not null check (length(offer) <= 30000),
  answer text check (length(answer) <= 30000),
  created_at timestamptz not null default now()
);

alter table public.calls enable row level security;

create policy calls_teacher on public.calls for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());
-- ученик видит только свой свежий вызов
create policy calls_student on public.calls for select to authenticated
  using (student_id = auth.uid() and public.is_active()
         and created_at > now() - interval '5 minutes');

-- ученик может только ответить на свой вызов, один раз
create function public.answer_call(p_call_id uuid, p_answer text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.calls set answer = p_answer
   where call_id = p_call_id and student_id = auth.uid() and answer is null
     and created_at > now() - interval '5 minutes' and public.is_active();
  if not found then raise exception 'Вызов недоступен'; end if;
end $$;

revoke all on public.calls from anon, authenticated;
grant select, insert, update, delete on public.calls to authenticated;
revoke execute on function public.answer_call(uuid, text) from public, anon;
grant execute on function public.answer_call(uuid, text) to authenticated;

commit;
