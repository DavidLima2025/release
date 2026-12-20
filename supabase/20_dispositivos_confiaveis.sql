-- ============================================================================
-- 20_dispositivos_confiaveis.sql
-- "Confiar neste computador": depois de validar a verificação em duas etapas,
-- o usuário pode marcar o PC como confiável. O navegador guarda um token e, nos
-- próximos logins desse PC, o 2FA é pulado por 30 dias (janela deslizante).
-- A senha continua obrigatória sempre; o token só substitui o código do 2FA.
-- ============================================================================

create table if not exists public.trusted_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  token_hash text not null unique,          -- guardamos só o hash SHA-256 do token
  user_agent text,
  ip text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz not null default now() + interval '30 days'
);
create index if not exists trusted_devices_user_idx on public.trusted_devices(user_id);

-- Acesso apenas pelas funções SECURITY DEFINER; nada direto pelo cliente.
alter table public.trusted_devices enable row level security;
revoke all on public.trusted_devices from anon, authenticated;

-- login_v2 ganha dois parâmetros: p_device_token (pula o 2FA se válido) e
-- p_trust_device (emite um novo token quando o usuário acabou de passar no 2FA).
drop function if exists public.login_v2(text, text, text, text, uuid, text);

create or replace function public.login_v2(p_login text, p_password text, p_user_agent text default null,
  p_otp text default null, p_challenge uuid default null, p_nonce text default null,
  p_device_token text default null, p_trust_device boolean default false)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_ip text := public.request_ip();
  u public.app_users; c public.login_challenges; st bigint; v_token text;
  ip_fail int; pair_fail int; acct_fail int;
  v_device_ok boolean := false; v_new_device text := null;
begin
  select count(*) into ip_fail from public.login_attempts where ip is not distinct from v_ip and not ok and at > now() - interval '15 minutes';
  if ip_fail >= 30 then
    return jsonb_build_object('status', 'blocked', 'message', 'Muitas tentativas a partir desta rede. Aguarde 15 minutos.');
  end if;

  -- Depois de 3 erros da mesma rede, exige o desafio anti-robô (resolvido pelo navegador em ~1 s).
  if ip_fail >= 3 then
    select * into c from public.login_challenges where id = p_challenge and not used and created_at > now() - interval '5 minutes';
    if c.id is null or left(encode(extensions.digest(c.salt || coalesce(p_nonce, ''), 'sha256'), 'hex'), c.difficulty / 4) <> repeat('0', c.difficulty / 4) then
      return jsonb_build_object('status', 'challenge');
    end if;
    update public.login_challenges set used = true where id = c.id;
  end if;

  select * into u from public.app_users where upper(login) = upper(trim(p_login));
  if u.id is null then
    insert into public.login_attempts (ip, login, ok) values (v_ip, trim(p_login), false);
    insert into public.audit_logs (user_name, user_role, action, details, user_agent, ip) values (trim(p_login), null, 'Falha de login', 'Login inexistente.', p_user_agent, v_ip);
    return jsonb_build_object('status', 'denied');
  end if;

  -- Bloqueio por conta + rede (um atacante não consegue travar a conta de quem está em outra rede).
  select count(*) into pair_fail from public.login_attempts where upper(login) = upper(u.login) and ip is not distinct from v_ip and not ok and at > now() - interval '15 minutes';
  select count(*) into acct_fail from public.login_attempts where upper(login) = upper(u.login) and not ok and at > now() - interval '1 hour';
  if pair_fail >= 5 or acct_fail >= 50 then
    perform public.write_audit(u, 'Login bloqueado', 'Tentativa durante bloqueio por senhas erradas.');
    return jsonb_build_object('status', 'locked', 'message', 'Muitas senhas erradas. Aguarde 15 minutos.');
  end if;

  if u.status <> 'Ativo' or u.password_hash is null or u.password_hash <> extensions.crypt(p_password, u.password_hash) then
    insert into public.login_attempts (ip, login, ok) values (v_ip, u.login, false);
    update public.app_users set failed_attempts = failed_attempts + 1 where id = u.id;
    perform public.write_audit(u, 'Falha de login', case when u.status <> 'Ativo' then 'Usuário inativo.' else 'Senha incorreta.' end);
    return jsonb_build_object('status', 'denied');
  end if;

  if u.totp_enabled then
    -- Dispositivo confiável: pula o 2FA se o token bate e não expirou (e renova a validade).
    if coalesce(p_device_token, '') <> '' then
      update public.trusted_devices
        set last_used_at = now(), ip = v_ip, user_agent = coalesce(p_user_agent, user_agent),
            expires_at = now() + interval '30 days'
        where user_id = u.id
          and token_hash = encode(extensions.digest(p_device_token, 'sha256'), 'hex')
          and expires_at > now()
        returning true into v_device_ok;
    end if;

    if not coalesce(v_device_ok, false) then
      if coalesce(p_otp, '') = '' then return jsonb_build_object('status', 'otp'); end if;
      st := public.totp_match(u.totp_secret, p_otp);
      if st is null or st <= coalesce(u.totp_last_step, 0) then
        insert into public.login_attempts (ip, login, ok) values (v_ip, u.login, false);
        perform public.write_audit(u, 'Falha de login', 'Código da verificação em duas etapas incorreto.');
        return jsonb_build_object('status', 'otp', 'message', 'Código incorreto ou já usado. Digite o código atual do aplicativo.');
      end if;
      update public.app_users set totp_last_step = st where id = u.id;
    end if;
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.app_sessions (token, user_id, created_at, expires_at, last_seen_at, user_agent, ip)
  values (v_token, u.id, now(), now() + interval '12 hours', now(), p_user_agent, v_ip);
  delete from public.app_sessions where expires_at < now() or created_at < now() - interval '12 hours';
  delete from public.login_attempts where at < now() - interval '7 days';
  insert into public.login_attempts (ip, login, ok) values (v_ip, u.login, true);
  update public.app_users set last_login_at = now(), failed_attempts = 0, locked_until = null where id = u.id;
  perform public.write_audit(u, 'Login', format('Usuário %s acessou o sistema.', coalesce(u.war_name, u.name)));

  -- Emite o token do dispositivo só quando o usuário pediu "confiar" e acabou de passar no 2FA
  -- (não quando entrou por um dispositivo já confiável).
  if u.totp_enabled and coalesce(p_trust_device, false) and not coalesce(v_device_ok, false) then
    v_new_device := encode(extensions.gen_random_bytes(32), 'hex');
    insert into public.trusted_devices (user_id, token_hash, user_agent, ip)
      values (u.id, encode(extensions.digest(v_new_device, 'sha256'), 'hex'), p_user_agent, v_ip);
    delete from public.trusted_devices where expires_at < now();
    perform public.write_audit(u, 'Dispositivo confiável', 'Computador marcado como confiável (pula o 2FA por 30 dias).');
  end if;

  return jsonb_build_object('status', 'ok', 'must_setup_2fa', public.user_needs_2fa(u),
    'totp_enabled', u.totp_enabled, 'device_token', v_new_device, 'user', jsonb_build_object(
    'id', u.id, 'name', u.name, 'war_name', u.war_name, 'register', u.register, 'unit', u.unit, 'role', u.role,
    'email', u.email, 'phone', u.phone, 'login', u.login, 'status', u.status,
    'must_change_password', u.must_change_password, 'last_login_at', now(), 'token', v_token));
end $$;

grant execute on function public.login_v2(text, text, text, text, uuid, text, text, boolean) to anon, authenticated;

-- Resetar o 2FA de um usuário também revoga os dispositivos confiáveis dele.
create or replace function public.admin_reset_totp(p_token text, p_user_id uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare actor public.app_users := public.session_user_row(p_token); target public.app_users;
begin
  if not public.is_admin(actor) then raise exception 'Somente o administrador pode redefinir a verificação em duas etapas' using errcode = '42501'; end if;
  if p_user_id = actor.id then raise exception 'Não é possível redefinir a sua própria verificação por aqui.'; end if;
  select * into target from public.app_users where id = p_user_id;
  update public.app_users set totp_secret = null, totp_pending = null, totp_enabled = false, totp_last_step = null where id = p_user_id;
  delete from public.app_sessions where user_id = p_user_id;
  delete from public.trusted_devices where user_id = p_user_id;
  perform public.write_audit(actor, 'Verificação em duas etapas', format('Redefiniu a verificação em duas etapas de %s.', coalesce(target.war_name, target.name)));
end $$;
