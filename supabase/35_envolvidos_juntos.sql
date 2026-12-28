-- Processo confirmado de um alvo entra também na ficha dos outros réus dele que já são alvos (nome completo igual, sem CPF diferente ao lado).
alter table public.court_cases add column if not exists shared_from uuid references public.crime_authors(id) on delete set null; -- veio da ficha de outro réu

create or replace function public.courts_name_key(p text) returns text language sql immutable set search_path = public as $$
  -- "NOME SOCIAL registrado(a) civilmente como NOME": vale o do registro.
  select btrim(regexp_replace(translate(lower(regexp_replace(coalesce(p, ''), '^.*civilmente como\s+', '', 'i')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '[^a-z]+', ' ', 'g'));
$$;

create or replace function public.courts_share(p_all boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
declare r record; txt text; achou text; meu text; n integer := 0; igual boolean;
begin
  for r in
    with alvo as (select id, coalesce(nullif(name, ''), nome) nome, public.courts_name_key(coalesce(nullif(name, ''), nome)) k,
        regexp_replace(coalesce(nullif(cpf, ''), substring(concat_ws(' ', document, extra::text, notes) from '(?i)CPF\D{0,12}(\d{3}\.?\d{3}\.?\d{3}-?\d{2})'), substring(document from '(\d{3}\.\d{3}\.\d{3}-\d{2})'), ''), '\D', '', 'g') cpf from public.crime_authors),
    unico as (select k from alvo where array_length(string_to_array(k, ' '), 1) >= 3 group by k having count(*) = 1), -- duas fichas com o mesmo nome: não adivinha
    proc as (select distinct f.author_id, f.process_number, public.courts_name_key(x ->> 'nome') k
      from public.court_findings f cross join lateral jsonb_array_elements(case when jsonb_typeof(f.parties) = 'array' then f.parties else '[]' end) x
      where f.status = 'confirmado' and coalesce(x ->> 'polo', 'P') = 'P'
        and (p_all or f.read_at is null or greatest(f.created_at, f.decided_at) > now() - interval '10 minutes'
          or exists (select 1 from public.court_cases c where c.author_id = f.author_id and c.process_number = f.process_number and c.seen_at > now() - interval '10 minutes')))
    select distinct on (d.id, p.process_number) d.id para, d.nome, d.k, d.cpf, p.author_id de, o.nome de_nome, p.process_number num
    from proc p join unico u on u.k = p.k join alvo d on d.k = p.k and d.id <> p.author_id join alvo o on o.id = p.author_id
    where not exists (select 1 from public.court_findings z where z.author_id = d.id and z.process_number = p.process_number and z.status = 'descartado') -- a pessoa já disse que não é
    order by d.id, p.process_number, (select count(*) from public.court_findings q where q.author_id = p.author_id and q.process_number = p.process_number and q.status = 'confirmado') desc, p.author_id
  loop
    igual := false; achou := null; meu := nullif(r.cpf, '');
    -- CPF escrito logo depois do nome: igual confirma, diferente é outra pessoa.
    for txt in select translate(lower(f.body), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') from public.court_findings f where f.author_id = r.de and f.process_number = r.num and f.status = 'confirmado' loop
      if meu is not null and regexp_replace(txt, '[.\-]', '', 'g') ~ ('(^|\D)' || meu || '(\D|$)') then igual := true; exit; end if;
      achou := coalesce(achou, regexp_replace(substring(txt from replace(r.k, ' ', '\s+') || '[^0-9.;]{0,45}cpf\D{0,14}(\d{3}\.?\d{3}\.?\d{3}-?\d{2})'), '\D', '', 'g'));
    end loop;
    if not igual and meu is not null and achou is not null and achou <> meu then continue; end if;
    insert into public.court_findings as t (author_id, source_id, process_number, tribunal, organ, class_name, doc_type, published_on, parties, body, link, match, match_notes, status, decided_by, decided_at)
    select r.para, f.source_id, f.process_number, f.tribunal, f.organ, f.class_name, f.doc_type, f.published_on, f.parties, f.body, f.link, case when igual then 'cpf' else 'nome' end,
      array['Mesmo processo de ' || r.de_nome, case when igual then 'CPF igual ao do cadastro' else 'Nome completo igual' end], 'confirmado', f.decided_by, now()
    from public.court_findings f where f.author_id = r.de and f.process_number = r.num and f.status = 'confirmado'
    on conflict (author_id, source_id) do update set status = 'confirmado', match_notes = excluded.match_notes, decided_by = excluded.decided_by, decided_at = now(), read_at = null where t.status = 'novo';
    if found then n := n + 1; end if;
    insert into public.court_cases as t (author_id, process_number, class_name, subject, parties, last_move, last_move_on, by_cpf, seen_at, shared_from)
    select r.para, c.process_number, c.class_name, c.subject, c.parties, c.last_move, c.last_move_on, false, c.seen_at, r.de from public.court_cases c where c.author_id = r.de and c.process_number = r.num
    on conflict (author_id, process_number) do update set last_move = excluded.last_move, last_move_on = excluded.last_move_on, seen_at = excluded.seen_at where t.shared_from is not null and excluded.seen_at > t.seen_at;
  end loop;
  return n;
end $$;

-- "Não é ele": tira o processo desta ficha e não volta a pôr.
create or replace function public.courts_unshare(p_author uuid, p_process text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.request_can_courts(true) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  update public.court_findings set status = 'descartado', body = '', parties = '[]', decided_by = (public.request_session_user()).id, decided_at = now() where author_id = p_author and process_number = p_process;
  delete from public.court_cases where author_id = p_author and process_number = p_process;
  delete from public.court_outcomes where author_id = p_author and process_number = p_process and auto;
end $$;
revoke all on function public.courts_name_key(text), public.courts_share(boolean), public.courts_unshare(uuid, text) from public, anon, authenticated;
grant execute on function public.courts_unshare(uuid, text) to anon, authenticated;

create or replace function public.courts_dispatch()
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.court_findings set status = 'descartado', body = '', parties = '[]' where status = 'novo' and created_at < now() - interval '90 days';
  begin perform public.courts_share(); exception when others then raise warning 'courts_share: %', sqlerrm; end; -- não pode parar a busca
  if not exists (select 1 from public.court_searches where status = 'fila' or (status = 'buscando' and started_at < now() - interval '5 minutes'))
    and not exists (select 1 from public.court_findings where status = 'confirmado' and read_at is null) then return; end if;
  perform net.http_post(url := 'https://qbfnipyspntxnkvtddzm.supabase.co/functions/v1/processos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notificar-segredo', (select decrypted_secret from vault.decrypted_secrets where name = 'notificar_segredo')),
    body := '{"action":"fila"}'::jsonb, timeout_milliseconds := 60000);
end $$;

-- O lembrete conta só o que a pessoa consultou deste alvo, e não o que veio da ficha de outro réu.
create or replace function public.courts_pje_reminder()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.notifications (user_id, kind, title, body, dedup_key, emailed_at)
  select u.id, 'pje', 'Consultar de novo no PJe', left(coalesce(nullif(a.name, ''), a.nome) || ': última consulta em ' || to_char(c.visto at time zone 'America/Sao_Paulo', 'DD/MM/YYYY') || '.', 400),
    'pje:' || a.id || ':' || (c.visto at time zone 'America/Sao_Paulo')::date, now()
  from (select author_id, max(seen_at) visto from public.court_cases where shared_from is null or by_cpf group by author_id having max(seen_at) <= now() - interval '30 days') c
  join public.crime_authors a on a.id = c.author_id
  join public.app_users u on u.status = 'Ativo' and (jsonb_typeof(u.permissions -> 'tabs') is distinct from 'array' or (u.permissions -> 'tabs' ? 'osint' and u.permissions -> 'tabs' ? 'alvos'))
  where exists (select 1 from public.court_cases p where p.author_id = c.author_id and (p.shared_from is null or p.by_cpf) and p.last_move !~* 'arquivado definitivamente'
    and not exists (select 1 from public.court_findings f where f.author_id = p.author_id and f.process_number = p.process_number and f.status = 'confirmado' and f.source_id not like 'pje-%'))
  on conflict (user_id, dedup_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
notify pgrst, 'reload schema';
