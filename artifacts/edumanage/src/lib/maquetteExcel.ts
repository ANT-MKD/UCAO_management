import type { Cell, Font, Worksheet } from "exceljs";
import { BORDURE, POLICE, horodatage, nouveauClasseur } from "./listeEtudiantsExcel";

/** Maquette des UE et des EC, présentée comme la maquette officielle de l'établissement (ex. LPIG
 * 2021) : une feuille par niveau (« Licence 1 »…), et sur chaque feuille un bloc par semestre :
 *
 *   Diplôme · Domaine · Mention · Spécialité (une ligne chacun)
 *   Semestre N | Enseignements (CM TD TP) | TPE | VHT | Crédits   ← titres sur deux lignes
 *   Code UE | Unités d'enseignements | Éléments constitutifs d'unité | CM | TD | TP
 *   une ligne par EC (« 1INF1101 : Intitulé ») ; code, intitulé « (Obligatoire) » et crédits de
 *   l'UE sur sa première ligne — fusionnés sur ses EC à l'export
 *   Total semestre N
 *
 * Le même fichier sert de modèle d'importation et d'exportation (maquetteImport le relit). */

export const COLONNES_MAQUETTE = [
  { cle: "codeUe", titre: "Code UE", largeur: 12 },
  { cle: "ue", titre: "Unités d'enseignements", largeur: 32 },
  { cle: "ec", titre: "Éléments constitutifs d'unité", largeur: 64 },
  { cle: "cm", titre: "CM", largeur: 6 },
  { cle: "td", titre: "TD", largeur: 6 },
  { cle: "tp", titre: "TP", largeur: 6 },
  { cle: "tpe", titre: "TPE", largeur: 6 },
  { cle: "vht", titre: "VHT", largeur: 7 },
  { cle: "credits", titre: "Crédits", largeur: 9 },
] as const;

/** Lignes vides préparées par semestre dans le modèle (ex. 6 UE de 3 EC). */
export const LIGNES_PAR_SEMESTRE = 18;
/** Séparateur entre le code et l'intitulé d'un EC, comme sur la maquette officielle. */
export const SEPARATEUR_EC = " : ";

export interface EnteteMaquette {
  institut: string;
  diplome: string;
  domaine: string;
  mention: string;
  specialite: string;
}

export interface EcMaquette {
  code: string;
  libelle: string;
  cm: number;
  td: number;
  tp: number;
  tpe: number;
}

export interface UeMaquette {
  code: string;
  libelle: string;
  /** Caractère de l'UE (Obligatoire, Libre…), écrit entre parenthèses après l'intitulé. */
  type: string;
  credits: number;
  ecs: EcMaquette[];
}

export interface SemestreMaquette {
  /** Numéro du semestre (1 à 6 en licence) : « Semestre 5 ». */
  numero: number;
  ues: UeMaquette[];
}

export interface FeuilleMaquette {
  /** Nom de l'onglet, ex. « Licence 3 » (ou « LPIG — Licence 3 » quand plusieurs filières). */
  nom: string;
  entete: EnteteMaquette;
  semestres: SemestreMaquette[];
}

const DERNIERE = "I";

/** Intitulé d'une UE tel qu'écrit sur la maquette : « Bureautique (Obligatoire) ». */
export function intituleUe(libelle: string, type: string): string {
  return type ? `${libelle} (${type})` : libelle;
}

/** Intitulé d'un EC tel qu'écrit sur la maquette : « 1INF1102 : MS Windows-Word ». */
export function intituleEc(code: string, libelle: string): string {
  return code ? `${code}${SEPARATEUR_EC}${libelle}` : libelle;
}

/** Numéro d'un semestre d'après son alias (« S5 » → 5). */
export function numeroSemestre(alias: string): number | undefined {
  const m = /(\d+)/.exec(alias);
  return m ? Number(m[1]) : undefined;
}

function nomOnglet(nom: string, pris: Set<string>): string {
  const base = (nom.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim() || "Maquette").slice(0, 31);
  let resultat = base;
  for (let i = 2; pris.has(resultat.toLowerCase()); i++) resultat = `${base.slice(0, 27)} (${i})`;
  pris.add(resultat.toLowerCase());
  return resultat;
}

function bordure(cellule: Cell, police: Partial<Font> = {}, horizontal: "left" | "center" = "center"): void {
  cellule.font = { name: POLICE, size: 9, ...police };
  cellule.border = BORDURE;
  cellule.alignment = { horizontal, vertical: "middle", wrapText: true };
}

/** Diplôme, Domaine, Mention, Spécialité puis les titres du tableau ; renvoie la première ligne de
 * données. */
function ecrireTete(ws: Worksheet, debut: number, entete: EnteteMaquette, numero: number): number {
  const lignes: [string, string][] = [
    ["Diplôme", entete.diplome], ["Domaine", entete.domaine], ["Mention", entete.mention], ["Spécialité", entete.specialite],
  ];
  lignes.forEach(([etiquette, valeur], i) => {
    const n = debut + i;
    ws.mergeCells(`A${n}:${DERNIERE}${n}`);
    const cellule = ws.getCell(`A${n}`);
    cellule.value = `${etiquette} : ${valeur}`;
    cellule.font = { name: POLICE, size: i === 0 ? 11 : 10, bold: true };
    cellule.alignment = { horizontal: "center", vertical: "middle" };
  });
  const t1 = debut + 4;
  const t2 = t1 + 1;
  ws.mergeCells(`A${t1}:C${t1}`);
  ws.mergeCells(`D${t1}:F${t1}`);
  for (const col of ["G", "H", "I"]) ws.mergeCells(`${col}${t1}:${col}${t2}`);
  const titres: [string, string][] = [
    [`A${t1}`, `Semestre ${numero}`], [`D${t1}`, "Enseignements"], [`G${t1}`, "TPE"], [`H${t1}`, "VHT"], [`I${t1}`, "Crédits"],
    [`A${t2}`, "Code UE"], [`B${t2}`, "Unités d'enseignements"], [`C${t2}`, "Éléments constitutifs d'unité"],
    [`D${t2}`, "CM"], [`E${t2}`, "TD"], [`F${t2}`, "TP"],
  ];
  for (const [adresse, texte] of titres) ws.getCell(adresse).value = texte;
  for (const n of [t1, t2]) {
    for (let c = 1; c <= 9; c++) {
      const cellule = ws.getRow(n).getCell(c);
      bordure(cellule, { bold: true, color: { argb: "FF000000" } });
      cellule.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
    }
  }
  ws.getCell(`A${t1}`).alignment = { horizontal: "left", vertical: "middle" };
  return t2 + 1;
}

function formaterDonnees(ws: Worksheet, n: number): void {
  const ligne = ws.getRow(n);
  for (let c = 1; c <= 9; c++) {
    const cellule = ligne.getCell(c);
    bordure(cellule, {}, c === 2 || c === 3 ? "left" : "center");
    if (c <= 3) cellule.numFmt = "@";
  }
}

function ecrireTotal(ws: Worksheet, n: number, numero: number, premiere: number, derniere: number, totaux?: number[]): void {
  ws.mergeCells(`A${n}:C${n}`);
  ws.getCell(`A${n}`).value = `Total semestre ${numero}`;
  ["D", "E", "F", "G", "H", "I"].forEach((col, i) => {
    const formule = derniere >= premiere ? `SUM(${col}${premiere}:${col}${derniere})` : "0";
    ws.getCell(`${col}${n}`).value = totaux ? { formula: formule, result: totaux[i] } : { formula: formule };
  });
  for (let c = 1; c <= 9; c++) bordure(ws.getRow(n).getCell(c), { bold: true }, c === 1 ? "left" : "center");
}

function miseEnPage(ws: Worksheet, entete: EnteteMaquette): void {
  ws.columns = COLONNES_MAQUETTE.map((c) => ({ key: c.cle, width: c.largeur }));
  ws.pageSetup = {
    paperSize: 9,
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.25 },
  };
  const institut = entete.institut.replace(/&/g, "&&");
  ws.headerFooter = { oddHeader: institut ? `&L&8${institut}` : "", oddFooter: "&R&8Page &P sur &N" };
}

/** Export : la maquette de la filière, niveau par niveau ; l'UE (code, intitulé, crédits) est
 * fusionnée sur les lignes de ses EC, le VHT et les totaux sont des formules. */
export async function classeurMaquette(feuilles: FeuilleMaquette[], editeLe = new Date()): Promise<ArrayBuffer> {
  const classeur = await nouveauClasseur();
  const pris = new Set<string>();
  for (const niveau of feuilles) {
    const { entete } = niveau;
    const ws = classeur.addWorksheet(nomOnglet(niveau.nom, pris));
    miseEnPage(ws, entete);
    let n = 2;
    niveau.semestres.forEach((semestre, s) => {
      const premiere = ecrireTete(ws, n, entete, semestre.numero);
      let ligne = premiere;
      const totaux = [0, 0, 0, 0, 0, 0];
      for (const ue of semestre.ues) {
        const ecs = ue.ecs.length ? ue.ecs : [undefined];
        const debutUe = ligne;
        ecs.forEach((ec, i) => {
          formaterDonnees(ws, ligne);
          const r = ws.getRow(ligne);
          if (i === 0) {
            r.getCell(1).value = ue.code;
            r.getCell(2).value = intituleUe(ue.libelle, ue.type);
            r.getCell(9).value = ue.credits;
          }
          if (ec) {
            const vht = ec.cm + ec.td + ec.tp + ec.tpe;
            r.getCell(3).value = intituleEc(ec.code, ec.libelle);
            [ec.cm, ec.td, ec.tp, ec.tpe].forEach((v, j) => { r.getCell(4 + j).value = v; totaux[j] += v; });
            r.getCell(8).value = { formula: `SUM(D${ligne}:G${ligne})`, result: vht };
            totaux[4] += vht;
          }
          ligne++;
        });
        totaux[5] += ue.credits;
        if (ligne - 1 > debutUe) {
          for (const col of ["A", "B", "I"]) ws.mergeCells(`${col}${debutUe}:${col}${ligne - 1}`);
        }
      }
      ecrireTotal(ws, ligne, semestre.numero, premiere, ligne - 1, totaux);
      // Un semestre par page, comme la maquette imprimée.
      if (s < niveau.semestres.length - 1) ws.getRow(ligne).addPageBreak();
      n = ligne + 3;
    });
    ws.mergeCells(`A${n - 1}:C${n - 1}`);
    const edition = ws.getCell(`A${n - 1}`);
    edition.value = `Édité le ${horodatage(editeLe)}`;
    edition.font = { name: POLICE, size: 8, italic: true, color: { argb: "FF595959" } };
  }
  return classeur.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

function nombrePositif(adresse: string) {
  return {
    type: "decimal" as const,
    operator: "greaterThanOrEqual" as const,
    allowBlank: true,
    formulae: [0],
    showErrorMessage: true,
    errorTitle: "Nombre attendu",
    error: "Saisissez un nombre d'heures ou de crédits (0 ou plus).",
    adresse,
  };
}

/** Modèle d'importation : les niveaux et semestres de la filière, des lignes vides préparées
 * (VHT et totaux calculés, heures et crédits en nombres) et un onglet « Mode d'emploi ». Aucune
 * ligne d'exemple : une ligne oubliée serait importée comme une vraie UE. */
export async function classeurModeleMaquette(feuilles: { nom: string; entete: EnteteMaquette; semestres: number[] }[]): Promise<ArrayBuffer> {
  const classeur = await nouveauClasseur();
  const pris = new Set<string>();
  for (const niveau of feuilles) {
    const { entete } = niveau;
    const ws = classeur.addWorksheet(nomOnglet(niveau.nom, pris));
    miseEnPage(ws, entete);
    let n = 2;
    niveau.semestres.forEach((numero, s) => {
      const premiere = ecrireTete(ws, n, entete, numero);
      const derniere = premiere + LIGNES_PAR_SEMESTRE - 1;
      for (let ligne = premiere; ligne <= derniere; ligne++) {
        formaterDonnees(ws, ligne);
        ws.getCell(`H${ligne}`).value = { formula: `IF(COUNT(D${ligne}:G${ligne})=0,"",SUM(D${ligne}:G${ligne}))` };
        for (const col of ["D", "E", "F", "G", "I"]) {
          const { adresse, ...validation } = nombrePositif(`${col}${ligne}`);
          ws.getCell(adresse).dataValidation = validation;
        }
      }
      ecrireTotal(ws, derniere + 1, numero, premiere, derniere);
      if (s < niveau.semestres.length - 1) ws.getRow(derniere + 1).addPageBreak();
      n = derniere + 4;
    });
  }

  const aide = classeur.addWorksheet("Mode d'emploi");
  aide.getColumn(1).width = 115;
  const lignes: [string, boolean?][] = [
    ["Importer la maquette des UE et des EC", true],
    [""],
    ["1. Une feuille par niveau, un bloc par semestre : ne changez ni les lignes « Semestre N » ni les titres du tableau."],
    ["2. Une ligne par élément constitutif (EC). Sur la première ligne de l'UE : Code UE, intitulé de l'UE et Crédits ;"],
    ["   laissez ces trois cases vides sur les lignes suivantes de la même UE (ou fusionnez-les, comme sur la maquette officielle)."],
    ["3. Caractère de l'UE entre parenthèses après son intitulé : « Bureautique (Obligatoire) », « Libre (Libre) »… (sans parenthèses : Obligatoire)."],
    ["4. EC : « code : intitulé », ex. « 1INF1102 : MS Windows-Word ». Sans code, l'application en attribue un (1INF1102, 2INF1102…)."],
    ["5. CM, TD, TP et TPE en heures ; le VHT et les totaux se calculent seuls. Crédits : ceux de l'UE (30 par semestre en général)."],
    ["6. Avant l'enregistrement, un aperçu montre chaque UE et chaque EC ; les lignes refusées (code en double, crédits manquants,"],
    ["   semestre inconnu dans la filière…) sont listées avec leur motif, les autres sont enregistrées."],
    ["7. Une UE déjà présente (même code dans la même filière) est mise à jour ; rien n'est supprimé."],
    ["8. Les responsables des EC et les seuils de repêchage ne s'importent pas : réglez-les dans les fiches UE et EC."],
  ];
  lignes.forEach(([texte, gras], i) => {
    const cellule = aide.getCell(`A${i + 1}`);
    cellule.value = texte;
    cellule.font = { name: POLICE, size: gras && i === 0 ? 13 : 10, bold: !!gras };
  });
  return classeur.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}
