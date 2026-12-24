-- ============================================================================
-- 24_data_conclusao.sql
-- Guarda o dia em que a demanda foi concluída. Quem grava é o banco, então vale
-- para o botão Concluir, checklist, workflow e edição. Reabriu, a data sai.
-- Demandas já concluídas antes disto ficam sem a data (o site usa o dia da demanda).
-- ============================================================================
alter table public.demands add column if not exists completed_on date;

create or replace function public.demands_set_completed_on()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status is distinct from 'Concluída' then
    new.completed_on := null;
  elsif old.status is distinct from 'Concluída' then
    new.completed_on := (now() at time zone 'America/Sao_Paulo')::date;
  else
    new.completed_on := old.completed_on;
  end if;
  return new;
end $$;

drop trigger if exists demands_completed_on on public.demands;
create trigger demands_completed_on before update on public.demands
  for each row execute function public.demands_set_completed_on();

notify pgrst, 'reload schema';
