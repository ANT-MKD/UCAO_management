-- Cours communs entre les options d'un même niveau (ex. L3 Sciences de gestion : MO et RH).
--
-- 1. EC communs : des EC d'options différentes, du même semestre, se déclarent « communs » en
--    partageant une même clé `cours_commun`. La maquette (volumes horaires, crédits, UE) ne change
--    pas : chaque classe garde ses heures prévues.
-- 2. Séance commune : un même créneau, un même professeur et une même salle pour plusieurs
--    classes. Chaque classe garde sa séance (emploi du temps, cahier, présences et suivi des heures
--    restent par classe) ; les séances d'un même cours commun partagent une clé `seance_commune`
--    (l'identifiant de la séance qui a créé le cours). La base vérifie, en fin d'enregistrement,
--    que les séances d'un groupe ont le même créneau, la même salle, le même professeur, le même
--    type et la même année, qu'elles sont de classes différentes et sur le même EC ou sur des EC
--    déclarés communs. Entre les séances d'un même groupe, et seulement entre elles, les règles
--    « salle libre » et « professeur libre » ne s'appliquent plus. Une classe peut quitter le cours
--    (sa séance est annulée) sans toucher aux autres ; la dernière restante redevient une séance
--    ordinaire.
-- 3. Payé une fois : seul le pointage de la première séance du groupe (le plus petit identifiant)
--    est rémunéré ; celui des autres classes compte dans leurs heures (`remunere = false`, fixé par
--    la base) et ne peut pas figurer sur un décompte.

-- ——— 1. EC communs ——————————————————————————————————————————————————————————————————————————

alter table public.ecs add column cours_commun text
  constraint ecs_cours_commun check (cours_commun is null or length(trim(cours_commun)) > 0);
comment on column public.ecs.cours_commun is
  'Clé partagée par les EC d''options différentes enseignés ensemble (cours commun) ; vide sinon.';
create index ecs_cours_commun_idx on public.ecs (cours_commun) where cours_commun is not null;

-- ——— 2. Séances communes —————————————————————————————————————————————————————————————————————

alter table public.seances add column seance_commune text
  constraint seances_seance_commune check (seance_commune is null or length(trim(seance_commune)) > 0);
comment on column public.seances.seance_commune is
  'Clé du cours commun, partagée par les séances de ses classes ; vide pour une séance d''une seule classe.';
create index seances_seance_commune_idx on public.seances (seance_commune) where seance_commune is not null;

-- Un groupe de séances communes est cohérent : des séances identiques sauf la classe et le cours,
-- des classes différentes, un même EC ou des EC déclarés communs.
create function private.verifier_groupe_seances(p_groupe text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reference public.seances;
  v_ecart public.seances;
  v_cle text;
begin
  select * into v_reference from public.seances s where s.seance_commune = p_groupe order by s.id collate "C" limit 1;
  if v_reference.id is null
     or not exists (select 1 from public.seances s where s.seance_commune = p_groupe and s.id <> v_reference.id) then
    return;
  end if;
  select * into v_ecart from public.seances s
  where s.seance_commune = p_groupe
    and (s.semaine_du, s.jour, s.heure_debut, s.heure_fin, s.salle_id, s.prof_id, s.type, s.annee)
        is distinct from (v_reference.semaine_du, v_reference.jour, v_reference.heure_debut, v_reference.heure_fin,
                          v_reference.salle_id, v_reference.prof_id, v_reference.type, v_reference.annee)
  limit 1;
  if v_ecart.id is not null then
    raise exception 'Les classes d''un cours commun ont le même créneau, la même salle, le même professeur et le même type (% : %).',
      coalesce(nullif(v_ecart.classe, ''), v_ecart.classe_id), coalesce(nullif(v_reference.ec, ''), v_reference.ec_id)
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.seances s where s.seance_commune = p_groupe group by s.classe_id having count(*) > 1) then
    raise exception 'Une classe ne figure qu''une fois dans un cours commun.' using errcode = 'check_violation';
  end if;
  -- Un même EC pour toutes les classes, ou des EC qui partagent la même clé de cours commun.
  select e.cours_commun into v_cle
  from public.seances s join public.ecs e on e.id = s.ec_id
  where s.seance_commune = p_groupe and e.cours_commun is not null
  group by e.cours_commun order by count(*) desc, e.cours_commun limit 1;
  if v_cle is not null then
    select s.* into v_reference
    from public.seances s join public.ecs e on e.id = s.ec_id
    where s.seance_commune = p_groupe and e.cours_commun = v_cle
    order by s.id collate "C" limit 1;
  end if;
  select s.* into v_ecart
  from public.seances s left join public.ecs e on e.id = s.ec_id
  where s.seance_commune = p_groupe and s.ec_id <> v_reference.ec_id and e.cours_commun is distinct from v_cle
  order by s.id collate "C" limit 1;
  if v_ecart.id is not null then
    raise exception 'Le cours % de % n''est pas déclaré commun avec %.', coalesce(nullif(v_ecart.ec, ''), v_ecart.ec_id),
      coalesce(nullif(v_ecart.classe, ''), v_ecart.classe_id), coalesce(nullif(v_reference.ec, ''), v_reference.ec_id)
      using errcode = 'check_violation';
  end if;
end;
$$;

create function private.controler_seance_commune()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_groupe text;
begin
  -- Contrôle en fin d'enregistrement : la séance a pu changer ou disparaître depuis.
  select s.seance_commune into v_groupe from public.seances s where s.id = new.id;
  if v_groupe is not null then
    perform private.verifier_groupe_seances(v_groupe);
  end if;
  return null;
end;
$$;
create constraint trigger seances_cours_commun
  after insert or update of seance_commune, ec_id, classe_id, semaine_du, jour, heure_debut, heure_fin, salle_id, prof_id, type, annee
  on public.seances deferrable initially deferred
  for each row execute function private.controler_seance_commune();

-- La dernière classe d'un cours commun redevient une séance ordinaire.
create function private.liberer_derniere_seance_commune()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.seance_commune is not null
     and (select count(*) from public.seances s where s.seance_commune = old.seance_commune) = 1 then
    update public.seances s set seance_commune = null where s.seance_commune = old.seance_commune;
  end if;
  return null;
end;
$$;
revoke execute on function private.verifier_groupe_seances(text), private.controler_seance_commune(),
  private.liberer_derniere_seance_commune() from public, anon, authenticated;
create trigger seances_fin_cours_commun after delete on public.seances
  for each row execute function private.liberer_derniere_seance_commune();

-- La salle et le professeur restent libres, sauf entre les séances d'un même cours commun.
alter table public.seances
  drop constraint seances_salle_libre,
  drop constraint seances_professeur_libre;
alter table public.seances
  add constraint seances_salle_libre exclude using gist (
    salle_id with =, semaine_du with =, jour with =,
    int4range(private.minutes(heure_debut), private.minutes(heure_fin)) with &&,
    (coalesce(seance_commune, id)) with <>
  ) where (salle_id is not null) deferrable initially deferred,
  add constraint seances_professeur_libre exclude using gist (
    prof_id with =, semaine_du with =, jour with =,
    int4range(private.minutes(heure_debut), private.minutes(heure_fin)) with &&,
    (coalesce(seance_commune, id)) with <>
  ) where (prof_id is not null) deferrable initially deferred;

-- ——— 3. Payé une fois ————————————————————————————————————————————————————————————————————————

alter table public.pointages add column remunere boolean not null default true;
comment on column public.pointages.remunere is
  'Faux pour le pointage d''une autre classe d''un cours commun : compté dans les heures de la classe, payé une seule fois (première séance du groupe).';

create function private.fixer_remuneration_pointage()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.remunere := not exists (
    select 1 from public.seances s
    join public.seances autre on autre.seance_commune = s.seance_commune and autre.id <> s.id
    where s.id = new.seance_id and autre.id collate "C" < s.id collate "C"
  );
  return new;
end;
$$;
revoke execute on function private.fixer_remuneration_pointage() from public, anon, authenticated;
create trigger pointages_remuneration before insert or update of seance_id, remunere on public.pointages
  for each row execute function private.fixer_remuneration_pointage();

-- Une ligne de décompte recalculée : un pointage validé et rémunéré du professeur, au taux horaire
-- du cours (ou de sa fiche, abattement par défaut 5 %), ou le forfait d'un cours.
create or replace function private.calculer_ligne_decompte(p_teacher text, p_annee text, p_ligne jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_source text := p_ligne ->> 'pointageId';
  v_pointage public.pointages;
  v_taux public.taux_enseignants;
  v_montant numeric;
  v_pct numeric;
  v_brut numeric;
  v_fiche numeric;
begin
  select * into v_pointage from public.pointages p where p.id = v_source;
  if v_pointage.id is not null then
    if v_pointage.teacher_id <> p_teacher or v_pointage.statut <> 'valide' or v_pointage.annee <> p_annee then
      raise exception 'Le pointage du % n''est pas un pointage validé de ce professeur pour %.', to_char(v_pointage.date, 'DD/MM/YYYY'), p_annee
        using errcode = 'check_violation';
    end if;
    if not v_pointage.remunere then
      raise exception 'Le pointage du % est celui d''une autre classe d''un cours commun, payé une seule fois.', to_char(v_pointage.date, 'DD/MM/YYYY')
        using errcode = 'check_violation';
    end if;
    select * into v_taux from public.taux_enseignants t
      where t.id = p_teacher || ':' || p_annee || ':' || v_pointage.ec_id || ':' || v_pointage.classe_id;
    if v_taux.mode_paiement = 'taux_horaire' and v_taux.montant is not null then
      v_montant := v_taux.montant;
      v_pct := v_taux.taux_abatt;
    elsif v_taux.mode_paiement = 'forfait' then
      raise exception 'Ce cours est payé au forfait : décompte « Forfait ».' using errcode = 'check_violation';
    else
      select d.taux_horaire into v_fiche from public.enseignants_dossiers d where d.id = p_teacher;
      if coalesce(v_fiche, 0) <= 0 then
        raise exception 'Aucun taux horaire pour ce cours ni sur la fiche du professeur.' using errcode = 'check_violation';
      end if;
      v_montant := v_fiche;
      v_pct := coalesce(v_taux.taux_abatt, 5);
    end if;
    v_brut := v_pointage.volume_pointe * v_montant;
    return p_ligne || jsonb_build_object('ecId', v_pointage.ec_id, 'classeId', v_pointage.classe_id, 'duree', v_pointage.volume_pointe,
      'date', v_pointage.date, 'montantBrut', v_brut, 'abattementPct', v_pct, 'abattementMontant', v_brut * v_pct / 100,
      'montantNet', v_brut - v_brut * v_pct / 100);
  end if;
  select * into v_taux from public.taux_enseignants t
    where t.id = p_teacher || ':' || p_annee || ':' || (p_ligne ->> 'ecId') || ':' || (p_ligne ->> 'classeId');
  if v_taux.mode_paiement <> 'forfait' or v_taux.montant is null then
    raise exception 'Aucun forfait pour ce cours de ce professeur.' using errcode = 'check_violation';
  end if;
  return p_ligne || jsonb_build_object('montantBrut', v_taux.montant, 'abattementPct', v_taux.taux_abatt,
    'abattementMontant', v_taux.montant * v_taux.taux_abatt / 100, 'montantNet', v_taux.montant - v_taux.montant * v_taux.taux_abatt / 100);
end;
$$;
revoke execute on function private.calculer_ligne_decompte(text, text, jsonb) from public, anon, authenticated;
