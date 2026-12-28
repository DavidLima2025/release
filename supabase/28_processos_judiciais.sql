-- ============================================================================
-- 28_processos_judiciais.sql
-- Busca de processos dos alvos no Diário de Justiça Eletrônico Nacional (CNJ).
-- A fila é processada no servidor (função "processos", a cada minuto). O que é
-- encontrado fica aguardando conferência: nada entra na ficha sozinho.
-- ============================================================================
create table if not exists public.court_searches (
  author_id uuid primary key references public.crime_authors(id) on delete cascade,
  status text not null default 'fila' check (status in ('fila', 'buscando', 'pronto', 'erro', 'sem_dados')),
  all_courts boolean not null default false,
  requested_by uuid references public.app_users(id) on delete set null,
  requested_at timestamptz not null default now(),
  started_at timestamptz,
  searched_at timestamptz,              -- última busca concluída
  used_cpf boolean not null default false,
  used_name boolean not null default false,
  total_name integer,                   -- quantas publicações o CNJ tem para o nome
  found integer not null default 0,
  tries integer not null default 0,
  error text
);
create index if not exists court_searches_status_idx on public.court_searches (status, requested_at);

create table if not exists public.court_findings (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.crime_authors(id) on delete cascade,
  source_id text not null,              -- código da publicação no CNJ
  process_number text not null,
  tribunal text, organ text, class_name text, doc_type text,
  published_on date,
  parties jsonb not null default '[]',
  body text not null default '',
  link text,
  match text not null check (match in ('cpf', 'dados', 'nome', 'diverge')),
  match_notes text[] not null default '{}',
  status text not null default 'novo' check (status in ('novo', 'confirmado', 'descartado')),
  decided_by uuid references public.app_users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (author_id, source_id)
);
create index if not exists court_findings_status_idx on public.court_findings (status, author_id);

create or replace function public.request_can_courts(p_write boolean)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare u public.app_users := public.request_session_user(); p jsonb;
begin
  if u.id is null then return false; end if;
  p := coalesce(u.permissions, '{}'::jsonb);
  if jsonb_typeof(p -> 'tabs') = 'array' and not (p -> 'tabs') ? 'osint' then return false; end if;
  return not (p_write and coalesce(p ->> 'readOnly', 'false') = 'true');
end $$;

alter table public.court_searches enable row level security;
alter table public.court_findings enable row level security;
revoke all on public.court_searches, public.court_findings from anon, authenticated;
grant select on public.court_searches, public.court_findings to anon, authenticated;
create policy court_searches_select on public.court_searches for select to anon, authenticated using ((select public.request_can_courts(false)));
create policy court_findings_select on public.court_findings for select to anon, authenticated using ((select public.request_can_courts(false)));

-- Põe alvos na fila. Quem foi consultado há menos de 12 horas no mesmo alcance é pulado (não sobrecarrega o CNJ).
create or replace function public.courts_enqueue(p_authors uuid[], p_all_courts boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare me uuid := (public.request_session_user()).id; n integer;
begin
  if not public.request_can_courts(true) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  insert into public.court_searches (author_id, all_courts, requested_by)
  select a.id, coalesce(p_all_courts, false), me from public.crime_authors a where a.id = any(p_authors)
  on conflict (author_id) do update set status = 'fila', all_courts = excluded.all_courts, requested_by = me, requested_at = now(), tries = 0, error = null
    where court_searches.status not in ('fila', 'buscando')
      and (court_searches.status = 'erro' or court_searches.searched_at is null or court_searches.searched_at < now() - interval '12 hours'
        or (excluded.all_courts and not court_searches.all_courts));
  get diagnostics n = row_count;
  return n;
end $$;
create or replace function public.courts_cancel()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.request_can_courts(true) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  delete from public.court_searches where status = 'fila' and searched_at is null;
  get diagnostics n = row_count;
  update public.court_searches set status = 'pronto' where status = 'fila';
  return n;
end $$;
-- Confirmar guarda; descartar apaga o texto (pode ser de um homônimo) e só lembra que já foi visto.
create or replace function public.courts_decide(p_ids uuid[], p_confirm boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.request_can_courts(true) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  update public.court_findings set status = case when p_confirm then 'confirmado' else 'descartado' end,
    body = case when p_confirm then body else '' end, parties = case when p_confirm then parties else '[]' end,
    decided_by = (public.request_session_user()).id, decided_at = now()
  where id = any(p_ids) and status = 'novo';
end $$;

-- Só o servidor: pega o próximo da fila (ou um que travou há mais de 5 min).
create or replace function public.courts_next()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.court_searches; a public.crime_authors;
begin
  select * into r from public.court_searches
  where status = 'fila' or (status = 'buscando' and started_at < now() - interval '5 minutes')
  order by requested_at, author_id limit 1 for update skip locked;
  if r.author_id is null then return null; end if;
  update public.court_searches set status = 'buscando', started_at = now(), tries = tries + 1 where author_id = r.author_id;
  select * into a from public.crime_authors where id = r.author_id;
  return jsonb_build_object('id', a.id, 'name', coalesce(nullif(a.name, ''), a.nome), 'document', concat_ws(' ', a.cpf, a.document, a.extra::text),
    'notes', a.notes, 'mother', coalesce(nullif(a.mother_name, ''), a.nome_mae), 'birth', coalesce(a.birth_date::text, a.data_nascimento::text),
    'all_courts', r.all_courts, 'tries', r.tries + 1);
end $$;
create or replace function public.courts_dispatch()
returns void language plpgsql security definer set search_path = public as $$
begin
  -- Achado sem conferência há 90 dias é apagado: pode ser de outra pessoa.
  delete from public.court_findings where status = 'novo' and created_at < now() - interval '90 days';
  if not exists (select 1 from public.court_searches where status = 'fila' or (status = 'buscando' and started_at < now() - interval '5 minutes')) then return; end if;
  perform net.http_post(url := 'https://qbfnipyspntxnkvtddzm.supabase.co/functions/v1/processos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notificar-segredo', (select decrypted_secret from vault.decrypted_secrets where name = 'notificar_segredo')),
    body := '{"action":"fila"}'::jsonb, timeout_milliseconds := 60000);
end $$;

revoke all on function public.request_can_courts(boolean), public.courts_enqueue(uuid[], boolean), public.courts_cancel(), public.courts_decide(uuid[], boolean) from public;
grant execute on function public.request_can_courts(boolean), public.courts_enqueue(uuid[], boolean), public.courts_cancel(), public.courts_decide(uuid[], boolean) to anon, authenticated;
revoke all on function public.courts_next(), public.courts_dispatch() from public, anon, authenticated;
grant execute on function public.courts_next() to service_role;

select cron.schedule('processos-judiciais', '* * * * *', 'select public.courts_dispatch()');
notify pgrst, 'reload schema';
