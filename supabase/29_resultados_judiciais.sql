-- Resultado dos processos dos alvos, conferido por uma pessoa (serve para citar em BO).
create table if not exists public.court_outcomes (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.crime_authors(id) on delete cascade,
  process_number text not null check (process_number ~ '^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$'),
  outcome text not null check (outcome in ('condenado', 'absolvido', 'rejeitada', 'punibilidade', 'arquivado', 'andamento')),
  final text not null default 'nao_sei' check (final in ('sim', 'nao', 'nao_sei')),   -- trânsito em julgado
  crime text not null default '', penalty text not null default '', court text not null default '', note text not null default '',
  decided_on date,
  checked_by uuid references public.app_users(id) on delete set null,
  checked_by_name text not null default '',
  checked_at timestamptz not null default now(),
  unique (author_id, process_number)
);
create or replace function public.court_outcomes_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
declare u public.app_users := public.request_session_user();
begin
  if tg_op = 'INSERT' or (new.outcome, new.final, new.crime, new.penalty, new.court, new.note, new.decided_on) is distinct from (old.outcome, old.final, old.crime, old.penalty, old.court, old.note, old.decided_on) then
    new.checked_by := u.id; new.checked_by_name := coalesce(nullif(u.war_name, ''), u.name, ''); new.checked_at := now();
  end if;
  return new;
end $$;
revoke all on function public.court_outcomes_stamp() from public, anon, authenticated;
drop trigger if exists court_outcomes_stamp on public.court_outcomes;
create trigger court_outcomes_stamp before insert or update on public.court_outcomes for each row execute function public.court_outcomes_stamp();

create or replace function public.request_can_edit()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select u.id is not null and coalesce(u.permissions ->> 'readOnly', 'false') <> 'true' from public.request_session_user() u), false);
$$;
revoke all on function public.request_can_edit() from public;
grant execute on function public.request_can_edit() to anon, authenticated;

alter table public.court_outcomes enable row level security;
revoke all on public.court_outcomes from anon, authenticated;
grant select, insert, update, delete on public.court_outcomes to anon, authenticated;
create policy court_outcomes_select on public.court_outcomes for select to anon, authenticated using ((select public.request_session_valid()));
create policy court_outcomes_insert on public.court_outcomes for insert to anon, authenticated with check ((select public.request_can_edit()));
create policy court_outcomes_update on public.court_outcomes for update to anon, authenticated using ((select public.request_can_edit())) with check ((select public.request_can_edit()));
create policy court_outcomes_delete on public.court_outcomes for delete to anon, authenticated using ((select public.request_can_edit()));
notify pgrst, 'reload schema';
