-- Tests de la suppression des fiches créées par erreur (public.fiches_supprimer).
-- Comptes d'essai : Ibrahima FALL, administrateur à accès complet (A) ; la scolarité (S, rôle qui
-- gère les étudiants, sans accès complet) ; les étudiants Awa SECK (W, importée par erreur, sans
-- historique), Ousmane DIALLO (O, dossier d'abandon), Fatou SOW (F, inscrite une année clôturée) ;
-- les enseignants Mamadou KANE (K, sans historique) et Aminata DIOP (D, une absence enregistrée).
-- Tout se passe dans une transaction annulée.
\set ON_ERROR_STOP on
\set A '''00000000-0000-4000-8000-0000000000f1'''
\set S '''00000000-0000-4000-8000-0000000000f2'''
\set W '''00000000-0000-4000-8000-0000000000f3'''
\set O '''00000000-0000-4000-8000-0000000000f4'''
\set F '''00000000-0000-4000-8000-0000000000f5'''
\set K '''00000000-0000-4000-8000-0000000000f6'''
\set D '''00000000-0000-4000-8000-0000000000f7'''
begin;

insert into auth.users (id, email) values
  (:A, 'adm.f1@comptes.edumanage.invalid'), (:S, 'scol.f2@comptes.edumanage.invalid'), (:W, 'awa.f3@comptes.edumanage.invalid'),
  (:O, 'ousmane.f4@comptes.edumanage.invalid'), (:F, 'fatou.f5@comptes.edumanage.invalid'), (:K, 'kane.f6@comptes.edumanage.invalid'),
  (:D, 'diop.f7@comptes.edumanage.invalid');
insert into public.roles (id, code, pages) values ('role-scol', 'ROLE_SCOL', array['etudiants-liste', 'etudiants-ajouter', 'prof-liste']);
insert into public.annees_academiques (id, libelle, actuelle) values ('an-2026', '2026-2027', true), ('an-2024', '2024-2025', false);
insert into public.filieres (id, code, nom) values ('fil-qhse', 'LQHSE', 'Licence QHSE');
insert into public.etudiants (id, matricule, prenom, nom, filiere_id, statut, annee) values
  ('et-awa', '2026-LQHSE-0001', 'Awa', 'SECK', 'fil-qhse', 'inscrit', '2026-2027'),
  ('et-ousmane', '2026-LQHSE-0002', 'Ousmane', 'DIALLO', 'fil-qhse', 'inscrit', '2026-2027'),
  ('et-fatou', '2026-LQHSE-0003', 'Fatou', 'SOW', 'fil-qhse', 'inscrit', '2026-2027');
insert into public.inscriptions (id, etudiant_id, annee, filiere_id, statut, type) values
  ('ins-awa', 'et-awa', '2026-2027', 'fil-qhse', 'inscrit', 'premiere'),
  ('ins-ousmane', 'et-ousmane', '2026-2027', 'fil-qhse', 'inscrit', 'premiere'),
  ('ins-fatou', 'et-fatou', '2024-2025', 'fil-qhse', 'inscrit', 'premiere');
update public.annees_academiques set cloturee = true where libelle = '2024-2025';
insert into public.etudiants_dossiers (id) values ('et-awa'), ('et-ousmane');
insert into public.contacts_etudiants (id, etudiant_id, role, nom_complet) values ('ct-awa', 'et-awa', 'pere', 'Moussa SECK');
insert into public.abandons (id, etudiant_id, date_abandon, motif) values ('ab-ousmane', 'et-ousmane', '2026-11-02', 'Départ');
insert into public.enseignants (id, prenom, nom, matricule, grade) values
  ('prof-kane', 'Mamadou', 'KANE', 'ENS-001', 'Vacataire'),
  ('prof-diop', 'Aminata', 'DIOP', 'ENS-002', 'Permanent');
insert into public.enseignants_dossiers (id) values ('prof-kane');
insert into public.absences_enseignants (teacher_id, annee, date, type) values ('prof-diop', '2026-2027', '2026-11-03', 'absence');
insert into public.comptes (id, type_compte, identifiant, nom_affiche, role_id, lien_id, actif, doit_changer_mot_de_passe) values
  (:A, 'administration', 'ADM', 'Ibrahima FALL', null, null, true, false),
  (:S, 'administration', 'SCOL-1', 'Scolarité', 'role-scol', null, true, false),
  (:W, 'etudiant', '2026-LQHSE-0001', 'Awa SECK', null, 'et-awa', true, true),
  (:O, 'etudiant', '2026-LQHSE-0002', 'Ousmane DIALLO', null, 'et-ousmane', true, true),
  (:F, 'etudiant', '2026-LQHSE-0003', 'Fatou SOW', null, 'et-fatou', true, true),
  (:K, 'enseignant', 'ENS-001', 'Mamadou KANE', null, 'prof-kane', true, true),
  (:D, 'enseignant', 'ENS-002', 'Aminata DIOP', null, 'prof-diop', true, true);
insert into public.codes_pin (compte, code_chiffre, expire_le) values (:W, 'x', now() + interval '1 day');
insert into public.demandes_reinitialisation (compte) values (:W);

-- ——— Jamais depuis le navigateur ———
select tests.connecter(:A);
select tests.echoue(format('select public.fiches_supprimer(%L, ''etudiant'', array[''et-awa''], ''Importation en double'')', :A),
  'permission denied', 'même l''administrateur ne l''appelle pas directement : seule la fonction serveur le peut');
select tests.anonyme();
select tests.echoue(format('select public.fiches_supprimer(%L, ''etudiant'', array[''et-awa''], ''Importation en double'')', :A),
  'permission denied', 'un visiteur non plus');

-- ——— Refus (comme la fonction serveur, au nom du compte connecté) ———
select tests.service();
select tests.echoue(format('select public.fiches_supprimer(%L, ''etudiant'', array[''et-awa''], ''Importation en double'')', :S),
  'accès complet', 'la scolarité, qui gère pourtant les étudiants, ne supprime pas de fiche');
select tests.echoue(format('select public.fiches_supprimer(%L, ''etudiant'', array[''et-awa''], ''Importation en double'')', :W),
  'accès complet', 'une étudiante non plus');
select tests.echoue(format('select public.fiches_supprimer(%L, ''classe'', array[''et-awa''], ''Importation en double'')', :A),
  'Type de fiche inconnu', 'seules les fiches étudiant et enseignant');
select tests.echoue(format('select public.fiches_supprimer(%L, ''etudiant'', array[''et-awa''], ''  '')', :A),
  'motif de la suppression', 'le motif est obligatoire');
select tests.echoue(format('select public.fiches_supprimer(%L, ''etudiant'', array[]::text[], ''Importation en double'')', :A),
  'de 1 à 500 fiches', 'une liste vide est refusée');
select tests.echoue(format('select public.fiches_supprimer(%L, ''etudiant'', array(select ''x'' || g from generate_series(1, 501) g), ''Importation en double'')', :A),
  'de 1 à 500 fiches', 'au-delà de 500 fiches, l''écran envoie en plusieurs fois');
select tests.verifier((select count(*) = 3 from public.etudiants where id in ('et-awa', 'et-ousmane', 'et-fatou')), 'un refus ne supprime rien');

-- ——— Suppression directe (API) : accès complet seulement ———
insert into public.enseignants (id, prenom, nom, matricule, grade) values ('prof-tmp', 'Essai', 'TEMPORAIRE', 'ENS-099', 'Vacataire');
select tests.connecter(:S);
select tests.verifier(tests.lignes('delete from public.inscriptions where id = ''ins-awa''') = 0, 'la scolarité ne supprime pas une inscription directement');
select tests.verifier(tests.lignes('delete from public.etudiants where id = ''et-awa''') = 0, 'ni une fiche étudiant');
select tests.verifier(tests.lignes('delete from public.enseignants where id = ''prof-tmp''') = 0, 'ni une fiche enseignant');
select tests.deconnecter();
select tests.verifier(exists (select 1 from public.inscriptions where id = 'ins-awa') and exists (select 1 from public.enseignants where id = 'prof-tmp'), 'tout est encore là');
select tests.connecter(:A);
select tests.verifier(tests.lignes('delete from public.enseignants where id = ''prof-tmp''') = 1, 'l''accès complet le peut');
select tests.deconnecter();

-- ——— Étudiants ———
create temporary table r_etu on commit drop as
  select public.fiches_supprimer(:A, 'etudiant', array['et-awa', 'et-ousmane', 'et-fatou', 'et-awa', '', null, 'et-inconnu'], '  Importation en double  ') as r;
select tests.deconnecter();
select tests.verifier((select jsonb_array_length(r) = 4 from r_etu), 'un résultat par fiche, doublons et vides ignorés');
select tests.verifier((select e ->> 'supprime' = 'true' and e ->> 'compte' = :W from r_etu, jsonb_array_elements(r) e where e ->> 'id' = 'et-awa'),
  'Awa, sans historique, est supprimée ; son compte est rendu pour que la fonction serveur retire son identité');
select tests.verifier(not exists (select 1 from public.etudiants where id = 'et-awa')
  and not exists (select 1 from public.inscriptions where etudiant_id = 'et-awa')
  and not exists (select 1 from public.etudiants_dossiers where id = 'et-awa')
  and not exists (select 1 from public.contacts_etudiants where etudiant_id = 'et-awa'),
  'sa fiche, son inscription, son dossier et ses contacts ont disparu');
select tests.verifier(not exists (select 1 from public.comptes where id = :W)
  and not exists (select 1 from public.codes_pin where compte = :W)
  and not exists (select 1 from public.demandes_reinitialisation where compte = :W),
  'son compte de connexion aussi, avec ses codes PIN et ses demandes');
select tests.verifier((select e ->> 'supprime' = 'false' and e ->> 'motif' = 'a déjà un dossier d''abandon' from r_etu, jsonb_array_elements(r) e where e ->> 'id' = 'et-ousmane'),
  'Ousmane, qui a un dossier d''abandon, est conservé, avec la raison');
select tests.verifier(exists (select 1 from public.etudiants where id = 'et-ousmane') and exists (select 1 from public.inscriptions where id = 'ins-ousmane')
  and exists (select 1 from public.comptes where id = :O) and exists (select 1 from public.etudiants_dossiers where id = 'et-ousmane'),
  'rien n''est retiré d''Ousmane : ni sa fiche, ni son inscription, ni son dossier, ni son compte');
select tests.verifier((select e ->> 'supprime' = 'false' and e ->> 'motif' like '%2024-2025 est clôturée%' from r_etu, jsonb_array_elements(r) e where e ->> 'id' = 'et-fatou'),
  'Fatou, inscrite une année clôturée, est conservée');
select tests.verifier(exists (select 1 from public.etudiants where id = 'et-fatou') and exists (select 1 from public.comptes where id = :F),
  'Fatou garde sa fiche et son compte');
select tests.verifier((select e ->> 'supprime' = 'false' and e ->> 'motif' = 'fiche introuvable' from r_etu, jsonb_array_elements(r) e where e ->> 'id' = 'et-inconnu'),
  'une fiche inconnue est signalée');
select tests.verifier((select count(*) = 1 from public.journal_audit
    where action = 'suppression_fiche' and acteur = :A and cible_type = 'etudiant' and cible_id = 'et-awa'
      and details = 'Awa SECK (2026-LQHSE-0001) — motif : Importation en double'),
  'au journal : qui a supprimé qui, et pourquoi');
select tests.verifier(not exists (select 1 from public.journal_audit where action = 'suppression_fiche' and cible_id in ('et-ousmane', 'et-fatou')),
  'rien au journal pour les fiches conservées');

-- ——— Enseignants ———
select tests.service();
create temporary table r_ens on commit drop as
  select public.fiches_supprimer(:A, 'enseignant', array['prof-kane', 'prof-diop'], 'Doublon de saisie') as r;
select tests.deconnecter();
select tests.verifier((select e ->> 'supprime' = 'true' and e ->> 'compte' = :K from r_ens, jsonb_array_elements(r) e where e ->> 'id' = 'prof-kane'),
  'Mamadou KANE, sans historique, est supprimé avec son compte');
select tests.verifier(not exists (select 1 from public.enseignants where id = 'prof-kane') and not exists (select 1 from public.enseignants_dossiers where id = 'prof-kane')
  and not exists (select 1 from public.comptes where id = :K), 'sa fiche, son dossier et son compte ont disparu');
select tests.verifier((select e ->> 'supprime' = 'false' and e ->> 'motif' = 'a déjà des absences' from r_ens, jsonb_array_elements(r) e where e ->> 'id' = 'prof-diop'),
  'Aminata DIOP, qui a une absence enregistrée, est conservée');
select tests.verifier(exists (select 1 from public.enseignants where id = 'prof-diop') and exists (select 1 from public.comptes where id = :D),
  'elle garde sa fiche et son compte');
select tests.verifier((select count(*) = 1 from public.journal_audit where action = 'suppression_fiche' and cible_type = 'enseignant' and cible_id = 'prof-kane'
    and details = 'Mamadou KANE (ENS-001) — motif : Doublon de saisie'), 'au journal');

-- Un compte étudiant n'est retiré que s'il est rattaché à CETTE fiche, du bon type.
select tests.service();
select tests.verifier((select (public.fiches_supprimer(:A, 'enseignant', array['et-ousmane'], 'Mauvais type') -> 0 ->> 'motif') = 'fiche introuvable'),
  'un id d''étudiant donné comme enseignant ne touche à rien');
select tests.deconnecter();
select tests.verifier(exists (select 1 from public.etudiants where id = 'et-ousmane') and exists (select 1 from public.comptes where id = :O),
  'Ousmane est intact');

-- Même identifiant de fiche pour un enseignant et une étudiante (cas théorique) : supprimer
-- l'enseignant ne retire jamais le compte de l'étudiante.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000f8', 'meme.f8@comptes.edumanage.invalid');
insert into public.etudiants (id, matricule, prenom, nom, filiere_id, statut, annee) values ('meme-id', '2026-LQHSE-0009', 'Mariama', 'BA', 'fil-qhse', 'inscrit', '2026-2027');
insert into public.inscriptions (id, etudiant_id, annee, filiere_id, statut, type) values ('ins-meme', 'meme-id', '2026-2027', 'fil-qhse', 'inscrit', 'premiere');
insert into public.abandons (id, etudiant_id, date_abandon, motif) values ('ab-meme', 'meme-id', '2026-11-02', 'Départ');
insert into public.comptes (id, type_compte, identifiant, nom_affiche, lien_id) values ('00000000-0000-4000-8000-0000000000f8', 'etudiant', '2026-LQHSE-0009', 'Mariama BA', 'meme-id');
insert into public.enseignants (id, prenom, nom, matricule, grade) values ('meme-id', 'Moussa', 'BA', 'ENS-009', 'Vacataire');
select tests.service();
create temporary table r_meme on commit drop as
  select public.fiches_supprimer(:A, 'enseignant', array['meme-id'], 'Doublon de saisie') as r;
select tests.deconnecter();
select tests.verifier((select (r -> 0 ->> 'supprime') = 'true' and (r -> 0 ->> 'compte') is null from r_meme), 'l''enseignant est supprimé ; il n''avait pas de compte');
select tests.verifier(exists (select 1 from public.comptes where id = '00000000-0000-4000-8000-0000000000f8') and exists (select 1 from public.etudiants where id = 'meme-id'),
  'l''étudiante qui porte le même identifiant garde sa fiche et son compte');

rollback;
