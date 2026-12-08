-- SI — 17b: fecha os espaços de arquivos para acesso direto (C1). Aplicar depois que o site
-- que usa a função "arquivos" estiver publicado. Sem regras, só a chave de serviço (dentro da
-- função) e os links assinados que ela emite conseguem ler, enviar ou apagar.
drop policy if exists "Permitir atualização intelligence files" on storage.objects;
drop policy if exists "Permitir exclusão intelligence files" on storage.objects;
drop policy if exists "Permitir leitura intelligence files" on storage.objects;
drop policy if exists "Permitir upload intelligence files" on storage.objects;
drop policy if exists intelligence_files_delete on storage.objects;
drop policy if exists intelligence_files_insert on storage.objects;
drop policy if exists intelligence_files_select on storage.objects;
drop policy if exists intelligence_files_update on storage.objects;
drop policy if exists investigation_files_delete on storage.objects;
drop policy if exists investigation_files_insert on storage.objects;
drop policy if exists investigation_files_select on storage.objects;
drop policy if exists allow_demand_files_delete on storage.objects;
drop policy if exists allow_demand_files_insert on storage.objects;
drop policy if exists allow_demand_files_read on storage.objects;
