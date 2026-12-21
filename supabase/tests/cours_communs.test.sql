-- Tests des cours communs : EC communs entre les options MO et RH du L3, séance commune à
-- plusieurs classes (même créneau, même salle, même professeur), professeur payé une fois.
-- Comptes d'essai : la gestion des EC (A), la planification (E), le cahier de textes (C), le
-- traitement des pointages (P), les décomptes (D), le professeur Mamadou KANE (K), les étudiants
-- Awa SECK (W, classe MO) et Ousmane DIALLO (O, classe RH).
-- Les règles des séances sont vérifiées en fin d'enregistrement ; ici, tout de suite (sauf quand
-- le test le dit). Tout se passe dans une transaction annulée à la fin.
\set ON_ERROR_STOP on
\set A '''00000000-0000-4000-8000-0000000000f1'''
\set E '''00000000-0000-4000-8000-0000000000f2'''
\set C '''00000000-0000-4000-8000-0000000000f3'''
\set P '''00000000-0000-4000-8000-0000000000f4'''
\set D '''00000000-0000-4000-8000-0000000000f5'''
\set K '''00000000-0000-4000-8000-00000000000c'''
\set W '''00000000-0000-4000-8000-0000000000f6'''
\set O '''00000000-0000-4000-8000-0000000000f7'''
begin;
set constraints all immediate;

insert into auth.users (id, email) values
  (:A, 'ecs.a@comptes.edumanage.invalid'), (:E, 'edt.e@comptes.edumanage.invalid'), (:C, 'cahiers.c@comptes.edumanage.invalid'),
  (:P, 'pointage.p@comptes.edumanage.invalid'), (:D, 'decomptes.d@comptes.edumanage.invalid'), (:K, 'kane.k@comptes.edumanage.invalid'),
  (:W, 'awa.w@comptes.edumanage.invalid'), (:O, 'ousmane.o@comptes.edumanage.invalid');
insert into public.roles (id, code, pages) values
  ('role-ecs', 'ROLE_ECS', array['acad-ecs']),
  ('role-planification', 'ROLE_PLANIFICATION', array['edt-grille']),
  ('role-cahiers', 'ROLE_CAHIERS', array['scol-ass-cahier']),
  ('role-pointage', 'ROLE_POINTAGE', array['prof-pointage-traitement']),
  ('role-decomptes', 'ROLE_DECOMPTES', array['fin-decompte-taux']);
insert into public.etablissement (id, nom) values (1, 'Université Catholique de l''Afrique de l''Ouest');
insert into public.annees_academiques (id, libelle, date_debut, date_fin, actuelle) values ('annee-2026', '2026-2027', '2026-09-01', '2027-08-31', true);
insert into public.filieres (id, code, nom) values ('fil-lsg', 'LSG', 'Licence en sciences de gestion');
insert into public.niveaux (id, nom, alias, filiere_id) values ('niv-l3', 'Licence 3', 'L3', 'fil-lsg');
insert into public.options_niveau (id, filiere_id, niveau_id, code, intitule) values
  ('opt-mo', 'fil-lsg', 'niv-l3', 'MO', 'Management des Organisations'),
  ('opt-rh', 'fil-lsg', 'niv-l3', 'RH', 'Gestion des Ressources Humaines');
insert into public.classes (id, nom, filiere_id, niveau_id, niveau, max, annee, option_id) values
  ('cl-mo', 'LSG3-MO-26/27', 'fil-lsg', 'niv-l3', 'L3', 40, '2026-2027', 'opt-mo'),
  ('cl-mo-b', 'LSG3-MO-B-26/27', 'fil-lsg', 'niv-l3', 'L3', 40, '2026-2027', 'opt-mo'),
  ('cl-rh', 'LSG3-RH-26/27', 'fil-lsg', 'niv-l3', 'L3', 40, '2026-2027', 'opt-rh');
insert into public.ues (id, code, libelle, credits, filiere, filiere_id, niveau, semestre, option_id) values
  ('ue-mo', 'GESMO1501', 'Connaissances spécifiques MO', 6, 'LSG', 'fil-lsg', 'L3', 'S5', 'opt-mo'),
  ('ue-rh', 'GESRH1501', 'Connaissances spécifiques RH', 6, 'LSG', 'fil-lsg', 'L3', 'S5', 'opt-rh');
insert into public.ecs (id, code, libelle, ue_id, credits, vht) values
  ('ec-ang-mo', '3GESMO1503', 'Anglais des Affaires 3', 'ue-mo', 2, 30),
  ('ec-ang-rh', '3GESRH1503', 'Anglais des Affaires 3', 'ue-rh', 2, 20),
  ('ec-paie-rh', '3GESRH1505', 'Gestion de la paie', 'ue-rh', 3, 30);
insert into public.salles (id, nom) values ('salle-amphi', 'Amphi A'), ('salle-b', 'Salle B');
insert into public.enseignants (id, prenom, nom, matricule, grade) values ('en-kane', 'Mamadou', 'KANE', 'ENS-2026-100', 'Vacataire');
insert into public.enseignants_dossiers (id, taux_horaire) values ('en-kane', 8000);
insert into public.taux_enseignants (id, teacher_id, ec_id, classe_id, annee, mode_paiement, montant, taux_abatt) values
  ('en-kane:2026-2027:ec-ang-mo:cl-mo', 'en-kane', 'ec-ang-mo', 'cl-mo', '2026-2027', 'taux_horaire', 10000, 5),
  ('en-kane:2026-2027:ec-ang-rh:cl-rh', 'en-kane', 'ec-ang-rh', 'cl-rh', '2026-2027', 'taux_horaire', 10000, 5);
insert into public.etudiants (id, matricule, prenom, nom, filiere_id, classe_id, niveau, statut, annee) values
  ('et-awa', '2026-LSG-0001', 'Awa', 'SECK', 'fil-lsg', 'cl-mo', 'L3', 'inscrit', '2026-2027'),
  ('et-ousmane', '2026-LSG-0002', 'Ousmane', 'DIALLO', 'fil-lsg', 'cl-rh', 'L3', 'inscrit', '2026-2027');
insert into public.comptes (id, type_compte, identifiant, nom_affiche, lien_id, role_id, doit_changer_mot_de_passe) values
  (:A, 'administration', 'ECS-1', 'Gestion des EC', null, 'role-ecs', false),
  (:E, 'administration', 'PLANIF-1', 'Planification', null, 'role-planification', false),
  (:C, 'administration', 'CAHIERS-1', 'Cahier de textes', null, 'role-cahiers', false),
  (:P, 'administration', 'POINTAGE-1', 'Traitement des pointages', null, 'role-pointage', false),
  (:D, 'administration', 'DECOMPTES-1', 'Décomptes', null, 'role-decomptes', false),
  (:K, 'enseignant', 'ENS-2026-100', 'Mamadou KANE', 'en-kane', null, false),
  (:W, 'etudiant', '2026-LSG-0001', 'Awa SECK', 'et-awa', null, false),
  (:O, 'etudiant', '2026-LSG-0002', 'Ousmane DIALLO', 'et-ousmane', null, false);

-- Séances : lundi dernier (déjà tenu) et le lundi dans deux semaines.
create temp table jours as select date_trunc('week', current_date)::date - 7 as passe, date_trunc('week', current_date)::date + 14 as futur;
grant select on jours to authenticated;

-- ——— 1. EC communs ———
select tests.connecter(:A);
select tests.verifier(tests.lignes($$update public.ecs set cours_commun = 'cc-anglais-3' where id in ('ec-ang-mo', 'ec-ang-rh')$$) = 2,
  'la gestion des EC déclare Anglais des Affaires 3 commun aux options MO et RH');
select tests.verifier((select vht from public.ecs where id = 'ec-ang-mo') = 30 and (select vht from public.ecs where id = 'ec-ang-rh') = 20,
  'chaque option garde ses heures prévues (30 h en MO, 20 h en RH)');
select tests.echoue($$update public.ecs set cours_commun = '  ' where id = 'ec-paie-rh'$$, 'ecs_cours_commun', 'une clé de cours commun vide est refusée');

-- ——— 2. Une séance commune pour les classes MO et RH ———
select tests.connecter(:E);
select tests.verifier(tests.lignes($$insert into public.seances (id, ec, ec_id, classe, classe_id, jour, semaine_du, heure_debut, heure_fin, salle, salle_id, prof, prof_id, type, annee, seance_commune)
  select v.id, 'Anglais des Affaires 3', v.ec_id, v.classe, v.classe_id, 1, j.passe, '08:00', '10:00', 'Amphi A', 'salle-amphi', 'Mamadou KANE', 'en-kane', 'CM', '2026-2027', 'se-ang-mo'
  from jours j, (values ('se-ang-mo', 'ec-ang-mo', 'LSG3-MO-26/27', 'cl-mo'), ('se-ang-rh', 'ec-ang-rh', 'LSG3-RH-26/27', 'cl-rh')) v(id, ec_id, classe, classe_id)$$) = 2,
  'KANE fait cours aux classes MO et RH en même temps, dans la même salle : une séance par classe, reliées');
select tests.echoue($$insert into public.seances (ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, annee) select 'ec-ang-mo', 'cl-mo-b', 1, passe, '09:00', '11:00', 'salle-amphi', '2026-2027' from jours$$,
  'seances_salle_libre', 'une autre classe ne prend pas la salle du cours commun');
select tests.echoue($$insert into public.seances (ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, annee) select 'ec-ang-mo', 'cl-mo-b', 1, passe, '09:00', '11:00', 'salle-b', 'en-kane', '2026-2027' from jours$$,
  'seances_professeur_libre', 'KANE n''a pas un autre cours en même temps que le cours commun');

-- ——— 3. Un groupe incohérent est refusé ———
select tests.echoue($$insert into public.seances (ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, type, annee, seance_commune) select 'ec-ang-mo', 'cl-mo-b', 1, passe, '10:00', '12:00', 'salle-amphi', 'en-kane', 'CM', '2026-2027', 'se-ang-mo' from jours$$,
  'même créneau', 'une classe ne rejoint pas le cours commun sur un autre créneau');
select tests.echoue($$insert into public.seances (ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, type, annee, seance_commune) select 'ec-ang-mo', 'cl-mo-b', 1, passe, '08:00', '10:00', 'salle-amphi', 'en-kane', 'TD', '2026-2027', 'se-ang-mo' from jours$$,
  'même type', 'une classe ne rejoint pas le cours commun en TD quand il est en CM');
select tests.echoue($$insert into public.seances (ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, type, annee, seance_commune) select 'ec-paie-rh', 'cl-mo-b', 1, passe, '08:00', '10:00', 'salle-amphi', 'en-kane', 'CM', '2026-2027', 'se-ang-mo' from jours$$,
  'pas déclaré commun', 'un cours qui n''est pas déclaré commun ne rejoint pas la séance');
select tests.echoue($$insert into public.seances (ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, type, annee, seance_commune) select 'ec-ang-mo', 'cl-mo-b', 3, passe, '14:00', '16:00', 'salle-b', 'en-kane', 'CM', '2026-2027', '  ' from jours$$,
  'seances_seance_commune', 'une clé de cours commun vide est refusée');
select tests.echoue($$insert into public.seances (ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, type, annee, seance_commune) select 'ec-ang-mo', 'cl-mo', 1, passe, '08:00', '10:00', 'salle-amphi', 'en-kane', 'CM', '2026-2027', 'se-ang-mo' from jours$$,
  'seances_classe_libre', 'une classe ne figure qu''une fois dans le cours commun');
select tests.echoue($$update public.seances set heure_debut = '14:00', heure_fin = '16:00' where id = 'se-ang-mo'$$,
  'même créneau', 'déplacer la seule classe MO casse le cours commun : refusé');

-- ——— 4. Le cours commun se déplace en entier ———
select tests.verifier(tests.lignes($$update public.seances set heure_debut = '10:00', heure_fin = '12:00' where seance_commune = 'se-ang-mo'$$) = 2,
  'le cours commun se déplace pour ses deux classes à la fois');
set constraints all deferred;
update public.seances set heure_debut = '08:00', heure_fin = '10:00' where id = 'se-ang-mo';
update public.seances set heure_debut = '08:00', heure_fin = '10:00' where id = 'se-ang-rh';
set constraints all immediate;
select tests.verifier((select count(*) = 2 from public.seances where seance_commune = 'se-ang-mo' and heure_debut = '08:00'),
  'deux enregistrements dans le même envoi : seul le résultat est jugé');

-- Deux groupes de la même option suivent le même EC : ils rejoignent le cours commun (amphi).
insert into public.seances (id, ec_id, classe, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, type, annee, seance_commune)
  select 'se-ang-mo-b', 'ec-ang-mo', 'LSG3-MO-B-26/27', 'cl-mo-b', 1, passe, '08:00', '10:00', 'salle-amphi', 'en-kane', 'CM', '2026-2027', 'se-ang-mo' from jours;
select tests.verifier((select count(*) = 3 from public.seances where seance_commune = 'se-ang-mo'), 'un second groupe MO sur le même EC rejoint le cours commun');
delete from public.seances where id = 'se-ang-mo-b';

-- Une classe quitte le cours commun (sa séance est annulée) : les autres le gardent, et la
-- dernière restante redevient une séance ordinaire.
insert into public.seances (id, ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, type, annee, seance_commune)
  select v.id, v.ec_id, v.classe_id, 1, futur, '08:00', '10:00', 'salle-amphi', 'en-kane', 'CM', '2026-2027', 'se-futur-mo'
  from jours, (values ('se-futur-mo', 'ec-ang-mo', 'cl-mo'), ('se-futur-mo-b', 'ec-ang-mo', 'cl-mo-b'), ('se-futur-rh', 'ec-ang-rh', 'cl-rh')) v(id, ec_id, classe_id);
delete from public.seances where id = 'se-futur-mo';
select tests.verifier((select count(*) = 2 from public.seances where seance_commune = 'se-futur-mo'),
  'la classe MO quitte le cours commun : MO-B et RH le gardent (même clé)');
delete from public.seances where id = 'se-futur-mo-b';
select tests.verifier((select seance_commune is null from public.seances where id = 'se-futur-rh'),
  'la dernière classe restante (RH) redevient une séance ordinaire');
delete from public.seances where id = 'se-futur-rh';

-- Annuler tout le cours commun : toutes ses séances, dans le même envoi.
insert into public.seances (id, ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, type, annee, seance_commune)
  select v.id, v.ec_id, v.classe_id, 1, futur, '08:00', '10:00', 'salle-amphi', 'en-kane', 'CM', '2026-2027', 'se-futur-2'
  from jours, (values ('se-futur-2', 'ec-ang-mo', 'cl-mo'), ('se-futur-2-1', 'ec-ang-rh', 'cl-rh')) v(id, ec_id, classe_id);
select tests.verifier(tests.lignes($$delete from public.seances where seance_commune = 'se-futur-2'$$) = 2, 'le cours commun s''annule pour ses deux classes');

-- Chaque étudiant voit la séance de sa classe, marquée commune.
select tests.connecter(:W);
select tests.verifier((select count(*) = 1 and bool_and(seance_commune is not null) from public.seances), 'Awa (MO) voit la séance de sa classe, marquée commune');
select tests.connecter(:O);
select tests.verifier((select array_agg(id) = array['se-ang-rh'] from public.seances), 'Ousmane (RH) voit la séance de sa classe');

-- ——— 5. Un cahier par classe, un seul pointage payé ———
select tests.connecter(:K);
insert into public.cahiers (id, seance_id, annee, ec, ec_id, classe_id, classe, prof, prof_id, salle, salle_id, date, heure_debut, heure_fin, type_seance,
  sujet, etat_seance, statut)
  select v.id, v.seance_id, '2026-2027', 'Anglais des Affaires 3', v.ec_id, v.classe_id, v.classe, 'Mamadou KANE', 'en-kane', 'Amphi A', 'salle-amphi',
    passe, '08:00', '10:00', 'CM', 'Business correspondence', 'realisee', 'soumis'
  from jours, (values ('cah-mo', 'se-ang-mo', 'ec-ang-mo', 'cl-mo', 'LSG3-MO-26/27'), ('cah-rh', 'se-ang-rh', 'ec-ang-rh', 'cl-rh', 'LSG3-RH-26/27')) v(id, seance_id, ec_id, classe_id, classe);
insert into public.presences (id, cahier_id, etudiant_id, nom, statut, ordre) values
  ('cah-mo:et-awa', 'cah-mo', 'et-awa', 'Awa SECK', 'present', 1), ('cah-rh:et-ousmane', 'cah-rh', 'et-ousmane', 'Ousmane DIALLO', 'absent', 1);
select tests.connecter(:C);
update public.cahiers set statut = 'valide', valide_par = 'CAHIERS-1' where id in ('cah-mo', 'cah-rh');
select tests.verifier((select count(*) = 2 and bool_and(volume_pointe = 2) from public.pointages where cahier_id in ('cah-mo', 'cah-rh')),
  'chaque classe compte ses 2 h de cours (un pointage par cahier validé)');
select tests.verifier((select remunere from public.pointages where cahier_id = 'cah-mo') and not (select remunere from public.pointages where cahier_id = 'cah-rh'),
  'seul le pointage de la première séance du groupe (MO) est payé');

select tests.connecter(:P);
update public.pointages set statut = 'valide', remunere = true where cahier_id in ('cah-mo', 'cah-rh');
select tests.verifier(not (select remunere from public.pointages where cahier_id = 'cah-rh'), 'le traitement des pointages ne rend pas payable le pointage de la classe RH');
select tests.echoue($$insert into public.pointages (teacher_id, ec_id, classe_id, annee, seance_id, date, heure_debut, heure_fin, type, volume_pointe, statut, remunere)
  select 'en-kane', 'ec-ang-rh', 'cl-rh', '2026-2027', 'se-ang-rh', passe, '08:00', '10:00', 'CM', 2, 'soumis', true from jours$$,
  'pointages_creneau_unique', 'le même créneau de la classe RH n''est pas pointé deux fois');

-- ——— 6. Le décompte ne paie qu'une séance du cours commun ———
select tests.connecter(:D);
insert into public.decomptes (id, reference, date, teacher_id, professeur, type, annee, statut, lignes)
  select 'dc-kane', 'x', current_date, 'en-kane', 'Mamadou KANE', 'taux_horaire', '2026-2027', 'emis',
    jsonb_build_array(jsonb_build_object('pointageId', (select id from public.pointages where cahier_id = 'cah-mo')));
select tests.verifier((select montant_decompte = 20000 and net_a_payer = 19000 from public.decomptes where id = 'dc-kane'),
  'KANE est payé une fois pour le cours commun : 2 h × 10 000 F, 19 000 F nets');
select tests.echoue($$insert into public.decomptes (id, reference, date, teacher_id, type, annee, statut, lignes)
  select 'dc-rh', 'x', current_date, 'en-kane', 'taux_horaire', '2026-2027', 'emis',
    jsonb_build_array(jsonb_build_object('pointageId', (select id from public.pointages where cahier_id = 'cah-rh')))$$,
  'payé une seule fois', 'le pointage de la classe RH ne se décompte pas');

-- Une séance d'une seule classe reste payée normalement.
select tests.connecter(:E);
insert into public.seances (id, ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, type, annee)
  select 'se-ang-mo-seule', 'ec-ang-mo', 'cl-mo', 2, passe, '08:00', '10:00', 'salle-b', 'en-kane', 'TD', '2026-2027' from jours;
select tests.connecter(:P);
insert into public.pointages (id, teacher_id, ec_id, classe_id, annee, seance_id, date, heure_debut, heure_fin, type, volume_pointe, statut)
  select 'pt-seule', 'en-kane', 'ec-ang-mo', 'cl-mo', '2026-2027', 'se-ang-mo-seule', passe + 1, '08:00', '10:00', 'TD', 2, 'soumis' from jours;
select tests.verifier((select remunere from public.pointages where id = 'pt-seule'), 'les heures en plus pour la seule classe MO restent payées');

-- La classe payée quitte le cours commun avant qu'il ait lieu : une des classes restantes est payée.
select tests.connecter(:E);
insert into public.seances (id, ec_id, classe_id, jour, semaine_du, heure_debut, heure_fin, salle_id, prof_id, type, annee, seance_commune)
  select v.id, v.ec_id, v.classe_id, 4, passe, '08:00', '10:00', 'salle-b', 'en-kane', 'CM', '2026-2027', 'se-jeu-mo'
  from jours, (values ('se-jeu-mo', 'ec-ang-mo', 'cl-mo'), ('se-jeu-mo-b', 'ec-ang-mo', 'cl-mo-b'), ('se-jeu-rh', 'ec-ang-rh', 'cl-rh')) v(id, ec_id, classe_id);
delete from public.seances where id = 'se-jeu-mo';
select tests.connecter(:P);
insert into public.pointages (id, teacher_id, ec_id, classe_id, annee, seance_id, date, heure_debut, heure_fin, type, volume_pointe, statut)
  select v.id, 'en-kane', v.ec_id, v.classe_id, '2026-2027', v.seance_id, passe + 3, '08:00', '10:00', 'CM', 2, 'soumis'
  from jours, (values ('pt-jeu-mo-b', 'ec-ang-mo', 'cl-mo-b', 'se-jeu-mo-b'), ('pt-jeu-rh', 'ec-ang-rh', 'cl-rh', 'se-jeu-rh')) v(id, ec_id, classe_id, seance_id);
select tests.verifier((select remunere from public.pointages where id = 'pt-jeu-mo-b') and not (select remunere from public.pointages where id = 'pt-jeu-rh'),
  'sans la classe MO, le pointage de MO-B est payé et celui de RH ne l''est pas');

rollback;
