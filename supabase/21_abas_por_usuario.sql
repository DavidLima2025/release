-- ============================================================================
-- 21_abas_por_usuario.sql
-- Controle de acesso por ABA, por usuário. O administrador escolhe, dentro do
-- que o papel já permite, quais abas cada usuário enxerga. A escolha fica em
-- app_users.permissions -> {"tabs": ["alvos","osint", ...]}. Sem a chave "tabs"
-- (ou null), o usuário vê todas as abas do papel dele.
-- ============================================================================

-- O cliente precisa ler a coluna para calcular a visibilidade (conteúdo não sensível).
grant select (permissions) on public.app_users to anon, authenticated;

create or replace function public.admin_set_user_tabs(p_token text, p_user_id uuid, p_tabs jsonb)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare actor public.app_users := public.session_user_row(p_token); target public.app_users;
begin
  if not public.is_admin(actor) then raise exception 'Somente o administrador pode alterar o acesso às abas' using errcode = '42501'; end if;
  select * into target from public.app_users where id = p_user_id;
  if target.id is null then raise exception 'Usuário não encontrado.'; end if;
  if p_tabs is null then
    update public.app_users set permissions = coalesce(permissions, '{}'::jsonb) - 'tabs' where id = p_user_id;
  else
    update public.app_users set permissions = jsonb_set(coalesce(permissions, '{}'::jsonb), '{tabs}', p_tabs, true) where id = p_user_id;
  end if;
  perform public.write_audit(actor, 'Permissões', format('Alterou as abas liberadas de %s.', coalesce(target.war_name, target.name)));
end $$;

grant execute on function public.admin_set_user_tabs(text, uuid, jsonb) to anon, authenticated;
