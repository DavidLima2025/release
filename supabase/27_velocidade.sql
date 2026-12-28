-- Velocidade: o site pergunta só "mudou alguma coisa?" em vez de baixar tudo a cada 30 segundos.
-- Usa os contadores que o próprio Postgres já mantém; não lê as tabelas nem mostra conteúdo.
create or replace function public.data_version()
returns jsonb language sql stable security definer set search_path = public, pg_catalog as $$
  select case when public.request_session_valid() then (
    select jsonb_build_object(
      'base', coalesce(sum(n_tup_ins + n_tup_upd + n_tup_del) filter (where relname in ('app_users','workflows','demands','demand_attachments','author_folders','crime_authors','author_photos','author_reports')), 0),
      'levantamentos', coalesce(sum(n_tup_ins + n_tup_upd + n_tup_del) filter (where relname in ('investigations','investigation_items','investigation_targets','investigation_links','target_roles')), 0))
    from pg_stat_user_tables where schemaname = 'public') end;
$$;
revoke all on function public.data_version() from public;
grant execute on function public.data_version() to anon, authenticated;

-- Índices das ligações mais usadas (apagar, unir e restaurar alvos; pastas; demandas).
create index if not exists author_reports_author_idx on public.author_reports (author_id);
create index if not exists crime_authors_folder_idx on public.crime_authors (folder_id);
create index if not exists demand_attachments_demand_idx on public.demand_attachments (demand_id);
create index if not exists demands_responsible_idx on public.demands (responsible_id);
create index if not exists demands_workflow_idx on public.demands (workflow_id);
create index if not exists investigation_targets_author_idx on public.investigation_targets (author_id);
create index if not exists investigation_links_from_idx on public.investigation_links (from_target);
create index if not exists investigation_links_to_idx on public.investigation_links (to_target);
create index if not exists intake_submissions_link_idx on public.intake_submissions (link_id);
create index if not exists notifications_demand_idx on public.notifications (demand_id);
notify pgrst, 'reload schema';
