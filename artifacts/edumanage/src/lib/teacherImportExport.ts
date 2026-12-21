import * as XLSX from "xlsx";
import { addTeacher, getTeachers, type TeacherRecord, type TeacherInput } from "@/data/teacherStore";
import { getAnneeActuelle, getUserAccounts, logAudit } from "@/data/studentStore";
import { comptesServeur } from "@/data/comptesServeurStore";
import { creerCompte } from "@/data/comptesAdmin";
import { modeSupabase } from "@/lib/supabase";
import { attendreEnvois } from "@/lib/miroirServeur";
import { generateMatriculeEnseignant, generateMotDePasse, NIVEAUX_ETUDE } from "@/lib/inscriptionConstants";
import { emailValide, telephoneValide } from "@/lib/telephone";
import { MATRICULE_RE, lireDate, lireSexe, normaliser, texte } from "./studentImportExport";
import { nomFichierSur, telechargerXlsx } from "./listeEtudiantsExcel";
import {
  classeurEnseignants, classeurModeleEnseignants, ligneDeEnseignant, SEPARATEUR_SPECIALITES, STATUTS_ENSEIGNANT,
} from "./listeEnseignantsExcel";

/** Importation et exportation de la liste des enseignants, sur le modèle des listes d'étudiants.
 *
 * Le fichier suit le modèle « Liste des enseignants » (listeEnseignantsExcel) ; l'ancien modèle
 * (titres en ligne 1) reste accepté. Chaque colonne est reconnue par son titre exact (« Nom »
 * n'est jamais « Prénom »), chaque ligne est vérifiée avant tout enregistrement, et une ligne
 * refusée l'est avec son motif. Chaque enseignant enregistré reçoit son compte de connexion, sans
 * mot de passe : il attend un code PIN remis en main propre. */

// ——— Lecture des titres ———

type Champ =
  | "matricule" | "prenom" | "nom" | "sexe" | "telephone" | "email" | "specialite" | "statut" | "niveauEtude"
  | "diplome" | "dateNaissance" | "lieuNaissance" | "pays" | "nationalite" | "cni" | "adresse";

/** Titres acceptés pour chaque colonne, déjà normalisés : comparaison exacte, jamais « contient ». */
const TITRES: Record<Champ, readonly string[]> = {
  matricule: ["matricule", "code", "n matricule", "no matricule", "numero matricule", "code enseignant"],
  prenom: ["prenom", "prenoms"],
  nom: ["nom", "nom de famille"],
  sexe: ["sexe", "genre"],
  telephone: ["n tel", "no tel", "tel", "telephone", "n telephone", "numero de telephone", "contact", "portable"],
  email: ["email", "e mail", "mail", "adresse email", "adresse e mail", "courriel"],
  specialite: ["specialite", "specialites", "discipline", "disciplines", "matiere", "matieres", "domaine"],
  statut: ["statut", "grade", "type de contrat", "contrat"],
  niveauEtude: ["niveau", "niveau d etude", "niveau d etudes", "niveau etude", "niveau etudes"],
  diplome: ["dernier diplome", "diplome", "diplomes"],
  dateNaissance: ["date naissance", "date de naissance"],
  lieuNaissance: ["lieu naissance", "lieu de naissance"],
  pays: ["pays naissance", "pays de naissance", "pays"],
  nationalite: ["nationalite", "nationnalite"],
  cni: ["cni", "n cni", "numero cni"],
  adresse: ["adresse"],
};

function champDuTitre(titre: unknown): Champ | undefined {
  const t = normaliser(titre);
  if (!t) return undefined;
  return (Object.keys(TITRES) as Champ[]).find((c) => TITRES[c].includes(t));
}

// ——— Valeurs ———

type Statut = TeacherRecord["grade"];

/** « Vacataire », « contractuelle », « PERMANENT » ; vide : Vacataire ; autre texte : illisible. */
function lireStatut(t: string): Statut | undefined {
  const s = normaliser(t);
  if (!s) return "Vacataire";
  return STATUTS_ENSEIGNANT.find((x) => s === normaliser(x) || s.startsWith(normaliser(x).slice(0, 6)));
}

/** Niveau d'étude de la liste du formulaire : « Master 2 » → Master, « DUT » → BTS / DUT. */
function lireNiveauEtude(t: string): string | undefined {
  const v = normaliser(t);
  if (!v) return "";
  const premier = v.split(" ")[0];
  const trouves = NIVEAUX_ETUDE.filter((n) => normaliser(n) === v || normaliser(n).split(" ").includes(premier));
  return trouves.length === 1 ? trouves[0] : undefined;
}

function lireSpecialites(t: string): string[] {
  const vues = new Set<string>();
  return t.split(SEPARATEUR_SPECIALITES).map((s) => s.trim()).filter((s) => {
    const cle = normaliser(s);
    if (!cle || vues.has(cle)) return false;
    vues.add(cle);
    return true;
  });
}

/** Les 9 derniers chiffres : « +221 77 123 45 67 » et « 771234567 » sont le même numéro. */
const chiffresTel = (t: string) => t.replace(/\D/g, "").slice(-9);
const cleIdentite = (prenom: string, nom: string, telephone: string) => `${normaliser(prenom)}|${normaliser(nom)}|${chiffresTel(telephone)}`;

/** La ligne d'exemple de l'ancien modèle : une ligne oubliée créait un faux enseignant. */
function ligneExempleAncienModele(prenom: string, nom: string, email: string): boolean {
  return normaliser(prenom) === "cheikh" && normaliser(nom) === "fall" && email.toLowerCase() === "cheikh.fall@univ.sn";
}

/** Comptes de connexion connus (avec Supabase, la liste de la base ; sinon, le navigateur). */
function comptesConnus() {
  return modeSupabase ? comptesServeur.lire() : getUserAccounts();
}

// ——— Analyse du fichier ———

export interface LigneImportEnseignant {
  feuille: string;
  /** Numéro de la ligne dans la feuille Excel (1 = première). */
  ligne: number;
  enseignant: string;
  /** Matricule repris du fichier ; absent, il sera attribué à l'importation. */
  matricule?: string;
  payload: Omit<TeacherInput, "tauxHoraire" | "matricule">;
}

export interface RefusImportEnseignant {
  feuille: string;
  ligne: number;
  enseignant: string;
  motif: string;
}

export interface AnalyseImportEnseignants {
  lignes: LigneImportEnseignant[];
  refus: RefusImportEnseignant[];
  /** Problèmes du fichier lui-même (tableau absent). */
  erreurs: string[];
}

const LIGNES_CHERCHEES = 30;

export function analyserClasseurEnseignants(donnees: ArrayBuffer | Uint8Array): AnalyseImportEnseignants {
  const classeur = XLSX.read(donnees, { type: "array" });
  const analyse: AnalyseImportEnseignants = { lignes: [], refus: [], erreurs: [] };
  const enseignants = getTeachers();
  const parMatricule = new Map(enseignants.map((t) => [t.matricule.toUpperCase(), t]));
  const parEmail = new Map(enseignants.filter((t) => t.email).map((t) => [t.email!.trim().toLowerCase(), t]));
  const parIdentite = new Map(enseignants.map((t) => [cleIdentite(t.prenom, t.nom, t.telephone ?? ""), t]));
  const comptes = comptesConnus();
  const identifiantsComptes = new Set(comptes.map((u) => u.identifier.toUpperCase()));
  // Le serveur refuse deux comptes du personnel avec le même e-mail (un étudiant peut le partager).
  const emailsComptes = new Map(comptes.filter((u) => u.role !== "student" && u.email).map((u) => [u.email.trim().toLowerCase(), u]));
  const matriculesDuFichier = new Map<string, string>();
  const emailsDuFichier = new Map<string, string>();
  const identitesDuFichier = new Map<string, string>();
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
    const val = (r: unknown[], champ: Champ): string => {
      const i = colonnes.get(champ);
      return i === undefined ? "" : texte(r[i]);
    };

    cellules.slice(indexTitres + 1).forEach((brute, i) => {
      const r = brute ?? [];
      const numero = indexTitres + 2 + i;
      const prenom = val(r, "prenom");
      const nom = val(r, "nom");
      const matricule = val(r, "matricule").toUpperCase();
      const email = val(r, "email");
      const telephone = val(r, "telephone");
      const enseignant = `${prenom} ${nom.toUpperCase()}`.trim() || "(sans nom)";
      const refuser = (motif: string) => analyse.refus.push({ feuille: nomFeuille, ligne: numero, enseignant, motif });

      if (!prenom && !nom) {
        // Ligne vide, total ou date d'édition : ignorée ; une ligne d'enseignant sans nom est signalée.
        if (email || telephone || MATRICULE_RE.test(matricule)) refuser("prénom et nom manquants");
        return;
      }
      if (ligneExempleAncienModele(prenom, nom, email)) { refuser("ligne d'exemple de l'ancien modèle : supprimez-la du fichier"); return; }
      if (!prenom) { refuser("prénom manquant"); return; }
      if (!nom) { refuser("nom manquant"); return; }
      if (matricule && !MATRICULE_RE.test(matricule)) {
        refuser(`matricule « ${matricule} » invalide (lettres, chiffres et - . / _ seulement, sans espace)`);
        return;
      }
      if (!telephone) { refuser("n° de téléphone manquant"); return; }
      if (!telephoneValide(telephone)) { refuser(`n° de téléphone « ${telephone} » invalide (8 à 15 chiffres)`); return; }
      if (!email) { refuser("e-mail manquant (il sert au compte de connexion)"); return; }
      if (!emailValide(email)) { refuser(`e-mail « ${email} » invalide`); return; }
      const specialites = lireSpecialites(val(r, "specialite"));
      if (specialites.length === 0) { refuser("spécialité manquante"); return; }
      const sexe = lireSexe(val(r, "sexe"));
      if (sexe === undefined) { refuser(`sexe « ${val(r, "sexe")} » illisible : M ou F`); return; }
      const statut = lireStatut(val(r, "statut"));
      if (!statut) { refuser(`statut « ${val(r, "statut")} » inconnu : ${STATUTS_ENSEIGNANT.join(", ")}`); return; }
      const niveauEtude = lireNiveauEtude(val(r, "niveauEtude"));
      if (niveauEtude === undefined) { refuser(`niveau d'étude « ${val(r, "niveauEtude")} » inconnu : ${NIVEAUX_ETUDE.join(", ")}`); return; }
      const date = lireDate(colonnes.has("dateNaissance") ? r[colonnes.get("dateNaissance")!] : "");
      if ("erreur" in date) { refuser(date.erreur); return; }

      // Doublons : avec les enseignants enregistrés, les comptes, puis les lignes du fichier.
      const emailCle = email.toLowerCase();
      const identite = cleIdentite(prenom, nom, telephone);
      if (matricule) {
        const existant = parMatricule.get(matricule);
        if (existant) { refuser(`matricule ${matricule} déjà attribué à ${existant.prenom} ${existant.nom}`); return; }
        if (identifiantsComptes.has(matricule)) { refuser(`matricule ${matricule} déjà pris comme identifiant d'un compte`); return; }
        const avant = matriculesDuFichier.get(matricule);
        if (avant) { refuser(`matricule ${matricule} en double dans le fichier (${avant})`); return; }
      }
      const memePersonne = parIdentite.get(identite);
      if (memePersonne) { refuser(`déjà enregistré sous le matricule ${memePersonne.matricule} (même nom, même téléphone)`); return; }
      const memeEmail = parEmail.get(emailCle);
      if (memeEmail) { refuser(`e-mail déjà utilisé par ${memeEmail.prenom} ${memeEmail.nom} (${memeEmail.matricule})`); return; }
      const compte = emailsComptes.get(emailCle);
      if (compte) { refuser(`e-mail déjà utilisé par le compte ${compte.identifier} (${compte.displayName})`); return; }
      const emailAvant = emailsDuFichier.get(emailCle);
      if (emailAvant) { refuser(`e-mail en double dans le fichier (${emailAvant})`); return; }
      const identiteAvant = identitesDuFichier.get(identite);
      if (identiteAvant) { refuser(`en double dans le fichier (${identiteAvant})`); return; }

      const ou = `feuille « ${nomFeuille} », ligne ${numero}`;
      if (matricule) matriculesDuFichier.set(matricule, ou);
      emailsDuFichier.set(emailCle, ou);
      identitesDuFichier.set(identite, ou);
      const diplome = val(r, "diplome");
      analyse.lignes.push({
        feuille: nomFeuille,
        ligne: numero,
        enseignant,
        matricule: matricule || undefined,
        payload: {
          prenom,
          nom: nom.toUpperCase(),
          telephone,
          email,
          specialite: specialites[0],
          specialites,
          grade: statut,
          sexe: sexe || undefined,
          dateNaissance: date.iso || undefined,
          lieuNaissance: val(r, "lieuNaissance") || undefined,
          paysNaissance: val(r, "pays") || undefined,
          nationalite: val(r, "nationalite") || undefined,
          cni: val(r, "cni") || undefined,
          adresse: val(r, "adresse") || undefined,
          niveauEtude: niveauEtude || undefined,
          diplomes: diplome ? [diplome] : undefined,
        },
      });
    });
  }
  if (!tableauTrouve) {
    analyse.erreurs.push("Aucun tableau d'enseignants trouvé : la ligne des titres doit contenir au moins « Prénom » et « Nom » (téléchargez le modèle).");
  }
  return analyse;
}

export async function analyserFichierEnseignants(fichier: File): Promise<AnalyseImportEnseignants> {
  // Avec Supabase, la liste à jour des comptes : un e-mail ou un identifiant pris depuis un autre
  // poste est signalé dès l'aperçu (le serveur le refuserait de toute façon).
  if (modeSupabase) await comptesServeur.rafraichir().catch(() => undefined);
  return analyserClasseurEnseignants(await fichier.arrayBuffer());
}

// ——— Enregistrement des lignes retenues ———

export interface CompteNonOuvert {
  enseignant: string;
  motif: string;
}

export interface BilanImportEnseignants {
  crees: TeacherRecord[];
  echecs: RefusImportEnseignant[];
  /** Fiches enregistrées dont le compte de connexion n'a pas pu être ouvert. */
  comptesNonOuverts: CompteNonOuvert[];
}

/** Enregistre chaque ligne retenue (matricule repris du fichier ou attribué), puis ouvre le compte
 * de connexion de chaque enseignant, en attente d'un code PIN (aucun mot de passe n'est importé). */
export async function importerEnseignants(lignes: LigneImportEnseignant[], acteurId: string, nomFichier = ""): Promise<BilanImportEnseignants> {
  const crees: TeacherRecord[] = [];
  const echecs: RefusImportEnseignant[] = [];
  // Les matricules du fichier sont réservés : un matricule attribué ne peut pas les reprendre.
  const reserves = lignes.flatMap((l) => (l.matricule ? [l.matricule] : []));
  const identifiants = new Set(comptesConnus().map((u) => u.identifier.toUpperCase()));
  for (const l of lignes) {
    try {
      if (l.matricule && getTeachers().some((t) => t.matricule.toUpperCase() === l.matricule)) {
        throw new Error(`matricule ${l.matricule} déjà attribué`);
      }
      let matricule = l.matricule;
      if (!matricule) {
        const pris = [...reserves];
        matricule = generateMatriculeEnseignant(pris);
        while (identifiants.has(matricule.toUpperCase())) {
          pris.push(matricule);
          matricule = generateMatriculeEnseignant(pris);
        }
      }
      crees.push(addTeacher({ ...l.payload, matricule, tauxHoraire: 0 }, acteurId));
    } catch (erreur) {
      echecs.push({ feuille: l.feuille, ligne: l.ligne, enseignant: l.enseignant, motif: erreur instanceof Error ? erreur.message : "enregistrement impossible" });
    }
  }
  if (crees.length > 0) {
    logAudit(acteurId, "import_enseignants", "teacher", crees[0].id, `${crees.length} enseignant${crees.length > 1 ? "s" : ""}${nomFichier ? ` — ${nomFichier}` : ""}`);
  }
  // Avec Supabase, les fiches partent d'abord vers la base, puis le serveur ouvre les comptes.
  if (modeSupabase && crees.length > 0) await attendreEnvois();
  const comptesNonOuverts: CompteNonOuvert[] = [];
  for (const t of crees) {
    try {
      await creerCompte(
        {
          role: "teacher",
          prenom: t.prenom,
          nom: t.nom,
          identifier: t.matricule,
          email: t.email ?? "",
          password: generateMotDePasse(),
          telephone: t.telephone,
          linkedId: t.id,
        },
        acteurId,
      );
    } catch (erreur) {
      comptesNonOuverts.push({ enseignant: `${t.prenom} ${t.nom}`, motif: erreur instanceof Error ? erreur.message : "compte non ouvert" });
    }
  }
  return { crees, echecs, comptesNonOuverts };
}

// ——— Modèle et exportation ———

export async function exporterListeEnseignants(enseignants: TeacherRecord[], institut: string, editeLe = new Date()): Promise<void> {
  const contenu = await classeurEnseignants({ annee: getAnneeActuelle(), institut }, enseignants.map(ligneDeEnseignant), editeLe);
  telechargerXlsx(contenu, `liste-enseignants-${nomFichierSur(editeLe.toISOString().slice(0, 10))}.xlsx`);
}

export async function telechargerModeleEnseignants(institut: string): Promise<void> {
  const contenu = await classeurModeleEnseignants({ annee: getAnneeActuelle(), institut });
  telechargerXlsx(contenu, "modele-liste-enseignants.xlsx");
}
