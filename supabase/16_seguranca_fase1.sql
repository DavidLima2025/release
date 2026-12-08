-- SI — 16: segurança, fase 1 (relatório de 08/12/2026: C2, C3, M2). Idempotente.
-- C2: espaço antigo "target-photos" deixa de ser público. As fotos continuam guardadas.
update storage.buckets set public = false where id = 'target-photos';
drop policy if exists public_insert_target_photos on storage.objects;
drop policy if exists public_read_target_photos on storage.objects;
drop policy if exists public_update_target_photos on storage.objects;

-- C3: tabelas antigas (não usadas pelo site) passam a exigir sessão válida.
do $$
declare t text;
begin
  foreach t in array array['targets', 'links', 'nuclei'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists allow_all_%s on public.%I', t, t);
      execute format('drop policy if exists session_%s_all on public.%I', t, t);
      execute format('create policy session_%s_all on public.%I for all to anon, authenticated using ((select public.request_session_valid())) with check ((select public.request_session_valid()))', t, t);
    end if;
  end loop;
end $$;

-- M2: caminho de busca fixo nas funções apontadas pelo verificador.
alter function public.is_admin(public.app_users) set search_path = public;
alter function public.set_investigation_code() set search_path = public;
