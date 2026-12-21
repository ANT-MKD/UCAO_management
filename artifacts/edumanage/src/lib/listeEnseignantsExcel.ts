import type { Font, Worksheet } from "exceljs";
import type { TeacherRecord } from "@/data/teacherStore";
import { NIVEAUX_ETUDE } from "@/lib/inscriptionConstants";
import { BORDURE, POLICE, dateFr, horodatage, nouveauClasseur } from "./listeEtudiantsExcel";

/** Liste des enseignants, sur le modèle de la liste des étudiants (« Etudiants inscrits ») : le même
 * fichier sert de modèle d'importation et d'exportation.
 *
 *   Réf (ligne 1) · titre (2) · Année scolaire (3) · Institut (4) · en-tête du tableau (6) ·
 *   un enseignant par ligne à partir de la 7e, puis, à l'export, le total et la date d'édition.
 *
 * Le RIB et le taux horaire n'y figurent pas : ils se règlent dans la fiche de l'enseignant. */

export const COLONNES_ENSEIGNANTS = [
  { cle: "matricule", titre: "Matricule", largeur: 15 },
  { cle: "prenom", titre: "Prénom", largeur: 20 },
  { cle: "nom", titre: "Nom", largeur: 15 },
  { cle: "sexe", titre: "Sexe (M/F)", largeur: 8 },
  { cle: "telephone", titre: "N° Tél", largeur: 16 },
  { cle: "email", titre: "Email", largeur: 28 },
  { cle: "specialite", titre: "Spécialité", largeur: 30 },
  { cle: "statut", titre: "Statut", largeur: 12 },
  { cle: "niveauEtude", titre: "Niveau d'étude", largeur: 14 },
  { cle: "diplome", titre: "Dernier diplôme", largeur: 24 },
  { cle: "dateNaissance", titre: "Date naissance", largeur: 12 },
  { cle: "lieuNaissance", titre: "Lieu naissance", largeur: 15 },
  { cle: "pays", titre: "Pays naissance", largeur: 14 },
  { cle: "nationalite", titre: "Nationalité", largeur: 13 },
  { cle: "cni", titre: "CNI", largeur: 16 },
  { cle: "adresse", titre: "Adresse", largeur: 26 },
] as const;

export type CleColonneEnseignant = (typeof COLONNES_ENSEIGNANTS)[number]["cle"];
export type LigneEnseignant = Record<CleColonneEnseignant, string>;

/** Ligne de l'en-tête du tableau (1 = première ligne de la feuille). */
export const LIGNE_TITRES_ENSEIGNANTS = 6;
export const REFERENCE_ENSEIGNANTS = "Réf : Enseignants";
export const TITRE_ENSEIGNANTS = "Liste des enseignants";
export const STATUTS_ENSEIGNANT = ["Permanent", "Vacataire", "Contractuel"] as const;
/** Spécialités d'un enseignant, séparées par « ; » dans une même case. */
export const SEPARATEUR_SPECIALITES = ";";

export interface EnteteEnseignants {
  annee: string;
  institut: string;
}

const NB_COLONNES = COLONNES_ENSEIGNANTS.length;
const lettre = (cle: CleColonneEnseignant) => String.fromCharCode(65 + COLONNES_ENSEIGNANTS.findIndex((c) => c.cle === cle));
const DERNIERE = String.fromCharCode(64 + NB_COLONNES); // « P »
const LIGNES_MODELE = 60;
const TEXTES_LONGS = new Set<CleColonneEnseignant>(["specialite", "diplome", "adresse"]);

export function ligneDeEnseignant(t: TeacherRecord): LigneEnseignant {
  const specialites = t.specialites?.length ? t.specialites : [t.specialite].filter(Boolean);
  return {
    matricule: t.matricule,
    prenom: t.prenom,
    nom: t.nom,
    sexe: t.sexe ?? "",
    telephone: t.telephone ?? "",
    email: t.email ?? "",
    specialite: specialites.join(`${SEPARATEUR_SPECIALITES} `),
    statut: t.grade,
    niveauEtude: t.niveauEtude ?? "",
    diplome: t.diplomes?.length ? t.diplomes[t.diplomes.length - 1] : "",
    dateNaissance: dateFr(t.dateNaissance),
    lieuNaissance: t.lieuNaissance ?? "",
    pays: t.paysNaissance ?? "",
    nationalite: t.nationalite ?? "",
    cni: t.cni ?? "",
    adresse: t.adresse ?? "",
  };
}

function trier(lignes: LigneEnseignant[]): LigneEnseignant[] {
  const cle = (l: LigneEnseignant) => `${l.nom} ${l.prenom}`;
  return [...lignes].sort((a, b) => cle(a).localeCompare(cle(b), "fr", { sensitivity: "base" }));
}

function ecrireEntete(ws: Worksheet, entete: EnteteEnseignants): void {
  ws.columns = COLONNES_ENSEIGNANTS.map((c) => ({ key: c.cle, width: c.largeur }));
  const ligneTexte = (ligne: number, debut: string, texte: string, police: Partial<Font>, horizontal: "left" | "center" | "right" = "left") => {
    ws.mergeCells(`${debut}${ligne}:${DERNIERE}${ligne}`);
    const cellule = ws.getCell(`${debut}${ligne}`);
    cellule.value = texte;
    cellule.font = { name: POLICE, size: 10, ...police };
    cellule.alignment = { horizontal, vertical: "middle" };
  };
  ligneTexte(1, "M", REFERENCE_ENSEIGNANTS, { size: 8, italic: true, color: { argb: "FF595959" } }, "right");
  ligneTexte(2, "A", TITRE_ENSEIGNANTS, { size: 16, bold: true }, "center");
  ws.getRow(2).height = 26;
  ligneTexte(3, "A", `Année scolaire : ${entete.annee}`, { bold: true });
  ligneTexte(4, "A", `Institut : ${entete.institut}`, { bold: true });

  const titres = ws.getRow(LIGNE_TITRES_ENSEIGNANTS);
  COLONNES_ENSEIGNANTS.forEach((c, i) => {
    const cellule = titres.getCell(i + 1);
    cellule.value = c.titre;
    // Noir explicite : en couleur « automatique », certains tableurs écrivent en blanc sur le gris.
    cellule.font = { name: POLICE, size: 9, bold: true, color: { argb: "FF000000" } };
    cellule.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF999999" } };
    cellule.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cellule.border = BORDURE;
  });
  titres.height = 24;
}

function formaterLigne(ws: Worksheet, numero: number): void {
  const ligne = ws.getRow(numero);
  COLONNES_ENSEIGNANTS.forEach((c, i) => {
    const cellule = ligne.getCell(i + 1);
    cellule.font = { name: POLICE, size: 9 };
    cellule.border = BORDURE;
    // Textes longs (plusieurs spécialités, diplôme, adresse) : retour à la ligne dans la case.
    cellule.alignment = { vertical: "middle", horizontal: c.cle === "sexe" ? "center" : "left", wrapText: TEXTES_LONGS.has(c.cle) };
    // Texte : un matricule « 0012 », un « +221… » ou une date jj/mm/aaaa restent tels quels.
    cellule.numFmt = "@";
  });
}

function miseEnPage(ws: Worksheet): void {
  ws.pageSetup = {
    paperSize: 9,
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.25 },
    printTitlesRow: `${LIGNE_TITRES_ENSEIGNANTS}:${LIGNE_TITRES_ENSEIGNANTS}`,
  };
  ws.headerFooter = { oddFooter: "&R&8Page &P sur &N" };
  ws.views = [{ state: "frozen", ySplit: LIGNE_TITRES_ENSEIGNANTS }];
}

/** Export : la liste triée par nom, avec le total et la date d'édition. */
export async function classeurEnseignants(entete: EnteteEnseignants, enseignants: LigneEnseignant[], editeLe = new Date()): Promise<ArrayBuffer> {
  const classeur = await nouveauClasseur();
  const ws = classeur.addWorksheet("Enseignants");
  ecrireEntete(ws, entete);
  const lignes = trier(enseignants);
  lignes.forEach((l, i) => {
    const numero = LIGNE_TITRES_ENSEIGNANTS + 1 + i;
    formaterLigne(ws, numero);
    COLONNES_ENSEIGNANTS.forEach((c, j) => {
      ws.getRow(numero).getCell(j + 1).value = l[c.cle] ?? "";
    });
  });
  const apres = LIGNE_TITRES_ENSEIGNANTS + lignes.length + 1;
  ws.mergeCells(`M${apres}:${DERNIERE}${apres}`);
  const total = ws.getCell(`M${apres}`);
  total.value = `Total : ${lignes.length} enseignant${lignes.length > 1 ? "s" : ""}`;
  total.font = { name: POLICE, size: 9, bold: true };
  total.alignment = { horizontal: "right" };
  ws.mergeCells(`A${apres + 1}:F${apres + 1}`);
  const edition = ws.getCell(`A${apres + 1}`);
  edition.value = `Édité le ${horodatage(editeLe)}`;
  edition.font = { name: POLICE, size: 8, italic: true, color: { argb: "FF595959" } };
  miseEnPage(ws);
  return classeur.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

function liste(colonne: CleColonneEnseignant, numero: number, valeurs: readonly string[], titre: string) {
  return {
    type: "list" as const,
    allowBlank: true,
    formulae: [`"${valeurs.join(",")}"`],
    showErrorMessage: true,
    errorTitle: titre,
    error: `Choisissez dans la liste : ${valeurs.join(", ")} (ou laissez vide).`,
    cellule: `${lettre(colonne)}${numero}`,
  };
}

/** Modèle d'importation : en-tête de l'établissement, lignes vides préparées (listes M/F, Statut et
 * Niveau d'étude, colonnes en texte) et un onglet « Mode d'emploi ». Aucune ligne d'exemple : une
 * ligne oubliée serait importée comme un vrai enseignant. */
export async function classeurModeleEnseignants(entete: EnteteEnseignants): Promise<ArrayBuffer> {
  const classeur = await nouveauClasseur();
  const ws = classeur.addWorksheet("Enseignants");
  ecrireEntete(ws, entete);
  for (let i = 0; i < LIGNES_MODELE; i++) {
    const numero = LIGNE_TITRES_ENSEIGNANTS + 1 + i;
    formaterLigne(ws, numero);
    for (const { cellule, ...validation } of [
      liste("sexe", numero, ["M", "F"], "Sexe"),
      liste("statut", numero, STATUTS_ENSEIGNANT, "Statut"),
      liste("niveauEtude", numero, NIVEAUX_ETUDE, "Niveau d'étude"),
    ]) {
      ws.getCell(cellule).dataValidation = validation;
    }
  }
  miseEnPage(ws);

  const aide = classeur.addWorksheet("Mode d'emploi");
  aide.getColumn(1).width = 110;
  const lignes: [string, boolean?][] = [
    ["Importer une liste d'enseignants", true],
    [""],
    [`1. Un enseignant par ligne à partir de la ligne ${LIGNE_TITRES_ENSEIGNANTS + 1} ; ne changez pas les titres de la ligne ${LIGNE_TITRES_ENSEIGNANTS}.`],
    ["2. Obligatoires : Prénom, Nom, N° Tél, Email et Spécialité. L'e-mail sert au compte de connexion : un par enseignant."],
    ["3. Matricule : laissez la case vide pour que l'application l'attribue à l'importation ; remplie, la valeur est gardée (en majuscules)."],
    ["   Le matricule devient l'identifiant de connexion de l'enseignant : il doit être unique et ne se modifie plus ensuite."],
    ["4. Spécialité : plusieurs possibles, séparées par « ; » (ex. Algorithmique; Bases de données)."],
    ["5. Statut : Permanent, Vacataire ou Contractuel (vide : Vacataire). Sexe : M ou F. Niveau d'étude : choisi dans la liste."],
    ["6. Date de naissance : jj/mm/aaaa (ex. 15/04/1980). N° Tél : 8 à 15 chiffres, « +221 » accepté."],
    ["7. Les lignes refusées (doublon, e-mail déjà utilisé, valeur illisible…) sont listées avec leur motif ; les autres sont enregistrées."],
    ["8. Le taux horaire et le RIB ne s'importent pas : réglez-les ensuite dans la fiche de chaque enseignant (onglet Taux)."],
    ["9. Les comptes de connexion sont créés sans mot de passe : remettez à chaque enseignant son code PIN en main propre."],
  ];
  lignes.forEach(([texte, gras], i) => {
    const cellule = aide.getCell(`A${i + 1}`);
    cellule.value = texte;
    cellule.font = { name: POLICE, size: gras && i === 0 ? 13 : 10, bold: !!gras };
  });
  return classeur.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}
