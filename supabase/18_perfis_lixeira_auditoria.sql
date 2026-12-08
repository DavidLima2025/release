-- SI — 18: permissões por perfil, lixeira e auditoria pelo banco (relatório de 08/12/2026: A1, M1).
-- Idempotente.

-- Administrador ou gestor (o administrador principal conta como administrador).
create or replace function public.request_is_manager()
returns boolean language plpgsql stable security definer set search_path = public as $$
declare u public.app_users := public.request_session_user();
begin
  return u.id is not null and (u.role in ('Administrador', 'Gestor') or upper(u.login) = 'ADM6CIA');
end $$;
grant execute on function public.request_is_manager() to anon, authenticated;

create or replace function public.request_ip()
returns text language plpgsql stable set search_path = public as $$
declare h json;
begin
  begin h := current_setting('request.headers', true)::json; exception when others then return null; end;
  return nullif(trim(split_part(coalesce(h ->> 'x-forwarded-for', h ->> 'cf-connecting-ip', h ->> 'x-real-ip', ''), ',', 1)), '');
end $$;

-- ---------- A1: excluir só administrador/gestor ----------
-- Ler, incluir e alterar continuam para qualquer sessão válida; excluir passa a exigir gestor.
do $$
declare t text;
begin
  foreach t in array array['crime_authors', 'author_photos', 'author_reports', 'author_folders', 'demands',
                           'demand_attachments', 'workflows', 'intake_links', 'intake_submissions', 'face_index'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists session_%s_all on public.%I', t, t);
    execute format('drop policy if exists session_%s_select on public.%I', t, t);
    execute format('drop policy if exists session_%s_insert on public.%I', t, t);
    execute format('drop policy if exists session_%s_update on public.%I', t, t);
    execute format('drop policy if exists manager_%s_delete on public.%I', t, t);
    execute format('create policy session_%s_select on public.%I for select to anon, authenticated using ((select public.request_session_valid()))', t, t);
    execute format('create policy session_%s_insert on public.%I for insert to anon, authenticated with check ((select public.request_session_valid()))', t, t);
    execute format('create policy session_%s_update on public.%I for update to anon, authenticated using ((select public.request_session_valid())) with check ((select public.request_session_valid()))', t, t);
    execute format('create policy manager_%s_delete on public.%I for delete to anon, authenticated using ((select public.request_is_manager()))', t, t);
  end loop;
end $$;

-- ---------- Lixeira ----------
create table if not exists public.trash (
  id uuid primary key default gen_random_uuid(),
  table_name text not null,
  row_id text,
  label text,
  data jsonb not null,
  tx bigint not null default txid_current(),
  deleted_by uuid, deleted_by_name text, ip text,
  deleted_at timestamptz not null default now(),
  restored_at timestamptz, restored_by_name text
);
create index if not exists trash_deleted_at_idx on public.trash (deleted_at desc);
create index if not exists trash_tx_idx on public.trash (tx);
alter table public.trash enable row level security;
drop policy if exists trash_admin_read on public.trash;
create policy trash_admin_read on public.trash for select to anon, authenticated using ((select public.request_is_manager()));

create or replace function public.trash_capture()
returns trigger language plpgsql security definer set search_path = public as $$
declare u public.app_users := public.request_session_user(); d jsonb := to_jsonb(old);
begin
  insert into public.trash (table_name, row_id, label, data, deleted_by, deleted_by_name, ip)
  values (tg_table_name, d ->> 'id',
          coalesce(d ->> 'name', d ->> 'title', d ->> 'file_name', d ->> 'label', d ->> 'code', d ->> 'description'),
          d, u.id, coalesce(nullif(u.war_name, ''), u.name, 'Sistema'), public.request_ip());
  return old;
end $$;

do $$
declare t text;
begin
  foreach t in array array['crime_authors', 'author_photos', 'author_reports', 'author_folders', 'demands', 'demand_attachments',
                           'workflows', 'investigations', 'investigation_targets', 'investigation_links', 'investigation_items',
                           'intake_submissions', 'intake_links'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop trigger if exists trash_capture on public.%I', t);
    execute format('create trigger trash_capture after delete on public.%I for each row execute function public.trash_capture()', t);
  end loop;
end $$;

-- Restaura um item e tudo o que foi apagado junto com ele (mesma operação). Só gestor.
create or replace function public.trash_restore(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u public.app_users := public.request_session_user();
  v_tx bigint; r record; n int := 0; paths jsonb := '[]'::jsonb;
  prio constant jsonb := '{"author_folders":0,"workflows":0,"intake_links":0,"crime_authors":1,"demands":1,"investigations":1,
                           "author_photos":2,"author_reports":2,"demand_attachments":2,"investigation_targets":2,"investigation_items":2,
                           "intake_submissions":2,"investigation_links":3}';
begin
  if not public.request_is_manager() then raise exception 'Somente administrador ou gestor restaura itens.' using errcode = '42501'; end if;
  select tx into v_tx from public.trash where id = p_id and restored_at is null;
  if v_tx is null then raise exception 'Item não encontrado na lixeira.'; end if;
  for r in select * from public.trash where tx = v_tx and restored_at is null
           order by coalesce((prio ->> table_name)::int, 5), deleted_at loop
    execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1) on conflict do nothing', r.table_name, r.table_name) using r.data;
    update public.trash set restored_at = now(), restored_by_name = coalesce(nullif(u.war_name, ''), u.name) where id = r.id;
    if coalesce(r.data ->> 'file_path', '') <> '' and r.data ->> 'file_path' !~ '^https?://' then
      paths := paths || jsonb_build_object('bucket', case r.table_name when 'demand_attachments' then 'demand-files'
                 when 'investigation_items' then 'investigation-files' else 'intelligence-files' end, 'path', r.data ->> 'file_path');
    end if;
    n := n + 1;
  end loop;
  perform public.write_audit(u, 'Restaurado da lixeira', format('Restaurou %s item(ns) apagados juntos.', n));
  return jsonb_build_object('restored', n, 'files', paths);
end $$;
grant execute on function public.trash_restore(uuid) to anon, authenticated;

-- ---------- M1: auditoria não falsificável e registro de alterações ----------
alter table public.audit_logs add column if not exists ip text;

-- Quem grava o registro é sempre o dono da sessão (não dá para se passar por outro usuário).
create or replace function public.audit_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
declare u public.app_users := public.request_session_user();
begin
  if u.id is not null then
    new.user_id := u.id; new.user_name := coalesce(nullif(u.war_name, ''), u.name); new.user_role := u.role;
  end if;
  new.ip := coalesce(new.ip, public.request_ip());
  new.created_at := now();
  return new;
end $$;
drop trigger if exists audit_stamp on public.audit_logs;
create trigger audit_stamp before insert on public.audit_logs for each row execute function public.audit_stamp();

-- Toda inclusão, alteração e exclusão nas tabelas principais, feita pela tela ou direto pela API.
create table if not exists public.change_log (
  id bigint generated always as identity primary key,
  table_name text not null, row_id text, op text not null, changed text[],
  user_id uuid, user_name text, ip text, created_at timestamptz not null default now()
);
create index if not exists change_log_at_idx on public.change_log (created_at desc);
alter table public.change_log enable row level security;
drop policy if exists change_log_admin_read on public.change_log;
create policy change_log_admin_read on public.change_log for select to anon, authenticated using ((select public.request_is_manager()));

create or replace function public.change_capture()
returns trigger language plpgsql security definer set search_path = public as $$
declare u public.app_users := public.request_session_user(); n jsonb; o jsonb; cols text[];
begin
  if tg_op = 'UPDATE' then
    n := to_jsonb(new); o := to_jsonb(old);
    select array_agg(k) into cols from jsonb_object_keys(n) k where n -> k is distinct from o -> k and k not in ('updated_at', 'last_login_at', 'failed_attempts', 'locked_until', 'last_seen_at');
    if cols is null then return new; end if;
  end if;
  insert into public.change_log (table_name, row_id, op, changed, user_id, user_name, ip)
  values (tg_table_name, coalesce(to_jsonb(coalesce(new, old)) ->> 'id', ''), lower(tg_op), cols,
          u.id, coalesce(nullif(u.war_name, ''), u.name, 'Sistema/Externo'), public.request_ip());
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['crime_authors', 'author_photos', 'author_reports', 'author_folders', 'demands', 'demand_attachments',
                           'workflows', 'investigations', 'investigation_targets', 'investigation_items', 'intake_links',
                           'intake_submissions', 'app_users', 'target_roles'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop trigger if exists change_capture on public.%I', t);
    execute format('create trigger change_capture after insert or update or delete on public.%I for each row execute function public.change_capture()', t);
  end loop;
end $$;

-- ---------- Alertas de segurança (painel do administrador) ----------
create or replace function public.security_alerts()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u public.app_users := public.request_session_user(); v_out jsonb := '[]'::jsonb; r record;
begin
  if not public.is_admin(u) then return '[]'::jsonb; end if;
  for r in select coalesce(ip, '?') ip, count(*) n from public.audit_logs
           where action in ('Falha de login', 'Login bloqueado') and created_at > now() - interval '1 hour' group by 1 having count(*) >= 8 loop
    v_out := v_out || jsonb_build_object('level', 'alto', 'text', format('%s falhas de login na última hora vindas de %s.', r.n, r.ip));
  end loop;
  for r in select coalesce(deleted_by_name, '?') who, count(*) n from public.trash
           where deleted_at > now() - interval '30 minutes' group by 1 having count(*) >= 20 loop
    v_out := v_out || jsonb_build_object('level', 'alto', 'text', format('%s apagou %s itens nos últimos 30 min.', r.who, r.n));
  end loop;
  for r in select coalesce(user_name, '?') who, sum(n) n from public.file_access_log
           where created_at > now() - interval '30 minutes' and action = 'link de leitura' group by 1 having sum(n) >= 2000 loop
    v_out := v_out || jsonb_build_object('level', 'medio', 'text', format('%s abriu %s arquivos nos últimos 30 min (possível download em massa).', r.who, r.n));
  end loop;
  for r in select count(*) n from public.file_access_log where created_at > now() - interval '1 hour' and user_id is null having count(*) >= 60 loop
    v_out := v_out || jsonb_build_object('level', 'medio', 'text', format('%s envios pelo link externo na última hora.', r.n));
  end loop;
  return v_out;
end $$;
grant execute on function public.security_alerts() to anon, authenticated;

-- Esvaziar a lixeira (só administrador): apaga de vez o que está lá há mais de N dias e devolve
-- os arquivos a apagar do armazenamento (a tela pede à função "arquivos").
create or replace function public.trash_purge(p_days int default 90)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u public.app_users := public.request_session_user(); v_out jsonb; n int;
begin
  if not public.is_admin(u) then raise exception 'Somente o administrador esvazia a lixeira.' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('bucket', case table_name
           when 'demand_attachments' then 'demand-files' when 'investigation_items' then 'investigation-files' else 'intelligence-files' end,
           'path', data ->> 'file_path')), '[]'::jsonb)
    into v_out from public.trash
   where restored_at is null and deleted_at < now() - make_interval(days => greatest(p_days, 0))
     and coalesce(data ->> 'file_path', '') <> '' and data ->> 'file_path' !~ '^https?://';
  delete from public.trash where restored_at is null and deleted_at < now() - make_interval(days => greatest(p_days, 0));
  get diagnostics n = row_count;
  perform public.write_audit(u, 'Lixeira esvaziada', format('Apagou de vez %s item(ns) com mais de %s dias na lixeira.', n, p_days));
  return jsonb_build_object('purged', n, 'files', v_out);
end $$;
grant execute on function public.trash_purge(int) to anon, authenticated;
