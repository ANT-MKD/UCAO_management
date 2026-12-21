import type { Workbook, Worksheet, Borders } from "exceljs";
import { FILIERES, NIVEAUX } from "@/data/mockData";
import type { ClassePedagogiqueRecord } from "@/data/structureStore";
import type { EtudiantRecord } from "@/data/studentStore";

/** Liste des étudiants au format de la scolarité (modèle « Etudiants inscrits » de la liste IG1) :
 * le même fichier sert de modèle d'importation et d'exportation.
 *
 *   Réf (ligne 1) · titre (2) · Année scolaire (3) · Institut (4) · Programme (5) ·
 *   Niveau et Classe (6) · en-tête du tableau (7) · un étudiant par ligne à partir de la 8e,
 *   puis, à l'export, le total et la date d'édition.
 *
 * L'en-tête dit dans quelle classe les étudiants sont inscrits : l'import le lit. */

export const COLONNES_LISTE = [
  { cle: "matricule", titre: "Matricule", largeur: 16 },
  { cle: "prenom", titre: "Prénom", largeur: 22 },
  { cle: "nom", titre: "Nom", largeur: 16 },
  { cle: "sexe", titre: "Sexe (M/F)", largeur: 9 },
  { cle: "telephone", titre: "N° Tél", largeur: 17 },
  { cle: "email", titre: "Email", largeur: 30 },
  { cle: "dateNaissance", titre: "Date naissance", largeur: 13 },
  { cle: "lieuNaissance", titre: "Lieu naissance", largeur: 16 },
  { cle: "pays", titre: "Pays naissance", largeur: 15 },
  { cle: "nationalite", titre: "Nationalité", largeur: 14 },
  { cle: "cni", titre: "CNI", largeur: 17 },
  { cle: "adresse", titre: "Adresse", largeur: 28 },
] as const;

export type CleColonne = (typeof COLONNES_LISTE)[number]["cle"];
export type LigneListe = Record<CleColonne, string>;

/** Ligne de l'en-tête du tableau (1 = première ligne de la feuille). */
export const LIGNE_TITRES = 7;
export const REFERENCE_LISTE = "Réf : Etudiants_Inscrits";
export const TITRE_LISTE = "Etudiants inscrits";

export interface EnteteListe {
  annee: string;
  institut: string;
  programme: string;
  niveau: string;
  classe: string;
}

export interface FeuilleListe {
  /** Nom de l'onglet (nettoyé et rendu unique à l'écriture). */
  nom: string;
  entete: EnteteListe;
  etudiants: LigneListe[];
}

const NB_COLONNES = COLONNES_LISTE.length;
const DERNIERE = String.fromCharCode(64 + NB_COLONNES); // « L »
export const POLICE = "Arial";
export const BORDURE: Partial<Borders> = {
  top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" },
};
/** Lignes vides préparées dans le modèle (bordures, liste M/F, formats). */
const LIGNES_MODELE = 60;

/** « 2003-04-15 » → « 15/04/2003 » ; autre texte gardé tel quel. */
export function dateFr(iso: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso ?? "");
}

/** En-tête d'une classe : son année, la filière (nom complet), le niveau (« Licence 1 »), son nom. */
export function enteteDeClasse(classe: ClassePedagogiqueRecord | undefined, institut: string, repli?: Partial<EnteteListe>): EnteteListe {
  const filiere = FILIERES.find((f) => f.id === classe?.filiereId);
  const niveau = NIVEAUX.find((n) => n.filiereId === classe?.filiereId && n.alias === classe?.niveau);
  return {
    annee: classe?.annee ?? repli?.annee ?? "",
    institut,
    programme: filiere?.nom ?? repli?.programme ?? "",
    niveau: niveau?.nom ?? classe?.niveau ?? repli?.niveau ?? "",
    classe: classe?.nom ?? repli?.classe ?? "",
  };
}

export function ligneDeEtudiant(e: EtudiantRecord): LigneListe {
  return {
    matricule: e.matricule,
    prenom: e.prenom,
    nom: e.nom,
    sexe: e.sexe ?? "",
    telephone: e.telephone ?? "",
    email: e.email ?? "",
    dateNaissance: dateFr(e.dateNaissance),
    lieuNaissance: e.lieuNaissance ?? "",
    pays: e.pays ?? "",
    nationalite: e.nationalite ?? "",
    cni: e.cni ?? "",
    adresse: e.adresse ?? "",
  };
}

/** Tri de la liste : nom puis prénom, sans tenir compte des accents ni de la casse. */
export function trierLignes(lignes: LigneListe[]): LigneListe[] {
  const cle = (l: LigneListe) => `${l.nom} ${l.prenom}`;
  return [...lignes].sort((a, b) => cle(a).localeCompare(cle(b), "fr", { sensitivity: "base" }));
}

/** Nom d'onglet accepté par Excel (31 caractères, sans \ / ? * [ ] :), unique dans le classeur. */
function nomOnglet(nom: string, pris: Set<string>): string {
  const base = (nom.replace(/[\\/?*[\]:]/g, "-").trim() || "Liste").slice(0, 31);
  let resultat = base;
  for (let i = 2; pris.has(resultat.toLowerCase()); i++) resultat = `${base.slice(0, 27)} (${i})`;
  pris.add(resultat.toLowerCase());
  return resultat;
}

function deuxChiffres(n: number): string {
  return String(n).padStart(2, "0");
}

export function horodatage(d: Date): string {
  return `${deuxChiffres(d.getDate())}/${deuxChiffres(d.getMonth() + 1)}/${d.getFullYear()} à ${deuxChiffres(d.getHours())}:${deuxChiffres(d.getMinutes())}`;
}

function ecrireEntete(ws: Worksheet, entete: EnteteListe): void {
  ws.columns = COLONNES_LISTE.map((c) => ({ key: c.cle, width: c.largeur }));
  const ligneTexte = (ligne: number, debut: string, fin: string, texte: string, police: Partial<import("exceljs").Font>, horizontal: "left" | "center" | "right" = "left") => {
    ws.mergeCells(`${debut}${ligne}:${fin}${ligne}`);
    const cellule = ws.getCell(`${debut}${ligne}`);
    cellule.value = texte;
    cellule.font = { name: POLICE, size: 10, ...police };
    cellule.alignment = { horizontal, vertical: "middle" };
  };
  ligneTexte(1, "J", DERNIERE, REFERENCE_LISTE, { size: 8, italic: true, color: { argb: "FF595959" } }, "right");
  ligneTexte(2, "A", DERNIERE, TITRE_LISTE, { size: 16, bold: true }, "center");
  ws.getRow(2).height = 26;
  ligneTexte(3, "A", DERNIERE, `Année scolaire : ${entete.annee}`, { bold: true });
  ligneTexte(4, "A", DERNIERE, `Institut : ${entete.institut}`, { bold: true });
  ligneTexte(5, "A", DERNIERE, `Programme : ${entete.programme}`, { bold: true });
  ligneTexte(6, "A", "F", `Niveau : ${entete.niveau}`, { bold: true });
  ligneTexte(6, "G", DERNIERE, `Classe : ${entete.classe}`, { bold: true });

  const titres = ws.getRow(LIGNE_TITRES);
  COLONNES_LISTE.forEach((c, i) => {
    const cellule = titres.getCell(i + 1);
    cellule.value = c.titre;
    // Noir explicite : en couleur « automatique », certains tableurs écrivent en blanc sur le gris.
    cellule.font = { name: POLICE, size: 9, bold: true, color: { argb: "FF000000" } };
    cellule.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF999999" } };
    cellule.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cellule.border = BORDURE;
  });
  titres.height = 20;
}

function formaterLigne(ws: Worksheet, numero: number): void {
  const ligne = ws.getRow(numero);
  COLONNES_LISTE.forEach((c, i) => {
    const cellule = ligne.getCell(i + 1);
    cellule.font = { name: POLICE, size: 9 };
    cellule.border = BORDURE;
    cellule.alignment = { vertical: "middle", horizontal: c.cle === "sexe" ? "center" : "left" };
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
    printTitlesRow: `${LIGNE_TITRES}:${LIGNE_TITRES}`,
  };
  ws.headerFooter = { oddFooter: "&R&8Page &P sur &N" };
  ws.views = [{ state: "frozen", ySplit: LIGNE_TITRES }];
}

/** Charge exceljs à la demande : le module n'entre dans l'application qu'au premier export. */
export async function nouveauClasseur(): Promise<Workbook> {
  const module = await import("exceljs");
  const ExcelJS = (module as unknown as { default?: typeof module }).default ?? module;
  const classeur = new ExcelJS.Workbook();
  classeur.creator = "EduManage";
  return classeur;
}

/** Export : une feuille par classe, avec le total et la date d'édition. */
export async function classeurListes(feuilles: FeuilleListe[], editeLe = new Date()): Promise<ArrayBuffer> {
  const classeur = await nouveauClasseur();
  const pris = new Set<string>();
  for (const feuille of feuilles) {
    const ws = classeur.addWorksheet(nomOnglet(feuille.nom, pris));
    ecrireEntete(ws, feuille.entete);
    const lignes = trierLignes(feuille.etudiants);
    lignes.forEach((l, i) => {
      const numero = LIGNE_TITRES + 1 + i;
      formaterLigne(ws, numero);
      COLONNES_LISTE.forEach((c, j) => {
        ws.getRow(numero).getCell(j + 1).value = l[c.cle] ?? "";
      });
    });
    const apres = LIGNE_TITRES + lignes.length + 1;
    ws.mergeCells(`J${apres}:${DERNIERE}${apres}`);
    const total = ws.getCell(`J${apres}`);
    total.value = `Total : ${lignes.length} étudiant${lignes.length > 1 ? "s" : ""}`;
    total.font = { name: POLICE, size: 9, bold: true };
    total.alignment = { horizontal: "right" };
    ws.mergeCells(`A${apres + 1}:F${apres + 1}`);
    const edition = ws.getCell(`A${apres + 1}`);
    edition.value = `Édité le ${horodatage(editeLe)}`;
    edition.font = { name: POLICE, size: 8, italic: true, color: { argb: "FF595959" } };
    miseEnPage(ws);
  }
  return classeur.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

/** Modèle d'importation : en-tête de la classe choisie, lignes vides préparées (liste M/F,
 * colonnes en texte) et un onglet « Mode d'emploi » avec les classes de l'année. */
export async function classeurModele(entete: EnteteListe, classesDisponibles: string[]): Promise<ArrayBuffer> {
  const classeur = await nouveauClasseur();
  const ws = classeur.addWorksheet(nomOnglet(entete.classe || "Liste", new Set()));
  ecrireEntete(ws, entete);
  for (let i = 0; i < LIGNES_MODELE; i++) {
    const numero = LIGNE_TITRES + 1 + i;
    formaterLigne(ws, numero);
    ws.getCell(`D${numero}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ['"M,F"'],
      showErrorMessage: true,
      errorTitle: "Sexe",
      error: "Saisissez M ou F (ou laissez vide).",
    };
  }
  miseEnPage(ws);

  const aide = classeur.addWorksheet("Mode d'emploi");
  aide.getColumn(1).width = 110;
  const lignes: [string, boolean?][] = [
    ["Importer une liste d'étudiants", true],
    [""],
    ["1. Lignes 3 à 6 : l'année scolaire et la classe où les étudiants seront inscrits. Le nom de la classe doit être celui de l'application (liste ci-dessous)."],
    ["   Si la classe n'est pas reconnue, l'application la cherche par le Programme (filière) et le Niveau de l'année indiquée."],
    ["2. Un étudiant par ligne à partir de la ligne 8 ; ne changez pas les titres de la ligne 7. Prénom et Nom sont obligatoires."],
    ["3. Matricule : laissez la case vide pour que l'application l'attribue à l'importation ; remplie, la valeur est gardée (en majuscules)."],
    ["   Le matricule devient l'identifiant de connexion de l'étudiant : il doit être unique et ne se modifie plus ensuite."],
    ["4. Sexe : M ou F (facultatif). Date de naissance : jj/mm/aaaa (ex. 15/04/2005). N° Tél : 8 à 15 chiffres, « +221 » accepté."],
    ["5. Les lignes refusées (doublon, e-mail ou date illisible…) sont listées avec leur motif ; les autres sont inscrites."],
    ["6. Après l'import, chaque fiche se complète depuis Liste étudiants (crayon « Modifier ») : contacts, tuteur, CNI…"],
    ["7. Les comptes de connexion sont créés sans mot de passe : remettez à chaque étudiant son code PIN en main propre."],
    [""],
    [`Classes de l'année ${entete.annee || "en cours"} :`, true],
    ...(classesDisponibles.length ? classesDisponibles.map((c): [string] => [`   • ${c}`]) : [["   (aucune classe créée pour cette année)"] as [string]]),
  ];
  lignes.forEach(([texte, gras], i) => {
    const cellule = aide.getCell(`A${i + 1}`);
    cellule.value = texte;
    cellule.font = { name: POLICE, size: gras && i === 0 ? 13 : 10, bold: !!gras };
  });
  return classeur.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

const TYPE_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function telechargerXlsx(contenu: ArrayBuffer, nomFichier: string): void {
  const url = URL.createObjectURL(new Blob([contenu], { type: TYPE_XLSX }));
  const lien = document.createElement("a");
  lien.href = url;
  lien.download = nomFichier;
  document.body.appendChild(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Nom de fichier sans caractères gênants (« LPIG-26/27 » → « LPIG-26-27 »). */
export function nomFichierSur(texte: string): string {
  return texte.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "liste";
}
