-- ============================================================================
-- 22_somente_leitura.sql
-- Perfil "somente leitura" por usuário: guarda em app_users.permissions.readOnly.
-- O bloqueio de escrita é aplicado no cliente (wrapper do Supabase). O Compara
-- Faces continua funcionando porque só faz leitura.
-- ============================================================================

create or replace function public.admin_set_user_readonly(p_token text, p_user_id uuid, p_read_only boolean)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare actor public.app_users := public.session_user_row(p_token); target public.app_users;
begin
  if not public.is_admin(actor) then raise exception 'Somente o administrador pode alterar o acesso do usuário' using errcode = '42501'; end if;
  select * into target from public.app_users where id = p_user_id;
  if target.id is null then raise exception 'Usuário não encontrado.'; end if;
  if p_read_only then
    update public.app_users set permissions = jsonb_set(coalesce(permissions, '{}'::jsonb), '{readOnly}', 'true'::jsonb, true) where id = p_user_id;
  else
    update public.app_users set permissions = coalesce(permissions, '{}'::jsonb) - 'readOnly' where id = p_user_id;
  end if;
  perform public.write_audit(actor, 'Permissões', format('Definiu acesso %s para %s.', case when p_read_only then 'somente leitura' else 'de edição' end, coalesce(target.war_name, target.name)));
end $$;

grant execute on function public.admin_set_user_readonly(text, uuid, boolean) to anon, authenticated;
