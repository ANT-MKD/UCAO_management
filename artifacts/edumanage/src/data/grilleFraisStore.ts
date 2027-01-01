import { ecrireStockage, lireStockage } from "@/lib/stockageLocal";
import { getAnneesAcademiques } from "./studentStore";
import { decalerDeNAns, premiereAnneeCivile } from "@/lib/anneeAcademique";

const STORAGE_KEY = "edumanage-grille-frais-v1";

export type ModaliteFrais = "avant_inscription" | "echeances";

export interface EcheancePersonnalisee {
  date: string;
  montant: number;
}

export interface LigneGrilleFrais {
  id: string;
  /** Référence vers financeSettingsStore.typeFraisStore — source de vérité du libellé.
   * Optionnel pour rester compatible avec les lignes créées avant cette liaison (import Excel,
   * anciennes grilles) : dans ce cas `intitule` reste le seul libellé disponible. */
  typeFraisId?: string;
  intitule: string;
  montant: number;
  modalite: ModaliteFrais;
  nbEcheances?: number;
  /** Date de la première échéance — date complète ISO ("2026-11-10"). Les lignes saisies avant le
   * passage à la date complète gardent l'ancien format "JJ/MM", résolu via resoudreDateGrille().
   * Absente = échéances mensuelles consécutives se terminant à dateLimite. Présente = les échéances
   * tombent le même jour du mois à partir de cette date, sans dépasser dateLimite. */
  dateDebut?: string;
  /** Date de la dernière échéance — date complète ISO, ou "JJ/MM" pour les lignes anciennes. */
  dateLimite?: string;
  /** Échéances définies manuellement (date + montant chacune) — remplace le partage automatique
   * par nbEcheances/dateLimite quand présent. La somme doit égaler `montant`. */
  echeancesPersonnalisees?: EcheancePersonnalisee[];
  /** Payée une seule fois dans la scolarité : elle n'est pas refacturée à un ancien. Absent =
   * déduit de l'intitulé (voir payeeUneSeuleFois). */
  uneSeuleFois?: boolean;
}

/** Ligne payée une seule fois dans la scolarité : la case de la grille, sinon un intitulé qui le dit
 * (« Inscription unique »). */
export function payeeUneSeuleFois(ligne: Pick<LigneGrilleFrais, "intitule" | "uneSeuleFois">): boolean {
  return ligne.uneSeuleFois ?? /\bunique\b/i.test(ligne.intitule);
}

export interface GrilleFraisRecord {
  id: string;
  filiereId: string;
  niveau: string;
  annee: string;
  modeleFraisId: string;
  lignes: LigneGrilleFrais[];
}

export function makeGrilleFraisId(filiereId: string, niveau: string, annee: string, modeleFraisId: string): string {
  return `${filiereId}:${niveau}:${annee}:${modeleFraisId}`;
}

export interface EcheanceCalculee {
  /** Position 1-based parmi les échéances de la ligne (ex: 3 sur 8). */
  index: number;
  date: string;
  montant: number;
  /** La grille ne donne pas de date : `date` vaut aujourd'hui, à ne pas présenter comme l'échéance. */
  dateADefinir?: true;
}

/** Même jour, `mois` mois plus tard (ou plus tôt) ; le 31 devient le dernier jour d'un mois court. */
function decalerMois(iso: string, mois: number): string {
  const [annee, m, jour] = iso.split("-").map(Number);
  const rang = annee * 12 + (m - 1) + mois;
  const an = Math.floor(rang / 12);
  const moisCible = rang - an * 12;
  const dernierJour = new Date(Date.UTC(an, moisCible + 1, 0)).getUTCDate();
  return `${String(an).padStart(4, "0")}-${String(moisCible + 1).padStart(2, "0")}-${String(Math.min(jour, dernierJour)).padStart(2, "0")}`;
}

/** `n` échéances le même jour du mois à partir de `debut` : chaque mois, ou tous les 2, 3… mois si
 * la période le permet (3 échéances du 10/11 au 10/05 : 10/11, 10/02, 10/05), sans dépasser `fin`.
 * Undefined si la période est trop courte pour `n` mois différents. */
function echeancesMemeJour(debut: string, fin: string | undefined, n: number): string[] | undefined {
  let pas = 1;
  if (fin) {
    const rang = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));
    const ecart = rang(fin) - rang(debut);
    const moisPleins = decalerMois(debut, ecart) <= fin ? ecart : ecart - 1;
    pas = Math.floor(moisPleins / (n - 1));
  }
  return pas >= 1 ? Array.from({ length: n }, (_, i) => decalerMois(debut, i * pas)) : undefined;
}

/** Répartit `total` en `n` parts entières, en ajoutant le reliquat d'arrondi aux premières parts. */
function splitMontantEgal(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const remainder = total - base * n;
  return Array.from({ length: n }, (_, i) => (i < remainder ? base + 1 : base));
}

/** Répartit `n` dates uniformément entre `startIso` et `endIso` inclus (la première échéance
 * tombe sur la date de début, la dernière sur la date de fin). */
function evenlySpacedDates(startIso: string, endIso: string, n: number): string[] {
  if (n <= 1) return [endIso];
  const start = new Date(`${startIso}T12:00:00`).getTime();
  const end = new Date(`${endIso}T12:00:00`).getTime();
  const step = (end - start) / (n - 1);
  return Array.from({ length: n }, (_, i) => new Date(start + step * i).toISOString().slice(0, 10));
}

export function estDateIso(valeur: string | undefined): boolean {
  return !!valeur && /^\d{4}-\d{2}-\d{2}$/.test(valeur);
}

/** Période couverte par une année scolaire : ses dates réelles de rentrée et de fin quand elles
 * sont renseignées (Années académiques), sinon 1er septembre → 31 août. */
export function periodeAnneeScolaire(anneeScolaire: string): { debut: string; fin: string; definie: boolean } | undefined {
  const record = getAnneesAcademiques().find((a) => a.libelle === anneeScolaire);
  if (record?.dateDebut && record.dateFin) return { debut: record.dateDebut, fin: record.dateFin, definie: true };
  const an1 = premiereAnneeCivile(anneeScolaire);
  if (!Number.isFinite(an1)) return undefined;
  return { debut: `${an1}-09-01`, fin: `${an1 + 1}-08-31`, definie: false };
}

/** Date réelle (ISO) d'une date de ligne grille. Une date complète est renvoyée telle quelle ; une
 * date ancienne "JJ/MM" est rattachée à l'année scolaire : les mois à partir du mois de rentrée
 * tombent sur la première année civile, les autres sur la seconde (rentrée en novembre → novembre
 * et décembre en 2026, janvier à octobre en 2027 pour 2026-2027). */
export function resoudreDateGrille(anneeScolaire: string, valeur: string): string | undefined {
  if (estDateIso(valeur)) return valeur;
  const [jourStr, moisStr] = valeur.split("/");
  const jour = Number(jourStr);
  const mois = Number(moisStr);
  const an1 = premiereAnneeCivile(anneeScolaire);
  if (!jour || !mois || !Number.isFinite(an1)) return undefined;
  const periode = periodeAnneeScolaire(anneeScolaire);
  const moisRentree = periode ? Number(periode.debut.slice(5, 7)) : 9;
  const annee = mois >= moisRentree ? an1 : an1 + 1;
  return `${annee}-${String(mois).padStart(2, "0")}-${String(jour).padStart(2, "0")}`;
}

/** Normalise une date saisie ou importée : ISO, "JJ/MM/AAAA" et numéro de série Excel deviennent
 * une date ISO ; "JJ/MM" (ancien format) est conservé tel quel. Renvoie undefined si illisible. */
export function normaliserDateGrille(valeur: unknown): string | undefined {
  if (typeof valeur === "number" && valeur > 0) {
    // Numéro de série Excel (jours depuis le 30/12/1899).
    return new Date(Date.UTC(1899, 11, 30) + Math.round(valeur) * 86400000).toISOString().slice(0, 10);
  }
  const txt = String(valeur ?? "").trim();
  if (!txt) return undefined;
  if (estDateIso(txt)) return txt;
  const complet = txt.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (complet) return `${complet[3]}-${complet[2].padStart(2, "0")}-${complet[1].padStart(2, "0")}`;
  const court = txt.match(/^(\d{1,2})[/.-](\d{1,2})$/);
  if (court) return `${court[1].padStart(2, "0")}/${court[2].padStart(2, "0")}`;
  return undefined;
}

/** Affichage d'une date de ligne grille : "10/06/2027" pour une date complète, "10/06" sinon. */
export function formatDateGrille(valeur: string | undefined): string {
  if (!valeur) return "";
  if (estDateIso(valeur)) return `${valeur.slice(8, 10)}/${valeur.slice(5, 7)}/${valeur.slice(0, 4)}`;
  return valeur;
}

/** Recopie une ligne vers une autre année scolaire en décalant ses dates complètes (début, fin,
 * échéances personnalisées) du même nombre d'années. Les dates anciennes "JJ/MM" n'ont pas
 * d'année : elles se rattachent d'elles-mêmes à la nouvelle année. */
export function decalerLigneGrille(ligne: LigneGrilleFrais, nbAnnees: number): LigneGrilleFrais {
  if (nbAnnees === 0) return { ...ligne };
  const decaler = (d?: string) => (d && estDateIso(d) ? decalerDeNAns(d, nbAnnees) : d);
  return {
    ...ligne,
    dateDebut: decaler(ligne.dateDebut),
    dateLimite: decaler(ligne.dateLimite),
    echeancesPersonnalisees: ligne.echeancesPersonnalisees?.map((e) => ({ ...e, date: decaler(e.date) ?? e.date })),
  };
}

/** Nombre d'échéances effectif d'une ligne — la longueur des échéances personnalisées si elles
 * existent, sinon nbEcheances. Sert à afficher "Échéance X/Y" de façon cohérente dans les deux cas. */
export function nbEcheancesEffectif(ligne: LigneGrilleFrais): number {
  return ligne.echeancesPersonnalisees?.length ?? ligne.nbEcheances ?? 1;
}

/** Calcule les échéances réelles (date + montant) d'une ligne en modalité "echeances". Les échéances
 * personnalisées (date + montant) priment. Sinon le montant est réparti sur nbEcheances :
 * - avec une dateDebut, le même jour du mois à partir d'elle (voir echeancesMemeJour) ; si la période
 *   est trop courte pour cela, à intervalles égaux entre dateDebut et dateLimite ;
 * - sans dateDebut, chaque mois en remontant depuis dateLimite.
 * Sans aucune date, une échéance unique « à définir ». */
export function calculerEcheances(ligne: LigneGrilleFrais, anneeScolaire: string): EcheanceCalculee[] {
  if (ligne.echeancesPersonnalisees && ligne.echeancesPersonnalisees.length > 0) {
    return ligne.echeancesPersonnalisees.map((e, i) => ({ index: i + 1, date: e.date, montant: e.montant, ...(e.date ? {} : { dateADefinir: true as const }) }));
  }
  const n = Math.max(1, ligne.nbEcheances ?? 1);
  const debut = ligne.dateDebut ? resoudreDateGrille(anneeScolaire, ligne.dateDebut) : undefined;
  const fin = ligne.dateLimite ? resoudreDateGrille(anneeScolaire, ligne.dateLimite) : undefined;
  if (!debut && !fin) {
    return [{ index: 1, date: new Date().toISOString().slice(0, 10), montant: ligne.montant, dateADefinir: true }];
  }
  if (n === 1) return [{ index: 1, date: fin ?? debut!, montant: ligne.montant }];
  const dates = debut
    ? echeancesMemeJour(debut, fin, n) ?? evenlySpacedDates(debut, fin!, n)
    : Array.from({ length: n }, (_, i) => decalerMois(fin!, i - (n - 1)));
  return splitMontantEgal(ligne.montant, n).map((montant, i) => ({ index: i + 1, date: dates[i], montant }));
}

/** Aucune grille préchargée : chaque grille est saisie (ou importée) par l'administration. */
function seed(): GrilleFraisRecord[] {
  return [];
}

/** Grille de démonstration autrefois préchargée (filière inexistante « f1 », montants inventés) :
 * retirée aussi des navigateurs qui l'avaient déjà enregistrée. */
const ANCIENNE_GRILLE_DEMO_ID = makeGrilleFraisId("f1", "L3", "2025-2026", "mf-seed-2");

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

function load(): GrilleFraisRecord[] {
  if (typeof window === "undefined") return seed();
  try {
    const raw = lireStockage(STORAGE_KEY);
    if (!raw) return seed();
    return (JSON.parse(raw) as GrilleFraisRecord[]).filter((g) => g.id !== ANCIENNE_GRILLE_DEMO_ID);
  } catch {
    return seed();
  }
}

let store: GrilleFraisRecord[] = load();

function persist() {
  // Nouvelle référence de tableau : useSyncExternalStore compare par
  // Object.is et ne re-rend pas si getGrillesFrais() renvoie la même référence.
  store = store.slice();
  if (typeof window !== "undefined") {
    ecrireStockage(STORAGE_KEY, JSON.stringify(store));
  }
  notify();
}

export function subscribeGrillesFrais(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getGrillesFrais(): GrilleFraisRecord[] {
  return store;
}

/** Grilles de la base (avec Supabase). */
export function remplacerGrillesFrais(records: GrilleFraisRecord[]) {
  store = records;
  persist();
}

export function getGrilleFrais(filiereId: string, niveau: string, annee: string, modeleFraisId: string): GrilleFraisRecord | undefined {
  return store.find((g) => g.id === makeGrilleFraisId(filiereId, niveau, annee, modeleFraisId));
}

/** Modèles de frais pour lesquels une grille (avec au moins une ligne) est configurée pour cette filière/niveau/année. */
export function getModelesFraisDisponibles(filiereId: string, niveau: string, annee: string): string[] {
  return store
    .filter((g) => g.filiereId === filiereId && g.niveau === niveau && g.annee === annee && g.lignes.length > 0)
    .map((g) => g.modeleFraisId);
}

export interface UpsertGrilleFraisPayload {
  filiereId: string;
  niveau: string;
  annee: string;
  modeleFraisId: string;
  lignes: LigneGrilleFrais[];
}

/** Remplace intégralement la grille tarifaire pour cette combinaison filière/niveau/année/modèle de frais. */
export function upsertGrilleFrais(payload: UpsertGrilleFraisPayload): GrilleFraisRecord {
  const id = makeGrilleFraisId(payload.filiereId, payload.niveau, payload.annee, payload.modeleFraisId);
  const record: GrilleFraisRecord = {
    id,
    filiereId: payload.filiereId,
    niveau: payload.niveau,
    annee: payload.annee,
    modeleFraisId: payload.modeleFraisId,
    lignes: payload.lignes,
  };
  const idx = store.findIndex((g) => g.id === id);
  if (idx >= 0) store[idx] = record;
  else store.push(record);
  persist();
  return record;
}

export function makeLigneGrilleFraisId(): string {
  return `lgf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Combinaison visée par une duplication de grille. */
export interface CibleDuplicationGrille {
  filiereId: string;
  niveau: string;
  annee: string;
  modeleFraisId: string;
}

/** Niveau proposé quand la filière cible d'une duplication change : le même niveau s'il existe
 * dans la nouvelle filière (L1 → L1), sinon le premier de ses niveaux. Jamais une valeur vide tant
 * que la filière a des niveaux : la liste ne doit pas afficher un niveau que le formulaire ne
 * retient pas (le bouton « Dupliquer » restait alors grisé). */
export function niveauPourFiliere(
  niveaux: readonly { filiereId: string; alias: string }[],
  filiereId: string,
  souhaite: string,
): string {
  const dispo = niveaux.filter((n) => n.filiereId === filiereId);
  return dispo.find((n) => n.alias === souhaite)?.alias ?? dispo[0]?.alias ?? "";
}

/** Recopie les lignes d'une grille vers une autre combinaison : nouveaux identifiants de ligne,
 * dates complètes décalées du nombre d'années qui sépare les deux années scolaires. Une grille
 * déjà présente sur la combinaison cible est remplacée. Refuse une cible incomplète, identique à
 * la source ou dans une année clôturée (la base refuserait l'écriture). */
export function dupliquerGrilleFrais(source: GrilleFraisRecord, cible: CibleDuplicationGrille): GrilleFraisRecord {
  if (!cible.filiereId || !cible.niveau || !cible.annee || !cible.modeleFraisId) {
    throw new Error("Choisissez la filière, le niveau, l'année et le modèle de frais de la copie.");
  }
  const idSource = makeGrilleFraisId(source.filiereId, source.niveau, source.annee, source.modeleFraisId);
  if (makeGrilleFraisId(cible.filiereId, cible.niveau, cible.annee, cible.modeleFraisId) === idSource) {
    throw new Error("La copie doit viser une combinaison différente de la grille source.");
  }
  if (getAnneesAcademiques().find((a) => a.libelle === cible.annee)?.cloturee) {
    throw new Error(`L'année ${cible.annee} est clôturée : ses grilles ne peuvent plus être modifiées.`);
  }
  const ecart = premiereAnneeCivile(cible.annee) - premiereAnneeCivile(source.annee) || 0;
  return upsertGrilleFrais({
    ...cible,
    lignes: source.lignes.map((l) => ({ ...decalerLigneGrille(l, ecart), id: makeLigneGrilleFraisId() })),
  });
}

/** Supprime intégralement une grille tarifaire (combinaison filière/niveau/année/modèle de frais). */
export function supprimerGrilleFrais(id: string): void {
  store = store.filter((g) => g.id !== id);
  persist();
}
