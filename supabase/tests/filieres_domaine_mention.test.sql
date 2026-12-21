-- Tests du domaine et de la mention d'une filière (en-tête de la maquette des UE et EC).
-- Comptes d'essai : la gestion des filières (F), la gestion des UE (U), l'étudiante Awa SECK (W).
-- Tout se passe dans une transaction annulée à la fin.
\set ON_ERROR_STOP on
\set F '''00000000-0000-4000-8000-0000000000f1'''
\set U '''00000000-0000-4000-8000-0000000000f2'''
\set W '''00000000-0000-4000-8000-0000000000f3'''
begin;

insert into auth.users (id, email) values
  (:F, 'filieres.f@comptes.edumanage.invalid'), (:U, 'ues.u@comptes.edumanage.invalid'), (:W, 'awa.w@comptes.edumanage.invalid');
insert into public.roles (id, code, pages) values
  ('role-filieres', 'ROLE_FILIERES', array['acad-filieres']),
  ('role-ues', 'ROLE_UES', array['acad-ues']);
insert into public.annees_academiques (id, libelle, date_debut, date_fin, actuelle) values ('annee-2026', '2026-2027', '2026-11-02', '2027-07-30', true);
insert into public.filieres (id, code, nom, specialite) values ('fil-lpig', 'LPIG', 'Licence en informatique de gestion', 'Informatique de gestion');
insert into public.niveaux (id, nom, alias, filiere_id) values ('niv-l1', 'Licence 1', 'L1', 'fil-lpig');
insert into public.classes (id, nom, filiere_id, niveau_id, niveau, max, annee) values ('cl-l1', 'LPIG1', 'fil-lpig', 'niv-l1', 'L1', 40, '2026-2027');
insert into public.etudiants (id, matricule, prenom, nom, filiere_id, classe_id, niveau, statut, annee) values
  ('et-awa', '2026-LPIG-0001', 'Awa', 'SECK', 'fil-lpig', 'cl-l1', 'L1', 'inscrit', '2026-2027');
insert into public.comptes (id, type_compte, identifiant, nom_affiche, lien_id, role_id, doit_changer_mot_de_passe) values
  (:F, 'administration', 'FILIERES-1', 'Gestion des filières', null, 'role-filieres', false),
  (:U, 'administration', 'UES-1', 'Gestion des UE', null, 'role-ues', false),
  (:W, 'etudiant', '2026-LPIG-0001', 'Awa SECK', 'et-awa', null, false);

-- 1. Sans domaine ni mention, une filière reste valable (champs facultatifs).
select tests.verifier((select domaine is null and mention is null from public.filieres where id = 'fil-lpig'),
  'une filière sans domaine ni mention reste valable');

-- 2. La gestion des filières les renseigne.
select tests.connecter(:F);
select tests.verifier(tests.lignes('update public.filieres set domaine = ''Sciences économiques et de gestion'', mention = ''Gestion'' where id = ''fil-lpig''') = 1,
  'la gestion des filières renseigne le domaine et la mention');

-- 3. Tout compte connecté les lit (en-tête de la maquette, relevés).
select tests.connecter(:W);
select tests.verifier((select domaine = 'Sciences économiques et de gestion' and mention = 'Gestion' from public.filieres where id = 'fil-lpig'),
  'un compte connecté lit le domaine et la mention');

-- 4. Sans la page des filières, rien ne s'écrit.
select tests.verifier(tests.lignes('update public.filieres set mention = ''Autre'' where id = ''fil-lpig''') = 0,
  'un étudiant ne modifie pas la mention');
select tests.connecter(:U);
select tests.verifier(tests.lignes('update public.filieres set domaine = ''Autre'' where id = ''fil-lpig''') = 0,
  'la gestion des UE ne modifie pas le domaine');
select tests.deconnecter();
select tests.verifier((select domaine = 'Sciences économiques et de gestion' and mention = 'Gestion' from public.filieres where id = 'fil-lpig'),
  'le domaine et la mention sont restés intacts');

rollback;
