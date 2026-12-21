import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { preparerEtablissement } from "../fixtures/etablissement";

/** Maquette des UE et des EC au format de la maquette officielle (une feuille par niveau, un bloc
 * par semestre, l'UE fusionnée sur les lignes de ses EC, les EC écrits « code : intitulé ») :
 * modèle vide, export relisible, importation avec aperçu, motifs de refus et avertissements, mise à
 * jour sans perte. Données fictives uniquement ; la filière LPIG de l'établissement de test a les
 * niveaux L1 à L3 et les semestres S1 à S6. */

async function etablissement() {
  vi.resetModules();
  const e = await preparerEtablissement();
  const M = await import("@/lib/maquetteImport");
  const X = await import("@/lib/maquetteExcel");
  const F = await import("@/data/filiereStore");
  const lpig = F.getFilieres().find((f) => f.code === "LPIG")!;
  const lagb = F.getFilieres().find((f) => f.code === "LAGB")!;
  return { e, M, X, F, lpig, lagb };
}

async function exceljs() {
  const module = await import("exceljs");
  return (module as unknown as { default?: typeof module }).default ?? module;
}

type ExcelJS = Awaited<ReturnType<typeof exceljs>>;
type Feuille = ReturnType<InstanceType<ExcelJS["Workbook"]>["addWorksheet"]>;

/** Une UE de la maquette fictive : ses EC sont écrits « code : intitulé » avec CM, TD, TP, TPE. */
interface UeFictive {
  code: string;
  intitule: string;
  credits: number | string;
  ecs: [string, number, number, number, number][];
}

/** Écrit un bloc « Semestre N » comme la maquette officielle : en-tête Diplôme… Spécialité, titres
 * sur deux lignes, code / intitulé / crédits de l'UE fusionnés sur les lignes de ses EC, VHT en
 * formule, ligne « Total semestre ». Renvoie la ligne suivante. */
function bloc(ws: Feuille, debut: number, numero: number, ues: UeFictive[]): number {
  ["Diplôme : LICENCE EN INFORMATIQUE DE GESTION", "Domaine : Sciences économiques et de gestion", "Mention : Gestion", "Spécialité : Informatique de Gestion"]
    .forEach((t, i) => { ws.mergeCells(`A${debut + i}:I${debut + i}`); ws.getCell(`A${debut + i}`).value = t; });
  const t1 = debut + 4;
  ws.mergeCells(`A${t1}:C${t1}`);
  ws.mergeCells(`D${t1}:F${t1}`);
  for (const c of ["G", "H", "I"]) ws.mergeCells(`${c}${t1}:${c}${t1 + 1}`);
  ws.getCell(`A${t1}`).value = `Semestre ${numero}`;
  ws.getCell(`D${t1}`).value = "Enseignements";
  ws.getCell(`G${t1}`).value = "TPE";
  ws.getCell(`H${t1}`).value = "VHT";
  ws.getCell(`I${t1}`).value = "Crédits";
  ["Code UE", "Unités d'enseignements", "Eléments constitutifs d'unité", "CM", "TD", "TP"].forEach((t, i) => { ws.getRow(t1 + 1).getCell(i + 1).value = t; });
  let n = t1 + 2;
  for (const ue of ues) {
    const premiere = n;
    for (const [ec, cm, td, tp, tpe] of ue.ecs) {
      const r = ws.getRow(n);
      r.getCell(3).value = ec;
      [cm, td, tp, tpe].forEach((v, j) => { r.getCell(4 + j).value = v; });
      r.getCell(8).value = { formula: `SUM(D${n}:G${n})`, result: cm + td + tp + tpe };
      n++;
    }
    if (ue.ecs.length === 0) n++;
    ws.getCell(`A${premiere}`).value = ue.code;
    ws.getCell(`B${premiere}`).value = ue.intitule;
    ws.getCell(`I${premiere}`).value = ue.credits;
    if (n - 1 > premiere) for (const c of ["A", "B", "I"]) ws.mergeCells(`${c}${premiere}:${c}${n - 1}`);
  }
  ws.mergeCells(`A${n}:C${n}`);
  ws.getCell(`A${n}`).value = `Total semestre ${numero}`;
  ws.getCell(`I${n}`).value = { formula: `SUM(I${t1 + 2}:I${n - 1})`, result: 30 };
  return n + 3;
}

/** Maquette fictive au format LPIG : Licence 1 (S1, S2) et Licence 3 (S5, plus un « Semestre 7 »
 * qui n'existe pas dans la filière). Coquilles volontaires : « (Obigatoire) », un EC dont le code
 * ne reprend pas celui de son UE, un code d'EC en double. */
async function maquetteFictive(): Promise<Uint8Array> {
  const ExcelJS = await exceljs();
  const wb = new ExcelJS.Workbook();
  const l1 = wb.addWorksheet("Licence 1");
  let n = bloc(l1, 2, 1, [
    { code: "INF1101", intitule: "Algorithmique (Obligatoire)", credits: 6, ecs: [["1INF1101 : Algorithmique", 20, 10, 0, 20], ["2INF1101 : Travaux pratiques de programmation", 0, 5, 15, 30]] },
    { code: "INF1102", intitule: "Bureautique (Obligatoire)", credits: 4, ecs: [["1INF1102 : Traitement de texte", 5, 0, 15, 20], ["2INF1102 : Tableur", 5, 0, 15, 20]] },
    { code: "INF1103", intitule: "Mathématiques (Obigatoire)", credits: 20, ecs: [["1INF1103 : Analyse", 30, 20, 0, 50], ["1IN1103 : Algèbre", 30, 20, 0, 50]] },
  ]);
  bloc(l1, n, 2, [
    { code: "INF1201", intitule: "Bases de données (Obligatoire)", credits: 30, ecs: [["1INF1201 : Modèle relationnel", 20, 10, 10, 30], ["Langage SQL", 10, 10, 20, 30]] },
  ]);
  const l3 = wb.addWorksheet("Licence 3");
  n = bloc(l3, 2, 5, [
    { code: "INF1501", intitule: "Développement web (Obligatoire)", credits: 25, ecs: [["1INF1501 : PHP", 20, 10, 20, 30], ["2INF1501 : JavaScript", 20, 10, 20, 30]] },
    { code: "INF1506", intitule: "Libre (Libre)", credits: 5, ecs: [["1INF1501 : Libre", 0, 0, 0, 0]] },
  ]);
  bloc(l3, n, 7, [
    { code: "INF1701", intitule: "Mémoire (Obligatoire)", credits: 30, ecs: [["1INF1701 : Mémoire", 0, 0, 0, 100]] },
  ]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function classeurPlat(lignes: unknown[][]): Uint8Array {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lignes), "Programme");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}

const TITRES_PLATS = ["Code UE", "Unité d'enseignement", "Code EC", "Élément constitutif", "CM", "TD", "TP", "TPE", "VHT", "Crédits", "Semestre", "Obligatoire"];

describe("modèle de la maquette", () => {
  it("une feuille par niveau de la filière, un bloc par semestre, aucune ligne d'exemple", async () => {
    const { M, X, lpig, F } = await etablissement();
    F.updateFiliere(lpig.id, { domaine: "Sciences économiques et de gestion", mention: "Gestion", specialite: "Informatique de Gestion" });
    const feuilles = M.feuillesModele(lpig.id, "UCAO ISAE Thiès");
    expect(feuilles.map((f) => [f.nom, f.semestres])).toEqual([["Licence 1", [1, 2]], ["Licence 2", [3, 4]], ["Licence 3", [5, 6]]]);
    const contenu = await X.classeurModeleMaquette(feuilles);

    const ExcelJS = await exceljs();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(contenu);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Licence 1", "Licence 2", "Licence 3", "Mode d'emploi"]);
    const ws = wb.getWorksheet("Licence 1")!;
    expect(ws.getCell("A2").value).toBe("Diplôme : LICENCE INFORMATIQUE DE GESTION");
    expect(ws.getCell("A3").value).toBe("Domaine : Sciences économiques et de gestion");
    expect(ws.getCell("A4").value).toBe("Mention : Gestion");
    expect(ws.getCell("A5").value).toBe("Spécialité : Informatique de Gestion");
    expect(ws.getCell("A6").value).toBe("Semestre 1");
    expect(["A7", "B7", "C7", "D7", "E7", "F7", "G6", "H6", "I6"].map((a) => ws.getCell(a).value))
      .toEqual(["Code UE", "Unités d'enseignements", "Éléments constitutifs d'unité", "CM", "TD", "TP", "TPE", "VHT", "Crédits"]);
    // Titres sur deux lignes : TPE, VHT et Crédits fusionnés verticalement.
    expect(ws.getCell("G7").master.address).toBe("G6");
    expect(ws.getCell("H8").formula).toBe('IF(COUNT(D8:G8)=0,"",SUM(D8:G8))');
    expect(ws.getCell("D8").dataValidation?.type).toBe("decimal");
    expect(ws.getCell(`A${8 + X.LIGNES_PAR_SEMESTRE}`).value).toBe("Total semestre 1");
    expect(ws.getCell(`A${8 + X.LIGNES_PAR_SEMESTRE + 3 + 4}`).value).toBe("Semestre 2");

    // Relu tel quel : un tableau reconnu, aucune ligne, rien à enregistrer.
    const lecture = M.lireClasseurMaquette(new Uint8Array(contenu));
    expect(lecture.nonReconnu).toBe(false);
    expect(lecture.lignes).toEqual([]);
    expect(lecture.entete).toEqual({ diplome: "LICENCE INFORMATIQUE DE GESTION", domaine: "Sciences économiques et de gestion", mention: "Gestion", specialite: "Informatique de Gestion" });
  });

  it("une filière sans niveaux ni semestres n'a pas de modèle", async () => {
    const { M, F } = await etablissement();
    const vide = F.addFiliere({ nom: "Master Data", code: "MDATA", responsable: "", statut: "actif", typeProgramme: "semestriel", anneesActives: [], nbClasses: 0, nbEtudiants: 0 });
    expect(() => M.feuillesModele(vide.id, "UCAO")).toThrow(/n'a pas encore de niveaux ni de semestres/);
    expect(() => M.feuillesModele("inconnue", "UCAO")).toThrow(/Choisissez d'abord une filière/);
  });
});

describe("exportation de la maquette", () => {
  it("même présentation que la maquette officielle, relue sans rien changer", async () => {
    const { e, M, X, lpig } = await etablissement();
    const ues = e.C.getUes().filter((u) => u.filiereId === lpig.id);
    const ecs = e.C.getEcs().filter((c) => ues.some((u) => u.id === c.ueId));
    const feuilles = M.feuillesMaquette(ues, ecs, "UCAO ISAE Thiès");
    expect(feuilles.map((f) => f.nom)).toEqual(["Licence 1", "Licence 2", "Licence 3"]);
    const contenu = await X.classeurMaquette(feuilles, new Date("2026-12-21T10:00:00"));

    const ExcelJS = await exceljs();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(contenu);
    const ws = wb.getWorksheet("Licence 1")!;
    // Première UE de S1 : code, intitulé (caractère entre parenthèses) et crédits fusionnés sur ses 2 EC.
    expect(ws.getCell("A8").value).toBe("LPIGS1U1");
    expect(ws.getCell("B8").value).toBe("Algorithmique & Programmation (Obligatoire)");
    expect(ws.getCell("B9").master.address).toBe("B8");
    expect(ws.getCell("I9").master.address).toBe("I8");
    expect(ws.getCell("C8").value).toBe("LPIGS1U1E1 : Algorithmique & Programmation — Fondamentaux");
    expect(ws.getCell("H8").formula).toBe("SUM(D8:G8)");
    expect(ws.getCell("A14").value).toBe("Total semestre 1");
    expect(ws.getCell("I14").formula).toBe("SUM(I8:I13)");

    const analyse = M.analyserMaquette(M.lireClasseurMaquette(new Uint8Array(contenu)), lpig.id);
    expect(analyse.refus).toEqual([]);
    expect(analyse.avertissements).toEqual([]);
    expect(analyse.ues).toHaveLength(ues.length);
    expect(analyse.ues.every((u) => u.etat === "inchangee" && u.ecs.every((c) => c.etat === "inchangee"))).toBe(true);
    expect(analyse.creditsParSemestre).toEqual([1, 2, 3, 4, 5, 6].map((semestre) => ({ semestre, credits: 30 })));
  });
});

describe("importation de la maquette", () => {
  it("lit la présentation officielle : cases fusionnées, « code : intitulé », niveau et semestre du fichier", async () => {
    const { M, lpig } = await etablissement();
    const lecture = M.lireClasseurMaquette(await maquetteFictive());
    expect(lecture.entete.mention).toBe("Gestion");
    const analyse = M.analyserMaquette(lecture, lpig.id);

    const ue = (code: string) => analyse.ues.find((u) => u.code === code);
    expect(ue("INF1101")).toMatchObject({ libelle: "Algorithmique", type: "Obligatoire", credits: 6, semestre: 1, semestreAlias: "S1", niveauAlias: "L1", etat: "nouvelle" });
    expect(ue("INF1101")!.ecs.map((c) => [c.code, c.libelle, c.vht])).toEqual([["1INF1101", "Algorithmique", 50], ["2INF1101", "Travaux pratiques de programmation", 50]]);
    expect(ue("INF1501")).toMatchObject({ semestreAlias: "S5", niveauAlias: "L3" });
    expect(ue("INF1506")).toMatchObject({ libelle: "Libre", type: "Libre", credits: 5, ecs: [] });
    // EC écrit sans code : l'application en donne un.
    expect(ue("INF1201")!.ecs.map((c) => [c.code, c.codeAttribue])).toEqual([["1INF1201", false], ["2INF1201", true]]);
    expect(ue("INF1701")).toBeUndefined();

    expect(analyse.refus).toEqual([
      { feuille: "Licence 3", ligne: 10, element: "1INF1501 : Libre", motif: "Code EC 1INF1501 déjà utilisé ligne 8 (« PHP », UE INF1501) : corrigez-le, par exemple 1INF1506." },
      { feuille: "Licence 3", ligne: 20, element: "INF1701 — Mémoire", motif: "Le semestre 7 n'existe pas dans la filière LPIG : créez-le dans Académiques › Semestres. L'UE et ses 1 EC ne sont pas enregistrés." },
    ]);
    expect(analyse.avertissements).toEqual([
      "INF1103 : caractère « Obigatoire » lu comme « Obligatoire ».",
      "1IN1103 (Algèbre) ne reprend pas le code de son UE INF1103 : vérifiez-le.",
      "INF1201 : code attribué aux EC écrits sans code : 2INF1201.",
    ]);
    expect(analyse.creditsParSemestre).toEqual([
      { semestre: 1, credits: 30 }, { semestre: 2, credits: 30 }, { semestre: 5, credits: 30 }, { semestre: 7, credits: 30 },
    ]);
  });

  it("enregistre les UE et EC acceptés, puis met à jour sans perdre responsable ni seuil de repêchage", async () => {
    const { e, M, lpig } = await etablissement();
    const contenu = await maquetteFictive();
    const bilan = await M.importerMaquette(M.analyserMaquette(M.lireClasseurMaquette(contenu), lpig.id), e.admin.id, "maquette.xlsx");
    expect(bilan).toEqual({ uesCreees: 6, uesModifiees: 0, ecsCrees: 10, ecsModifies: 0, inchanges: 0 });

    const ue = (code: string) => e.C.getUes().find((u) => u.code === code && u.filiereId === lpig.id)!;
    const ecsDe = (code: string) => e.C.getEcs().filter((c) => c.ueId === ue(code).id).sort((a, b) => a.code.localeCompare(b.code));
    expect(ue("INF1101")).toMatchObject({ filiere: "LPIG", niveau: "L1", semestre: "S1", type: "Obligatoire", obligatoire: true, credits: 6 });
    expect(ue("INF1506")).toMatchObject({ niveau: "L3", semestre: "S5", type: "Libre", obligatoire: false });
    // Chaque EC reçoit les crédits de son UE : les EC d'une UE pèsent autant.
    expect(ecsDe("INF1101").map((c) => [c.code, c.credits, c.volCm, c.volTd, c.volTp, c.volTpe, c.vht])).toEqual([
      ["1INF1101", 6, 20, 10, 0, 20, 50], ["2INF1101", 6, 0, 5, 15, 30, 50],
    ]);
    expect(e.S.getAuditLogs().some((a) => a.action === "import_maquette")).toBe(true);

    // Réglages faits dans l'application après l'import.
    e.C.upsertUe({ ...ue("INF1101"), seuilRepechage: 8 }, ue("INF1101").id);
    const ec = ecsDe("INF1101")[0];
    e.C.upsertEc({ ...ec, responsable: "Ibrahima FALL", responsableId: "ens-1", abrege: "ALGO" }, ec.id);

    // Le même fichier relu : rien à changer.
    const relu = M.analyserMaquette(M.lireClasseurMaquette(contenu), lpig.id);
    expect(relu.ues.every((u) => u.etat === "inchangee" && u.ecs.every((c) => c.etat === "inchangee"))).toBe(true);
    expect((await M.importerMaquette(relu, e.admin.id)).inchanges).toBe(16);

    // Heures et intitulé modifiés dans le fichier : mise à jour, réglages gardés.
    const ExcelJS = await exceljs();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(contenu);
    const ws = wb.getWorksheet("Licence 1")!;
    expect(ws.getCell("C8").value).toBe("1INF1101 : Algorithmique");
    ws.getCell("C8").value = "1INF1101 : Algorithmique avancée";
    ws.getCell("D8").value = 24;
    ws.getCell("B8").value = "Algorithmique et structures (Obligatoire)";
    const modifie = new Uint8Array(await wb.xlsx.writeBuffer());
    const analyse = M.analyserMaquette(M.lireClasseurMaquette(modifie), lpig.id);
    expect(analyse.ues.find((u) => u.code === "INF1101")!.etat).toBe("modifiee");
    expect(analyse.ues.find((u) => u.code === "INF1101")!.ecs.map((c) => c.etat)).toEqual(["modifiee", "inchangee"]);
    expect(await M.importerMaquette(analyse, e.admin.id)).toEqual({ uesCreees: 0, uesModifiees: 1, ecsCrees: 0, ecsModifies: 1, inchanges: 14 });
    expect(ue("INF1101")).toMatchObject({ libelle: "Algorithmique et structures", seuilRepechage: 8 });
    expect(ecsDe("INF1101")[0]).toMatchObject({ libelle: "Algorithmique avancée", volCm: 24, vht: 54, responsable: "Ibrahima FALL", responsableId: "ens-1", abrege: "ALGO", credits: 6 });
    expect(e.C.getUes().filter((u) => u.code === "INF1101")).toHaveLength(1);
  });

  it("refuse les codes d'une autre filière, les crédits manquants ou différents et une UE sur deux semestres", async () => {
    const { e, M, lpig, lagb } = await etablissement();
    const ueLagb = e.C.getUes().find((u) => u.filiereId === lagb.id)!;
    const ecLagb = e.C.getEcs().find((c) => c.ueId === ueLagb.id)!;
    const lecture = M.lireClasseurMaquette(classeurPlat([
      TITRES_PLATS,
      [ueLagb.code, "Agronomie", "1X", "Sols", 10, 0, 0, 10, "", 30, "S1", "Oui"],
      ["INF2001", "Réseaux", ecLagb.code, "Routage", 10, 10, 0, 10, "", 30, "S2", "Oui"],
      ["INF2002", "Systèmes", "1INF2002", "Linux", 10, 10, 10, 10, "", "", "S3", "Oui"],
      ["INF2003", "Anglais", "1INF2003", "Anglais 1", 10, 0, 0, 10, "", 4, "S4", "Non"],
      ["INF2003", "Anglais", "2INF2003", "Anglais 2", 10, 0, 0, 10, "", 6, "S4", "Non"],
      ["INF2004", "Économie", "1INF2004", "Micro", 20, 0, 0, 10, "", 30, "S5", "Oui"],
      ["INF2004", "Économie", "1INF2004B", "Macro", 20, 0, 0, 10, "", 30, "S6", "Oui"],
      ["INF2005", "Droit", "1INF2005", "Droit du travail", "dix", 0, 0, 10, "", 30, "S6", "Non"],
      ["", "Projet", "1INF2006", "Projet tutoré", 0, 0, 0, 60, "", 30, "S6", "Oui"],
    ]));
    const analyse = M.analyserMaquette(lecture, lpig.id);
    expect(analyse.refus.map((r) => [r.ligne, r.motif])).toEqual([
      [2, `Code UE déjà utilisé dans la filière LAGB (${ueLagb.libelle}). L'UE et ses 1 EC ne sont pas enregistrés.`],
      [3, `Code EC ${ecLagb.code} déjà utilisé par l'UE ${ueLagb.code} (LAGB) : « ${ecLagb.libelle} ».`],
      [4, "Crédits de l'UE manquants. L'UE et ses 1 EC ne sont pas enregistrés."],
      [5, "Crédits différents d'une ligne à l'autre (4 et 6). L'UE et ses 2 EC ne sont pas enregistrés."],
      [8, "UE INF2004 déjà présente au semestre 5 (Programme, ligne 7). L'UE et ses 1 EC ne sont pas enregistrés."],
      [9, "CM illisible : « dix » (nombre d'heures, 0 ou plus)."],
      [10, "Code UE manquant. L'UE et ses 1 EC ne sont pas enregistrés."],
    ]);
    // L'UE dont l'EC est refusé est gardée sans cet EC ; « Non » donne le caractère Libre.
    expect(analyse.ues.map((u) => [u.code, u.type, u.ecs.length])).toEqual([["INF2001", "Obligatoire", 0], ["INF2004", "Obligatoire", 1], ["INF2005", "Libre", 0]]);
  });

  it("refuse les lignes d'exemple oubliées de l'ancien modèle", async () => {
    const { M, lpig } = await etablissement();
    const lecture = M.lireClasseurMaquette(classeurPlat([
      TITRES_PLATS,
      ["LPIG351", "Programmation Orientée Objet", "LPIG3511", "Concepts et fondamentaux de la POO Java", 20, 10, 0, 20, 50, 6, "S5", "Oui"],
      ["LPIG351", "Programmation Orientée Objet", "LPIG3512", "Outils de développement et POO Java", 10, 10, 10, 20, 50, 6, "S5", "Oui"],
      ["INF3001", "Génie logiciel", "", "UML", 20, 10, 0, 20, 50, 6, "S5", "Oui"],
    ]));
    const analyse = M.analyserMaquette(lecture, lpig.id);
    expect(analyse.refus).toHaveLength(1);
    expect(analyse.refus[0]).toMatchObject({ ligne: 2, motif: "Ligne d'exemple de l'ancien modèle : effacez-la. L'UE et ses 2 EC ne sont pas enregistrés." });
    expect(analyse.ues.map((u) => [u.code, u.ecs.map((c) => c.code)])).toEqual([["INF3001", ["1INF3001"]]]);
    expect(analyse.avertissements).toContain("Semestre 5 : 12 crédits au lieu de 30.");
  });

  it("un fichier sans tableau de maquette n'est pas reconnu ; un tableau Word sans semestre prend celui choisi", async () => {
    const { M, lpig } = await etablissement();
    const vide = M.lireClasseurMaquette(classeurPlat([["Liste des étudiants"], ["Matricule", "Nom"], ["1", "Awa SECK"]]));
    expect(vide.nonReconnu).toBe(true);
    expect(M.analyserMaquette(vide, lpig.id).ues).toEqual([]);

    const word = M.lectureDepuisTableau("Word", [
      { codeUe: "INF4001", libelleUe: "Réseaux", codeEc: "1INF4001", libelleEc: "TCP/IP", cm: 10, td: 10, tp: 10, tpe: 0, credits: 30 },
    ]);
    expect(M.analyserMaquette(word, lpig.id).refus[0].motif).toMatch(/^Semestre non indiqué\./);
    expect(M.analyserMaquette(word, lpig.id, 3).ues[0]).toMatchObject({ code: "INF4001", semestreAlias: "S3", niveauAlias: "L2" });
  });
});
