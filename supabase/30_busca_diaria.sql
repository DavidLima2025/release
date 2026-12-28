-- Busca de processos todo dia às 5h07 (Brasília), aviso de decisão nova e descarte automático de CPF diferente.
alter table public.court_searches add column if not exists daily boolean not null default false;
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('atribuida','concluida','amanha','hoje','atrasada','audiencia','externo','justica'));

create or replace function public.notify_user(p_user uuid, p_kind text, p_title text, p_body text, p_demand uuid, p_key text)
returns void language plpgsql security definer set search_path = public as $$
declare u public.app_users; t jsonb;
begin
  select * into u from public.app_users where id = p_user and status = 'Ativo';
  if u.id is null then return; end if;
  -- Quem não tem a aba não recebe o aviso dela.
  t := coalesce(u.permissions, '{}'::jsonb) -> 'tabs';
  if jsonb_typeof(t) = 'array' and not t ? (case p_kind when 'externo' then 'alvos' when 'justica' then 'osint' else 'tarefas' end) then return; end if;
  insert into public.notifications (user_id, kind, title, body, demand_id, dedup_key)
  values (p_user, p_kind, left(p_title, 200), left(coalesce(p_body, ''), 400), p_demand, p_key)
  on conflict (user_id, dedup_key) do nothing;
end $$;

create or replace function public.courts_enqueue(p_authors uuid[], p_all_courts boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare me uuid := (public.request_session_user()).id; n integer;
begin
  if not public.request_can_courts(true) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  insert into public.court_searches (author_id, all_courts, requested_by)
  select a.id, coalesce(p_all_courts, false), me from public.crime_authors a where a.id = any(p_authors)
  on conflict (author_id) do update set status = 'fila', all_courts = excluded.all_courts, requested_by = me, requested_at = now(), tries = 0, error = null, daily = false
    where court_searches.status not in ('fila', 'buscando')
      and (court_searches.status = 'erro' or court_searches.searched_at is null or court_searches.searched_at < now() - interval '1 hour'
        or (excluded.all_courts and not court_searches.all_courts));
  get diagnostics n = row_count;
  return n;
end $$;
-- Todos os alvos, todo dia. Mantém o alcance (TJMG ou todos os tribunais) da última busca de cada um.
create or replace function public.courts_enqueue_daily()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.court_searches (author_id, daily) select id, true from public.crime_authors
  on conflict (author_id) do update set status = 'fila', requested_at = now(), requested_by = null, tries = 0, error = null, daily = true
    where court_searches.status not in ('fila', 'buscando') and (court_searches.searched_at is null or court_searches.searched_at < now() - interval '6 hours');
  get diagnostics n = row_count;
  return n;
end $$;
create or replace function public.courts_next()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.court_searches; a public.crime_authors;
begin
  select * into r from public.court_searches
  where status = 'fila' or (status = 'buscando' and started_at < now() - interval '5 minutes')
  order by daily, requested_at, author_id limit 1 for update skip locked;   -- pedido de uma pessoa passa na frente
  if r.author_id is null then return null; end if;
  update public.court_searches set status = 'buscando', started_at = now(), tries = tries + 1 where author_id = r.author_id;
  select * into a from public.crime_authors where id = r.author_id;
  return jsonb_build_object('id', a.id, 'name', coalesce(nullif(a.name, ''), a.nome), 'document', concat_ws(' ', a.cpf, a.document, a.extra::text),
    'notes', a.notes, 'mother', coalesce(nullif(a.mother_name, ''), a.nome_mae), 'birth', coalesce(a.birth_date::text, a.data_nascimento::text),
    'all_courts', r.all_courts, 'tries', r.tries + 1,
    -- De segunda a sábado só o que saiu desde a última busca (com folga de 5 dias); domingo, tudo de novo.
    'since', case when r.daily and r.searched_at is not null and extract(dow from now() at time zone 'America/Sao_Paulo') <> 0 then (r.searched_at - interval '5 days')::date end);
end $$;
create or replace function public.courts_dispatch()
returns void language plpgsql security definer set search_path = public as $$
begin
  -- Sem conferência há 90 dias: apaga o texto (pode ser de outra pessoa) e lembra só que já foi visto.
  update public.court_findings set status = 'descartado', body = '', parties = '[]' where status = 'novo' and created_at < now() - interval '90 days';
  if not exists (select 1 from public.court_searches where status = 'fila' or (status = 'buscando' and started_at < now() - interval '5 minutes')) then return; end if;
  perform net.http_post(url := 'https://qbfnipyspntxnkvtddzm.supabase.co/functions/v1/processos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notificar-segredo', (select decrypted_secret from vault.decrypted_secrets where name = 'notificar_segredo')),
    body := '{"action":"fila"}'::jsonb, timeout_milliseconds := 60000);
end $$;
-- Aviso de decisão nova, uma vez por alvo, processo e tipo.
create or replace function public.courts_notify(p_author uuid, p_process text, p_kind text, p_label text)
returns void language plpgsql security definer set search_path = public as $$
declare r record; nome text;
begin
  select name into nome from public.crime_authors where id = p_author;
  for r in select id from public.app_users where status = 'Ativo' loop
    perform public.notify_user(r.id, 'justica', 'Decisão judicial para conferir', nome || ': ' || p_label || '. Processo ' || p_process, null, 'justica:' || p_author || ':' || p_process || ':' || p_kind);
  end loop;
end $$;
revoke all on function public.courts_enqueue_daily(), public.courts_notify(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.courts_notify(uuid, text, text, text) to service_role;

-- CPF de outra pessoa: não é o alvo.
update public.court_findings set status = 'descartado', body = '', parties = '[]', decided_at = now() where match = 'diverge' and status = 'novo';

select cron.schedule('processos-todo-dia', '7 8 * * *', 'select public.courts_enqueue_daily()');
notify pgrst, 'reload schema';
