-- Decisões trazidas do PJe pelo ajudante (a pessoa pesquisa; o ajudante junta o que a página mostra). Entram no mesmo lugar das do diário.
create or replace function public.courts_docs_save(p_author uuid, p_docs jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare me uuid := (public.request_session_user()).id; n integer;
begin
  if not public.request_can_courts(true) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  if jsonb_typeof(p_docs) <> 'array' or jsonb_array_length(p_docs) > 400 then raise exception 'Lista inválida'; end if;
  insert into public.court_findings as f (author_id, source_id, process_number, tribunal, organ, class_name, doc_type, published_on, parties, body, match, match_notes, status, decided_by, decided_at)
  select distinct on (x ->> 'id') p_author, 'pje-' || left(x ->> 'id', 40), c.process_number, 'TJMG', left(coalesce(x ->> 'organ', ''), 200), c.class_name, left(coalesce(x ->> 'type', ''), 60), nullif(x ->> 'on', '')::date,
    coalesce((select jsonb_agg(jsonb_build_object('nome', left(r #>> '{}', 160), 'polo', 'P')) from jsonb_array_elements(case when jsonb_typeof(x -> 'parties') = 'array' then x -> 'parties' else '[]' end) r), '[]'),
    left(coalesce(x ->> 'text', ''), 80000), case when c.by_cpf then 'cpf' else 'nome' end, array['Documento da consulta pública do PJe'], 'confirmado', me, now()
  from jsonb_array_elements(p_docs) x join public.court_cases c on c.author_id = p_author and c.process_number = x ->> 'number'
  where coalesce(x ->> 'id', '') <> ''
  on conflict (author_id, source_id) do update set body = excluded.body, parties = excluded.parties, status = 'confirmado', read_at = null where f.body is distinct from excluded.body;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.courts_docs_save(uuid, jsonb) from public;
grant execute on function public.courts_docs_save(uuid, jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
