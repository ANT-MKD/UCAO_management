-- Tests du repêchage d'UE : seuil propre à chaque UE (ues.seuil_repechage) et droit d'écriture des
-- repêchages ouvert à l'écran « Repêchage d'UE » (bul-repechage) comme à la Délibération.
-- Comptes d'essai : le jury par l'écran de repêchage (R), la délibération (D), la saisie des notes
-- (S), les étudiants Awa SECK (W) et Ousmane DIALLO (O).
-- Tout se passe dans une transaction annulée à la fin.
\set ON_ERROR_STOP on
\set R '''00000000-0000-4000-8000-0000000000e1'''
\set D '''00000000-0000-4000-8000-0000000000e2'''
\set S '''00000000-0000-4000-8000-0000000000e3'''
\set W '''00000000-0000-4000-8000-0000000000e4'''
\set O '''00000000-0000-4000-8000-0000000000e5'''
begin;

insert into auth.users (id, email) values
  (:R, 'repechage.r@comptes.edumanage.invalid'), (:D, 'deliberation.d@comptes.edumanage.invalid'),
  (:S, 'saisie.s@comptes.edumanage.invalid'), (:W, 'awa.w@comptes.edumanage.invalid'), (:O, 'ousmane.o@comptes.edumanage.invalid');
insert into public.roles (id, code, pages) values
  ('role-repechage', 'ROLE_REPECHAGE', array['bul-repechage']),
  ('role-deliberation', 'ROLE_DELIBERATION', array['bul-deliberation']),
  ('role-saisie', 'ROLE_SAISIE', array['scol-notes-saisie']);
insert into public.annees_academiques (id, libelle, date_debut, date_fin, actuelle) values ('annee-2026', '2026-2027', '2026-11-02', '2027-07-30', true);
insert into public.filieres (id, code, nom) values ('fil-lpig', 'LPIG', 'Licence Informatique de Gestion');
insert into public.niveaux (id, nom, alias, filiere_id) values ('niv-l1', 'Licence 1', 'L1', 'fil-lpig');
insert into public.classes (id, nom, filiere_id, niveau_id, niveau, max, annee) values ('cl-l1', 'LPIG1-26/27', 'fil-lpig', 'niv-l1', 'L1', 40, '2026-2027');
insert into public.ues (id, code, libelle, credits, filiere_id, niveau, semestre, seuil_repechage) values
  ('ue-algo', 'UE11', 'Algorithmique', 6, 'fil-lpig', 'L1', 'S1', 8.5),
  ('ue-gestion', 'UE12', 'Gestion', 6, 'fil-lpig', 'L1', 'S1', null);
insert into public.etudiants (id, matricule, prenom, nom, filiere_id, classe_id, niveau, statut, annee) values
  ('et-awa', '2026-LPIG-0001', 'Awa', 'SECK', 'fil-lpig', 'cl-l1', 'L1', 'inscrit', '2026-2027'),
  ('et-ousmane', '2026-LPIG-0002', 'Ousmane', 'DIALLO', 'fil-lpig', 'cl-l1', 'L1', 'inscrit', '2026-2027');
insert into public.comptes (id, type_compte, identifiant, nom_affiche, lien_id, role_id, doit_changer_mot_de_passe) values
  (:R, 'administration', 'REPECHAGE-1', 'Jury — repêchage', null, 'role-repechage', false),
  (:D, 'administration', 'DELIB-1', 'Délibération', null, 'role-deliberation', false),
  (:S, 'administration', 'SAISIE-1', 'Saisie des notes', null, 'role-saisie', false),
  (:W, 'etudiant', '2026-LPIG-0001', 'Awa SECK', 'et-awa', null, false),
  (:O, 'etudiant', '2026-LPIG-0002', 'Ousmane DIALLO', 'et-ousmane', null, false);

-- 1. Seuil de repêchage propre à l'UE.
select tests.verifier((select seuil_repechage = 8.5 from public.ues where id = 'ue-algo')
  and (select seuil_repechage is null from public.ues where id = 'ue-gestion'), 'une UE garde son seuil de repêchage, ou aucun');
select tests.echoue('update public.ues set seuil_repechage = -1 where id = ''ue-algo''', 'ues_seuil_repechage', 'un seuil négatif est refusé');

-- 2. Le jury, par l'écran de repêchage, enregistre et annule un repêchage.
select tests.connecter(:R);
insert into public.repechages_ue (id, etudiant_id, classe_id, ue_id, ue_libelle, semestre_alias, moyenne, absences, motif, decide_par) values
  ('rep-awa', 'et-awa', 'cl-l1', 'ue-algo', 'Algorithmique', 'S1', 9.1, 0, 'Étudiante assidue, aucune absence', 'Jury');
select tests.verifier((select count(*) = 1 from public.repechages_ue), 'l''écran de repêchage enregistre un repêchage');
select tests.verifier(tests.lignes('update public.repechages_ue set motif = ''Assiduité exemplaire'' where id = ''rep-awa''') = 1,
  'et peut en corriger le motif');
select tests.echoue('insert into public.repechages_ue (id, etudiant_id, classe_id, ue_id, motif) values (''rep-vide'', ''et-ousmane'', ''cl-l1'', ''ue-algo'', ''  '')',
  'repechages_ue_motif_check', 'un repêchage sans motif est refusé');
select tests.verifier(tests.lignes('delete from public.repechages_ue where id = ''rep-awa''') = 1, 'et l''annuler');

-- 3. La Délibération garde ce droit.
select tests.connecter(:D);
insert into public.repechages_ue (id, etudiant_id, classe_id, ue_id, motif) values ('rep-ousmane', 'et-ousmane', 'cl-l1', 'ue-algo', 'Décision du jury');
select tests.verifier((select count(*) = 1 from public.repechages_ue), 'la Délibération enregistre toujours un repêchage');

-- 4. Sans l'une de ces deux pages, rien ne s'écrit.
select tests.connecter(:S);
select tests.echoue('insert into public.repechages_ue (id, etudiant_id, classe_id, ue_id, motif) values (''rep-s'', ''et-awa'', ''cl-l1'', ''ue-algo'', ''Essai'')',
  'row-level security', 'la saisie des notes ne repêche pas');
select tests.verifier(tests.lignes('delete from public.repechages_ue where id = ''rep-ousmane''') = 0, 'ni n''annule un repêchage');

-- 5. Un étudiant ne repêche rien et ne lit que les siens.
select tests.connecter(:W);
select tests.echoue('insert into public.repechages_ue (id, etudiant_id, classe_id, ue_id, motif) values (''rep-w'', ''et-awa'', ''cl-l1'', ''ue-gestion'', ''Moi'')',
  'row-level security', 'Awa ne se repêche pas elle-même');
select tests.verifier(not exists (select 1 from public.repechages_ue), 'et ne lit pas le repêchage d''Ousmane');
select tests.connecter(:O);
select tests.verifier((select count(*) = 1 from public.repechages_ue), 'Ousmane lit le sien');

rollback;
