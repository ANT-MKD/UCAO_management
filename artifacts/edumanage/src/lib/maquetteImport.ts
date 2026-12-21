import * as XLSX from "xlsx";
import {
  getEcs, getUes, upsertEc, upsertUe, type CurriculumImportRow, type EcRecord, type UeRecord,
} from "@/data/curriculumStore";
import { getFiliereById, type FiliereRecord } from "@/data/filiereStore";
import { getNiveaux } from "@/data/niveauStore";
import { getOptionById, optionsDuNiveau, type OptionNiveauRecord } from "@/data/optionNiveauStore";
import { getSemestres } from "@/data/semestreStore";
import { categorieCoursStore } from "@/data/academicSettingsStore";
import { logAudit } from "@/data/studentStore";
import { modeSupabase } from "@/lib/supabase";
import { attendreEnvois } from "@/lib/miroirServeur";
import { normaliser } from "./studentImportExport";
import { nomFichierSur, telechargerXlsx } from "./listeEtudiantsExcel";
import {
  classeurMaquette, classeurModeleMaquette, numeroSemestre, type EnteteMaquette, type FeuilleMaquette,
} from "./maquetteExcel";

/** Importation et exportation de la maquette des UE et des EC.
 *
 * Le fichier suit la maquette officielle (ex. LPIG 2021, maquetteExcel) : une feuille par niveau,
 * un bloc « Semestre N » par semestre, l'UE sur la première ligne de ses EC (cases fusionnées ou
 * laissées vides en dessous), les EC écrits « code : intitulé » et le caractère de l'UE entre
 * parenthèses. L'ancien modèle à plat (une colonne par information, titres en ligne 1) et les
 * tableaux Word ou PDF restent acceptés. Rien n'est enregistré avant l'aperçu : chaque UE et chaque
 * EC est vérifié, une ligne refusée l'est avec son motif.
 *
 * Niveau à options (L3 Sciences de Gestion : MO, RH) : une feuille par option (« Licence 3 MO »),
 * dont la ligne « Spécialité : … » (ou, à défaut, le code à la fin du nom de la feuille) désigne
 * l'option. Une UE présente sous deux options est du tronc commun ; les crédits se comptent par
 * semestre et par option (tronc commun compris). */

// ——— Lecture ———

/** Une ligne de tableau lue, avant toute vérification. */
export interface LigneMaquette {
  feuille: string;
  /** Numéro de ligne dans la feuille (1 = première), pour les motifs de refus. */
  ligne: number;
  /** Numéro du semestre (bloc « Semestre N », ou colonne « Semestre » du modèle à plat). */
  semestre?: number;
  semestreTexte: string;
  codeUe: string;
  ue: string;
  codeEc: string;
  ec: string;
  cm: unknown;
  td: unknown;
  tp: unknown;
  tpe: unknown;
  credits: unknown;
  /** Colonne « Obligatoire » (Oui / Non) de l'ancien modèle à plat. */
  obligatoire: string;
  /** Dernière ligne « Spécialité : … » lue dans la feuille au-dessus de la ligne ("" sinon). */
  specialite: string;
}

export interface EnteteLue {
  diplome?: string;
  domaine?: string;
  mention?: string;
  specialite?: string;
}

export interface LectureMaquette {
  lignes: LigneMaquette[];
  entete: EnteteLue;
  /** Aucun tableau de maquette (titre « Code UE ») trouvé dans le fichier. */
  nonReconnu: boolean;
}

type Champ = "codeUe" | "ue" | "codeEc" | "ec" | "cm" | "td" | "tp" | "tpe" | "vht" | "credits" | "semestre" | "obligatoire";

/** Colonne d'après ses titres (une ou deux lignes, déjà normalisées) ; l'ordre compte :
 * « Éléments constitutifs d'unité » contient « unité » mais désigne l'EC. */
function champDesTitres(titres: string): Champ | undefined {
  const t = ` ${titres} `;
  if (t.includes(" code ue ")) return "codeUe";
  if (t.includes(" code ec ") || t.includes(" code element")) return "codeEc";
  if (/ (element|elements|constitutif|constitutifs|ec|ecue|matiere|matieres) /.test(t)) return "ec";
  if (/ (unite|unites|ue) /.test(t)) return "ue";
  if (/ tpe /.test(t)) return "tpe";
  if (/ cm /.test(t)) return "cm";
  if (/ td /.test(t)) return "td";
  if (/ tp /.test(t)) return "tp";
  if (/ vht /.test(t)) return "vht";
  if (/ (credit|credits|ects) /.test(t)) return "credits";
  if (/ (obligatoire|caractere|nature) /.test(t)) return "obligatoire";
  if (/ semestre /.test(t)) return "semestre";
  return undefined;
}

const texte = (v: unknown) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());

function lireFeuille(nom: string, ws: XLSX.WorkSheet, entete: EnteteLue): { lignes: LigneMaquette[]; tableau: boolean } {
  const lignes: LigneMaquette[] = [];
  if (!ws["!ref"]) return { lignes, tableau: false };
  const zone = XLSX.utils.decode_range(ws["!ref"]);
  const nbCol = zone.e.c + 1;
  // Grille en coordonnées absolues ; une case fusionnée prend la valeur de sa première case
  // (code UE, intitulé et crédits fusionnés sur les EC de l'UE, titres sur deux lignes).
  const grille: unknown[][] = [];
  for (let r = 0; r <= zone.e.r; r++) {
    grille.push(Array.from({ length: nbCol }, (_, c) => (r >= zone.s.r && c >= zone.s.c ? ws[XLSX.utils.encode_cell({ r, c })]?.v ?? "" : "")));
  }
  for (const f of ws["!merges"] ?? []) {
    const valeur = grille[f.s.r]?.[f.s.c] ?? "";
    for (let r = f.s.r; r <= f.e.r; r++) for (let c = f.s.c; c <= f.e.c; c++) if (grille[r]) grille[r][c] = valeur;
  }

  let tableau = false;
  let semestre: { numero: number; texte: string } | undefined;
  let titres: number[] = [];
  let colonnes: Map<number, Champ> | undefined;
  let blocSemestre: { numero: number; texte: string } | undefined;
  let specialite = "";
  for (let r = 0; r < grille.length; r++) {
    const ligne = grille[r];
    const debut = texte(ligne.slice(0, 3).find((v) => texte(v) !== ""));
    const n = normaliser(debut);
    // Les lignes d'en-tête n'ont aucun nombre ; une ligne d'EC a ses heures.
    const sansNombre = !ligne.some((v) => typeof v === "number");
    const info = sansNombre ? /^(diplome|domaine|mention|specialite)\b/.exec(n) : null;
    if (info) {
      const cle = info[1] as keyof EnteteLue;
      const valeur = debut.includes(":") ? debut.slice(debut.indexOf(":") + 1).trim() : debut.replace(/^\S+\s*/, "");
      if (entete[cle] === undefined) entete[cle] = valeur;
      if (cle === "specialite") specialite = valeur;
      colonnes = undefined;
      continue;
    }
    const sem = sansNombre ? /^semestre (\d+)/.exec(n) : null;
    if (sem) {
      semestre = { numero: Number(sem[1]), texte: debut };
      titres = [r];
      colonnes = undefined;
      continue;
    }
    if (ligne.some((v) => normaliser(v) === "code ue")) {
      const avec = [...titres, r];
      colonnes = new Map();
      for (let c = 0; c < nbCol; c++) {
        const t = [...new Set(avec.map((i) => normaliser(grille[i][c])).filter(Boolean))].join(" ");
        const champ = t ? champDesTitres(t) : undefined;
        if (champ && ![...colonnes.values()].includes(champ)) colonnes.set(c, champ);
      }
      blocSemestre = semestre;
      semestre = undefined;
      titres = [];
      tableau = true;
      continue;
    }
    if (semestre) { titres.push(r); continue; }
    if (!colonnes) continue;
    if (/^total( semestre| general|$)/.test(n)) { colonnes = undefined; continue; }
    const v: Partial<Record<Champ, unknown>> = {};
    for (const [c, champ] of colonnes) v[champ] = ligne[c];
    if ([v.codeUe, v.ue, v.codeEc, v.ec].every((x) => texte(x) === "")) continue;
    const semestreTexte = blocSemestre ? blocSemestre.texte : texte(v.semestre);
    lignes.push({
      feuille: nom,
      ligne: r + 1,
      semestre: blocSemestre ? blocSemestre.numero : numeroSemestre(semestreTexte),
      semestreTexte,
      codeUe: texte(v.codeUe),
      ue: texte(v.ue),
      codeEc: texte(v.codeEc),
      ec: texte(v.ec),
      cm: v.cm, td: v.td, tp: v.tp, tpe: v.tpe, credits: v.credits,
      obligatoire: texte(v.obligatoire),
      specialite,
    });
  }
  return { lignes, tableau };
}

/** Lit toutes les feuilles d'un classeur (maquette officielle, modèle ou ancien modèle à plat). */
export function lireClasseurMaquette(donnees: ArrayBuffer | Uint8Array): LectureMaquette {
  const classeur = XLSX.read(donnees, { type: "array" });
  const entete: EnteteLue = {};
  const lignes: LigneMaquette[] = [];
  let tableau = false;
  for (const nom of classeur.SheetNames) {
    const lu = lireFeuille(nom, classeur.Sheets[nom], entete);
    lignes.push(...lu.lignes);
    tableau ||= lu.tableau;
  }
  return { lignes, entete, nonReconnu: !tableau };
}

/** Lignes déjà lues d'un tableau Word ou PDF (mêmes colonnes que l'ancien modèle à plat). */
export function lectureDepuisTableau(source: string, rows: CurriculumImportRow[]): LectureMaquette {
  return {
    entete: {},
    nonReconnu: rows.length === 0,
    lignes: rows.map((r, i) => ({
      feuille: source,
      ligne: i + 2,
      semestre: numeroSemestre(r.semestre ?? ""),
      semestreTexte: r.semestre ?? "",
      codeUe: r.codeUe, ue: r.libelleUe, codeEc: r.codeEc, ec: r.libelleEc,
      cm: r.cm, td: r.td, tp: r.tp, tpe: r.tpe, credits: r.credits || "",
      obligatoire: r.obligatoire === false ? "Non" : "",
      specialite: "",
    })),
  };
}

// ——— Vérification ———

export type EtatMaquette = "nouvelle" | "modifiee" | "inchangee";

export interface EcAnalyse {
  feuille: string;
  ligne: number;
  code: string;
  /** Code donné par l'application (EC écrit sans code dans le fichier). */
  codeAttribue: boolean;
  libelle: string;
  cm: number;
  td: number;
  tp: number;
  tpe: number;
  vht: number;
  existant?: EcRecord;
  etat: EtatMaquette;
}

export interface UeAnalyse {
  feuille: string;
  ligne: number;
  code: string;
  libelle: string;
  type: string;
  credits: number;
  semestre: number;
  semestreAlias: string;
  niveauAlias: string;
  /** Option du niveau (MO, RH) ; absente : tronc commun ou niveau sans option. */
  optionId?: string;
  optionCode?: string;
  ecs: EcAnalyse[];
  existante?: UeRecord;
  etat: EtatMaquette;
}

export interface RefusMaquette {
  feuille: string;
  ligne: number;
  /** Ce qui est refusé, tel qu'écrit dans le fichier (UE ou EC). */
  element: string;
  motif: string;
}

export interface AnalyseMaquette {
  filiereId: string;
  filiereCode: string;
  entete: EnteteLue;
  ues: UeAnalyse[];
  refus: RefusMaquette[];
  avertissements: string[];
  /** Crédits par semestre (toutes les UE du fichier), dans l'ordre des semestres ; un niveau à
   * options a une ligne par option (tronc commun compris). */
  creditsParSemestre: { semestre: number; option?: string; credits: number }[];
  nonReconnu: boolean;
}

/** Caractères qui ne rendent pas l'UE obligatoire (comme le formulaire de l'UE). */
const NON_OBLIGATOIRE = ["Libre", "Optionnelle"];
export const CREDITS_PAR_SEMESTRE = 30;

/** Lignes d'exemple de l'ancien modèle : oubliées dans un fichier, elles seraient importées. */
const EXEMPLES_ANCIEN_MODELE = new Set(["lpig3511", "lpig3512", "lpig3513", "lpig3552"]);
const LIBELLES_EXEMPLES = new Set([
  "concepts et fondamentaux de la poo java", "outils de developpement et poo java", "seminaire machine learning et ia", "anglais technique 5",
]);

function lireNombre(v: unknown): { n: number } | { erreur: string } {
  if (typeof v === "number") return Number.isFinite(v) ? (v < 0 ? { erreur: String(v) } : { n: v }) : { erreur: String(v) };
  const t = texte(v);
  if (t === "") return { n: 0 };
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? { n } : { erreur: t };
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}

/** Intitulé et caractère d'une UE écrite « Bureautique (Obligatoire) ». Une parenthèse qui n'est
 * pas un caractère connu (« Anglais (niveau 2) ») reste dans l'intitulé ; une faute de frappe
 * proche (« Obigatoire ») est corrigée, avec un avertissement. */
function lireIntituleUe(brut: string): { libelle: string; type?: string; corrige?: string } {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(brut);
  if (!m || !m[1].trim()) return { libelle: brut };
  const categories = categorieCoursStore.getAll().map((c) => c.intitule);
  const lu = normaliser(m[2]);
  const exact = categories.find((c) => normaliser(c) === lu);
  if (exact) return { libelle: m[1].trim(), type: exact };
  const proche = lu.length >= 5 ? categories.find((c) => distance(normaliser(c), lu) <= 2) : undefined;
  if (proche) return { libelle: m[1].trim(), type: proche, corrige: m[2].trim() };
  return { libelle: brut };
}

/** « 1INF1101 : Architecture… » → code et intitulé ; le code n'a pas d'espace et contient un
 * chiffre (« Séminaire : Big Data » reste un intitulé). */
function lireIntituleEc(brut: string): { code: string; libelle: string } {
  const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]{0,24})\s*[:：]\s*(.*)$/.exec(brut);
  if (m && /\d/.test(m[1])) return { code: m[1].toUpperCase(), libelle: m[2].trim() };
  return { code: "", libelle: brut.trim() };
}

/** « code : intitulé » d'un EC lu, pour un motif de refus. */
const intituleEcLu = (ec: EcAnalyse) => (ec.code ? `${ec.code} : ${ec.libelle}` : ec.libelle);

interface UeEnCours {
  ue: UeAnalyse;
  /** Options sous lesquelles l'UE est écrite ("" : bloc sans option) — deux options : tronc commun. */
  optionsVues: Set<string>;
  /** Intitulé tel qu'écrit (pour rattacher les lignes suivantes d'une UE sans code). */
  ueBrut: string;
  motif?: string;
  creditsLus: number[];
  lignesRefusees: number;
  typeLu?: string;
}

/** Semestres de la filière par numéro (S5 → 5), avec le niveau qui les porte. */
export function structureFiliere(filiereId: string): Map<number, { alias: string; niveauId: string; niveauAlias: string; niveauNom: string }> {
  const niveaux = getNiveaux().filter((n) => n.filiereId === filiereId);
  const resultat = new Map<number, { alias: string; niveauId: string; niveauAlias: string; niveauNom: string }>();
  for (const s of getSemestres()) {
    const niveau = niveaux.find((n) => n.id === s.niveauId);
    const numero = numeroSemestre(s.alias);
    if (niveau && numero !== undefined && !resultat.has(numero)) {
      resultat.set(numero, { alias: s.alias, niveauId: niveau.id, niveauAlias: niveau.alias, niveauNom: niveau.nom });
    }
  }
  return resultat;
}

/** Option désignée par un bloc d'un niveau à options : la ligne « Spécialité : … » (intitulé ou
 * code de l'option), sinon le code à la fin du nom de la feuille (« Licence 3 MO »). Sans l'une ni
 * l'autre, ou avec la spécialité générale de la filière, le bloc est du tronc commun. */
function optionDuBloc(
  options: OptionNiveauRecord[], specialite: string, feuille: string, specialiteFiliere: string,
): { option?: OptionNiveauRecord } | { erreur: string } {
  const lu = normaliser(specialite);
  const parSpecialite = lu ? options.find((o) => {
    const intitule = normaliser(o.intitule);
    return lu === intitule || lu === normaliser(o.code) || lu.includes(intitule) || (lu.length >= 8 && intitule.includes(lu));
  }) : undefined;
  if (parSpecialite) return { option: parSpecialite };
  const suffixe = normaliser(feuille).split(" ").pop() ?? "";
  const parFeuille = options.find((o) => normaliser(o.code) === suffixe);
  if (parFeuille) return { option: parFeuille };
  if (!lu || lu === normaliser(specialiteFiliere)) return {};
  return {
    erreur: `Spécialité « ${specialite} » inconnue pour ce niveau : options ${options.map((o) => `${o.code} (${o.intitule})`).join(", ")}. `
      + "Corrigez la ligne « Spécialité » ou ajoutez l'option dans Académiques › Niveaux.",
  };
}

/** Vérifie chaque UE et chaque EC lus pour la filière choisie ; rien n'est enregistré. Le semestre
 * par défaut ne sert qu'aux lignes qui n'en indiquent pas (tableau Word ou PDF sans colonne). */
export function analyserMaquette(lecture: LectureMaquette, filiereId: string, semestreParDefaut?: number): AnalyseMaquette {
  const filiere = getFiliereById(filiereId);
  const structure = structureFiliere(filiereId);
  const toutesUes = getUes();
  const tousEcs = getEcs();
  const refus: RefusMaquette[] = [];
  const avertissements: string[] = [];
  const enCours: UeEnCours[] = [];
  /** UE déjà lues, par code et semestre (refusées comprises : leurs autres lignes s'y rattachent). */
  const parCle = new Map<string, UeEnCours>();
  /** Première UE lue pour chaque code (un même code sur deux semestres est refusé). */
  const premiereParCode = new Map<string, UeEnCours>();
  const ecsDuFichier = new Map<string, { ec: EcAnalyse; ue: UeAnalyse }>();
  let courante: UeEnCours | undefined;
  let bloc = "";

  const refuserUe = (u: UeEnCours, motif: string) => { u.motif ??= motif; };

  for (const l of lecture.lignes) {
    const semestre = l.semestre ?? semestreParDefaut;
    const cleBloc = `${l.feuille}|${l.semestre ?? ""}`;
    if (cleBloc !== bloc) { courante = undefined; bloc = cleBloc; }
    const codeUe = l.codeUe.toUpperCase();
    // Option du bloc (niveau à options seulement).
    const placeBloc = semestre !== undefined ? structure.get(semestre) : undefined;
    const optionsNiveau = optionsDuNiveau(placeBloc?.niveauId);
    const optionLue = optionsNiveau.length > 0 ? optionDuBloc(optionsNiveau, l.specialite, l.feuille, filiere?.specialite ?? "") : {};
    const optionBloc = "option" in optionLue ? optionLue.option?.id ?? "" : "";

    // 1. À quelle UE appartient la ligne ?
    let u: UeEnCours | undefined;
    if (!codeUe && !l.ue) {
      u = courante;
      if (!u) {
        refus.push({ feuille: l.feuille, ligne: l.ligne, element: l.ec || l.codeEc, motif: "Aucune UE au-dessus : écrivez le code et l'intitulé de l'UE sur sa première ligne." });
        continue;
      }
    } else if (codeUe && parCle.has(`${codeUe}|${semestre}`)) {
      u = parCle.get(`${codeUe}|${semestre}`)!;
      u.optionsVues.add(optionBloc);
    } else if (!codeUe && courante && !courante.ue.code && l.ue === courante.ueBrut) {
      u = courante;
    } else {
      const lu = lireIntituleUe(l.ue);
      const ue: UeAnalyse = {
        feuille: l.feuille, ligne: l.ligne, code: codeUe, libelle: lu.libelle, type: lu.type ?? "",
        credits: 0, semestre: semestre ?? 0, semestreAlias: "", niveauAlias: "", ecs: [], etat: "nouvelle",
      };
      u = { ue, ueBrut: l.ue, optionsVues: new Set([optionBloc]), creditsLus: [], lignesRefusees: 0, typeLu: lu.corrige };
      enCours.push(u);
      if ("erreur" in optionLue) refuserUe(u, optionLue.erreur);
      const place = semestre !== undefined ? structure.get(semestre) : undefined;
      if (!codeUe) refuserUe(u, "Code UE manquant.");
      else if (premiereParCode.has(codeUe)) {
        const autre = premiereParCode.get(codeUe)!.ue;
        refuserUe(u, `UE ${codeUe} déjà présente au semestre ${autre.semestre} (${autre.feuille}, ligne ${autre.ligne}).`);
      }
      if (!lu.libelle) refuserUe(u, "Intitulé de l'UE manquant.");
      if (semestre === undefined) refuserUe(u, l.semestreTexte ? `Semestre illisible : « ${l.semestreTexte} ».` : "Semestre non indiqué.");
      else if (!place) refuserUe(u, `Le semestre ${semestre} n'existe pas dans la filière ${filiere?.code ?? ""} : créez-le dans Académiques › Semestres.`);
      else { ue.semestreAlias = place.alias; ue.niveauAlias = place.niveauAlias; }
      const ailleurs = codeUe ? toutesUes.find((x) => x.code.toUpperCase() === codeUe && x.filiereId !== filiereId) : undefined;
      if (ailleurs) refuserUe(u, `Code UE déjà utilisé dans la filière ${ailleurs.filiere || "?"} (${ailleurs.libelle}).`);
      ue.existante = codeUe ? toutesUes.find((x) => x.code.toUpperCase() === codeUe && x.filiereId === filiereId) : undefined;
      if (codeUe) {
        parCle.set(`${codeUe}|${semestre}`, u);
        if (!premiereParCode.has(codeUe)) premiereParCode.set(codeUe, u);
      }
      if (codeUe && EXEMPLES_ANCIEN_MODELE.has(normaliser(l.codeEc)) && LIBELLES_EXEMPLES.has(normaliser(l.ec))) {
        refuserUe(u, "Ligne d'exemple de l'ancien modèle : effacez-la.");
      }
    }
    courante = u;

    // 2. Crédits et caractère (ancien modèle : colonne Oui / Non).
    if (texte(l.credits) !== "") {
      const c = lireNombre(l.credits);
      if ("erreur" in c) refuserUe(u, `Crédits illisibles : « ${c.erreur} ».`);
      else u.creditsLus.push(c.n);
    }
    if (!u.ue.type && l.obligatoire) u.ue.type = ["non", "no", "0", "false", "libre"].includes(normaliser(l.obligatoire)) ? "Libre" : "Obligatoire";

    // 3. L'EC de la ligne.
    if (!l.ec && !l.codeEc) continue;
    if (u.motif) { u.lignesRefusees++; continue; }
    const { code, libelle } = l.codeEc ? { code: l.codeEc.toUpperCase(), libelle: l.ec } : lireIntituleEc(l.ec);
    const element = l.ec || l.codeEc;
    if (!libelle) { refus.push({ feuille: l.feuille, ligne: l.ligne, element, motif: "Intitulé de l'EC manquant." }); continue; }
    if (EXEMPLES_ANCIEN_MODELE.has(normaliser(code)) && LIBELLES_EXEMPLES.has(normaliser(libelle))) {
      refus.push({ feuille: l.feuille, ligne: l.ligne, element, motif: "Ligne d'exemple de l'ancien modèle : effacez-la." });
      continue;
    }
    const heures = { CM: lireNombre(l.cm), TD: lireNombre(l.td), TP: lireNombre(l.tp), TPE: lireNombre(l.tpe) };
    const illisible = Object.entries(heures).find(([, h]) => "erreur" in h);
    if (illisible) {
      refus.push({ feuille: l.feuille, ligne: l.ligne, element, motif: `${illisible[0]} illisible : « ${(illisible[1] as { erreur: string }).erreur} » (nombre d'heures, 0 ou plus).` });
      continue;
    }
    const [cm, td, tp, tpe] = Object.values(heures).map((h) => (h as { n: number }).n);
    if (code) {
      const deja = ecsDuFichier.get(code);
      // UE du tronc commun recopiée sous une autre option (feuille « Licence 3 RH » après « MO ») :
      // ses EC sont déjà lus, la ligne n'ajoute rien.
      if (deja && deja.ue === u.ue && deja.ec.feuille !== l.feuille) {
        if (deja.ec.libelle !== libelle || deja.ec.cm !== cm || deja.ec.td !== td || deja.ec.tp !== tp || deja.ec.tpe !== tpe) {
          avertissements.push(`${code} (UE ${u.ue.code} du tronc commun) diffère entre « ${deja.ec.feuille} » et « ${l.feuille} » : la ligne ${deja.ec.ligne} de « ${deja.ec.feuille} » est retenue.`);
        }
        continue;
      }
      if (deja) {
        /** Rang libre pour un code d'EC de l'UE donnée (1GESMO1602, 2GESMO1602…). */
        const rangLibre = (codeVoulu: string, ue: UeAnalyse) => {
          let rang = Number(/^(\d+)/.exec(codeVoulu)?.[1] ?? ue.ecs.length + 1);
          while (ecsDuFichier.has(`${rang}${ue.code}`) || ue.ecs.some((e) => e.code === `${rang}${ue.code}`)) rang++;
          return `${rang}${ue.code}`;
        };
        // La ligne précédente porte un code qui ne reprend pas son UE, celle-ci le reprend : c'est la
        // précédente qui est fautive (ex. 3GESMO1603 écrit sous l'UE GESMO1602).
        if (code.includes(deja.ue.code) || !code.includes(u.ue.code)) {
          refus.push({
            feuille: l.feuille, ligne: l.ligne, element,
            motif: `Code EC ${code} déjà utilisé ligne ${deja.ec.ligne} (« ${deja.ec.libelle} », UE ${deja.ue.code}) : corrigez-le, par exemple ${rangLibre(code, u.ue)}.`,
          });
          continue;
        }
        deja.ue.ecs.splice(deja.ue.ecs.indexOf(deja.ec), 1);
        ecsDuFichier.delete(code);
        refus.push({
          feuille: deja.ec.feuille, ligne: deja.ec.ligne, element: intituleEcLu(deja.ec),
          motif: `Code EC ${code} placé sous l'UE ${deja.ue.code} alors qu'il reprend l'UE ${u.ue.code} (ligne ${l.ligne}, « ${libelle} ») : corrigez-le, par exemple ${rangLibre(code, deja.ue)}.`,
        });
      }
      const autre = tousEcs.find((e) => e.code.toUpperCase() === code && (!u!.ue.existante || e.ueId !== u!.ue.existante.id));
      if (autre) {
        const ueAutre = toutesUes.find((x) => x.id === autre.ueId);
        refus.push({ feuille: l.feuille, ligne: l.ligne, element, motif: `Code EC ${code} déjà utilisé par l'UE ${ueAutre?.code ?? autre.ue}${ueAutre?.filiere ? ` (${ueAutre.filiere})` : ""} : « ${autre.libelle} ».` });
        continue;
      }
    }
    const ec: EcAnalyse = { feuille: l.feuille, ligne: l.ligne, code, codeAttribue: !code, libelle, cm, td, tp, tpe, vht: cm + td + tp + tpe, etat: "nouvelle" };
    u.ue.ecs.push(ec);
    if (code) ecsDuFichier.set(code, { ec, ue: u.ue });
  }

  // 4. Fin de lecture : crédits, codes à attribuer, comparaison avec la base.
  const pris = new Set([...ecsDuFichier.keys()]);
  const ues: UeAnalyse[] = [];
  for (const u of enCours) {
    const { ue } = u;
    const valeurs = [...new Set(u.creditsLus)];
    if (!u.motif && valeurs.length === 0) refuserUe(u, "Crédits de l'UE manquants.");
    else if (!u.motif && valeurs.length > 1) refuserUe(u, `Crédits différents d'une ligne à l'autre (${valeurs.join(" et ")}).`);
    else if (!u.motif && valeurs[0] <= 0) refuserUe(u, "Crédits de l'UE manquants (0).");
    ue.credits = valeurs[0] ?? 0;
    if (u.motif) {
      const ecsPerdus = u.lignesRefusees + ue.ecs.length;
      refus.push({
        feuille: ue.feuille, ligne: ue.ligne, element: [ue.code, ue.libelle].filter(Boolean).join(" — ") || "UE",
        motif: `${u.motif}${ecsPerdus > 0 ? ` L'UE et ses ${ecsPerdus} EC ne sont pas enregistrés.` : ""}`,
      });
      continue;
    }
    if (u.typeLu) avertissements.push(`${ue.code} : caractère « ${u.typeLu} » lu comme « ${ue.type} ».`);
    ue.type ||= ue.existante?.type || "Obligatoire";
    // Une seule option : UE de cette option ; deux options (ou un bloc sans option) : tronc commun.
    const vues = [...u.optionsVues];
    if (vues.length === 1 && vues[0]) {
      ue.optionId = vues[0];
      ue.optionCode = getOptionById(vues[0])?.code;
    }

    const attribues: string[] = [];
    ue.ecs.forEach((ec, i) => {
      if (ec.code) {
        if (!ec.code.includes(ue.code)) avertissements.push(`${ec.code} (${ec.libelle}) ne reprend pas le code de son UE ${ue.code} : vérifiez-le.`);
        return;
      }
      const existantsUe = new Set(tousEcs.filter((e) => e.ueId === ue.existante?.id).map((e) => e.code.toUpperCase()));
      const occupe = (c: string) => pris.has(c) || (tousEcs.some((e) => e.code.toUpperCase() === c) && !existantsUe.has(c));
      let rang = i + 1;
      while (occupe(`${rang}${ue.code}`)) rang++;
      ec.code = `${rang}${ue.code}`;
      pris.add(ec.code);
      attribues.push(ec.code);
    });
    if (attribues.length) avertissements.push(`${ue.code} : code${attribues.length > 1 ? "s" : ""} attribué${attribues.length > 1 ? "s" : ""} aux EC écrits sans code : ${attribues.join(", ")}.`);

    const ex = ue.existante;
    if (ex) {
      if (ex.semestre && ex.semestre !== ue.semestreAlias) avertissements.push(`${ue.code} passe du semestre ${ex.semestre} au semestre ${ue.semestreAlias}.`);
      const pareil = ex.libelle === ue.libelle && ex.credits === ue.credits && ex.type === ue.type && ex.semestre === ue.semestreAlias && ex.niveau === ue.niveauAlias
        && (ex.optionId ?? "") === (ue.optionId ?? "");
      if ((ex.optionId ?? "") !== (ue.optionId ?? "")) {
        avertissements.push(`${ue.code} passe ${ue.optionCode ? `dans l'option ${ue.optionCode}` : "au tronc commun"}${ex.optionId ? ` (avant : ${getOptionById(ex.optionId)?.code ?? "autre option"})` : ""}.`);
      }
      ue.etat = pareil ? "inchangee" : "modifiee";
    }
    for (const ec of ue.ecs) {
      ec.existant = ex ? tousEcs.find((e) => e.ueId === ex.id && e.code.toUpperCase() === ec.code) : undefined;
      const e = ec.existant;
      if (e) {
        ec.etat = e.libelle === ec.libelle && e.volCm === ec.cm && e.volTd === ec.td && e.volTp === ec.tp && e.volTpe === ec.tpe ? "inchangee" : "modifiee";
      }
    }
    ues.push(ue);
  }

  // Crédits par semestre ; niveau à options : par option, tronc commun compris (UE refusées
  // comprises, comme avant, pour que l'écart se voie).
  const creditsParSemestre: { semestre: number; option?: string; credits: number }[] = [];
  const numeros = [...new Set(enCours.map((u) => u.ue.semestre).filter(Boolean))].sort((a, b) => a - b);
  for (const numero of numeros) {
    const uesSemestre = enCours.filter((u) => u.ue.semestre === numero);
    const options = optionsDuNiveau(structure.get(numero)?.niveauId);
    const optionDe = (u: UeEnCours) => {
      const vues = [...u.optionsVues];
      return vues.length === 1 ? vues[0] : "";
    };
    if (options.length === 0) {
      creditsParSemestre.push({ semestre: numero, credits: uesSemestre.reduce((t, u) => t + (u.ue.credits || 0), 0) });
      continue;
    }
    for (const option of options) {
      const credits = uesSemestre.filter((u) => !optionDe(u) || optionDe(u) === option.id).reduce((t, u) => t + (u.ue.credits || 0), 0);
      if (credits > 0 || uesSemestre.some((u) => optionDe(u) === option.id)) creditsParSemestre.push({ semestre: numero, option: option.code, credits });
    }
    if (!creditsParSemestre.some((c) => c.semestre === numero)) {
      creditsParSemestre.push({ semestre: numero, credits: uesSemestre.reduce((t, u) => t + (u.ue.credits || 0), 0) });
    }
  }
  avertissements.unshift(...creditsParSemestre
    .filter(({ credits }) => credits !== CREDITS_PAR_SEMESTRE)
    .map(({ semestre, option, credits }) => `Semestre ${semestre}${option ? ` (option ${option})` : ""} : ${credits} crédits au lieu de ${CREDITS_PAR_SEMESTRE}.`));

  const ordreFeuilles = [...new Set(lecture.lignes.map((l) => l.feuille))];
  refus.sort((a, b) => ordreFeuilles.indexOf(a.feuille) - ordreFeuilles.indexOf(b.feuille) || a.ligne - b.ligne);
  return {
    filiereId,
    filiereCode: filiere?.code ?? "",
    entete: lecture.entete,
    ues,
    refus,
    avertissements,
    creditsParSemestre,
    nonReconnu: lecture.nonReconnu,
  };
}

/** Lit et vérifie un fichier Excel, Word ou PDF. */
export async function analyserFichierMaquette(fichier: File, filiereId: string, semestreParDefaut?: number): Promise<AnalyseMaquette> {
  const extension = fichier.name.split(".").pop()?.toLowerCase() ?? "";
  let lecture: LectureMaquette;
  if (extension === "xlsx" || extension === "xls") {
    lecture = lireClasseurMaquette(new Uint8Array(await fichier.arrayBuffer()));
  } else if (extension === "docx" || extension === "pdf") {
    const { parseCurriculumWord, parseCurriculumPdf } = await import("./curriculumImport");
    const rows = extension === "docx" ? await parseCurriculumWord(fichier) : await parseCurriculumPdf(fichier);
    lecture = lectureDepuisTableau(extension === "docx" ? "Word" : "PDF", rows);
  } else if (extension === "doc") {
    throw new Error("Le format .doc (Word 97-2003) n'est pas pris en charge : enregistrez le document au format .docx puis réessayez.");
  } else {
    throw new Error("Format non reconnu : utilisez un fichier Excel (.xlsx), Word (.docx) ou PDF.");
  }
  return analyserMaquette(lecture, filiereId, semestreParDefaut);
}

// ——— Enregistrement ———

export interface BilanMaquette {
  uesCreees: number;
  uesModifiees: number;
  ecsCrees: number;
  ecsModifies: number;
  inchanges: number;
}

/** Enregistre les UE et EC acceptés. Une UE déjà présente (même code, même filière) est mise à
 * jour ; ce que le fichier ne contient pas (description, seuil de repêchage, responsable, intitulé
 * abrégé et poids d'un EC) est gardé. Un EC nouveau pèse autant que les autres EC de son UE. */
export async function importerMaquette(analyse: AnalyseMaquette, acteurId: string, nomFichier = ""): Promise<BilanMaquette> {
  const filiere: FiliereRecord | undefined = getFiliereById(analyse.filiereId);
  const bilan: BilanMaquette = { uesCreees: 0, uesModifiees: 0, ecsCrees: 0, ecsModifies: 0, inchanges: 0 };
  let premiere: string | undefined;
  for (const ue of analyse.ues) {
    const ex = ue.existante;
    let enregistree = ex;
    if (ue.etat !== "inchangee" || !ex) {
      enregistree = upsertUe({
        code: ue.code,
        libelle: ue.libelle,
        credits: ue.credits,
        filiere: filiere?.code ?? analyse.filiereCode,
        filiereId: analyse.filiereId,
        niveau: ue.niveauAlias,
        semestre: ue.semestreAlias,
        optionId: ue.optionId,
        type: ue.type,
        obligatoire: !NON_OBLIGATOIRE.includes(ue.type),
        description: ex?.description ?? "",
        seuilRepechage: ex?.seuilRepechage,
      }, ex?.id);
      if (ex) bilan.uesModifiees++;
      else bilan.uesCreees++;
    } else bilan.inchanges++;
    premiere ??= enregistree!.id;
    for (const ec of ue.ecs) {
      if (ec.etat === "inchangee") { bilan.inchanges++; continue; }
      const e = ec.existant;
      upsertEc({
        code: ec.code,
        libelle: ec.libelle,
        abrege: e?.abrege,
        ueId: enregistree!.id,
        credits: e?.credits ?? ue.credits,
        volCm: ec.cm,
        volTd: ec.td,
        volTp: ec.tp,
        volTpe: ec.tpe,
        responsable: e?.responsable ?? "",
        responsableId: e?.responsableId,
      }, e?.id);
      if (e) bilan.ecsModifies++;
      else bilan.ecsCrees++;
    }
  }
  const ecrits = bilan.uesCreees + bilan.uesModifiees + bilan.ecsCrees + bilan.ecsModifies;
  if (ecrits > 0 && premiere) {
    logAudit(acteurId, "import_maquette", "ue", premiere,
      `${analyse.filiereCode} : ${bilan.uesCreees} UE créée(s), ${bilan.uesModifiees} modifiée(s), ${bilan.ecsCrees} EC créé(s), ${bilan.ecsModifies} modifié(s)${nomFichier ? ` — ${nomFichier}` : ""}`);
    if (modeSupabase) await attendreEnvois();
  }
  return bilan;
}

// ——— Modèle et exportation ———

/** En-tête d'une feuille ; celle d'une option porte l'intitulé de l'option en spécialité (c'est
 * ce qui désigne l'option à la relecture). */
function enteteFiliere(filiere: FiliereRecord | undefined, institut: string, option?: OptionNiveauRecord): EnteteMaquette {
  return {
    institut,
    diplome: (filiere?.nom ?? "").toUpperCase(),
    domaine: filiere?.domaine ?? "",
    mention: filiere?.mention ?? "",
    specialite: option ? option.intitule.toUpperCase() : filiere?.specialite ?? "",
  };
}

const parCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code, "fr", { numeric: true });

/** Feuilles de la maquette exportée : une par filière et par niveau (une par option pour un niveau
 * à options, tronc commun recopié dans chacune), les UE triées par code et les EC par code
 * (1INF1101, 2INF1101…). */
export function feuillesMaquette(ues: UeRecord[], ecs: EcRecord[], institut: string): FeuilleMaquette[] {
  const filieres = [...new Set(ues.map((u) => u.filiereId))];
  const feuilles: FeuilleMaquette[] = [];
  for (const filiereId of filieres) {
    const filiere = getFiliereById(filiereId);
    const niveaux = getNiveaux().filter((n) => n.filiereId === filiereId);
    const uesFiliere = ues.filter((u) => u.filiereId === filiereId);
    const aliasNiveaux = [...new Set(uesFiliere.map((u) => u.niveau))].sort((a, b) => a.localeCompare(b, "fr", { numeric: true }));
    for (const alias of aliasNiveaux) {
      const niveau = niveaux.find((n) => n.alias === alias);
      const nomNiveau = niveau?.nom || alias || "Maquette";
      const tousUesNiveau = uesFiliere.filter((u) => u.niveau === alias);
      const options = optionsDuNiveau(niveau?.id);
      const parties: { option?: OptionNiveauRecord; ues: UeRecord[] }[] = options.length === 0
        ? [{ ues: tousUesNiveau }]
        : options
          .map((option) => ({ option, ues: tousUesNiveau.filter((u) => !u.optionId || u.optionId === option.id) }))
          .filter((p) => p.ues.length > 0);
      for (const { option, ues: uesNiveau } of parties) {
        const numeros = [...new Set(uesNiveau.map((u) => numeroSemestre(u.semestre) ?? 0))].sort((a, b) => a - b);
        const nomFeuille = option ? `${nomNiveau} ${option.code}` : nomNiveau;
        feuilles.push({
          nom: filieres.length > 1 ? `${filiere?.code ?? ""} ${nomFeuille}` : nomFeuille,
          entete: enteteFiliere(filiere, institut, option),
          semestres: numeros.map((numero) => ({
            numero,
            ues: uesNiveau.filter((u) => (numeroSemestre(u.semestre) ?? 0) === numero).sort(parCode).map((u) => ({
              code: u.code,
              libelle: u.libelle,
              type: u.type,
              credits: u.credits,
              ecs: ecs.filter((e) => e.ueId === u.id).sort(parCode).map((e) => ({
                code: e.code, libelle: e.libelle, cm: e.volCm, td: e.volTd, tp: e.volTp, tpe: e.volTpe,
              })),
            })),
          })),
        });
      }
    }
  }
  return feuilles;
}

export async function exporterMaquette(ues: UeRecord[], ecs: EcRecord[], institut: string, editeLe = new Date()): Promise<void> {
  const feuilles = feuillesMaquette(ues, ecs, institut);
  const codes = [...new Set(ues.map((u) => u.filiere).filter(Boolean))];
  const contenu = await classeurMaquette(feuilles, editeLe);
  telechargerXlsx(contenu, `maquette-${nomFichierSur(codes.length === 1 ? codes[0] : "ue-ec")}-${nomFichierSur(editeLe.toISOString().slice(0, 10))}.xlsx`);
}

/** Feuilles du modèle vide d'une filière : ses niveaux et ses semestres, tels que créés dans
 * Académiques. */
export function feuillesModele(filiereId: string, institut: string): { nom: string; entete: EnteteMaquette; semestres: number[] }[] {
  const filiere = getFiliereById(filiereId);
  const structure = structureFiliere(filiereId);
  if (!filiere) throw new Error("Choisissez d'abord une filière.");
  if (structure.size === 0) {
    throw new Error(`La filière ${filiere.code} n'a pas encore de niveaux ni de semestres : créez-les dans Académiques avant de télécharger le modèle.`);
  }
  const niveaux = new Map<string, { niveauId: string; semestres: number[] }>();
  for (const [numero, s] of [...structure].sort(([a], [b]) => a - b)) {
    const nom = s.niveauNom || s.niveauAlias;
    niveaux.set(nom, { niveauId: s.niveauId, semestres: [...(niveaux.get(nom)?.semestres ?? []), numero] });
  }
  // Niveau à options : une feuille par option (« Licence 3 MO »), sa spécialité en en-tête.
  return [...niveaux].flatMap(([nom, { niveauId, semestres }]) => {
    const options = optionsDuNiveau(niveauId);
    if (options.length === 0) return [{ nom, entete: enteteFiliere(filiere, institut), semestres }];
    return options.map((option) => ({ nom: `${nom} ${option.code}`, entete: enteteFiliere(filiere, institut, option), semestres }));
  });
}

export async function telechargerModeleMaquette(filiereId: string, institut: string): Promise<void> {
  const feuilles = feuillesModele(filiereId, institut);
  const contenu = await classeurModeleMaquette(feuilles);
  telechargerXlsx(contenu, `modele-maquette-${nomFichierSur(getFiliereById(filiereId)?.code ?? "filiere")}.xlsx`);
}
