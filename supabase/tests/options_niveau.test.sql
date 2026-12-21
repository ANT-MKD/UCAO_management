-- Tests des options d'un niveau (ex. MO et RH en Licence 3 de Sciences de Gestion), de l'option
-- d'une classe et de l'option d'une UE. Comptes d'essai : la gestion des niveaux (N), la gestion
-- des classes et des UE (C), l'étudiante Awa SECK (W). Transaction annulée à la fin.
\set ON_ERROR_STOP on
\set N '''00000000-0000-4000-8000-0000000000e1'''
\set C '''00000000-0000-4000-8000-0000000000e2'''
\set W '''00000000-0000-4000-8000-0000000000e3'''
begin;

insert into auth.users (id, email) values
  (:N, 'niveaux.n@comptes.edumanage.invalid'), (:C, 'classes.c@comptes.edumanage.invalid'), (:W, 'awa.w@comptes.edumanage.invalid');
insert into public.roles (id, code, pages) values
  ('role-niveaux', 'ROLE_NIVEAUX', array['acad-niveaux']),
  ('role-classes-ues', 'ROLE_CLASSES_UES', array['acad-classes', 'acad-ues']);
insert into public.annees_academiques (id, libelle, date_debut, date_fin, actuelle) values ('annee-2026', '2026-2027', '2026-11-02', '2027-07-30', true);
insert into public.filieres (id, code, nom) values
  ('fil-lsg', 'LSG', 'Licence en sciences de gestion'), ('fil-lpig', 'LPIG', 'Licence en informatique de gestion');
insert into public.niveaux (id, nom, alias, filiere_id) values
  ('niv-lsg-l2', 'Licence 2', 'L2', 'fil-lsg'), ('niv-lsg-l3', 'Licence 3', 'L3', 'fil-lsg'), ('niv-lpig-l3', 'Licence 3', 'L3', 'fil-lpig');
insert into public.classes (id, nom, filiere_id, niveau_id, niveau, max, annee) values ('cl-lsg2', 'LSG2-26/27', 'fil-lsg', 'niv-lsg-l2', 'L2', 40, '2026-2027');
insert into public.etudiants (id, matricule, prenom, nom, filiere_id, classe_id, niveau, statut, annee) values
  ('et-awa', '2026-LSG-0001', 'Awa', 'SECK', 'fil-lsg', 'cl-lsg2', 'L2', 'inscrit', '2026-2027');
insert into public.comptes (id, type_compte, identifiant, nom_affiche, lien_id, role_id, doit_changer_mot_de_passe) values
  (:N, 'administration', 'NIVEAUX-1', 'Gestion des niveaux', null, 'role-niveaux', false),
  (:C, 'administration', 'CLASSES-1', 'Gestion des classes et des UE', null, 'role-classes-ues', false),
  (:W, 'etudiant', '2026-LSG-0001', 'Awa SECK', 'et-awa', null, false);

-- 1. La gestion des niveaux déclare les options du L3.
select tests.connecter(:N);
select tests.verifier(tests.lignes($$insert into public.options_niveau (id, filiere_id, niveau_id, code, intitule) values
  ('opt-mo', 'fil-lsg', 'niv-lsg-l3', 'MO', 'Management des Organisations'),
  ('opt-rh', 'fil-lsg', 'niv-lsg-l3', 'RH', 'Gestion des Ressources Humaines')$$) = 2,
  'la gestion des niveaux déclare les options MO et RH du L3');
select tests.echoue($$insert into public.options_niveau (filiere_id, niveau_id, code, intitule) values ('fil-lsg', 'niv-lsg-l3', 'mo ', 'Doublon')$$,
  'options_niveau_code_unique', 'un même code d''option deux fois dans le niveau est refusé');
select tests.echoue($$insert into public.options_niveau (filiere_id, niveau_id, code, intitule) values ('fil-lpig', 'niv-lsg-l3', 'X', 'Mauvaise filière')$$,
  'options_niveau_niveau_fkey', 'une option dont le niveau n''est pas de sa filière est refusée');

-- 2. Les autres comptes lisent les options sans pouvoir les changer.
select tests.connecter(:W);
select tests.verifier((select count(*) = 2 from public.options_niveau), 'un compte connecté lit les options');
select tests.verifier(tests.lignes($$update public.options_niveau set intitule = 'Autre' where id = 'opt-mo'$$) = 0,
  'un étudiant ne modifie pas une option');
select tests.connecter(:C);
select tests.echoue($$insert into public.options_niveau (filiere_id, niveau_id, code, intitule) values ('fil-lsg', 'niv-lsg-l3', 'FIN', 'Finance')$$,
  'row-level security', 'la gestion des classes ne crée pas d''option');

-- 3. Une classe par option ; une option d'un autre niveau est refusée.
select tests.verifier(tests.lignes($$insert into public.classes (id, nom, filiere_id, niveau_id, niveau, max, annee, option_id) values
  ('cl-mo', 'LSG3-MO-26/27', 'fil-lsg', 'niv-lsg-l3', 'L3', 40, '2026-2027', 'opt-mo'),
  ('cl-rh', 'LSG3-RH-26/27', 'fil-lsg', 'niv-lsg-l3', 'L3', 40, '2026-2027', 'opt-rh')$$) = 2,
  'la gestion des classes crée une classe par option');
select tests.echoue($$update public.classes set option_id = 'opt-mo' where id = 'cl-lsg2'$$,
  'classes_option_fkey', 'une classe de L2 ne prend pas une option du L3');

-- 4. UE d'option et UE de tout le niveau ; une option d'une autre filière est refusée.
select tests.verifier(tests.lignes($$insert into public.ues (id, code, libelle, credits, filiere, filiere_id, niveau, semestre, option_id) values
  ('ue-mo', 'GESMO1501', 'Connaissances spécifiques 1', 6, 'LSG', 'fil-lsg', 'L3', 'S5', 'opt-mo'),
  ('ue-commune', 'GES1500', 'Tronc commun', 6, 'LSG', 'fil-lsg', 'L3', 'S5', null)$$) = 2,
  'une UE d''option et une UE de tout le niveau s''enregistrent');
select tests.echoue($$insert into public.ues (code, libelle, credits, filiere, filiere_id, niveau, semestre, option_id) values
  ('INF1501', 'Mauvaise option', 6, 'LPIG', 'fil-lpig', 'L3', 'S5', 'opt-rh')$$,
  'ues_option_fkey', 'une UE ne prend pas l''option d''une autre filière');

-- 5. Une option qui a des classes ou des UE ne se supprime pas.
select tests.connecter(:N);
select tests.echoue($$delete from public.options_niveau where id = 'opt-mo'$$,
  'classes_option_fkey', 'une option qui a une classe ne se supprime pas');
select tests.verifier(tests.lignes($$update public.options_niveau set intitule = 'Gestion des ressources humaines' where id = 'opt-rh'$$) = 1,
  'la gestion des niveaux corrige l''intitulé d''une option');
select tests.deconnecter();
select tests.verifier((select count(*) = 2 from public.options_niveau where niveau_id = 'niv-lsg-l3'), 'les deux options sont intactes');

-- Textes des attestations : le champ {specialite} est accepté, un champ inconnu reste refusé.
select tests.verifier(private.modele_attestation_valide('inscription', 'Attestation',
  '[{"texte": "{NOM}, matricule {matricule}, spécialité {specialite}", "centre": false}]'::jsonb),
  'un texte d''attestation peut citer la spécialité');
select tests.verifier(not private.modele_attestation_valide('inscription', 'Attestation',
  '[{"texte": "{NOM}, matricule {matricule}, option {option}", "centre": false}]'::jsonb),
  'un champ inconnu reste refusé');

rollback;
