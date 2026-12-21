import * as XLSX from "xlsx";
import { FILIERES, NIVEAUX } from "@/data/mockData";
import { getClasses, type ClassePedagogiqueRecord } from "@/data/structureStore";
import {
  dateIsoValide, getEtudiants, getUserAccounts, logAudit, registerNewEtudiant, type EtudiantRecord, type NewEtudiantPayload,
} from "@/data/studentStore";
import { ouvrirCompteEtudiant, reserverMatricule } from "@/data/inscriptionEtudiant";
import { emailValide, telephoneValide } from "@/lib/telephone";
import {
  classeurListes, classeurModele, enteteDeClasse, ligneDeEtudiant, nomFichierSur, telechargerXlsx, type FeuilleListe,
} from "./listeEtudiantsExcel";

/** Importation et exportation des listes d'étudiants.
 *
 * Le fichier suit le modèle « Etudiants inscrits » (listeEtudiantsExcel) : son en-tête donne la
 * classe (année scolaire, programme, niveau, classe), son tableau un étudiant par ligne. L'ancien
 * modèle (titres en ligne 1, filière, niveau et année sur chaque ligne) reste accepté.
 *
 * Chaque colonne est reconnue par son titre exact (« Nom » n'est jamais « Prénom »), chaque ligne
 * est vérifiée avant toute inscription, et une ligne refusée l'est avec son motif. */

// ——— Lecture des titres ———

const DIACRITIQUES = /[\u0300-\u036f]/g;

/** « N° Tél », « Date de naissance (AAAA-MM-JJ) », «  Prénom » → « n tel », « date de naissance », « prenom ». */
export function normaliser(texte: unknown): string {
  return String(texte ?? "")
    .normalize("NFD").replace(DIACRITIQUES, "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[°º]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

type Champ =
  | "matricule" | "prenom" | "nom" | "sexe" | "telephone" | "email" | "dateNaissance" | "lieuNaissance" | "pays"
  | "nationalite" | "cni" | "adresse" | "filiere" | "niveau" | "annee" | "classe";

/** Titres acceptés pour chaque colonne, déjà normalisés : comparaison exacte, jamais « contient ». */
const TITRES: Record<Champ, readonly string[]> = {
  matricule: ["matricule", "code", "n matricule", "no matricule", "numero matricule", "code etudiant"],
  prenom: ["prenom", "prenoms"],
  nom: ["nom", "nom de famille"],
  sexe: ["sexe", "genre"],
  telephone: ["n tel", "no tel", "tel", "telephone", "n telephone", "numero de telephone", "contact", "portable"],
  email: ["email", "e mail", "mail", "adresse email", "adresse e mail", "courriel"],
  dateNaissance: ["date naissance", "date de naissance"],
  lieuNaissance: ["lieu naissance", "lieu de naissance"],
  pays: ["pays naissance", "pays de naissance", "pays"],
  nationalite: ["nationalite", "nationnalite"],
  cni: ["cni", "n cni", "numero cni"],
  adresse: ["adresse"],
  filiere: ["filiere", "code filiere", "programme"],
  niveau: ["niveau"],
  annee: ["annee", "annee scolaire", "annee academique"],
  classe: ["classe"],
};

function champDuTitre(titre: unknown): Champ | undefined {
  const t = normaliser(titre);
  if (!t) return undefined;
  return (Object.keys(TITRES) as Champ[]).find((c) => TITRES[c].includes(t));
}

/** Lignes de l'en-tête « Libellé : valeur » (lignes 3 à 6 du modèle). */
type InfoEntete = "annee" | "programme" | "niveau" | "classe";
const LIBELLES_ENTETE: Record<string, InfoEntete> = {
  "annee scolaire": "annee", "annee academique": "annee", annee: "annee",
  programme: "programme", filiere: "programme", parcours: "programme",
  niveau: "niveau",
  classe: "classe",
};

// ——— Valeurs ———

export function texte(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number") return String(v);
  return String(v).replace(/\s+/g, " ").trim();
}

/** « 2026-2027 », « 2026/2027 », « 2026 - 2027 » → « 2026-2027 » ; sinon vide. */
export function normaliserAnnee(t: string): string {
  const m = /(\d{4})\s*[-/–]\s*(\d{4})/.exec(t);
  return m && Number(m[2]) === Number(m[1]) + 1 ? `${m[1]}-${m[2]}` : "";
}

/** Date de naissance : jj/mm/aaaa (ou jj-mm-aaaa, jj.mm.aaaa), AAAA-MM-JJ, ou date Excel. */
export function lireDate(v: unknown): { iso: string } | { erreur: string } {
  if (v == null || v === "") return { iso: "" };
  let a: number, m: number, j: number;
  if (typeof v === "number") {
    const d = v > 0 && v < 80000 ? XLSX.SSF.parse_date_code(v) : undefined;
    if (!d) return { erreur: `date de naissance illisible (« ${v} »)` };
    [a, m, j] = [d.y, d.m, d.d];
  } else {
    const t = texte(v);
    const fr = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    if (fr) [a, m, j] = [Number(fr[3]), Number(fr[2]), Number(fr[1])];
    else if (iso) [a, m, j] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else return { erreur: `date de naissance illisible (« ${t} ») : écrivez-la jj/mm/aaaa` };
  }
  const resultat = `${a}-${String(m).padStart(2, "0")}-${String(j).padStart(2, "0")}`;
  if (!dateIsoValide(resultat) || a < 1900 || a > new Date().getFullYear()) {
    return { erreur: `date de naissance impossible (« ${texte(v)} »)` };
  }
  return { iso: resultat };
}

export function lireSexe(t: string): "M" | "F" | "" | undefined {
  const s = normaliser(t);
  if (!s) return "";
  if (["m", "masculin", "h", "homme", "garcon"].includes(s)) return "M";
  if (["f", "feminin", "femme", "fille"].includes(s)) return "F";
  return undefined;
}

export const MATRICULE_RE = /^[A-Z0-9][A-Z0-9._/-]{0,39}$/;

// ——— Classe ———

const compact = (t: string) => normaliser(t).replace(/\s+/g, "");

function trouverFiliere(t: string) {
  const p = normaliser(t);
  if (!p) return undefined;
  const exactes = FILIERES.filter((f) => normaliser(f.code) === p || normaliser(f.nom) === p);
  if (exactes.length === 1) return exactes[0];
  // « INFORMATIQUE DE GESTION » pour « Licence En Informatique De Gestion » : mots entiers, et une
  // seule filière possible (« GESTION » seul, ambigu, n'est pas retenu).
  const proches = FILIERES.filter((f) => {
    const n = normaliser(f.nom);
    return ` ${n} `.includes(` ${p} `) || ` ${p} `.includes(` ${n} `);
  });
  return proches.length === 1 ? proches[0] : undefined;
}

function trouverNiveau(filiereId: string, t: string) {
  const n = normaliser(t);
  const niveaux = NIVEAUX.filter((x) => x.filiereId === filiereId);
  const exact = niveaux.filter((x) => normaliser(x.alias) === n || normaliser(x.nom) === n);
  if (exact.length === 1) return exact[0];
  // « Licence 1 » ↔ L1 : même initiale, même numéro.
  const numero = /(\d+)/.exec(n)?.[1];
  if (!numero) return undefined;
  const proches = niveaux.filter((x) => {
    const a = normaliser(x.alias);
    return a[0] === n[0] && /(\d+)$/.exec(a)?.[1] === numero;
  });
  return proches.length === 1 ? proches[0] : undefined;
}

interface Designation {
  annee?: string;
  programme?: string;
  niveau?: string;
  classe?: string;
}

/** La classe désignée : par son nom (« LPIG-26/27 », sans tenir compte des espaces ni de la
 * casse), sinon par la filière, le niveau et l'année. Une classe introuvable est un refus clair,
 * avec les classes de l'année. */
export function resoudreClasse(d: Designation): { classe: ClassePedagogiqueRecord } | { erreur: string } {
  const anneeTexte = d.annee?.trim() ?? "";
  const annee = normaliserAnnee(anneeTexte);
  if (anneeTexte && !annee) return { erreur: `Année scolaire illisible (« ${anneeTexte} ») : écrivez-la sous la forme 2026-2027.` };
  const classes = getClasses().filter((c) => !annee || c.annee === annee);
  let trouvee: ClassePedagogiqueRecord | undefined;
  if (d.classe) {
    const parNom = classes.filter((c) => compact(c.nom) === compact(d.classe!));
    if (parNom.length === 1) trouvee = parNom[0];
  }
  if (!trouvee && d.programme && d.niveau && annee) {
    const filiere = trouverFiliere(d.programme);
    const niveau = filiere && trouverNiveau(filiere.id, d.niveau);
    // Niveau à options (L3 Sciences de Gestion) : plusieurs classes, seule la ligne « Classe : »
    // désigne celle de l'option.
    const candidates = filiere && niveau ? classes.filter((c) => c.filiereId === filiere.id && c.niveau === niveau.alias) : [];
    if (candidates.length === 1) trouvee = candidates[0];
  }
  if (trouvee?.cloturee) return { erreur: `La classe ${trouvee.nom} est clôturée : aucun étudiant ne peut y être inscrit.` };
  if (trouvee) return { classe: trouvee };
  const noms = classes.map((c) => c.nom).sort((a, b) => a.localeCompare(b, "fr"));
  const designation = d.classe ? ` « ${d.classe} »` : d.programme ? ` (${[d.programme, d.niveau].filter(Boolean).join(", ")})` : "";
  return {
    erreur: `Classe${designation} introuvable${annee ? ` en ${annee}` : ""}. Écrivez dans la ligne « Classe : » le nom d'une classe de l'application`
      + (noms.length ? ` : ${noms.join(", ")}.` : " (aucune classe n'existe pour cette année)."),
  };
}

// ——— Analyse du fichier ———

export interface LigneImport {
  feuille: string;
  /** Numéro de la ligne dans la feuille Excel (1 = première). */
  ligne: number;
  etudiant: string;
  /** Matricule repris du fichier ; absent, il sera attribué à l'importation. */
  matricule?: string;
  payload: NewEtudiantPayload;
}

export interface RefusImport {
  feuille: string;
  ligne: number;
  etudiant: string;
  motif: string;
}

export interface LotImport {
  feuille: string;
  /** Classe de la feuille ; vide pour l'ancien modèle (classe ligne par ligne). */
  classe: string;
  annee: string;
  nombre: number;
}

export interface AnalyseImport {
  lignes: LigneImport[];
  refus: RefusImport[];
  /** Feuilles non lues (classe introuvable, tableau absent). */
  erreurs: string[];
  lots: LotImport[];
}

const LIGNES_CHERCHEES = 30;

function cleIdentite(prenom: string, nom: string): string {
  return `${normaliser(prenom)}|${normaliser(nom)}`;
}

/** Même personne : même prénom et nom, et même date de naissance (ou, sans date, même e-mail). */
function memePersonne(a: { dateNaissance?: string; email?: string }, b: { dateNaissance?: string; email?: string }): boolean {
  if (a.dateNaissance && b.dateNaissance) return a.dateNaissance === b.dateNaissance;
  if (a.email && b.email) return a.email.toLowerCase() === b.email.toLowerCase();
  return false;
}

export function analyserClasseur(donnees: ArrayBuffer | Uint8Array): AnalyseImport {
  const classeur = XLSX.read(donnees, { type: "array" });
  const analyse: AnalyseImport = { lignes: [], refus: [], erreurs: [], lots: [] };
  const etudiants = getEtudiants();
  const parMatricule = new Map(etudiants.map((e) => [e.matricule.toUpperCase(), e]));
  const parIdentite = new Map<string, EtudiantRecord[]>();
  for (const e of etudiants) {
    const cle = cleIdentite(e.prenom, e.nom);
    parIdentite.set(cle, [...(parIdentite.get(cle) ?? []), e]);
  }
  const identifiantsComptes = new Set(getUserAccounts().filter((u) => u.role !== "student").map((u) => u.identifier.toUpperCase()));
  const matriculesDuFichier = new Map<string, string>();
  const identitesDuFichier = new Map<string, LigneImport[]>();
  let tableauTrouve = false;

  for (const nomFeuille of classeur.SheetNames) {
    const cellules = XLSX.utils.sheet_to_json<unknown[]>(classeur.Sheets[nomFeuille], { header: 1, raw: true, defval: "", blankrows: true });
    const indexTitres = cellules.slice(0, LIGNES_CHERCHEES).findIndex((r) => {
      const champs = (r ?? []).map(champDuTitre);
      return champs.includes("prenom") && champs.includes("nom");
    });
    if (indexTitres < 0) continue;
    tableauTrouve = true;

    const colonnes = new Map<Champ, number>();
    cellules[indexTitres].forEach((titre, i) => {
      const champ = champDuTitre(titre);
      if (champ && !colonnes.has(champ)) colonnes.set(champ, i);
    });

    const designation: Designation = {};
    for (const r of cellules.slice(0, indexTitres)) {
      for (const cellule of r ?? []) {
        const m = /^([^:]{2,40}?)\s*:\s*(.*)$/s.exec(texte(cellule));
        const info = m && LIBELLES_ENTETE[normaliser(m[1])];
        if (info && m[2].trim()) designation[info] = m[2].trim();
      }
    }
    const lignesDeDonnees = cellules.slice(indexTitres + 1).map((r, i) => ({ r: r ?? [], numero: indexTitres + 2 + i }));
    const val = (r: unknown[], champ: Champ): unknown => {
      const i = colonnes.get(champ);
      return i === undefined ? "" : r[i];
    };

    // Classe de la feuille (en-tête du modèle) ou, pour l'ancien modèle, ligne par ligne.
    const parLigne = !designation.classe && !designation.programme && (colonnes.has("filiere") || colonnes.has("classe"));
    let classeFeuille: ClassePedagogiqueRecord | undefined;
    if (!parLigne) {
      const res = designation.classe || designation.programme || designation.niveau
        ? resoudreClasse(designation)
        : { erreur: "Classe non indiquée : remplissez les lignes « Année scolaire : » et « Classe : » de l'en-tête (modèle à télécharger)." };
      if ("erreur" in res) {
        const nonVides = lignesDeDonnees.filter(({ r }) => texte(val(r, "prenom")) || texte(val(r, "nom"))).length;
        analyse.erreurs.push(`Feuille « ${nomFeuille} » : ${res.erreur}${nonVides ? ` ${nonVides} ligne${nonVides > 1 ? "s" : ""} non importée${nonVides > 1 ? "s" : ""}.` : ""}`);
        continue;
      }
      classeFeuille = res.classe;
    }

    const lot: LotImport = { feuille: nomFeuille, classe: classeFeuille?.nom ?? "", annee: classeFeuille?.annee ?? "", nombre: 0 };
    for (const { r, numero } of lignesDeDonnees) {
      const prenom = texte(val(r, "prenom"));
      const nom = texte(val(r, "nom"));
      const matriculeTexte = texte(val(r, "matricule")).toUpperCase();
      const email = texte(val(r, "email"));
      const telephone = texte(val(r, "telephone"));
      const etudiant = `${prenom} ${nom}`.trim() || "(sans nom)";
      const refuser = (motif: string) => analyse.refus.push({ feuille: nomFeuille, ligne: numero, etudiant, motif });

      if (!prenom && !nom) {
        // Ligne vide, total ou date d'édition : ignorée ; une ligne d'étudiant sans nom est signalée.
        if (email || telephone || MATRICULE_RE.test(matriculeTexte)) refuser("prénom et nom manquants");
        continue;
      }
      if (!prenom) { refuser("prénom manquant"); continue; }
      if (!nom) { refuser("nom manquant"); continue; }
      if (matriculeTexte && !MATRICULE_RE.test(matriculeTexte)) {
        refuser(`matricule « ${matriculeTexte} » invalide (lettres, chiffres et - . / _ seulement, sans espace)`);
        continue;
      }
      const sexe = lireSexe(texte(val(r, "sexe")));
      if (sexe === undefined) { refuser(`sexe « ${texte(val(r, "sexe"))} » illisible : M ou F`); continue; }
      const date = lireDate(val(r, "dateNaissance"));
      if ("erreur" in date) { refuser(date.erreur); continue; }
      if (!emailValide(email)) { refuser(`e-mail « ${email} » invalide`); continue; }
      if (!telephoneValide(telephone)) { refuser(`n° de téléphone « ${telephone} » invalide (8 à 15 chiffres)`); continue; }

      // Classe : celle de la feuille, sinon celle de la ligne (ancien modèle).
      let classe = classeFeuille;
      let filiereId = classe?.filiereId ?? "";
      let niveau = classe?.niveau ?? "";
      let annee = classe?.annee ?? "";
      if (!classe) {
        const designationLigne: Designation = {
          classe: texte(val(r, "classe")) || undefined,
          programme: texte(val(r, "filiere")) || undefined,
          niveau: texte(val(r, "niveau")) || undefined,
          annee: texte(val(r, "annee")) || undefined,
        };
        annee = normaliserAnnee(designationLigne.annee ?? "");
        if (!annee) { refuser(designationLigne.annee ? `année « ${designationLigne.annee} » illisible (ex. 2026-2027)` : "année manquante"); continue; }
        const res = resoudreClasse(designationLigne);
        if ("classe" in res) {
          classe = res.classe;
          [filiereId, niveau] = [classe.filiereId, classe.niveau];
        } else {
          // Sans classe pour cette année : l'étudiant attend son affectation, dans sa filière.
          const filiere = trouverFiliere(designationLigne.programme ?? "");
          const niveauRec = filiere && trouverNiveau(filiere.id, designationLigne.niveau ?? "");
          if (!filiere) { refuser(designationLigne.programme ? `filière « ${designationLigne.programme} » inconnue` : "filière manquante"); continue; }
          if (!niveauRec) { refuser(designationLigne.niveau ? `niveau « ${designationLigne.niveau} » inconnu en ${filiere.code}` : "niveau manquant"); continue; }
          [filiereId, niveau] = [filiere.id, niveauRec.alias];
        }
      }

      if (matriculeTexte) {
        const existant = parMatricule.get(matriculeTexte);
        if (existant) { refuser(`matricule ${matriculeTexte} déjà attribué à ${existant.prenom} ${existant.nom}`); continue; }
        if (identifiantsComptes.has(matriculeTexte)) { refuser(`matricule ${matriculeTexte} déjà pris comme identifiant d'un compte`); continue; }
        const avant = matriculesDuFichier.get(matriculeTexte);
        if (avant) { refuser(`matricule ${matriculeTexte} en double dans le fichier (${avant})`); continue; }
      }
      const personne = { dateNaissance: date.iso, email };
      const cle = cleIdentite(prenom, nom);
      const dejaInscrit = (parIdentite.get(cle) ?? []).find((e) => memePersonne(e, personne));
      if (dejaInscrit) {
        refuser(`déjà inscrit${dejaInscrit.sexe === "F" ? "e" : ""} sous le matricule ${dejaInscrit.matricule} (même nom, ${date.iso ? "même date de naissance" : "même e-mail"})`);
        continue;
      }
      const doublon = (identitesDuFichier.get(cle) ?? []).find((l) => memePersonne(l.payload, personne));
      if (doublon) { refuser(`en double dans le fichier (feuille « ${doublon.feuille} », ligne ${doublon.ligne})`); continue; }

      const ligne: LigneImport = {
        feuille: nomFeuille,
        ligne: numero,
        etudiant,
        matricule: matriculeTexte || undefined,
        payload: {
          prenom,
          nom,
          sexe,
          dateNaissance: date.iso,
          email,
          telephone: telephone || undefined,
          filiereId,
          classeId: classe?.id ?? "",
          niveau,
          statut: classe ? "inscrit" : "preinscrit",
          annee,
          soldeDu: 0,
          inscriptionUniquePayee: false,
          lieuNaissance: texte(val(r, "lieuNaissance")) || undefined,
          pays: texte(val(r, "pays")) || undefined,
          nationalite: texte(val(r, "nationalite")) || undefined,
          cni: texte(val(r, "cni")) || undefined,
          adresse: texte(val(r, "adresse")) || undefined,
        },
      };
      if (matriculeTexte) matriculesDuFichier.set(matriculeTexte, `feuille « ${nomFeuille} », ligne ${numero}`);
      identitesDuFichier.set(cle, [...(identitesDuFichier.get(cle) ?? []), ligne]);
      analyse.lignes.push(ligne);
      lot.nombre++;
    }
    analyse.lots.push(lot);
  }
  if (!tableauTrouve) {
    analyse.erreurs.push("Aucun tableau d'étudiants trouvé : la ligne des titres doit contenir au moins « Prénom » et « Nom » (téléchargez le modèle).");
  }
  return analyse;
}

export async function analyserFichierEtudiants(fichier: File): Promise<AnalyseImport> {
  return analyserClasseur(await fichier.arrayBuffer());
}

// ——— Inscription des lignes retenues ———

export interface BilanImport {
  crees: EtudiantRecord[];
  echecs: RefusImport[];
  /** Dossiers enregistrés dont le compte de connexion n'a pas pu être ouvert (avec Supabase). */
  comptesNonOuverts: number;
}

/** Inscrit chaque ligne retenue : matricule repris du fichier, ou réservé par le serveur (avec
 * Supabase) ; dossier enregistré dans sa classe ; compte de connexion ouvert, en attente d'un
 * code PIN (aucun mot de passe n'est importé). */
export async function importerEtudiants(lignes: LigneImport[], acteurId: string, nomFichier = ""): Promise<BilanImport> {
  const crees: EtudiantRecord[] = [];
  const echecs: RefusImport[] = [];
  for (const l of lignes) {
    try {
      if (l.matricule && getEtudiants().some((e) => e.matricule.toUpperCase() === l.matricule)) {
        throw new Error(`matricule ${l.matricule} déjà attribué`);
      }
      const matricule = l.matricule ?? (await reserverMatricule(l.payload.filiereId, l.payload.annee));
      crees.push(registerNewEtudiant(l.payload, matricule));
    } catch (erreur) {
      echecs.push({ feuille: l.feuille, ligne: l.ligne, etudiant: l.etudiant, motif: erreur instanceof Error ? erreur.message : "inscription impossible" });
    }
  }
  if (crees.length > 0) {
    const classes = [...new Set(crees.map((e) => e.classe))].join(", ");
    logAudit(acteurId, "import_etudiants", "etudiant", crees[0].id, `${crees.length} étudiant${crees.length > 1 ? "s" : ""} — ${classes}${nomFichier ? ` — ${nomFichier}` : ""}`);
  }
  let comptesNonOuverts = 0;
  for (const etudiant of crees) {
    await ouvrirCompteEtudiant(etudiant).catch(() => comptesNonOuverts++);
  }
  return { crees, echecs, comptesNonOuverts };
}

// ——— Modèle et exportation ———

/** Feuilles de l'export : une par classe (les étudiants en attente d'affectation à part). */
export function feuillesParClasse(etudiants: EtudiantRecord[], institut: string): FeuilleListe[] {
  const groupes = new Map<string, EtudiantRecord[]>();
  for (const e of etudiants) {
    const cle = e.classeId || `attente|${e.annee}|${e.filiereId}|${e.niveau}`;
    groupes.set(cle, [...(groupes.get(cle) ?? []), e]);
  }
  const feuilles: FeuilleListe[] = [];
  for (const [cle, membres] of groupes) {
    const premier = membres[0];
    const classe = getClasses().find((c) => c.id === cle);
    const filiere = FILIERES.find((f) => f.id === premier.filiereId);
    const niveau = NIVEAUX.find((n) => n.filiereId === premier.filiereId && n.alias === premier.niveau);
    const entete = enteteDeClasse(classe, institut, {
      annee: premier.annee,
      programme: filiere?.nom ?? premier.filiere,
      niveau: niveau?.nom ?? premier.niveau,
      classe: "En attente d'affectation",
    });
    feuilles.push({
      nom: classe?.nom ?? `Attente ${filiere?.code ?? ""} ${premier.niveau}`.trim(),
      entete,
      etudiants: membres.map(ligneDeEtudiant),
    });
  }
  return feuilles.sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
}

export async function exporterListeEtudiants(etudiants: EtudiantRecord[], institut: string): Promise<void> {
  const feuilles = feuillesParClasse(etudiants, institut);
  const contenu = await classeurListes(feuilles);
  const nom = feuilles.length === 1
    ? `liste-etudiants-${nomFichierSur(feuilles[0].nom)}.xlsx`
    : `liste-etudiants-${new Date().toISOString().slice(0, 10)}.xlsx`;
  telechargerXlsx(contenu, nom);
}

/** Modèle d'importation de la classe choisie, avec les classes de son année en mode d'emploi. */
export async function telechargerModeleListe(classe: ClassePedagogiqueRecord, institut: string): Promise<void> {
  const disponibles = getClasses().filter((c) => c.annee === classe.annee && !c.cloturee).map((c) => c.nom).sort((a, b) => a.localeCompare(b, "fr"));
  const contenu = await classeurModele(enteteDeClasse(classe, institut), disponibles);
  telechargerXlsx(contenu, `modele-liste-etudiants-${nomFichierSur(classe.nom)}.xlsx`);
}
