-- Processos que a pessoa trouxe da consulta pública do PJe. O robô acompanha cada um pelo número no diário do CNJ.
create table if not exists public.court_cases (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.crime_authors(id) on delete cascade,
  process_number text not null check (process_number ~ '^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$'),
  class_name text not null default '', subject text not null default '', parties text not null default '',
  last_move text not null default '', last_move_on date,
  by_cpf boolean not null default false,          -- a pessoa pesquisou pelo CPF no PJe
  seen_at timestamptz not null default now(),     -- quando a lista foi colada
  checked_at timestamptz,                         -- última consulta do robô por este número
  unique (author_id, process_number)
);
alter table public.court_cases enable row level security;
revoke all on public.court_cases from anon, authenticated;
grant select, update, delete on public.court_cases to anon, authenticated;
create policy court_cases_select on public.court_cases for select to anon, authenticated using ((select public.request_session_valid()));
create policy court_cases_update on public.court_cases for update to anon, authenticated using ((select public.request_can_edit())) with check ((select public.request_can_edit()));
create policy court_cases_delete on public.court_cases for delete to anon, authenticated using ((select public.request_can_edit()));

-- Guarda a lista colada, confirma o que já tinha chegado desses processos e põe o alvo na fila.
create or replace function public.courts_cases_save(p_author uuid, p_cases jsonb, p_by_cpf boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare me uuid := (public.request_session_user()).id; n integer;
begin
  if not public.request_can_courts(true) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  if jsonb_typeof(p_cases) <> 'array' or jsonb_array_length(p_cases) > 300 then raise exception 'Lista inválida'; end if;
  insert into public.court_cases as c (author_id, process_number, class_name, subject, parties, last_move, last_move_on, by_cpf)
  select distinct on (x ->> 'number') p_author, x ->> 'number', left(coalesce(x ->> 'class', ''), 200), left(coalesce(x ->> 'subject', ''), 200), left(coalesce(x ->> 'parties', ''), 400),
    left(coalesce(x ->> 'move', ''), 300), nullif(x ->> 'moveOn', '')::date, coalesce(p_by_cpf, false)
  from jsonb_array_elements(p_cases) x
  on conflict (author_id, process_number) do update set class_name = excluded.class_name, subject = excluded.subject, parties = excluded.parties,
    last_move = excluded.last_move, last_move_on = excluded.last_move_on, by_cpf = c.by_cpf or excluded.by_cpf, seen_at = now(), checked_at = null;
  get diagnostics n = row_count;
  update public.court_findings f set status = 'confirmado', decided_by = me, decided_at = now()
  where f.author_id = p_author and f.status = 'novo' and f.process_number in (select x ->> 'number' from jsonb_array_elements(p_cases) x);
  insert into public.court_searches (author_id, requested_by) values (p_author, me)
  on conflict (author_id) do update set status = 'fila', requested_by = me, requested_at = now(), tries = 0, error = null, daily = false
    where court_searches.status not in ('fila', 'buscando');
  return n;
end $$;
revoke all on function public.courts_cases_save(uuid, jsonb, boolean) from public;
grant execute on function public.courts_cases_save(uuid, jsonb, boolean) to anon, authenticated;
notify pgrst, 'reload schema';
