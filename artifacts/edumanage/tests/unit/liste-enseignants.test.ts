import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { preparerEtablissement } from "../fixtures/etablissement";

/** Liste des enseignants au modèle des listes d'étudiants : modèle sans ligne d'exemple, export
 * relisible, importation (colonnes reconnues par leur titre exact, matricule repris ou attribué,
 * motifs de refus, doublons), fiches et comptes de connexion créés. Données fictives uniquement
 * (le professeur de l'établissement de test est Mamadou KANE, ENS-TEST-1). */

async function etablissement() {
  vi.resetModules();
  const e = await preparerEtablissement();
  const I = await import("@/lib/teacherImportExport");
  const L = await import("@/lib/listeEnseignantsExcel");
  const T = await import("@/data/teacherStore");
  return { e, I, L, T };
}

async function exceljs() {
  const module = await import("exceljs");
  return (module as unknown as { default?: typeof module }).default ?? module;
}

function classeur(feuilles: Record<string, unknown[][]>): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [nom, lignes] of Object.entries(feuilles)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lignes), nom);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}

const TITRES = ["Matricule", "Prénom", "Nom", "Sexe (M/F)", "N° Tél", "Email", "Spécialité", "Statut", "Niveau d'étude", "Dernier diplôme", "Date naissance", "Lieu naissance", "Pays naissance", "Nationalité", "CNI", "Adresse"];

/** Une ligne au format du modèle (colonnes dans l'ordre de TITRES). */
function ligne(v: Partial<Record<"matricule" | "prenom" | "nom" | "sexe" | "tel" | "email" | "specialite" | "statut" | "niveau" | "diplome" | "date", string>>): string[] {
  return [v.matricule ?? "", v.prenom ?? "", v.nom ?? "", v.sexe ?? "", v.tel ?? "", v.email ?? "", v.specialite ?? "", v.statut ?? "", v.niveau ?? "", v.diplome ?? "", v.date ?? "", "", "", "", "", ""];
}

function liste(lignes: string[][]): Uint8Array {
  return classeur({
    Enseignants: [
      ["", "", "", "", "", "", "", "", "", "", "", "", "Réf : Enseignants"],
      ["Liste des enseignants"],
      ["Année scolaire : 2025-2026"],
      ["Institut : UCAO ISAE Thiès"],
      [],
      TITRES,
      ...lignes,
    ],
  });
}

const valides = {
  ibrahima: { prenom: "Ibrahima", nom: "Fall", sexe: "M", tel: "77 123 45 67", email: "ibrahima.fall@test.sn", specialite: "Algorithmique; Bases de données", statut: "Permanent", niveau: "Doctorat", diplome: "Doctorat en informatique", date: "15/04/1980" },
  fatou: { prenom: "Fatou", nom: "SOW", sexe: "F", tel: "+221 78 000 11 22", email: "fatou.sow@test.sn", specialite: "Gestion", statut: "", niveau: "Master 2" },
};

describe("modèle et export « Liste des enseignants »", () => {
  it("le modèle a l'en-tête, les titres, des listes de choix, un mode d'emploi et aucune ligne d'exemple", async () => {
    const { L } = await etablissement();
    const contenu = await L.classeurModeleEnseignants({ annee: "2025-2026", institut: "UCAO ISAE Thiès" });
    const ExcelJS = await exceljs();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(contenu);
    const ws = wb.getWorksheet("Enseignants")!;
    expect(ws.getCell("A2").value).toBe("Liste des enseignants");
    expect(ws.getCell("A3").value).toBe("Année scolaire : 2025-2026");
    expect(ws.getCell("A4").value).toBe("Institut : UCAO ISAE Thiès");
    expect(TITRES.map((_, i) => ws.getRow(6).getCell(i + 1).value)).toEqual(TITRES);
    for (let r = 7; r < 67; r++) expect(ws.getRow(r).getCell(2).value ?? "").toBe("");
    expect(ws.getCell("D7").dataValidation?.formulae).toEqual(['"M,F"']);
    expect(ws.getCell("H7").dataValidation?.formulae).toEqual(['"Permanent,Vacataire,Contractuel"']);
    expect(ws.getCell("I7").dataValidation?.formulae?.[0]).toContain("Doctorat");
    expect(wb.getWorksheet("Mode d'emploi")?.getCell("A1").value).toBe("Importer une liste d'enseignants");
  });

  it("le modèle rempli s'importe tel quel", async () => {
    const { L, I } = await etablissement();
    const ExcelJS = await exceljs();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await L.classeurModeleEnseignants({ annee: "2025-2026", institut: "UCAO ISAE Thiès" }));
    const ws = wb.getWorksheet("Enseignants")!;
    ligne(valides.ibrahima).forEach((v, i) => { ws.getRow(7).getCell(i + 1).value = v; });
    const analyse = I.analyserClasseurEnseignants(new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(analyse.erreurs).toEqual([]);
    expect(analyse.refus).toEqual([]);
    expect(analyse.lignes.map((l) => [l.ligne, l.enseignant, l.payload.specialites, l.payload.grade, l.payload.niveauEtude, l.payload.dateNaissance]))
      .toEqual([[7, "Ibrahima FALL", ["Algorithmique", "Bases de données"], "Permanent", "Doctorat", "1980-04-15"]]);
  });

  it("l'export suit la même présentation (tri par nom, total, date) et se réimporte ailleurs, matricules gardés", async () => {
    const { e, L, I, T } = await etablissement();
    T.addTeacher({ prenom: "Fatou", nom: "SOW", matricule: "ENS-TEST-2", telephone: "780001122", specialite: "Gestion", specialites: ["Gestion", "Comptabilité"], grade: "Contractuel", tauxHoraire: 9000, email: "fatou.sow@test.sn", sexe: "F", dateNaissance: "1985-02-03", niveauEtude: "Master", diplomes: ["Licence", "Master CCA"], rib: "SN000 RIB FICTIF" }, e.admin.id);
    const contenu = await L.classeurEnseignants({ annee: "2025-2026", institut: "UCAO ISAE Thiès" }, T.getTeachers().filter((t) => t.matricule.startsWith("ENS-TEST")).map(L.ligneDeEnseignant), new Date(2026, 11, 21, 9, 5));
    const feuille = XLSX.read(contenu, { type: "array" }).Sheets.Enseignants;
    const lignes = XLSX.utils.sheet_to_json<string[]>(feuille, { header: 1, defval: "" });
    expect(lignes[5]).toEqual(TITRES);
    expect(lignes.slice(6, 8).map((l) => [l[0], l[1], l[2], l[6], l[7], l[9], l[10]])).toEqual([
      ["ENS-TEST-1", "Mamadou", "KANE", "QHSE", "Vacataire", "", ""],
      ["ENS-TEST-2", "Fatou", "SOW", "Gestion; Comptabilité", "Contractuel", "Master CCA", "03/02/1985"],
    ]);
    expect(lignes[8][12]).toBe("Total : 2 enseignants");
    expect(lignes[9][0]).toBe("Édité le 21/12/2026 à 09:05");
    // Ni RIB ni taux horaire dans le fichier.
    expect(JSON.stringify(lignes)).not.toMatch(/RIB FICTIF|9000/);

    // Même établissement : tous déjà enregistrés.
    expect(I.analyserClasseurEnseignants(contenu).refus.map((r) => r.motif)).toEqual([
      "matricule ENS-TEST-1 déjà attribué à Mamadou KANE",
      "matricule ENS-TEST-2 déjà attribué à Fatou SOW",
    ]);
    // Autre établissement : repris avec leurs matricules.
    localStorage.clear();
    const autre = await etablissement();
    const analyse = autre.I.analyserClasseurEnseignants(contenu);
    const fatou = analyse.lignes.find((l) => l.matricule === "ENS-TEST-2")!;
    expect(fatou.payload).toMatchObject({ prenom: "Fatou", nom: "SOW", specialites: ["Gestion", "Comptabilité"], grade: "Contractuel", dateNaissance: "1985-02-03", diplomes: ["Master CCA"] });
  });
});

describe("importation des enseignants : motifs de refus", () => {
  it("chaque ligne fautive est refusée avec son motif, les autres sont retenues", async () => {
    const { I, e } = await etablissement();
    const { creerCompteStaff } = await import("@/data/studentStore");
    creerCompteStaff({ role: "admin", prenom: "Ousmane", nom: "DIALLO", identifier: "ENS-PRIS", email: "ousmane.diallo@test.sn", password: "Provisoire1" }, e.admin.id);
    const analyse = I.analyserClasseurEnseignants(liste([
      ligne(valides.ibrahima),
      ligne(valides.fatou),
      ligne({ prenom: "Awa", nom: "SECK", email: "awa.seck@test.sn", specialite: "Droit" }),
      ligne({ prenom: "Awa", nom: "SECK", tel: "770001111", email: "awa.seck@", specialite: "Droit" }),
      ligne({ prenom: "Awa", nom: "SECK", tel: "770001111", email: "awa.seck@test.sn" }),
      ligne({ prenom: "Awa", nom: "SECK", tel: "770001111", email: "awa.seck@test.sn", specialite: "Droit", statut: "Stagiaire" }),
      ligne({ prenom: "Awa", nom: "SECK", tel: "770001111", email: "awa.seck@test.sn", specialite: "Droit", niveau: "Bac" }),
      ligne({ prenom: "Awa", nom: "SECK", tel: "770001111", email: "awa.seck@test.sn", specialite: "Droit", sexe: "X" }),
      ligne({ prenom: "Awa", nom: "SECK", tel: "770001111", email: "awa.seck@test.sn", specialite: "Droit", date: "31/02/1990" }),
      ligne({ prenom: "Cheikh", nom: "FALL", tel: "77 123 45 67", email: "cheikh.fall@univ.sn", specialite: "Algorithmique & IA" }),
      ligne({ prenom: "Mamadou", nom: "Kane", tel: "+221 770000000", email: "m.kane@test.sn", specialite: "QHSE" }),
      ligne({ prenom: "Moussa", nom: "NDIAYE", tel: "760000000", email: "KANE@test.sn", specialite: "QHSE" }),
      ligne({ prenom: "Moussa", nom: "NDIAYE", tel: "760000000", email: "ousmane.diallo@test.sn", specialite: "QHSE" }),
      ligne({ matricule: "ens-test-1", prenom: "Moussa", nom: "NDIAYE", tel: "760000000", email: "moussa@test.sn", specialite: "QHSE" }),
      ligne({ matricule: "ENS-PRIS", prenom: "Moussa", nom: "NDIAYE", tel: "760000000", email: "moussa@test.sn", specialite: "QHSE" }),
      ligne({ matricule: "ENS 1", prenom: "Moussa", nom: "NDIAYE", tel: "760000000", email: "moussa@test.sn", specialite: "QHSE" }),
      ligne({ prenom: "Ibrahima", nom: "FALL", tel: "771234567", email: "autre@test.sn", specialite: "Réseaux" }),
      ligne({ prenom: "Modou", nom: "GUEYE", tel: "760000001", email: "Ibrahima.Fall@test.sn", specialite: "Réseaux" }),
      ligne({ tel: "760000002", email: "sans.nom@test.sn" }),
    ]));
    expect(analyse.lignes.map((l) => [l.ligne, l.enseignant, l.payload.grade, l.payload.niveauEtude ?? ""])).toEqual([
      [7, "Ibrahima FALL", "Permanent", "Doctorat"],
      [8, "Fatou SOW", "Vacataire", "Master"],
    ]);
    expect(analyse.refus.map((r) => `${r.ligne} ${r.motif}`)).toEqual([
      "9 n° de téléphone manquant",
      "10 e-mail « awa.seck@ » invalide",
      "11 spécialité manquante",
      "12 statut « Stagiaire » inconnu : Permanent, Vacataire, Contractuel",
      "13 niveau d'étude « Bac » inconnu : Licence, Master, Doctorat, BTS / DUT, CAP / BEP, Certification professionnelle, Autre",
      "14 sexe « X » illisible : M ou F",
      "15 date de naissance impossible (« 31/02/1990 »)",
      "16 ligne d'exemple de l'ancien modèle : supprimez-la du fichier",
      "17 déjà enregistré sous le matricule ENS-TEST-1 (même nom, même téléphone)",
      "18 e-mail déjà utilisé par Mamadou KANE (ENS-TEST-1)",
      "19 e-mail déjà utilisé par le compte ENS-PRIS (Ousmane DIALLO)",
      "20 matricule ENS-TEST-1 déjà attribué à Mamadou KANE",
      "21 matricule ENS-PRIS déjà pris comme identifiant d'un compte",
      "22 matricule « ENS 1 » invalide (lettres, chiffres et - . / _ seulement, sans espace)",
      "23 en double dans le fichier (feuille « Enseignants », ligne 7)",
      "24 e-mail en double dans le fichier (feuille « Enseignants », ligne 7)",
      "25 prénom et nom manquants",
    ]);
  });

  it("l'ancien modèle (titres en ligne 1) reste lu, et « Nom » n'est jamais lu dans « Prénom »", async () => {
    const { I } = await etablissement();
    const analyse = I.analyserClasseurEnseignants(classeur({
      Enseignants: [
        ["Prénom", "Nom", "Sexe (M/F)", "Email", "Téléphone", "Spécialité", "Statut", "Adresse", "Niveau", "Dernier diplôme"],
        ["Ibrahima", "FALL", "M", "ibrahima.fall@test.sn", "77 123 45 67", "Algorithmique", "Vacataire", "Thiès", "Master", "Master en Informatique"],
      ],
    }));
    expect(analyse.refus).toEqual([]);
    expect(analyse.lignes.map((l) => [l.payload.prenom, l.payload.nom, l.payload.adresse, l.payload.niveauEtude, l.payload.diplomes])).toEqual([
      ["Ibrahima", "FALL", "Thiès", "Master", ["Master en Informatique"]],
    ]);
  });

  it("un fichier sans tableau est signalé", async () => {
    const { I } = await etablissement();
    expect(I.analyserClasseurEnseignants(classeur({ Feuil1: [["Liste"], ["a", "b"]] })).erreurs[0]).toMatch(/Aucun tableau d'enseignants trouvé/);
  });
});

describe("importation des enseignants : fiches et comptes de connexion", () => {
  it("enregistre les fiches, attribue les matricules sans reprendre ceux du fichier et ouvre les comptes (sans mot de passe connu)", async () => {
    const { I, T, e } = await etablissement();
    const S = await import("@/data/studentStore");
    const annee = new Date().getFullYear();
    const avant = T.getTeachers().length;
    const analyse = I.analyserClasseurEnseignants(liste([
      ligne(valides.ibrahima),
      ligne({ ...valides.fatou, matricule: `ENS-${annee}-100` }),
      ligne({ prenom: "Modou", nom: "GUEYE", tel: "760000001", email: "modou.gueye@test.sn", specialite: "Réseaux" }),
    ]));
    expect(analyse.refus).toEqual([]);
    const bilan = await I.importerEnseignants(analyse.lignes, e.admin.id, "enseignants.xlsx");
    expect(bilan.echecs).toEqual([]);
    expect(bilan.comptesNonOuverts).toEqual([]);
    expect(bilan.crees.map((t) => [t.prenom, t.nom, t.matricule, t.tauxHoraire])).toEqual([
      ["Ibrahima", "FALL", `ENS-${annee}-101`, 0],
      ["Fatou", "SOW", `ENS-${annee}-100`, 0],
      ["Modou", "GUEYE", `ENS-${annee}-102`, 0],
    ]);
    expect(T.getTeachers()).toHaveLength(avant + 3);
    const ids = new Set(bilan.crees.map((t) => t.id));
    const comptes = S.getUserAccounts().filter((u) => u.role === "teacher" && ids.has(u.linkedId ?? ""));
    expect(comptes.map((u) => [u.identifier, u.email, u.linkedId, u.doitChangerMotDePasse])).toEqual(
      bilan.crees.map((t) => [t.matricule, t.email, t.id, true]),
    );
    expect(S.getAuditLogs().some((a) => a.action === "import_enseignants" && a.meta?.includes("3 enseignants — enseignants.xlsx"))).toBe(true);

    // Le même fichier importé une seconde fois : tout est écarté.
    expect(I.analyserClasseurEnseignants(liste([ligne(valides.ibrahima)])).refus[0].motif).toBe(`déjà enregistré sous le matricule ENS-${annee}-101 (même nom, même téléphone)`);
  });

  it("un compte refusé est signalé avec son motif, la fiche est gardée", async () => {
    const { I, e } = await etablissement();
    const S = await import("@/data/studentStore");
    // Dans le navigateur, un e-mail d'étudiant ne peut pas resservir (la base, elle, l'accepte).
    e.inscrire("Awa", "SECK");
    const analyse = I.analyserClasseurEnseignants(liste([ligne({ prenom: "Awa", nom: "SECK", tel: "770001111", email: "awa@test.sn", specialite: "Droit" })]));
    expect(analyse.refus).toEqual([]);
    const bilan = await I.importerEnseignants(analyse.lignes, e.admin.id);
    expect(bilan.crees.map((t) => t.nom)).toEqual(["SECK"]);
    expect(bilan.comptesNonOuverts).toEqual([{ enseignant: "Awa SECK", motif: "Cet email est déjà utilisé par un autre compte." }]);
    expect(S.getUserAccounts().some((u) => u.role === "teacher" && u.linkedId === bilan.crees[0].id)).toBe(false);
  });
});
