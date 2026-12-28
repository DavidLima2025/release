-- O site lê as decisões dos processos que estão na ficha e preenche o resultado sozinho (condenado, pena, regime, prisão).
-- O que uma pessoa editou ou apagou nunca é refeito pelo robô.
alter table public.court_outcomes
  add column if not exists regime text not null default '',
  add column if not exists prison text not null default '',
  add column if not exists auto boolean not null default false,     -- preenchido pelo site
  add column if not exists hidden boolean not null default false;   -- apagado por uma pessoa
alter table public.court_findings add column if not exists read_at timestamptz;  -- já entrou no resumo
create index if not exists court_findings_unread_idx on public.court_findings (author_id) where status = 'confirmado' and read_at is null;

create or replace function public.court_outcomes_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
declare u public.app_users := public.request_session_user();
begin
  if tg_op = 'INSERT' or (new.outcome, new.final, new.crime, new.penalty, new.court, new.note, new.decided_on, new.regime, new.prison) is distinct from (old.outcome, old.final, old.crime, old.penalty, old.court, old.note, old.decided_on, old.regime, old.prison) then
    new.checked_by := u.id; new.checked_by_name := coalesce(nullif(u.war_name, ''), u.name, ''); new.checked_at := now();
    if u.id is not null then new.auto := false; end if;
  end if;
  return new;
end $$;
revoke all on function public.court_outcomes_stamp() from public, anon, authenticated;

-- Só o servidor: próximo processo da ficha com publicação ainda não lida, com todas as publicações dele.
create or replace function public.courts_unread()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('author', f.author_id, 'process', f.process_number,
    'name', (select coalesce(nullif(a.name, ''), a.nome) from public.crime_authors a where a.id = f.author_id),
    'items', (select jsonb_agg(jsonb_build_object('id', x.id, 'class_name', x.class_name, 'organ', x.organ, 'published_on', x.published_on, 'parties', x.parties, 'body', x.body))
      from public.court_findings x where x.author_id = f.author_id and x.process_number = f.process_number and x.status = 'confirmado'))
  from public.court_findings f where f.status = 'confirmado' and f.read_at is null order by f.author_id, f.process_number limit 1;
$$;
create or replace function public.courts_outcome_save(p_author uuid, p_process text, p_ids uuid[], p_row jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_row is null then
    delete from public.court_outcomes where author_id = p_author and process_number = p_process and auto and not hidden;
  elsif p_process ~ '^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$' then
    insert into public.court_outcomes as o (author_id, process_number, outcome, final, crime, penalty, regime, prison, court, note, decided_on, auto)
    values (p_author, p_process, p_row ->> 'outcome', p_row ->> 'final', p_row ->> 'crime', p_row ->> 'penalty', p_row ->> 'regime', p_row ->> 'prison', p_row ->> 'court', p_row ->> 'note', (p_row ->> 'decided_on')::date, true)
    on conflict (author_id, process_number) do update set outcome = excluded.outcome, final = excluded.final, crime = excluded.crime, penalty = excluded.penalty,
      regime = excluded.regime, prison = excluded.prison, court = excluded.court, note = excluded.note, decided_on = excluded.decided_on
      where o.auto and not o.hidden;
  end if;
  update public.court_findings set read_at = now() where id = any(p_ids);
end $$;
revoke all on function public.courts_unread(), public.courts_outcome_save(uuid, text, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.courts_unread(), public.courts_outcome_save(uuid, text, uuid[], jsonb) to service_role;

create or replace function public.courts_dispatch()
returns void language plpgsql security definer set search_path = public as $$
begin
  -- Sem conferência há 90 dias: apaga o texto (pode ser de outra pessoa) e lembra só que já foi visto.
  update public.court_findings set status = 'descartado', body = '', parties = '[]' where status = 'novo' and created_at < now() - interval '90 days';
  if not exists (select 1 from public.court_searches where status = 'fila' or (status = 'buscando' and started_at < now() - interval '5 minutes'))
    and not exists (select 1 from public.court_findings where status = 'confirmado' and read_at is null) then return; end if;
  perform net.http_post(url := 'https://qbfnipyspntxnkvtddzm.supabase.co/functions/v1/processos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notificar-segredo', (select decrypted_secret from vault.decrypted_secrets where name = 'notificar_segredo')),
    body := '{"action":"fila"}'::jsonb, timeout_milliseconds := 60000);
end $$;

-- Os três registros feitos com a leitura antiga (datas e artigos errados) são refeitos.
update public.court_outcomes set auto = true where checked_at < '2026-12-29' and regime = '' and prison = '';
notify pgrst, 'reload schema';
