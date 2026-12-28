-- Lembrete no sino: alvo com processo que não sai no diário e última consulta ao PJe há 30 dias ou mais. Não vai por e-mail.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('atribuida','concluida','amanha','hoje','atrasada','audiencia','externo','justica','pje'));

create or replace function public.courts_pje_reminder()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.notifications (user_id, kind, title, body, dedup_key, emailed_at)
  select u.id, 'pje', 'Consultar de novo no PJe', left(coalesce(nullif(a.name, ''), a.nome) || ': última consulta em ' || to_char(c.visto at time zone 'America/Sao_Paulo', 'DD/MM/YYYY') || '.', 400),
    'pje:' || a.id || ':' || (c.visto at time zone 'America/Sao_Paulo')::date, now()
  from (select author_id, max(seen_at) visto from public.court_cases group by author_id having max(seen_at) <= now() - interval '30 days') c
  join public.crime_authors a on a.id = c.author_id
  join public.app_users u on u.status = 'Ativo' and (jsonb_typeof(u.permissions -> 'tabs') is distinct from 'array' or (u.permissions -> 'tabs' ? 'osint' and u.permissions -> 'tabs' ? 'alvos'))
  where exists (select 1 from public.court_cases p where p.author_id = c.author_id and p.last_move !~* 'arquivado definitivamente'
    and not exists (select 1 from public.court_findings f where f.author_id = p.author_id and f.process_number = p.process_number and f.status = 'confirmado' and f.source_id not like 'pje-%'))
  on conflict (user_id, dedup_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.courts_pje_reminder() from public, anon, authenticated;
select cron.schedule('lembrete-pje', '5 10 * * *', 'select public.courts_pje_reminder()');   -- 7h05 em Brasília
notify pgrst, 'reload schema';
