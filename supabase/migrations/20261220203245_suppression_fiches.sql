-- Suppression d'une fiche étudiant ou enseignant créée par erreur (doublon, importation ratée).
--
-- Seule une fiche SANS HISTORIQUE se supprime. Les liens de la base le garantissent déjà : notes,
-- présences, paiements, quittances, attestations, séances, contrats, vacations… pointent tous vers
-- la fiche avec « on delete restrict ». La fonction tente la suppression fiche par fiche ; un refus
-- de ces liens est rapporté pour cette fiche (avec ce qui la retient) sans arrêter les autres.
--
-- Une fiche supprimée emporte : son inscription (étudiant ; une inscription seule n'est pas un
-- historique, c'est la fiche elle-même), son dossier, ses pièces, ses contacts et demandes (liens
-- « on delete cascade »), et son compte de connexion. L'identité de connexion (auth.users) est
-- retirée ensuite par la fonction serveur « comptes », qui seule détient la clé d'administration.
--
-- Réservé aux comptes à accès complet, avec un motif, inscrit au journal avec son auteur.
-- Appelée uniquement par la fonction serveur (clé secrète) : jamais depuis le navigateur.

-- Ce qui retient une fiche, en clair, d'après la table dont le lien a refusé la suppression.
create function private.libelle_historique(p_table text)
returns text
language sql immutable set search_path = ''
as $$
  select case p_table
    when 'inscriptions' then 'une inscription liée à d''autres éléments'
    when 'presences' then 'des présences en cours'
    when 'absences_periodes' then 'des absences enregistrées'
    when 'portefeuille_cours' then 'un portefeuille de cours'
    when 'notes' then 'des notes'
    when 'deliberations_lignes' then 'une délibération'
    when 'deliberations_annuelles_lignes' then 'une délibération annuelle'
    when 'repechages_ue' then 'un repêchage'
    when 'resultats_figes' then 'des résultats délibérés'
    when 'credits_dette' then 'des crédits en dette'
    when 'attestations' then 'des attestations'
    when 'quittances' then 'des quittances'
    when 'encaissements' then 'des encaissements'
    when 'frais_etudiants' then 'des frais'
    when 'mouvements_solde' then 'des mouvements de solde'
    when 'reductions_frais' then 'des réductions de frais'
    when 'avoirs_depots' then 'des avoirs'
    when 'avoirs_remboursements' then 'des remboursements d''avoir'
    when 'derogations_paiement' then 'une dérogation de paiement'
    when 'relances_paiement' then 'des relances de paiement'
    when 'reprises_frais' then 'une reprise de frais'
    when 'prises_en_charge' then 'une prise en charge'
    when 'paiements_declares' then 'des paiements déclarés'
    when 'devis' then 'un devis'
    when 'abandons' then 'un dossier d''abandon'
    when 'seances' then 'des séances à l''emploi du temps'
    when 'cahiers' then 'des cahiers de séance'
    when 'pointages' then 'des pointages'
    when 'absences_enseignants' then 'des absences'
    when 'rallonges' then 'des rallonges'
    when 'contrats_enseignants' then 'des contrats'
    when 'volumes_enseignants' then 'des volumes horaires'
    when 'taux_enseignants' then 'des taux horaires'
    when 'statuts_cours_enseignants' then 'des statuts de cours'
    when 'vacations' then 'des vacations'
    when 'evaluations' then 'des évaluations'
    when 'decomptes' then 'des décomptes'
    when 'paiements_decomptes' then 'des paiements'
    when 'demandes_correction' then 'des demandes de correction de notes'
    else 'un historique (' || coalesce(p_table, '?') || ')'
  end
$$;
revoke execute on function private.libelle_historique(text) from public, anon, authenticated;

create function public.fiches_supprimer(p_acteur uuid, p_type text, p_ids text[], p_motif text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  v_id text;
  v_nom text;
  v_compte uuid;
  v_table text;
  v_resultat jsonb := '[]';
begin
  if not private.acces_complet_de(p_acteur) then
    raise exception 'La suppression d''une fiche est réservée aux comptes à accès complet.'
      using errcode = 'insufficient_privilege';
  end if;
  if p_type is null or p_type not in ('etudiant', 'enseignant') then
    raise exception 'Type de fiche inconnu.' using errcode = 'check_violation';
  end if;
  if char_length(v_motif) < 3 or char_length(v_motif) > 300 then
    raise exception 'Indiquez le motif de la suppression (3 à 300 caractères).' using errcode = 'check_violation';
  end if;
  if coalesce(cardinality(p_ids), 0) = 0 or cardinality(p_ids) > 500 then
    raise exception 'Supprimez de 1 à 500 fiches à la fois.' using errcode = 'check_violation';
  end if;

  foreach v_id in array coalesce((select array_agg(distinct x order by x) from unnest(p_ids) x where nullif(btrim(x), '') is not null), '{}') loop
    v_nom := null;
    v_compte := null;
    if p_type = 'etudiant' then
      select format('%s %s (%s)', e.prenom, e.nom, e.matricule) into v_nom from public.etudiants e where e.id = v_id;
    else
      select format('%s %s (%s)', e.prenom, e.nom, e.matricule) into v_nom from public.enseignants e where e.id = v_id;
    end if;
    if v_nom is null then
      v_resultat := v_resultat || jsonb_build_object('id', v_id, 'supprime', false, 'motif', 'fiche introuvable');
      continue;
    end if;
    select c.id into v_compte from public.comptes c where c.type_compte = p_type and c.lien_id = v_id;

    -- Chaque fiche dans son propre point de reprise : un refus n'annule que celle-ci.
    begin
      if p_type = 'etudiant' then
        delete from public.inscriptions where etudiant_id = v_id;
        delete from public.etudiants where id = v_id;
      else
        delete from public.enseignants where id = v_id;
      end if;
      if v_compte is not null then
        delete from public.comptes where id = v_compte;
      end if;
      insert into public.journal_audit (acteur, action, cible_type, cible_id, details)
      values (p_acteur, 'suppression_fiche', p_type, v_id, format('%s — motif : %s', v_nom, v_motif));
      v_resultat := v_resultat || jsonb_build_object('id', v_id, 'supprime', true, 'compte', v_compte);
    exception
      when foreign_key_violation then
        get stacked diagnostics v_table = table_name;
        v_resultat := v_resultat || jsonb_build_object('id', v_id, 'supprime', false,
          'motif', 'a déjà ' || private.libelle_historique(v_table));
      when check_violation then
        -- ex. inscription d'une année clôturée
        v_resultat := v_resultat || jsonb_build_object('id', v_id, 'supprime', false, 'motif', sqlerrm);
    end;
  end loop;
  return v_resultat;
end;
$$;
revoke execute on function public.fiches_supprimer(uuid, text, text[], text) from public, anon, authenticated;
grant execute on function public.fiches_supprimer(uuid, text, text[], text) to service_role;

-- La suppression directe d'une fiche (par l'API, hors de cette fonction) suit la même règle que
-- l'écran : accès complet seulement. Jusqu'ici, tout compte qui gère les étudiants ou les
-- professeurs pouvait le faire ; l'application ne s'en servait pas.
drop policy etudiants_suppression on public.etudiants;
create policy etudiants_suppression on public.etudiants for delete to authenticated
  using ((select private.a_acces_complet()));
drop policy inscriptions_suppression on public.inscriptions;
create policy inscriptions_suppression on public.inscriptions for delete to authenticated
  using ((select private.a_acces_complet()));
drop policy enseignants_suppression on public.enseignants;
create policy enseignants_suppression on public.enseignants for delete to authenticated
  using ((select private.a_acces_complet()));
