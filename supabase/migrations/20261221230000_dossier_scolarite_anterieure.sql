-- Scolarité antérieure du dossier étudiant : le baccalauréat d'un nouveau bachelier, ou
-- l'université, la filière, le niveau et les crédits d'un transfert. Saisie à l'inscription
-- (étape « Scolarité antérieure ») ou complétée ensuite par la scolarité (Compléter le dossier),
-- par exemple pour un étudiant importé d'une liste.
--
-- Rien ne change dans les droits : l'étudiant lit son propre dossier, et le contrôle du dossier
-- (private.controler_dossier_etudiant) ne le laisse modifier que son adresse, son téléphone, son
-- tuteur et sa photo — ces colonnes en sont donc exclues d'office.

alter table public.etudiants_dossiers
  add column serie_bac text,
  add column annee_bac smallint,
  add column dernier_etablissement text,
  add column universite_origine text,
  add column filiere_origine text,
  add column niveau_atteint text,
  add column credits_valides smallint,
  add constraint etudiants_dossiers_serie_bac check (serie_bac is null or length(trim(serie_bac)) between 1 and 40),
  add constraint etudiants_dossiers_annee_bac check (annee_bac is null or annee_bac between 1950 and 2100),
  add constraint etudiants_dossiers_dernier_etablissement
    check (dernier_etablissement is null or length(trim(dernier_etablissement)) between 1 and 200),
  add constraint etudiants_dossiers_universite_origine
    check (universite_origine is null or length(trim(universite_origine)) between 1 and 200),
  add constraint etudiants_dossiers_filiere_origine check (filiere_origine is null or length(trim(filiere_origine)) between 1 and 200),
  add constraint etudiants_dossiers_niveau_atteint check (niveau_atteint is null or length(trim(niveau_atteint)) between 1 and 100),
  add constraint etudiants_dossiers_credits_valides check (credits_valides is null or credits_valides between 0 and 600);

comment on column public.etudiants_dossiers.serie_bac is 'Série du baccalauréat (S1, S2, L, G…), pour un nouveau bachelier.';
comment on column public.etudiants_dossiers.annee_bac is 'Année d''obtention du baccalauréat.';
comment on column public.etudiants_dossiers.dernier_etablissement is 'Dernier établissement fréquenté (lycée ou université).';
comment on column public.etudiants_dossiers.universite_origine is 'Université d''origine d''un étudiant admis par transfert.';
comment on column public.etudiants_dossiers.filiere_origine is 'Filière suivie avant le transfert.';
comment on column public.etudiants_dossiers.niveau_atteint is 'Niveau atteint avant le transfert (ex. Licence 2).';
comment on column public.etudiants_dossiers.credits_valides is 'Crédits validés avant le transfert (ECTS).';
