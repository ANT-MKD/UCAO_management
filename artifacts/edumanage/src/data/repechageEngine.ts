import { computeBulletin, type UeMoyenne } from "./bulletinEngine";
import { getClasseById } from "./structureStore";
import { getUeById } from "./curriculumStore";
import { getConfigForFiliere } from "./scolariteConfigStore";
import { getRepechageUe, repecherUe, type RepechageUeRecord } from "./repechageStore";
import { getHeuresAbsenceNonJustifieePourEtudiant } from "./assiduiteEngine";
import { getDeliberationForClasseSemestre, recalculerLigneDeliberation } from "./deliberationStore";
import { atteint } from "@/lib/notes";

/** Écran « Repêchage d'UE » : pour une UE et une classe, les étudiants dont l'UE n'est pas acquise,
 * avec, module par module, les points qu'il faudrait ajouter à l'examen pour qu'elle le soit.
 * Ces points sont une information pour le jury : on ne modifie jamais une note. Le repêchage
 * déclare l'UE acquise par décision du jury, et la vraie moyenne reste sur le relevé. */

/** Ce qui manque à l'examen d'un module (EC) pour que l'UE soit acquise. */
export interface PointsModule {
  ecId: string;
  code: string;
  libelle: string;
  /** Note d'examen retenue aujourd'hui (examen ou rattrapage). Absente : pas encore de note. */
  examen?: number;
  /** Points à ajouter à cet examen, au centième près. Absent : pas de note d'examen, ou même la
   * note maximale ne suffirait pas (voir `impossible`). */
  points?: number;
  /** Même la note maximale à cet examen ne rendrait pas l'UE acquise. */
  impossible?: boolean;
}

export interface CandidatRepechage {
  etudiantId: string;
  matricule: string;
  prenom: string;
  nom: string;
  /** Vraie moyenne de l'UE. */
  moyenne: number;
  /** Heures d'absence non justifiées du semestre (éclairent le jury). */
  absences: number;
  /** Repêchage déjà décidé pour cette UE. */
  repechage?: RepechageUeRecord;
  modules: PointsModule[];
  /** Module qui demande le moins de points (absent si aucun ne suffit seul). */
  meilleur?: PointsModule;
}

export interface EtudiantClasse {
  id: string;
  matricule: string;
  prenom: string;
  nom: string;
}

/** UE validée par ses seules notes (sans repêchage), pour la simulation. */
function ueSimulee(etudiantId: string, classeId: string, semestreAlias: string, ueId: string, ajout?: { ecId: string; points: number }): UeMoyenne | undefined {
  const classe = getClasseById(classeId);
  if (!classe) return undefined;
  return computeBulletin(etudiantId, classeId, classe.filiereId, classe.niveau, semestreAlias, {
    seulementUe: ueId, sansRepechage: true, sansCapitalisation: true, sansFige: true, examenAjuste: ajout,
  }).ues[0];
}

/** Points à ajouter à l'examen de chaque module de l'UE pour qu'elle soit acquise, calculés avec
 * le moteur du bulletin lui-même (formules de l'année, poids devoir/examen, rattrapage, note
 * plancher) : la plus petite hausse, au centième, qui rend l'UE acquise. */
export function pointsPourValiderUe(etudiantId: string, classeId: string, semestreAlias: string, ueId: string): PointsModule[] {
  const classe = getClasseById(classeId);
  const ue = ueSimulee(etudiantId, classeId, semestreAlias, ueId);
  if (!classe || !ue) return [];
  const bareme = getConfigForFiliere(classe.filiereId)?.noteBareme || 20;
  const valide = (ecId: string, centiemes: number) =>
    !!ueSimulee(etudiantId, classeId, semestreAlias, ueId, { ecId, points: centiemes / 100 })?.validee;

  return ue.ecs.map((ec): PointsModule => {
    const base = { ecId: ec.id, code: ec.code, libelle: ec.libelle, examen: ec.ef };
    if (ec.ef === undefined) return base;
    if (ue.validee) return { ...base, points: 0 };
    const max = Math.floor((bareme - ec.ef) * 100 + 1e-9);
    if (max <= 0 || !valide(ec.id, max)) return { ...base, impossible: true };
    // Plus petite hausse qui valide : recherche par dichotomie (la validation ne fait que
    // s'améliorer quand la note d'examen monte).
    let bas = 0;
    let haut = max;
    while (haut - bas > 1) {
      const milieu = Math.floor((bas + haut) / 2);
      if (valide(ec.id, milieu)) haut = milieu;
      else bas = milieu;
    }
    return { ...base, points: haut / 100 };
  });
}

/** Seuil retenu : celui saisi sur l'écran, sinon celui de l'UE, sinon aucun. */
export function seuilRepechageEffectif(ueId: string, seuilSaisi?: number): number | undefined {
  return seuilSaisi ?? getUeById(ueId)?.seuilRepechage;
}

/** Étudiants de la classe dont l'UE n'est pas acquise par ses notes (ni par compensation, ni
 * d'une année précédente) et dont la moyenne d'UE atteint le seuil — plus ceux déjà repêchés. Du
 * plus proche de la validation au plus éloigné. */
export function candidatsRepechage(params: {
  classeId: string;
  semestreAlias: string;
  ueId: string;
  etudiants: EtudiantClasse[];
  seuil?: number;
}): CandidatRepechage[] {
  const { classeId, semestreAlias, ueId, etudiants, seuil } = params;
  const classe = getClasseById(classeId);
  if (!classe) return [];
  const candidats: CandidatRepechage[] = [];
  for (const e of etudiants) {
    const ue = computeBulletin(e.id, classeId, classe.filiereId, classe.niveau, semestreAlias, { seulementUe: ueId }).ues[0];
    if (!ue || ue.moyenne === undefined) continue;
    const repechage = getRepechageUe(e.id, classeId, ueId);
    const acquiseSansJury = (ue.validee && !ue.valideeParJury) || !!ue.valideeParCompensation || !!ue.capitalisee;
    if (acquiseSansJury) continue;
    if (!repechage && seuil !== undefined && !atteint(ue.moyenne, seuil)) continue;
    const modules = pointsPourValiderUe(e.id, classeId, semestreAlias, ueId);
    const possibles = modules.filter((m) => m.points !== undefined);
    const meilleur = possibles.length ? possibles.reduce((a, b) => (b.points! < a.points! ? b : a)) : undefined;
    candidats.push({
      etudiantId: e.id, matricule: e.matricule, prenom: e.prenom, nom: e.nom,
      moyenne: ue.moyenne,
      absences: getHeuresAbsenceNonJustifieePourEtudiant(e.id, classeId, semestreAlias),
      repechage, modules, meilleur,
    });
  }
  return candidats.sort((a, b) => b.moyenne - a.moyenne || a.nom.localeCompare(b.nom) || a.prenom.localeCompare(b.prenom));
}

/** Jury de la session : la délibération de cette classe et de ce semestre, si elle existe. */
export function juryDeLaSession(classeId: string, semestreId: string) {
  const deliberation = getDeliberationForClasseSemestre(classeId, semestreId);
  return { deliberation, cloture: deliberation?.statut === "cloturee" };
}

/** Repêche l'UE pour plusieurs étudiants avec le même motif. Refusé si le jury de la session est
 * clôturé. La ligne de délibération de chacun est recalculée quand `majDeliberation` est vrai
 * (compte qui a aussi la Délibération) ; sinon elle le sera au prochain « Recharger ». */
export function repecherEtudiants(input: {
  classeId: string;
  semestreId: string;
  semestreAlias: string;
  ueId: string;
  ueLibelle: string;
  candidats: Pick<CandidatRepechage, "etudiantId" | "nom" | "prenom" | "moyenne" | "absences">[];
  motif: string;
  decidePar: string;
  majDeliberation: boolean;
}): { repeches: number; refus: string[] } {
  if (!input.motif.trim()) return { repeches: 0, refus: ["Indiquez le motif de la décision du jury."] };
  const { deliberation, cloture } = juryDeLaSession(input.classeId, input.semestreId);
  if (cloture) return { repeches: 0, refus: ["Le jury de cette session est clôturé : rouvrez la délibération pour repêcher."] };
  let repeches = 0;
  const refus: string[] = [];
  for (const c of input.candidats) {
    const res = repecherUe({
      etudiantId: c.etudiantId, classeId: input.classeId, ueId: input.ueId, ueLibelle: input.ueLibelle,
      semestreAlias: input.semestreAlias, moyenne: c.moyenne, absences: c.absences, motif: input.motif, decidePar: input.decidePar,
    });
    if (!res.ok) {
      refus.push(`${c.prenom} ${c.nom} : ${res.reason}`);
      continue;
    }
    repeches += 1;
    if (deliberation && input.majDeliberation) recalculerLigneDeliberation(deliberation.id, c.etudiantId);
  }
  return { repeches, refus };
}
