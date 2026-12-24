-- ============================================================================
-- 23_reds_importados.sql
-- REDS importados de planilha para o mapa criminal. Ficam separados dos
-- levantamentos de inteligência. Cada importação pode ser desfeita inteira.
-- Acesso conferido no servidor: papel que pode ver levantamentos + aba "mapa"
-- liberada; quem é "somente leitura" não grava.
-- ============================================================================

create table if not exists public.reds_imports (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  total integer not null default 0,
  created_by uuid references public.app_users(id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.reds_facts (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.reds_imports(id) on delete cascade,
  dedup_key text not null unique,          -- nº do REDS (só dígitos) ou assinatura do fato
  reds text,
  event_date date,
  event_time text,                         -- HH:MM
  crime text,
  place text,
  lat double precision,
  lng double precision,
  geo_source text,
  created_at timestamptz not null default now(),
  constraint reds_facts_coord check ((lat is null and lng is null) or (lat between -90 and 90 and lng between -180 and 180))
);
create index if not exists reds_facts_import_idx on public.reds_facts (import_id);
create index if not exists reds_facts_date_idx on public.reds_facts (event_date);

create or replace function public.request_can_map(p_write boolean)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare u public.app_users := public.request_session_user(); p jsonb;
begin
  if u.id is null or not coalesce(public.request_can_investigate(), false) then return false; end if;
  p := coalesce(u.permissions, '{}'::jsonb);
  if jsonb_typeof(p -> 'tabs') = 'array' and not (p -> 'tabs') ? 'mapa' then return false; end if;
  return not (p_write and coalesce(p ->> 'readOnly', 'false') = 'true');
end $$;
revoke all on function public.request_can_map(boolean) from public;
grant execute on function public.request_can_map(boolean) to anon, authenticated;

alter table public.reds_imports enable row level security;
alter table public.reds_facts enable row level security;
revoke all on public.reds_imports, public.reds_facts from anon, authenticated;
grant select, insert, delete on public.reds_imports to anon, authenticated;
grant select, insert, update on public.reds_facts to anon, authenticated;

create policy map_reds_imports_select on public.reds_imports for select to anon, authenticated using ((select public.request_can_map(false)));
create policy map_reds_imports_insert on public.reds_imports for insert to anon, authenticated
  with check ((select public.request_can_map(true)) and created_by = (select (public.request_session_user()).id));
create policy map_reds_imports_delete on public.reds_imports for delete to anon, authenticated
  using ((select public.request_can_map(true)) and ((select public.request_is_manager()) or created_by = (select (public.request_session_user()).id)));

create policy map_reds_facts_select on public.reds_facts for select to anon, authenticated using ((select public.request_can_map(false)));
create policy map_reds_facts_insert on public.reds_facts for insert to anon, authenticated with check ((select public.request_can_map(true)));
create policy map_reds_facts_update on public.reds_facts for update to anon, authenticated
  using ((select public.request_can_map(true))) with check ((select public.request_can_map(true)));

notify pgrst, 'reload schema';
