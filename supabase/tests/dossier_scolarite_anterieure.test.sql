-- Tests de la scolarité antérieure du dossier étudiant (baccalauréat ou transfert).
-- Comptes d'essai : la scolarité (S : liste des étudiants), les bulletins (B : aucune page
-- Étudiants), les étudiantes Awa SECK (W) et Fatou SOW (Z).
-- Tout se passe dans une transaction annulée à la fin.
\set ON_ERROR_STOP on
\set S '''00000000-0000-4000-8000-0000000000d1'''
\set B '''00000000-0000-4000-8000-0000000000d2'''
\set W '''00000000-0000-4000-8000-0000000000d3'''
\set Z '''00000000-0000-4000-8000-0000000000d4'''
begin;

insert into auth.users (id, email) values
  (:S, 'scol.s@comptes.edumanage.invalid'), (:B, 'bul.b@comptes.edumanage.invalid'),
  (:W, 'awa.w@comptes.edumanage.invalid'), (:Z, 'fatou.z@comptes.edumanage.invalid');
insert into public.roles (id, code, pages) values
  ('role-scolarite', 'ROLE_SCOLARITE', array['etudiants-liste']),
  ('role-bulletins', 'ROLE_BULLETINS', array['bul-param']);
insert into public.annees_academiques (id, libelle, date_debut, date_fin, actuelle) values ('annee-2026', '2026-2027', '2026-11-02', '2027-07-30', true);
insert into public.filieres (id, code, nom) values ('fil-lpig', 'LPIG', 'Licence en informatique de gestion');
insert into public.niveaux (id, nom, alias, filiere_id) values ('niv-l1', 'Licence 1', 'L1', 'fil-lpig');
insert into public.classes (id, nom, filiere_id, niveau_id, niveau, max, annee) values ('cl-l1', 'LPIG1-26/27', 'fil-lpig', 'niv-l1', 'L1', 40, '2026-2027');
insert into public.etudiants (id, matricule, prenom, nom, filiere_id, classe_id, niveau, statut, annee) values
  ('et-awa', '2026-LPIG-0001', 'Awa', 'SECK', 'fil-lpig', 'cl-l1', 'L1', 'inscrit', '2026-2027'),
  ('et-fatou', '2026-LPIG-0002', 'Fatou', 'SOW', 'fil-lpig', 'cl-l1', 'L1', 'inscrit', '2026-2027');
-- Dossiers comme après une importation de liste : aucune scolarité antérieure.
insert into public.etudiants_dossiers (id, email, telephone) values ('et-awa', '', ''), ('et-fatou', '', '');
insert into public.comptes (id, type_compte, identifiant, nom_affiche, lien_id, role_id, doit_changer_mot_de_passe) values
  (:S, 'administration', 'SCOL-1', 'Scolarité', null, 'role-scolarite', false),
  (:B, 'administration', 'BUL-1', 'Bulletins', null, 'role-bulletins', false),
  (:W, 'etudiant', '2026-LPIG-0001', 'Awa SECK', 'et-awa', null, false),
  (:Z, 'etudiant', '2026-LPIG-0002', 'Fatou SOW', 'et-fatou', null, false);

-- 1. Un dossier importé reste valable sans scolarité antérieure.
select tests.verifier((select serie_bac is null and annee_bac is null and dernier_etablissement is null and universite_origine is null
  and filiere_origine is null and niveau_atteint is null and credits_valides is null from public.etudiants_dossiers where id = 'et-awa'),
  'un dossier importé reste valable sans scolarité antérieure');

-- 2. La scolarité complète le baccalauréat d'Awa et le transfert de Fatou.
select tests.connecter(:S);
select tests.verifier(tests.lignes('update public.etudiants_dossiers set type_admission = ''nouveau'', serie_bac = ''S2'', annee_bac = 2025, dernier_etablissement = ''Lycée de Thiès'' where id = ''et-awa''') = 1,
  'la scolarité complète le baccalauréat d''Awa');
select tests.verifier(tests.lignes('update public.etudiants_dossiers set type_admission = ''transfert'', universite_origine = ''Université de Thiès'', filiere_origine = ''Licence Informatique'', niveau_atteint = ''Licence 1'', credits_valides = 60, dernier_etablissement = ''Université de Thiès'' where id = ''et-fatou''') = 1,
  'la scolarité complète le transfert de Fatou');
select tests.verifier((select serie_bac = 'S2' and annee_bac = 2025 and dernier_etablissement = 'Lycée de Thiès' from public.etudiants_dossiers where id = 'et-awa')
  and (select universite_origine = 'Université de Thiès' and credits_valides = 60 from public.etudiants_dossiers where id = 'et-fatou'),
  'le baccalauréat d''Awa et le transfert de Fatou sont enregistrés');

-- 3. Valeurs hors bornes refusées.
select tests.echoue('update public.etudiants_dossiers set annee_bac = 1900 where id = ''et-awa''', 'etudiants_dossiers_annee_bac',
  'une année du bac hors de 1950-2100 est refusée');
select tests.echoue('update public.etudiants_dossiers set credits_valides = -5 where id = ''et-fatou''', 'etudiants_dossiers_credits_valides',
  'des crédits négatifs sont refusés');
select tests.echoue('update public.etudiants_dossiers set serie_bac = ''  '' where id = ''et-awa''', 'etudiants_dossiers_serie_bac',
  'une série du bac vide est refusée (absente : null)');
select tests.echoue('update public.etudiants_dossiers set universite_origine = repeat(''x'', 201) where id = ''et-fatou''', 'etudiants_dossiers_universite_origine',
  'une université d''origine de plus de 200 caractères est refusée');

-- 4. L'étudiante lit sa scolarité antérieure, sans la modifier.
select tests.connecter(:W);
select tests.verifier((select array_agg(serie_bac) = array['S2'] from public.etudiants_dossiers), 'Awa lit sa propre scolarité antérieure, et seulement la sienne');
select tests.echoue('update public.etudiants_dossiers set serie_bac = ''S1'' where id = ''et-awa''', 'que votre adresse',
  'Awa ne modifie pas sa série du bac');
select tests.echoue('update public.etudiants_dossiers set credits_valides = 120, telephone = ''770000001'' where id = ''et-awa''', 'que votre adresse',
  'Awa ne glisse pas une scolarité antérieure dans une mise à jour de son téléphone');

-- 5. Sans page Étudiants, pas de modification (la lecture des dossiers par l'administration ne
-- change pas).
select tests.connecter(:B);
select tests.verifier(tests.lignes('update public.etudiants_dossiers set serie_bac = ''L'' where id = ''et-awa''') = 0,
  'sans page Étudiants, la scolarité antérieure ne se modifie pas');
select tests.deconnecter();
select tests.verifier((select serie_bac = 'S2' and annee_bac = 2025 from public.etudiants_dossiers where id = 'et-awa'),
  'la scolarité antérieure d''Awa est restée intacte');

rollback;
