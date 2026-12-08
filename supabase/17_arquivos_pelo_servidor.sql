-- SI — 17: arquivos só pelo servidor (relatório de 08/12/2026: C1, A5, M3). Idempotente.
-- O navegador não acessa mais os espaços de arquivos diretamente: pede à função "arquivos"
-- (supabase/functions/arquivos), que confere a sessão e o perfil e devolve links temporários.

-- Quem é o dono da sessão do cabeçalho x-session-token (usado pela função "arquivos").
create or replace function public.session_whoami()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u public.app_users := public.request_session_user();
begin
  if u.id is null then return null; end if;
  return jsonb_build_object(
    'id', u.id, 'name', coalesce(nullif(u.war_name, ''), u.name), 'role', u.role, 'login', u.login,
    'can_investigate', public.request_can_investigate(),
    'is_manager', u.role in ('Administrador', 'Gestor') or upper(u.login) = 'ADM6CIA');
end $$;
grant execute on function public.session_whoami() to anon, authenticated;

-- Registro de acessos a arquivos (para alertas de download em massa).
create table if not exists public.file_access_log (
  id bigint generated always as identity primary key,
  user_id uuid, user_name text, action text not null, bucket text not null, n int not null default 1,
  ip text, created_at timestamptz not null default now()
);
create index if not exists file_access_log_at_idx on public.file_access_log (created_at desc);
alter table public.file_access_log enable row level security;
drop policy if exists file_access_log_admin_read on public.file_access_log;
create policy file_access_log_admin_read on public.file_access_log for select to anon, authenticated
  using ((select public.is_admin(public.request_session_user())));

-- A5: limites de tamanho e de tipo por espaço (sem HTML, SVG ou scripts).
update storage.buckets set file_size_limit = 26214400, allowed_mime_types = array[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
  'application/pdf', 'text/plain', 'text/csv', 'application/zip', 'application/x-zip-compressed',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet',
  'application/octet-stream']
where id in ('intelligence-files', 'investigation-files', 'demand-files');

-- C1 (aplicar só depois que o site novo estiver no ar): sem regras abertas nos espaços.
-- Ver 17b_fechar_espacos.sql.

-- Espaço privado para as cópias de segurança diárias (função "backup"). Sem regras: só o servidor acessa.
insert into storage.buckets (id, name, public) values ('backups', 'backups', false) on conflict (id) do update set public = false;
