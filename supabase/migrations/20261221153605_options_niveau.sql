-- Options (spécialités) d'un niveau : ex. en Licence 3 de Sciences de Gestion, « MO »
-- (Management des Organisations) et « RH » (Gestion des Ressources Humaines).
--
-- 1. Une option appartient à un niveau d'une filière ; son code est unique dans le niveau.
-- 2. Une classe d'un niveau à options est la classe d'une option (LSG3-MO, LSG3-RH) : chaque
--    option a sa classe, ses UE, son emploi du temps et ses notes.
-- 3. Une UE sans option vaut pour tout le niveau ; une UE d'option ne concerne que la classe de
--    cette option.
-- Les clés étrangères composées garantissent qu'une classe ne prend qu'une option de son niveau et
-- une UE qu'une option de sa filière. Lecture : tout compte connecté ; écriture des options : page
-- des niveaux (acad-niveaux). Les droits des classes et des UE ne changent pas.

-- Un niveau et sa filière, pour la clé composée des options.
alter table public.niveaux add constraint niveaux_id_filiere_unique unique (id, filiere_id);

create table public.options_niveau (
  id text primary key default gen_random_uuid()::text,
  filiere_id text not null,
  niveau_id text not null,
  code text not null check (length(trim(code)) > 0 and length(code) <= 12),
  intitule text not null check (length(trim(intitule)) > 0),
  constraint options_niveau_niveau_fkey foreign key (niveau_id, filiere_id)
    references public.niveaux (id, filiere_id) on delete restrict,
  constraint options_niveau_id_niveau_unique unique (id, niveau_id),
  constraint options_niveau_id_filiere_unique unique (id, filiere_id)
);
comment on table public.options_niveau is
  'Options (spécialités) d''un niveau d''une filière, ex. MO et RH en Licence 3 de Sciences de Gestion.';
create unique index options_niveau_code_unique on public.options_niveau (niveau_id, upper(trim(code)));
create index options_niveau_filiere_id_idx on public.options_niveau (filiere_id);

alter table public.classes add column option_id text,
  add constraint classes_option_fkey foreign key (option_id, niveau_id)
    references public.options_niveau (id, niveau_id) on delete restrict;
comment on column public.classes.option_id is
  'Option de la classe (niveau à options) ; vide pour un niveau sans option.';
create index classes_option_id_idx on public.classes (option_id);

alter table public.ues add column option_id text,
  add constraint ues_option_fkey foreign key (option_id, filiere_id)
    references public.options_niveau (id, filiere_id) on delete restrict;
comment on column public.ues.option_id is
  'Option de l''UE : vide, l''UE vaut pour tout son niveau ; renseignée, pour la seule classe de cette option.';
create index ues_option_id_idx on public.ues (option_id);

create trigger options_niveau_journal after insert or update or delete on public.options_niveau
  for each row execute function private.journaliser_modification();
-- Compteur de changements (les autres postes rechargent les options quand elles changent).
select private.suivre_table('options_niveau');

alter table public.options_niveau enable row level security;
grant select, insert, update, delete on public.options_niveau to authenticated, service_role;

create policy options_niveau_lecture on public.options_niveau for select to authenticated
  using ((select private.type_compte_courant()) is not null);
create policy options_niveau_creation on public.options_niveau for insert to authenticated
  with check ((select private.a_acces_une_page(array['acad-niveaux'])));
create policy options_niveau_modification on public.options_niveau for update to authenticated
  using ((select private.a_acces_une_page(array['acad-niveaux'])))
  with check ((select private.a_acces_une_page(array['acad-niveaux'])));
create policy options_niveau_suppression on public.options_niveau for delete to authenticated
  using ((select private.a_acces_une_page(array['acad-niveaux'])));

-- ——— Textes des attestations : champ {specialite} ————————————————————————————————————————————
-- La spécialité de l'année (l'option MO ou RH en L3 Sciences de Gestion) peut figurer dans les
-- textes des attestations.
create or replace function private.champs_attestation(p_type text)
returns text[]
language sql immutable set search_path = ''
as $$
  select array['soussigne', 'signataire', 'qualite', 'etablissement', 'NOM', 'nom', 'matricule', 'Ne', 'ne', 'inscrit',
    'date_naissance', 'lieu_naissance', 'nationalite', 'classe', 'niveau', 'filiere', 'specialite', 'annee']
    || case when p_type = 'reussite' then array['semestre', 'moyenne', 'decision'] else array[]::text[] end
$$;

revoke execute on function private.champs_attestation(text) from public, anon;
