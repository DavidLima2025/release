-- SI — 19: login, sessão, segundo fator e senha no servidor (relatório de 08/12/2026: A2, A3, A4).
-- Idempotente.

-- ---------- Colunas novas ----------
alter table public.app_sessions add column if not exists last_seen_at timestamptz;
alter table public.app_sessions add column if not exists ip text;
update public.app_sessions set last_seen_at = coalesce(last_seen_at, created_at, now());
alter table public.app_users add column if not exists totp_secret text;
alter table public.app_users add column if not exists totp_pending text;
alter table public.app_users add column if not exists totp_enabled boolean not null default false;
alter table public.app_users add column if not exists totp_last_step bigint;
-- Sem permissão de leitura para essas colunas (a tabela usa permissão por coluna).
revoke select (totp_secret, totp_pending, totp_last_step) on public.app_users from anon, authenticated;

create table if not exists public.login_attempts (
  id bigint generated always as identity primary key,
  ip text, login text, ok boolean not null, at timestamptz not null default now()
);
create index if not exists login_attempts_ip_at on public.login_attempts (ip, at desc);
create index if not exists login_attempts_login_at on public.login_attempts (upper(login), at desc);
alter table public.login_attempts enable row level security;

create table if not exists public.login_challenges (
  id uuid primary key default gen_random_uuid(),
  salt text not null, difficulty int not null, used boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.login_challenges enable row level security;

-- ---------- Regras da sessão ----------
-- Gestor/administrador só tem sessão "completa" com o segundo fator ativo.
create or replace function public.user_needs_2fa(u public.app_users)
returns boolean language sql immutable set search_path = public as $$
  select (u.role in ('Administrador', 'Gestor') or upper(u.login) = 'ADM6CIA') and not coalesce(u.totp_enabled, false)
$$;

-- A2: validade absoluta de 12 h desde o login e queda por 60 min sem uso.
create or replace function public.session_alive(s public.app_sessions)
returns boolean language sql stable set search_path = public as $$
  select s.expires_at > now() and s.created_at > now() - interval '12 hours'
     and coalesce(s.last_seen_at, s.created_at) > now() - interval '60 minutes'
$$;

create or replace function public.request_session_user()
returns public.app_users language plpgsql stable security definer set search_path = public as $$
declare v_token text; u public.app_users;
begin
  begin
    v_token := nullif(current_setting('request.headers', true)::json ->> 'x-session-token', '');
  exception when others then v_token := null; end;
  if v_token is null then return null; end if;
  select a.* into u from public.app_sessions s join public.app_users a on a.id = s.user_id
  where s.token = v_token and public.session_alive(s) and a.status = 'Ativo';
  if u.id is null or public.user_needs_2fa(u) then return null; end if;
  return u;
end $$;

-- Sessão para tarefas que valem mesmo antes de ativar o 2º fator (trocar senha, ativar 2FA, sair).
create or replace function public.session_user_row_basic(p_token text)
returns public.app_users language plpgsql security definer set search_path = public, extensions as $$
declare u public.app_users;
begin
  select a.* into u from public.app_sessions s join public.app_users a on a.id = s.user_id
  where s.token = p_token and public.session_alive(s) and a.status = 'Ativo';
  if u.id is null then raise exception 'Sessão inválida ou expirada' using errcode = '28000'; end if;
  return u;
end $$;

-- Funções de administração: exigem sessão completa (com 2º fator, se gestor/administrador).
create or replace function public.session_user_row(p_token text)
returns public.app_users language plpgsql security definer set search_path = public, extensions as $$
declare u public.app_users := public.session_user_row_basic(p_token);
begin
  if public.user_needs_2fa(u) then raise exception 'Ative a verificação em duas etapas para continuar.' using errcode = '28000'; end if;
  return u;
end $$;

create or replace function public.validate_session(p_token text)
returns setof public.app_user_public language plpgsql security definer set search_path = public, extensions as $$
declare u public.app_users;
begin
  select a.* into u from public.app_sessions s join public.app_users a on a.id = s.user_id
  where s.token = p_token and public.session_alive(s) and a.status = 'Ativo';
  if u.id is null then return; end if;
  update public.app_sessions set last_seen_at = now() where token = p_token;   -- sem renovar a validade
  return query select u.id, u.name, u.war_name, u.register, u.unit, u.role, u.email, u.phone, u.login, u.status,
    u.must_change_password, u.last_login_at, p_token;
end $$;

-- Sinal de uso (a tela chama a cada poucos minutos enquanto há atividade).
create or replace function public.session_ping(p_token text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.app_sessions s set last_seen_at = now() where s.token = p_token and public.session_alive(s);
  return found;
end $$;

create or replace function public.my_security(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.app_users := public.session_user_row_basic(p_token);
begin
  return jsonb_build_object('totp_enabled', u.totp_enabled, 'must_setup_2fa', public.user_needs_2fa(u));
end $$;

create or replace function public.my_sessions(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.app_users := public.session_user_row_basic(p_token);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('created_at', s.created_at, 'last_seen_at', s.last_seen_at,
      'user_agent', s.user_agent, 'ip', s.ip, 'current', s.token = p_token) order by s.created_at desc)
    from public.app_sessions s where s.user_id = u.id and public.session_alive(s)), '[]'::jsonb);
end $$;

create or replace function public.end_other_sessions(p_token text)
returns int language plpgsql security definer set search_path = public, extensions as $$
declare u public.app_users := public.session_user_row_basic(p_token); n int;
begin
  delete from public.app_sessions where user_id = u.id and token <> p_token;
  get diagnostics n = row_count;
  perform public.write_audit(u, 'Sessões encerradas', format('Encerrou %s sessão(ões) em outros aparelhos.', n));
  return n;
end $$;

create or replace function public.admin_end_sessions(p_token text, p_user_id uuid)
returns int language plpgsql security definer set search_path = public, extensions as $$
declare actor public.app_users := public.session_user_row(p_token); target public.app_users; n int;
begin
  if not public.is_admin(actor) then raise exception 'Somente o administrador pode encerrar sessões de outros usuários' using errcode = '42501'; end if;
  select * into target from public.app_users where id = p_user_id;
  delete from public.app_sessions where user_id = p_user_id and token <> p_token;
  get diagnostics n = row_count;
  perform public.write_audit(actor, 'Sessões encerradas', format('Encerrou %s sessão(ões) de %s.', n, coalesce(target.war_name, target.name)));
  return n;
end $$;

create or replace function public.logout_user(p_token text)
returns void language plpgsql security definer set search_path = public as $$
declare u public.app_users;
begin
  select a.* into u from public.app_sessions s join public.app_users a on a.id = s.user_id where s.token = p_token;
  delete from public.app_sessions where token = p_token;
  if u.id is not null then perform public.write_audit(u, 'Logout', 'Saiu do sistema.'); end if;
end $$;

-- ---------- A4: regra de senha no servidor ----------
create or replace function public.password_problem(p text)
returns text language plpgsql immutable set search_path = public as $$
declare low text := lower(coalesce(p, ''));
begin
  if length(coalesce(p, '')) < 10 then return 'A senha precisa ter pelo menos 10 caracteres.'; end if;
  if p !~ '[A-Za-zÀ-ÿ]' or p !~ '[0-9]' then return 'A senha precisa ter letras e números.'; end if;
  if low ~ '^(.)\1+$' or low ~ '(1234567|abcdefg|qwerty|senha|password|pmmg|policia|admin)' then
    return 'Senha fácil demais de adivinhar. Evite sequências e palavras comuns.';
  end if;
  return null;
end $$;

create or replace function public.change_own_password(p_token text, p_current text, p_new text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare u public.app_users := public.session_user_row_basic(p_token); prob text := public.password_problem(p_new);
begin
  if u.password_hash <> extensions.crypt(p_current, u.password_hash) then
    perform public.write_audit(u, 'Falha ao trocar senha', 'Senha atual incorreta.');
    raise exception 'Senha atual incorreta' using errcode = '28P01';
  end if;
  if prob is not null then raise exception '%', prob; end if;
  if p_new = p_current then raise exception 'A nova senha deve ser diferente da atual'; end if;
  update public.app_users set password_hash = extensions.crypt(p_new, extensions.gen_salt('bf')), must_change_password = false where id = u.id;
  delete from public.app_sessions where user_id = u.id and token <> p_token;
  perform public.write_audit(u, 'Senha alterada', 'Alterou a própria senha.');
end $$;

create or replace function public.admin_reset_password(p_token text, p_user_id uuid, p_new_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare actor public.app_users := public.session_user_row(p_token); target public.app_users; prob text := public.password_problem(p_new_password);
begin
  if not public.is_admin(actor) then raise exception 'Somente o administrador pode redefinir senhas' using errcode = '42501'; end if;
  if prob is not null then raise exception '%', prob; end if;
  select * into target from public.app_users where id = p_user_id;
  if target.id is null then raise exception 'Usuário não encontrado'; end if;
  update public.app_users set password_hash = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
    must_change_password = true, failed_attempts = 0, locked_until = null where id = p_user_id;
  delete from public.app_sessions where user_id = p_user_id;
  perform public.write_audit(actor, 'Senha redefinida', format('Redefiniu a senha de %s (troca obrigatória no próximo acesso).', coalesce(target.war_name, target.name)));
end $$;

create or replace function public.create_app_user(p_token text, p_name text, p_war_name text, p_register text, p_unit text, p_role text,
  p_email text, p_phone text, p_login text, p_password text, p_status text default 'Ativo')
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare actor public.app_users := public.session_user_row(p_token); v_id uuid; prob text := public.password_problem(p_password);
begin
  if not public.is_admin(actor) then raise exception 'Somente o administrador pode cadastrar usuários' using errcode = '42501'; end if;
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_login), '') = '' then raise exception 'Nome e login são obrigatórios'; end if;
  if prob is not null then raise exception '%', prob; end if;
  if p_role not in ('Administrador', 'Gestor', 'Analista', 'Colaborador') then raise exception 'Perfil inválido'; end if;
  if exists (select 1 from public.app_users where upper(login) = upper(trim(p_login))) then raise exception 'Já existe usuário com esse login'; end if;
  insert into public.app_users (name, war_name, register, unit, role, email, phone, login, status, password_hash, must_change_password)
  values (trim(p_name), coalesce(nullif(trim(p_war_name), ''), trim(p_name)), p_register, p_unit, p_role, p_email, p_phone,
          trim(p_login), coalesce(p_status, 'Ativo'), extensions.crypt(p_password, extensions.gen_salt('bf')), true)
  returning id into v_id;
  perform public.write_audit(actor, 'Usuário cadastrado', format('Cadastrou %s (login %s, perfil %s).', coalesce(nullif(trim(p_war_name), ''), p_name), p_login, p_role));
  return v_id;
end $$;

-- ---------- Segundo fator (TOTP, compatível com Google Authenticator / Microsoft Authenticator) ----------
create or replace function public.base32_encode(b bytea)
returns text language plpgsql immutable as $$
declare alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; bits text := ''; v_out text := ''; i int;
begin
  for i in 0..length(b) - 1 loop bits := bits || get_byte(b, i)::bit(8)::text; end loop;
  while length(bits) % 5 <> 0 loop bits := bits || '0'; end loop;
  for i in 0..length(bits) / 5 - 1 loop
    v_out := v_out || substr(alphabet, substring(bits from i * 5 + 1 for 5)::bit(5)::int + 1, 1);
  end loop;
  return v_out;
end $$;

create or replace function public.base32_decode(s text)
returns bytea language plpgsql immutable as $$
declare alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; bits text := ''; v_out bytea := ''::bytea; i int; v int;
begin
  s := upper(regexp_replace(coalesce(s, ''), '[^A-Za-z2-7]', '', 'g'));
  for i in 1..length(s) loop
    v := position(substr(s, i, 1) in alphabet) - 1;
    bits := bits || v::bit(5)::text;
  end loop;
  for i in 0..length(bits) / 8 - 1 loop
    v_out := v_out || decode(lpad(to_hex(substring(bits from i * 8 + 1 for 8)::bit(8)::int), 2, '0'), 'hex');
  end loop;
  return v_out;
end $$;

create or replace function public.totp_code(p_secret text, p_step bigint)
returns text language plpgsql immutable set search_path = public, extensions as $$
declare h bytea; o int; v bigint;
begin
  h := extensions.hmac(decode(lpad(to_hex(p_step), 16, '0'), 'hex'), public.base32_decode(p_secret), 'sha1');
  o := get_byte(h, 19) & 15;
  v := ((get_byte(h, o) & 127)::bigint << 24) | (get_byte(h, o + 1)::bigint << 16) | (get_byte(h, o + 2)::bigint << 8) | get_byte(h, o + 3)::bigint;
  return lpad((v % 1000000)::text, 6, '0');
end $$;

-- Devolve o passo de tempo aceito (janela de ±30 s) ou null.
create or replace function public.totp_match(p_secret text, p_code text)
returns bigint language plpgsql stable set search_path = public as $$
declare now_step bigint := floor(extract(epoch from now()) / 30); d int; c text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
begin
  if p_secret is null or length(c) <> 6 then return null; end if;
  foreach d in array array[0, -1, 1] loop
    if public.totp_code(p_secret, now_step + d) = c then return now_step + d; end if;
  end loop;
  return null;
end $$;

create or replace function public.totp_begin(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare u public.app_users := public.session_user_row_basic(p_token); sec text := public.base32_encode(extensions.gen_random_bytes(20));
begin
  update public.app_users set totp_pending = sec where id = u.id;
  return jsonb_build_object('secret', sec,
    'uri', format('otpauth://totp/SI:%s?secret=%s&issuer=SI&algorithm=SHA1&digits=6&period=30', replace(u.login, ' ', '%20'), sec));
end $$;

create or replace function public.totp_confirm(p_token text, p_code text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare u public.app_users := public.session_user_row_basic(p_token); st bigint;
begin
  st := public.totp_match(u.totp_pending, p_code);
  if st is null then raise exception 'Código incorreto. Confira o horário do celular e digite o código atual.'; end if;
  update public.app_users set totp_secret = totp_pending, totp_pending = null, totp_enabled = true, totp_last_step = st where id = u.id;
  perform public.write_audit(u, 'Verificação em duas etapas', 'Ativou a verificação em duas etapas.');
  return true;
end $$;

create or replace function public.admin_reset_totp(p_token text, p_user_id uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare actor public.app_users := public.session_user_row(p_token); target public.app_users;
begin
  if not public.is_admin(actor) then raise exception 'Somente o administrador pode redefinir a verificação em duas etapas' using errcode = '42501'; end if;
  if p_user_id = actor.id then raise exception 'Não é possível redefinir a sua própria verificação por aqui.'; end if;
  select * into target from public.app_users where id = p_user_id;
  update public.app_users set totp_secret = null, totp_pending = null, totp_enabled = false, totp_last_step = null where id = p_user_id;
  delete from public.app_sessions where user_id = p_user_id;
  perform public.write_audit(actor, 'Verificação em duas etapas', format('Redefiniu a verificação em duas etapas de %s.', coalesce(target.war_name, target.name)));
end $$;

-- ---------- A3: desafio anti-robô e novo login ----------
create or replace function public.login_challenge()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare c public.login_challenges;
begin
  delete from public.login_challenges where created_at < now() - interval '10 minutes';
  insert into public.login_challenges (salt, difficulty) values (encode(extensions.gen_random_bytes(16), 'hex'), 16) returning * into c;
  return jsonb_build_object('id', c.id, 'salt', c.salt, 'difficulty', c.difficulty);
end $$;

create or replace function public.login_v2(p_login text, p_password text, p_user_agent text default null,
  p_otp text default null, p_challenge uuid default null, p_nonce text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_ip text := public.request_ip();
  u public.app_users; c public.login_challenges; st bigint; v_token text;
  ip_fail int; pair_fail int; acct_fail int;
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
    if coalesce(p_otp, '') = '' then return jsonb_build_object('status', 'otp'); end if;
    st := public.totp_match(u.totp_secret, p_otp);
    if st is null or st <= coalesce(u.totp_last_step, 0) then
      insert into public.login_attempts (ip, login, ok) values (v_ip, u.login, false);
      perform public.write_audit(u, 'Falha de login', 'Código da verificação em duas etapas incorreto.');
      return jsonb_build_object('status', 'otp', 'message', 'Código incorreto ou já usado. Digite o código atual do aplicativo.');
    end if;
    update public.app_users set totp_last_step = st where id = u.id;
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.app_sessions (token, user_id, created_at, expires_at, last_seen_at, user_agent, ip)
  values (v_token, u.id, now(), now() + interval '12 hours', now(), p_user_agent, v_ip);
  delete from public.app_sessions where expires_at < now() or created_at < now() - interval '12 hours';
  delete from public.login_attempts where at < now() - interval '7 days';
  insert into public.login_attempts (ip, login, ok) values (v_ip, u.login, true);
  update public.app_users set last_login_at = now(), failed_attempts = 0, locked_until = null where id = u.id;
  perform public.write_audit(u, 'Login', format('Usuário %s acessou o sistema.', coalesce(u.war_name, u.name)));

  return jsonb_build_object('status', 'ok', 'must_setup_2fa', public.user_needs_2fa(u), 'user', jsonb_build_object(
    'id', u.id, 'name', u.name, 'war_name', u.war_name, 'register', u.register, 'unit', u.unit, 'role', u.role,
    'email', u.email, 'phone', u.phone, 'login', u.login, 'status', u.status,
    'must_change_password', u.must_change_password, 'last_login_at', now(), 'token', v_token));
end $$;

grant execute on function public.login_v2(text, text, text, text, uuid, text) to anon, authenticated;
grant execute on function public.login_challenge() to anon, authenticated;
grant execute on function public.session_ping(text) to anon, authenticated;
grant execute on function public.my_security(text) to anon, authenticated;
grant execute on function public.my_sessions(text) to anon, authenticated;
grant execute on function public.end_other_sessions(text) to anon, authenticated;
grant execute on function public.admin_end_sessions(text, uuid) to anon, authenticated;
grant execute on function public.totp_begin(text) to anon, authenticated;
grant execute on function public.totp_confirm(text, text) to anon, authenticated;
grant execute on function public.admin_reset_totp(text, uuid) to anon, authenticated;
-- Funções internas: sem chamada direta pela API.
revoke execute on function public.totp_code(text, bigint) from public, anon, authenticated;
revoke execute on function public.totp_match(text, text) from public, anon, authenticated;
revoke execute on function public.base32_decode(text) from public, anon, authenticated;
revoke execute on function public.base32_encode(bytea) from public, anon, authenticated;
revoke execute on function public.session_user_row_basic(text) from public, anon, authenticated;
revoke execute on function public.session_user_row(text) from public, anon, authenticated;

-- O login antigo deixa de existir para a API (não tinha 2º fator nem limite por rede).
revoke execute on function public.login_user(text, text, text) from public, anon, authenticated;

-- M6: links externos com poucos envios (era 300).
alter table public.intake_links alter column max_uses set default 20;
update public.intake_links set max_uses = least(max_uses, 20) where active and (expires_at is null or expires_at > now());
