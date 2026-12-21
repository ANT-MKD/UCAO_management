/** Déclarer ou retirer des cours communs (EC d'options différentes enseignés ensemble), et suivre
 * leurs heures classe par classe. Les règles pures sont dans lib/coursCommuns. */
import { definirCoursCommun, getEcs, getUes, type EcRecord } from "./curriculumStore";
import { getClasses, type ClassePedagogiqueRecord } from "./structureStore";
import { getAnneeActuelle, getSeances } from "./studentStore";
import { getPointages } from "./pointageStore";
import {
  classesQuiSuiventEc,
  heuresCoursParType,
  motifRefusCoursCommun,
  nouvelleCleCoursCommun,
  type HeuresType,
  type TypeHeures,
} from "@/lib/coursCommuns";

/** Déclare ces EC communs. Un EC déjà commun garde sa clé (les autres la rejoignent). */
export function associerEcsCommuns(ids: readonly string[]): { ok: true; cle: string } | { ok: false; motif: string } {
  const ecs = getEcs();
  const motif = motifRefusCoursCommun(ids, getUes(), ecs);
  if (motif) return { ok: false, motif };
  const cles = new Set(ids.map((id) => ecs.find((e) => e.id === id)?.coursCommun).filter((c): c is string => !!c));
  if (cles.size > 1) return { ok: false, motif: "Ces EC appartiennent déjà à des cours communs différents : retirez-les d'abord." };
  const cle = [...cles][0] ?? nouvelleCleCoursCommun();
  // Les autres EC de ce cours commun le restent : on vérifie l'ensemble.
  const ensemble = [...new Set([...ecs.filter((e) => e.coursCommun === cle).map((e) => e.id), ...ids])];
  const motifEnsemble = motifRefusCoursCommun(ensemble, getUes(), ecs);
  if (motifEnsemble) return { ok: false, motif: motifEnsemble };
  definirCoursCommun(ids, cle);
  return { ok: true, cle };
}

/** Séances communes déjà planifiées qui réunissent cet EC à un autre. */
export function seancesCommunesDeLEc(ecId: string): number {
  const seances = getSeances().filter((s) => s.seanceCommune);
  const groupesAvecAutreEc = new Set(
    seances.filter((s) => s.ecId !== ecId).map((s) => s.seanceCommune),
  );
  return seances.filter((s) => s.ecId === ecId && groupesAvecAutreEc.has(s.seanceCommune)).length;
}

/** Retire un EC de son cours commun (le dernier EC restant n'est plus commun non plus). Refusé
 * tant que des séances communes le réunissent à un autre EC. */
export function retirerEcDuCoursCommun(ecId: string): { ok: true } | { ok: false; motif: string } {
  const ec = getEcs().find((e) => e.id === ecId);
  if (!ec?.coursCommun) return { ok: true };
  const nb = seancesCommunesDeLEc(ecId);
  if (nb > 0) {
    return { ok: false, motif: `${nb} séance(s) commune(s) de ${ec.libelle} sont à l'emploi du temps : annulez-les d'abord pour cette classe.` };
  }
  const restants = getEcs().filter((e) => e.coursCommun === ec.coursCommun && e.id !== ecId);
  definirCoursCommun(restants.length < 2 ? [ecId, ...restants.map((e) => e.id)] : [ecId], undefined);
  return { ok: true };
}

export interface HeuresClasseCours {
  ec: EcRecord;
  classe: ClassePedagogiqueRecord;
  heures: Record<TypeHeures, HeuresType>;
}

/** Heures prévues, planifiées et effectuées de chaque classe qui suit l'un de ces EC (année en cours). */
export function heuresDesClasses(ecs: readonly EcRecord[], annee = getAnneeActuelle()): HeuresClasseCours[] {
  const classes = getClasses().filter((c) => !annee || c.annee === annee);
  const seances = getSeances();
  const pointages = getPointages();
  return ecs
    .flatMap((ec) =>
      classesQuiSuiventEc(ec, getUes(), classes).map((classe) => ({
        ec,
        classe,
        heures: heuresCoursParType(ec, classe.id, annee, seances, pointages),
      })),
    )
    .sort((a, b) => a.classe.nom.localeCompare(b.classe.nom, "fr"));
}
