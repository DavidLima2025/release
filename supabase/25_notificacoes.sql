-- ============================================================================
-- 25_notificacoes.sql
-- Avisos no site (sino) e fila de e-mail. Cada pessoa só lê os próprios avisos.
-- Na hora: demanda atribuída, demanda concluída, cadastro externo recebido.
-- Todo dia às 7h (Brasília): prazo de amanhã, de hoje, vencido e audiências.
-- O e-mail sai pela função "notificar" (Edge Function), a cada 10 minutos, e só
-- leva a quantidade de avisos: nada de título, nome ou número de REDS.
-- ============================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  kind text not null check (kind in ('atribuida','concluida','amanha','hoje','atrasada','audiencia','externo')),
  title text not null,
  body text not null default '',
  demand_id uuid references public.demands(id) on delete cascade,
  dedup_key text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  emailed_at timestamptz,
  email_tries integer not null default 0,
  unique (user_id, dedup_key)
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
create table if not exists public.notification_prefs (
  user_id uuid primary key references public.app_users(id) on delete cascade,
  email_on boolean not null default true
);
-- Situação do envio de e-mail (uma linha só), gravada pela função "notificar".
create table if not exists public.notification_mail_status (
  only_row boolean primary key default true check (only_row),
  last_ok_at timestamptz, last_error text, updated_at timestamptz not null default now()
);

alter table public.notifications enable row level security;
alter table public.notification_prefs enable row level security;
alter table public.notification_mail_status enable row level security;
revoke all on public.notifications, public.notification_prefs, public.notification_mail_status from anon, authenticated;
grant select on public.notifications to anon, authenticated;
drop policy if exists own_notifications_select on public.notifications;
create policy own_notifications_select on public.notifications for select to anon, authenticated
  using (user_id = (select (public.request_session_user()).id));

-- ---------- Criar aviso ----------
create or replace function public.notify_user(p_user uuid, p_kind text, p_title text, p_body text, p_demand uuid, p_key text)
returns void language plpgsql security definer set search_path = public as $$
declare u public.app_users; t jsonb;
begin
  select * into u from public.app_users where id = p_user and status = 'Ativo';
  if u.id is null then return; end if;
  -- Quem não tem a aba não recebe o aviso dela.
  t := coalesce(u.permissions, '{}'::jsonb) -> 'tabs';
  if jsonb_typeof(t) = 'array' and not t ? (case when p_kind = 'externo' then 'alvos' else 'tarefas' end) then return; end if;
  insert into public.notifications (user_id, kind, title, body, demand_id, dedup_key)
  values (p_user, p_kind, left(p_title, 200), left(coalesce(p_body, ''), 400), p_demand, p_key)
  on conflict (user_id, dedup_key) do nothing;
end $$;

-- ---------- Na hora ----------
create or replace function public.demands_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare me uuid; quem text;
begin
  begin
    me := (public.request_session_user()).id;
    select coalesce(war_name, name) into quem from public.app_users where id = me;
    if new.status is distinct from 'Concluída' and new.responsible_id is not null and new.responsible_id is distinct from me
       and (tg_op = 'INSERT' or new.responsible_id is distinct from old.responsible_id) then
      perform public.notify_user(new.responsible_id, 'atribuida', 'Nova demanda para você',
        new.title || coalesce(' · prazo ' || to_char(new.overdue_date, 'DD/MM/YYYY'), '') || coalesce(' · por ' || quem, ''), new.id,
        -- Demanda repetida em vários dias gera um aviso só.
        'atribuida:' || md5(new.title) || ':' || (now() at time zone 'America/Sao_Paulo')::date);
    end if;
    if tg_op = 'UPDATE' and new.status = 'Concluída' and old.status is distinct from 'Concluída'
       and new.manager_id is not null and new.manager_id is distinct from me then
      perform public.notify_user(new.manager_id, 'concluida', 'Demanda concluída', new.title || coalesce(' · por ' || quem, ''), new.id,
        'concluida:' || new.id || ':' || (now() at time zone 'America/Sao_Paulo')::date);
    end if;
  exception when others then
    raise warning 'aviso não criado: %', sqlerrm; -- um erro no aviso nunca impede salvar a demanda
  end;
  return null;
end $$;
drop trigger if exists demands_notify on public.demands;
create trigger demands_notify after insert or update on public.demands for each row execute function public.demands_notify();

create or replace function public.intake_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  begin
    for r in select id from public.app_users where status = 'Ativo' and role in ('Administrador', 'Gestor') loop
      perform public.notify_user(r.id, 'externo', 'Cadastro externo para conferir', coalesce('Chegou pelo link "' || new.link_label || '".', 'Chegou por um link externo.'), null, 'externo:' || new.id);
    end loop;
  exception when others then raise warning 'aviso não criado: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists intake_notify on public.intake_submissions;
create trigger intake_notify after insert on public.intake_submissions for each row execute function public.intake_notify();

-- ---------- Todo dia ----------
create or replace function public.notifications_daily()
returns integer language plpgsql security definer set search_path = public as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date; d record; dias integer; lembrar integer; hora text; dest uuid; n0 bigint; n1 bigint;
begin
  select count(*) into n0 from public.notifications;
  for d in select * from public.demands where status not in ('Concluída', 'Paralisada') and overdue_date is not null loop
    dias := d.overdue_date - hoje;
    dest := coalesce(d.responsible_id, d.manager_id);
    if d.type = 'Audiência' then
      lembrar := coalesce(substring(d.notes from 'lembrar=(\d{1,2})')::integer, 3);
      hora := substring(d.notes from '^\[AUDIENCIA\]\s+\d{4}-\d{2}-\d{2}\s+(\d{2}:\d{2})');
      if dias in (0, 1) or (dias = lembrar and dias > 1) then
        perform public.notify_user(dest, 'audiencia', case dias when 0 then 'Audiência hoje' when 1 then 'Audiência amanhã' else 'Audiência em ' || dias || ' dias' end || coalesce(' às ' || hora, ''),
          d.title, d.id, 'audiencia:' || d.id || ':' || d.overdue_date || ':' || dias);
      end if;
    elsif dias = 1 then perform public.notify_user(dest, 'amanha', 'Prazo vence amanhã', d.title, d.id, 'amanha:' || d.id || ':' || d.overdue_date);
    elsif dias = 0 then perform public.notify_user(dest, 'hoje', 'Prazo vence hoje', d.title, d.id, 'hoje:' || d.id || ':' || d.overdue_date);
    elsif dias < 0 then
      perform public.notify_user(dest, 'atrasada', 'Demanda atrasada', d.title || ' · prazo era ' || to_char(d.overdue_date, 'DD/MM/YYYY'), d.id, 'atrasada:' || d.id || ':' || d.overdue_date);
      if d.manager_id is distinct from dest then
        perform public.notify_user(d.manager_id, 'atrasada', 'Demanda atrasada', d.title || ' · prazo era ' || to_char(d.overdue_date, 'DD/MM/YYYY'), d.id, 'atrasada:' || d.id || ':' || d.overdue_date);
      end if;
    end if;
  end loop;
  select count(*) into n1 from public.notifications;
  delete from public.notifications where created_at < now() - interval '90 days';
  return (n1 - n0)::integer;
end $$;

-- ---------- Uso pelo site (sessão no cabeçalho) ----------
create or replace function public.notifications_read(p_ids uuid[])
returns void language sql security definer set search_path = public as $$
  update public.notifications set read_at = now()
  where user_id = (public.request_session_user()).id and read_at is null and (p_ids is null or id = any(p_ids));
$$;
create or replace function public.my_notification_prefs()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u public.app_users := public.request_session_user();
begin
  if u.id is null then return null; end if;
  return jsonb_build_object('email', nullif(trim(coalesce(u.email, '')), ''),
    'email_on', coalesce((select email_on from public.notification_prefs where user_id = u.id), true),
    'mail_ready', coalesce((select last_ok_at is not null and last_error is null from public.notification_mail_status), false),
    'mail_error', case when public.is_admin(u) then (select last_error from public.notification_mail_status) end);
end $$;
create or replace function public.set_notification_email(p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := (public.request_session_user()).id;
begin
  if me is null then raise exception 'Sessão inválida' using errcode = '42501'; end if;
  insert into public.notification_prefs (user_id, email_on) values (me, p_on) on conflict (user_id) do update set email_on = excluded.email_on;
end $$;

-- ---------- Uso pela função "notificar" (service_role) ----------
create or replace function public.notifications_mail_batch()
returns table (user_id uuid, email text, name text, ids uuid[], counts jsonb) language sql stable security definer set search_path = public as $$
  select u.id, trim(u.email), coalesce(u.war_name, u.name), array_agg(n.id), (select jsonb_object_agg(k, c) from (select n2.kind k, count(*) c from public.notifications n2 where n2.id = any(array_agg(n.id)) group by n2.kind) x)
  from public.notifications n join public.app_users u on u.id = n.user_id left join public.notification_prefs p on p.user_id = u.id
  where n.emailed_at is null and n.read_at is null and n.email_tries < 5 and n.created_at > now() - interval '24 hours'
    and u.status = 'Ativo' and u.email like '%_@_%' and coalesce(p.email_on, true)
  group by u.id, u.email, u.war_name, u.name;
$$;
create or replace function public.notifications_mail_done(p_ids uuid[], p_error text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_error is null then update public.notifications set emailed_at = now() where id = any(p_ids);
  else update public.notifications set email_tries = email_tries + 1 where id = any(p_ids); end if;
  insert into public.notification_mail_status (only_row, last_ok_at, last_error) values (true, case when p_error is null then now() end, left(p_error, 300))
  on conflict (only_row) do update set last_ok_at = coalesce(excluded.last_ok_at, notification_mail_status.last_ok_at), last_error = excluded.last_error, updated_at = now();
end $$;

-- Segredo entre o agendador e a função: gerado aqui, guardado no cofre, nunca exibido.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'notificar_segredo') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'notificar_segredo');
  end if;
end $$;
create or replace function public.notificar_segredo_ok(p text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'notificar_segredo' and decrypted_secret = p and length(p) = 64);
$$;
create or replace function public.notifications_dispatch()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.notifications_mail_batch()) then return; end if;
  perform net.http_post(url := 'https://qbfnipyspntxnkvtddzm.supabase.co/functions/v1/notificar',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notificar-segredo', (select decrypted_secret from vault.decrypted_secrets where name = 'notificar_segredo')),
    body := '{"action":"fila"}'::jsonb, timeout_milliseconds := 30000);
end $$;

revoke all on function public.notify_user(uuid, text, text, text, uuid, text), public.demands_notify(), public.intake_notify(), public.notifications_daily(), public.notifications_dispatch(),
  public.notifications_mail_batch(), public.notifications_mail_done(uuid[], text), public.notificar_segredo_ok(text) from public, anon, authenticated;
grant execute on function public.notifications_mail_batch(), public.notifications_mail_done(uuid[], text), public.notificar_segredo_ok(text) to service_role;
revoke all on function public.notifications_read(uuid[]), public.my_notification_prefs(), public.set_notification_email(boolean) from public;
grant execute on function public.notifications_read(uuid[]), public.my_notification_prefs(), public.set_notification_email(boolean) to anon, authenticated;

select cron.schedule('avisos-diarios', '0 10 * * *', 'select public.notifications_daily()');       -- 7h em Brasília
select cron.schedule('avisos-email', '*/10 * * * *', 'select public.notifications_dispatch()');
notify pgrst, 'reload schema';
