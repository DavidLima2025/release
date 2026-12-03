-- SI 6ª CIA — 15: busca facial na base de alvos (buffalo_l / ArcFace). Idempotente.
-- face_index guarda a "impressão" (512 números) do rosto principal de cada foto dos alvos.
-- A impressão é calculada no navegador (o modelo roda no aparelho); aqui só fica o vetor.
-- Impressão facial é dado biométrico (LGPD, dado sensível): mesmas regras de acesso dos alvos.
-- Apagar a foto ou o alvo apaga a impressão junto.
create extension if not exists vector with schema extensions;

create table if not exists public.face_index (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references public.author_photos(id) on delete cascade,
  author_id uuid not null references public.crime_authors(id) on delete cascade,
  model text not null default 'buffalo_l',
  embedding extensions.vector(512),          -- vazio quando a foto não tem rosto legível
  no_face boolean not null default false,
  box jsonb,                                  -- posição do rosto na foto (já girada)
  rotation int not null default 0,
  warnings text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint face_index_emb_ck check (no_face or embedding is not null)
);
create unique index if not exists face_index_photo_model_uq on public.face_index (photo_id, model);
create index if not exists face_index_author_idx on public.face_index (author_id);

alter table public.face_index enable row level security;
drop policy if exists session_face_index_all on public.face_index;
create policy session_face_index_all on public.face_index for all
  using ((select public.request_session_valid())) with check ((select public.request_session_valid()));

-- Os k alvos mais parecidos com a impressão q (melhor foto de cada alvo). Busca exata (a base é pequena).
create or replace function public.face_search(q text, k int default 10, p_model text default 'buffalo_l')
returns table (author_id uuid, photo_id uuid, similarity double precision)
language sql stable security invoker
set search_path = public, extensions
as $$
  with qv as (select q::extensions.vector(512) as v),
  best as (
    select distinct on (f.author_id) f.author_id, f.photo_id, 1 - (f.embedding <=> (select v from qv)) as similarity
    from public.face_index f
    where f.model = p_model and not f.no_face and f.embedding is not null and (select public.request_session_valid())
    order by f.author_id, f.embedding <=> (select v from qv)
  )
  select author_id, photo_id, similarity from best order by similarity desc limit greatest(1, least(k, 50));
$$;
revoke all on function public.face_search(text, int, text) from public;
grant execute on function public.face_search(text, int, text) to anon, authenticated;
