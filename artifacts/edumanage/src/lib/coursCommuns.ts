/** Cours communs entre les options d'un même niveau (ex. L3 Sciences de gestion, MO et RH).
 *
 * - Des EC d'options différentes, du même semestre, se déclarent « communs » : ils partagent une
 *   même clé `coursCommun`. La maquette ne change pas : chaque EC garde ses heures et ses crédits.
 * - Une séance commune réunit leurs classes sur un même créneau, avec un même professeur et une
 *   même salle. Chaque classe garde sa séance (emploi du temps, cahier, présences, heures) ; les
 *   séances du groupe partagent une clé `seanceCommune` (l'identifiant de la séance qui a créé le
 *   cours). Une classe peut quitter le cours (sa séance est annulée) sans toucher aux autres.
 * - Le professeur est payé une fois : seul le pointage de la première séance du groupe (le plus
 *   petit identifiant) entre dans un décompte ; celui des autres classes compte dans leurs heures.
 *
 * Fonctions pures (sans store), testées à part. */
import type { EcRecord, UeRecord } from "@/data/curriculumStore";

interface SeanceGroupable {
  id: string;
  seanceCommune?: string;
}

interface ClasseSuivie {
  id: string;
  filiereId: string;
  niveau: string;
  optionId?: string;
}

/** Clé du groupe d'une séance : celle de son cours commun, ou elle-même. */
export function groupeSeance(s: SeanceGroupable): string {
  return s.seanceCommune || s.id;
}

/** Séances du cours commun de cette séance (elle comprise), dans l'ordre des identifiants (la
 * séance payée d'abord) ; elle seule pour une séance d'une seule classe. */
export function seancesDuGroupe<T extends SeanceGroupable>(seance: T, seances: readonly T[]): T[] {
  if (!seance.seanceCommune) return [seances.find((s) => s.id === seance.id) ?? seance];
  const groupe = seance.seanceCommune;
  const membres = seances.filter((s) => s.seanceCommune === groupe);
  if (!membres.some((s) => s.id === seance.id)) membres.push(seance);
  return membres.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Séance réunie à au moins une autre classe (la dernière classe restante d'un cours commun n'en
 * est plus un). */
export function estSeanceCommune(seance: SeanceGroupable, seances: readonly SeanceGroupable[]): boolean {
  return !!seance.seanceCommune && seances.some((s) => s.id !== seance.id && s.seanceCommune === seance.seanceCommune);
}

/** Le professeur est payé une fois par cours commun : pour la séance de plus petit identifiant
 * (même règle que la base). Toujours vrai pour une séance d'une seule classe. */
export function estSeancePayee(seance: SeanceGroupable, seances: readonly SeanceGroupable[]): boolean {
  if (!seance.seanceCommune) return true;
  return !seances.some((s) => s.seanceCommune === seance.seanceCommune && s.id !== seance.id && s.id < seance.id);
}

/** Une séance par cours commun (celle de plus petit identifiant) : pour les listes du professeur. */
export function uneSeanceParGroupe<T extends SeanceGroupable>(seances: readonly T[]): T[] {
  const premiere = new Map<string, T>();
  for (const s of seances) {
    const g = groupeSeance(s);
    const deja = premiere.get(g);
    if (!deja || s.id < deja.id) premiere.set(g, s);
  }
  return seances.filter((s) => premiere.get(groupeSeance(s)) === s);
}

/** « anglais des affaires 3 » pour « Anglais des Affaires 3 » ou « ANGLAIS DES AFFAIRES  3. » */
export function normaliserLibelle(libelle: string): string {
  return libelle
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** EC déclarés communs avec celui-ci (lui exclu). */
export function ecsCommunsAvec(ec: Pick<EcRecord, "id" | "coursCommun">, ecs: readonly EcRecord[]): EcRecord[] {
  if (!ec.coursCommun) return [];
  return ecs.filter((e) => e.id !== ec.id && e.coursCommun === ec.coursCommun);
}

/** Classes qui suivent un EC : celles de la filière et du niveau de son UE, et de son option. */
export function classesQuiSuiventEc<C extends ClasseSuivie>(ec: Pick<EcRecord, "ueId">, ues: readonly UeRecord[], classes: readonly C[]): C[] {
  const ue = ues.find((u) => u.id === ec.ueId);
  if (!ue) return [];
  return classes.filter((c) => c.filiereId === ue.filiereId && c.niveau === ue.niveau && (!ue.optionId || ue.optionId === c.optionId));
}

/** Classes qui peuvent rejoindre la séance d'un EC pour une classe : les autres classes qui
 * suivent le même EC (deux groupes d'une même option) ou un EC déclaré commun avec lui. */
export function partenairesPossibles<C extends ClasseSuivie>(
  ec: EcRecord,
  classeId: string,
  ues: readonly UeRecord[],
  ecs: readonly EcRecord[],
  classes: readonly C[],
): { classe: C; ec: EcRecord }[] {
  const resultat: { classe: C; ec: EcRecord }[] = [];
  const vus = new Set<string>([classeId]);
  for (const e of [ec, ...ecsCommunsAvec(ec, ecs)]) {
    for (const c of classesQuiSuiventEc(e, ues, classes)) {
      if (vus.has(c.id)) continue;
      vus.add(c.id);
      resultat.push({ classe: c, ec: e });
    }
  }
  return resultat;
}

/** Peut-on déclarer ces EC communs ? Même filière, même niveau, même semestre, chacun dans une
 * UE d'une option différente. Renvoie le motif du refus, ou null. */
export function motifRefusCoursCommun(ids: readonly string[], ues: readonly UeRecord[], ecs: readonly EcRecord[]): string | null {
  if (new Set(ids).size < 2) return "Choisissez au moins deux EC.";
  const choisis = ids.map((id) => ecs.find((e) => e.id === id));
  if (choisis.some((e) => !e)) return "EC introuvable.";
  const avecUe = choisis.map((e) => ({ ec: e!, ue: ues.find((u) => u.id === e!.ueId) }));
  const sansUe = avecUe.find((x) => !x.ue);
  if (sansUe) return `L'UE de ${sansUe.ec.libelle} est introuvable.`;
  const [premier] = avecUe;
  for (const { ec, ue } of avecUe) {
    if (ue!.filiereId !== premier.ue!.filiereId || ue!.niveau !== premier.ue!.niveau) {
      return `${ec.libelle} n'est pas de la même filière et du même niveau que ${premier.ec.libelle}.`;
    }
    if (ue!.semestre !== premier.ue!.semestre) {
      return `${ec.libelle} (${ue!.semestre}) n'est pas du même semestre que ${premier.ec.libelle} (${premier.ue!.semestre}).`;
    }
    if (!ue!.optionId) return `${ec.libelle} relève du tronc commun : toutes les classes du niveau le suivent déjà.`;
  }
  const options = avecUe.map((x) => x.ue!.optionId);
  if (new Set(options).size !== options.length) return "Choisissez un seul EC par option.";
  return null;
}

/** Clé d'un nouveau cours commun : stable, lisible dans la base. */
export function nouvelleCleCoursCommun(): string {
  return `cc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export interface SuggestionCoursCommun {
  libelle: string;
  semestre: string;
  ecs: EcRecord[];
  /** Déjà déclarés communs (tous avec la même clé). */
  declare: boolean;
}

/** EC de même intitulé, dans des options différentes du même niveau et du même semestre :
 * proposés comme cours communs (l'administration coche ceux qui le sont vraiment). */
export function suggestionsCoursCommuns(ues: readonly UeRecord[], ecs: readonly EcRecord[]): SuggestionCoursCommun[] {
  const groupes = new Map<string, { libelle: string; semestre: string; ecs: EcRecord[] }>();
  for (const ec of ecs) {
    const ue = ues.find((u) => u.id === ec.ueId);
    if (!ue?.optionId) continue;
    const cle = [ue.filiereId, ue.niveau, ue.semestre, normaliserLibelle(ec.libelle)].join("|");
    const g = groupes.get(cle) ?? { libelle: ec.libelle, semestre: ue.semestre, ecs: [] };
    g.ecs.push(ec);
    groupes.set(cle, g);
  }
  const suggestions: SuggestionCoursCommun[] = [];
  const codeUe = (e: EcRecord) => ues.find((u) => u.id === e.ueId)?.code ?? "";
  for (const g of groupes.values()) {
    const options = new Set(g.ecs.map((e) => ues.find((u) => u.id === e.ueId)?.optionId));
    if (options.size < 2) continue;
    const cles = new Set(g.ecs.map((e) => e.coursCommun || ""));
    const ecsTries = [...g.ecs].sort((a, b) => codeUe(a).localeCompare(codeUe(b)) || a.code.localeCompare(b.code));
    suggestions.push({ ...g, libelle: ecsTries[0].libelle, ecs: ecsTries, declare: cles.size === 1 && !cles.has("") });
  }
  return suggestions.sort((a, b) => a.semestre.localeCompare(b.semestre) || a.libelle.localeCompare(b.libelle, "fr"));
}

/** Cours communs déclarés : les EC de chaque clé. */
export function coursCommunsDeclares(ecs: readonly EcRecord[]): { cle: string; ecs: EcRecord[] }[] {
  const parCle = new Map<string, EcRecord[]>();
  for (const ec of ecs) {
    if (!ec.coursCommun) continue;
    parCle.set(ec.coursCommun, [...(parCle.get(ec.coursCommun) ?? []), ec]);
  }
  return [...parCle.entries()].map(([cle, membres]) => ({ cle, ecs: membres }));
}

// ——— Suivi des heures par classe et par type ———

export const TYPES_HEURES = ["CM", "TD", "TP"] as const;
export type TypeHeures = (typeof TYPES_HEURES)[number];

export interface HeuresType {
  prevu: number;
  planifie: number;
  effectue: number;
}

function dureeHeures(heureDebut: string, heureFin: string): number {
  const [h1, m1] = heureDebut.split(":").map(Number);
  const [h2, m2] = heureFin.split(":").map(Number);
  return Math.max(0, h2 * 60 + m2 - (h1 * 60 + m1)) / 60;
}

function typeHeures(type: string): TypeHeures | undefined {
  const t = type.trim().toUpperCase();
  return (TYPES_HEURES as readonly string[]).includes(t) ? (t as TypeHeures) : undefined;
}

/** Heures d'un EC pour une classe, par type : prévues par la maquette, planifiées à l'emploi du
 * temps (toutes les semaines de l'année), effectuées (pointages soumis ou validés). Une séance
 * commune compte pour chacune de ses classes. */
export function heuresCoursParType(
  ec: Pick<EcRecord, "id" | "volCm" | "volTd" | "volTp">,
  classeId: string,
  annee: string,
  seances: readonly { ecId: string; classeId: string; annee: string; type: string; heureDebut: string; heureFin: string }[],
  pointages: readonly { ecId: string; classeId: string; annee: string; type: string; volumePointe: number; statut: string }[],
): Record<TypeHeures, HeuresType> {
  const r: Record<TypeHeures, HeuresType> = {
    CM: { prevu: ec.volCm || 0, planifie: 0, effectue: 0 },
    TD: { prevu: ec.volTd || 0, planifie: 0, effectue: 0 },
    TP: { prevu: ec.volTp || 0, planifie: 0, effectue: 0 },
  };
  for (const s of seances) {
    if (s.ecId !== ec.id || s.classeId !== classeId || s.annee !== annee) continue;
    const t = typeHeures(s.type);
    if (t) r[t].planifie += dureeHeures(s.heureDebut, s.heureFin);
  }
  for (const p of pointages) {
    if (p.ecId !== ec.id || p.classeId !== classeId || p.annee !== annee) continue;
    if (p.statut !== "soumis" && p.statut !== "valide") continue;
    const t = typeHeures(p.type);
    if (t) r[t].effectue += p.volumePointe;
  }
  for (const t of TYPES_HEURES) {
    r[t].planifie = Math.round(r[t].planifie * 100) / 100;
    r[t].effectue = Math.round(r[t].effectue * 100) / 100;
  }
  return r;
}

function h(n: number): string {
  return `${String(Math.round(n * 100) / 100).replace(".", ",")} h`;
}

/** Alerte (non bloquante) quand une séance ferait dépasser les heures prévues d'une classe pour ce
 * type : « LSG3-RH : CM prévu 10 h, déjà planifié 10 h — cette séance de 2 h dépasse de 2 h ». */
export function alerteDepassement(
  classe: string,
  type: string,
  heures: Record<TypeHeures, HeuresType>,
  dureeSeance: number,
): string | null {
  const t = typeHeures(type);
  if (!t || dureeSeance <= 0) return null;
  const { prevu, planifie } = heures[t];
  const depasse = planifie + dureeSeance - prevu;
  if (depasse <= 0.001) return null;
  return `${classe} : ${t} prévu ${h(prevu)}, déjà planifié ${h(planifie)} — cette séance de ${h(dureeSeance)} dépasse de ${h(Math.min(depasse, dureeSeance))}.`;
}

export { dureeHeures };
