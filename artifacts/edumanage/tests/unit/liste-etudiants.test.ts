import { afterEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { ANNEE_TEST, preparerEtablissement } from "../fixtures/etablissement";

/** Listes d'étudiants au modèle « Etudiants inscrits » (liste IG1) : modèle, importation (classe lue
 * dans l'en-tête, colonnes reconnues par leur titre exact, matricule repris ou attribué, motifs de
 * refus), exportation par classe, et modification d'une fiche par l'administration.
 * Données fictives uniquement. */

async function etablissement() {
  vi.resetModules();
  const e = await preparerEtablissement();
  const I = await import("@/lib/studentImportExport");
  const L = await import("@/lib/listeEtudiantsExcel");
  const lpig1 = e.St.getClasses().find((c) => c.filiere === "LPIG" && c.niveau === "L1" && c.annee === ANNEE_TEST)!;
  return { e, I, L, lpig1 };
}

function classeur(feuilles: Record<string, unknown[][]>): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [nom, lignes] of Object.entries(feuilles)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lignes), nom);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}

/** Même disposition que la liste IG1 de la scolarité (titres en ligne 7, « Code », « Nationnalité »,
 * e-mail sur deux colonnes, total et date d'impression sous le tableau). */
function listeIG1(entete: { programme: string; niveau: string; classe: string; annee?: string }, etudiants: unknown[][]): Uint8Array {
  return classeur({
    OR_Etudiants_Inscrits: [
      ["", "", "", "", "", "", "", "Ref: OR_Etudiants_Inscrits"],
      ["Etudiants inscrits"],
      [`Année scolaire : ${entete.annee ?? ANNEE_TEST}`],
      ["Institut : UCAO UUZ ISAET"],
      [`Programme : ${entete.programme}`],
      [`Niveau : ${entete.niveau}`, "", "", "", "", `Classe : ${entete.classe}`],
      ["Code", " Prénom", "Nom", "N° Tél", "Email", "", "Date naissance", "Lieu naissance", "Pays naissance", "Nationnalité"],
      ...etudiants,
      ["", "", "", "", "", "", "", "", "Total", etudiants.length],
      ["20/12/2026 10:00", "", "", "", "", "", "", "", "Page 1 sur", 1],
    ],
  });
}

describe("importation d'une liste au format de la scolarité", () => {
  it("lit la classe dans l'en-tête, garde le nom de famille dans Nom, reprend ou attribue le matricule", async () => {
    const { e, I, lpig1 } = await etablissement();
    const fichier = listeIG1({ programme: "INFORMATIQUE DE GESTION", niveau: "Licence 1", classe: "IG1/25-26" }, [
      [1160546, "Awa", "SECK", "+221 77 000 00 01", "awa.seck@test.sn", "", "15/04/2005", "Thiès", "Sénégal", "Sénégalaise"],
      ["", "Ousmane", "DIALLO", "770000002", "ousmane.diallo@test.sn", "", 38000, "Dakar", "Sénégal", "Sénégalaise"],
      ["", "Fatou", "SOW", "", "fatou.sow@", "", "", "", "", ""],
      ["", "Mamadou", "", "", "", "", "", "", "", ""],
      ["1160546", "Ibrahima", "FALL", "", "", "", "02/03/2004", "", "", ""],
      ["", "Aminata", "NDIAYE", "", "", "", "31/02/2004", "", "", ""],
    ]);

    const analyse = I.analyserClasseur(fichier);

    expect(analyse.erreurs).toEqual([]);
    expect(analyse.lots).toEqual([{ feuille: "OR_Etudiants_Inscrits", classe: lpig1.nom, annee: ANNEE_TEST, nombre: 2 }]);
    expect(analyse.lignes.map((l) => [l.ligne, l.payload.prenom, l.payload.nom, l.matricule, l.payload.dateNaissance, l.payload.classeId])).toEqual([
      [8, "Awa", "SECK", "1160546", "2005-04-15", lpig1.id],
      [9, "Ousmane", "DIALLO", undefined, "2004-01-14", lpig1.id],
    ]);
    expect(analyse.refus.map((r) => [r.ligne, r.etudiant, r.motif])).toEqual([
      [10, "Fatou SOW", "e-mail « fatou.sow@ » invalide"],
      [11, "Mamadou", "nom manquant"],
      [12, "Ibrahima FALL", "matricule 1160546 en double dans le fichier (feuille « OR_Etudiants_Inscrits », ligne 8)"],
      [13, "Aminata NDIAYE", "date de naissance impossible (« 31/02/2004 »)"],
    ]);
    // Sexe absent de la liste : non renseigné, jamais « M » d'office.
    expect(analyse.lignes.every((l) => l.payload.sexe === "")).toBe(true);

    const bilan = await I.importerEtudiants(analyse.lignes, e.admin.id, "liste-ig1.xlsx");

    expect(bilan.echecs).toEqual([]);
    const [awa, ousmane] = bilan.crees;
    expect(awa).toMatchObject({ prenom: "Awa", nom: "SECK", matricule: "1160546", classeId: lpig1.id, classe: lpig1.nom, statut: "inscrit", anneePremiereInscription: 2025, sexe: "" });
    expect(ousmane.matricule).toMatch(/^2025-LPIG-\d{4}$/);
    expect(ousmane).toMatchObject({ nom: "DIALLO", classeId: lpig1.id, telephone: "770000002" });
    expect(e.S.getInscriptions().find((i) => i.etudiantId === awa.id)).toMatchObject({ classeId: lpig1.id, statut: "inscrit", annee: ANNEE_TEST });
    expect(e.S.getUserAccounts().find((u) => u.linkedId === awa.id)).toMatchObject({ identifier: "1160546", displayName: "Awa SECK", role: "student" });
    expect(e.S.getAuditLogs().find((l) => l.action === "import_etudiants")?.meta).toBe(`2 étudiants — ${lpig1.nom} — liste-ig1.xlsx`);

    // Le même fichier, importé une seconde fois : personne n'est inscrit deux fois.
    const encore = I.analyserClasseur(fichier);
    expect(encore.lignes).toEqual([]);
    expect(encore.refus.slice(0, 2).map((r) => r.motif)).toEqual([
      "matricule 1160546 déjà attribué à Awa SECK",
      `déjà inscrit sous le matricule ${ousmane.matricule} (même nom, même date de naissance)`,
    ]);
  });

  it("classe introuvable : la feuille est refusée avec les classes de l'année", async () => {
    const { I, lpig1 } = await etablissement();
    const analyse = I.analyserClasseur(listeIG1({ programme: "GESTION", niveau: "Licence 1", classe: "IG9/25-26" }, [
      ["", "Awa", "SECK", "", "", "", "", "", "", ""],
    ]));
    expect(analyse.lignes).toEqual([]);
    expect(analyse.erreurs).toHaveLength(1);
    expect(analyse.erreurs[0]).toContain("Classe « IG9/25-26 » introuvable en 2025-2026");
    expect(analyse.erreurs[0]).toContain(lpig1.nom);
    expect(analyse.erreurs[0]).toContain("1 ligne non importée");

    const annee = I.analyserClasseur(listeIG1({ programme: "INFORMATIQUE DE GESTION", niveau: "Licence 1", classe: "x", annee: "2025" }, []));
    expect(annee.erreurs[0]).toContain("Année scolaire illisible (« 2025 »)");
  });

  it("classe reconnue par son nom (sans tenir compte des espaces ni de la casse)", async () => {
    const { I, lpig1 } = await etablissement();
    const analyse = I.analyserClasseur(listeIG1({ programme: "", niveau: "", classe: ` ${lpig1.nom.toLowerCase()} ` }, [
      ["", "Awa", "SECK", "", "", "", "", "", "", ""],
    ]));
    expect(analyse.lots[0]).toMatchObject({ classe: lpig1.nom, nombre: 1 });
  });

  it("ancien modèle (titres en ligne 1) : « Nom » n'est plus lu dans « Prénom », la classe se déduit de la ligne", async () => {
    const { I, lpig1 } = await etablissement();
    const analyse = I.analyserClasseur(classeur({
      Étudiants: [
        ["Prénom", "Nom", "Sexe (M/F)", "Date de naissance (AAAA-MM-JJ)", "Lieu de naissance", "Pays", "Nationalité", "CNI", "Email", "Téléphone", "Adresse", "Filière (code)", "Niveau", "Année"],
        ["Moussa", "SY", "", "2003-04-15", "Dakar", "Sénégal", "Sénégalaise", "1234567890123", "moussa.sy@test.sn", "77 123 45 67", "Thiès", "LPIG", "L1", ANNEE_TEST],
        ["Khady", "BA", "F", "2004-05-20", "", "", "", "", "", "", "", "LPIG", "L1", "2030-2031"],
      ],
    }));
    expect(analyse.erreurs).toEqual([]);
    expect(analyse.lignes).toHaveLength(2);
    expect(analyse.lignes[0].payload).toMatchObject({
      prenom: "Moussa", nom: "SY", sexe: "", lieuNaissance: "Dakar", pays: "Sénégal", cni: "1234567890123", adresse: "Thiès", classeId: lpig1.id, statut: "inscrit",
    });
    // Pas de classe LPIG L1 en 2030-2031 : en attente d'affectation, dans sa filière.
    expect(analyse.lignes[1].payload).toMatchObject({ nom: "BA", sexe: "F", classeId: "", niveau: "L1", annee: "2030-2031", statut: "preinscrit", filiereId: lpig1.filiereId });
  });

  it("refus sans tableau d'étudiants", async () => {
    const { I } = await etablissement();
    const analyse = I.analyserClasseur(classeur({ Feuil1: [["Liste"], ["Awa SECK"]] }));
    expect(analyse.erreurs[0]).toContain("Aucun tableau d'étudiants trouvé");
  });
});

describe("modèle et exportation", () => {
  it("le modèle porte l'en-tête de la classe ; rempli, il s'importe dans cette classe", async () => {
    const { e, I, L, lpig1 } = await etablissement();
    const contenu = await L.classeurModele(L.enteteDeClasse(lpig1, "UCAO Thiès"), [lpig1.nom]);
    const lu = XLSX.read(contenu, { type: "array" });
    expect(lu.SheetNames).toEqual([lpig1.nom.replace("/", "-"), "Mode d'emploi"]);
    const ws = lu.Sheets[lu.SheetNames[0]];
    expect([ws.A2.v, ws.A3.v, ws.A4.v, ws.A5.v, ws.A6.v, ws.G6.v]).toEqual([
      "Etudiants inscrits", `Année scolaire : ${ANNEE_TEST}`, "Institut : UCAO Thiès", "Programme : Licence Informatique de Gestion", "Niveau : Licence 1", `Classe : ${lpig1.nom}`,
    ]);
    expect(XLSX.utils.sheet_to_json<string[]>(ws, { header: 1 })[6]).toEqual(L.COLONNES_LISTE.map((c) => c.titre));

    // Rempli comme le ferait la scolarité, puis importé.
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(contenu);
    const feuille = wb.worksheets[0];
    feuille.getRow(8).values = ["", "Fatou", "SOW", "F", "+221 76 000 00 03", "fatou.sow@test.sn", "01/09/2006", "Mbour", "Sénégal", "Sénégalaise", "", "Mbour"];
    feuille.getRow(9).values = ["UCAO-77", "Ibrahima", "FALL", "M", "", "", "", "", "", "", "", ""];
    const rempli = await wb.xlsx.writeBuffer();
    const analyse = I.analyserClasseur(new Uint8Array(rempli as ArrayBuffer));
    expect(analyse.erreurs).toEqual([]);
    expect(analyse.refus).toEqual([]);
    expect(analyse.lignes.map((l) => [l.payload.prenom, l.payload.nom, l.payload.sexe, l.matricule, l.payload.classeId, l.payload.dateNaissance])).toEqual([
      ["Fatou", "SOW", "F", undefined, lpig1.id, "2006-09-01"],
      ["Ibrahima", "FALL", "M", "UCAO-77", lpig1.id, ""],
    ]);
    const bilan = await I.importerEtudiants(analyse.lignes, e.admin.id);
    expect(bilan.crees.map((x) => x.matricule)).toEqual([expect.stringMatching(/^2025-LPIG-/), "UCAO-77"]);
  });

  it("export : une feuille par classe, mêmes colonnes, total ; relu, il ne réinscrit personne", async () => {
    const { e, I, L, lpig1 } = await etablissement();
    const awa = e.inscrire("Awa", "SECK");
    const mamadou = e.inscrire("Mamadou", "KANE");
    const ousmane = e.S.registerNewEtudiant(
      { prenom: "Ousmane", nom: "DIALLO", sexe: "M", dateNaissance: "2005-02-01", email: "ousmane@test.sn", filiereId: lpig1.filiereId, classeId: lpig1.id, niveau: "L1", statut: "inscrit", annee: ANNEE_TEST, soldeDu: 0, inscriptionUniquePayee: false },
      e.S.allocateMatricule("LPIG", ANNEE_TEST),
    );
    const feuilles = I.feuillesParClasse([mamadou, ousmane, awa], "UCAO Thiès");
    expect(feuilles.map((f) => [f.nom, f.entete.classe, f.etudiants.length])).toEqual(
      [[e.classe.nom, e.classe.nom, 2], [lpig1.nom, lpig1.nom, 1]].sort((a, b) => String(a[0]).localeCompare(String(b[0]), "fr")),
    );

    const contenu = await L.classeurListes(feuilles, new Date(2026, 11, 20, 9, 5));
    const lu = XLSX.read(contenu, { type: "array" });
    const ws = lu.Sheets[e.classe.nom.replace("/", "-")];
    const lignes = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, defval: "" });
    expect(lignes[6]).toEqual(L.COLONNES_LISTE.map((c) => c.titre));
    // Trié par nom : KANE avant SECK ; date au format jj/mm/aaaa.
    expect(lignes[7].slice(0, 7)).toEqual([mamadou.matricule, "Mamadou", "KANE", "F", "", "mamadou@test.sn", "01/01/2003"]);
    expect(lignes[8].slice(0, 3)).toEqual([awa.matricule, "Awa", "SECK"]);
    expect(lignes[9][9]).toBe("Total : 2 étudiants");
    expect(lignes[10][0]).toBe("Édité le 20/12/2026 à 09:05");

    const relu = I.analyserClasseur(new Uint8Array(contenu));
    expect(relu.erreurs).toEqual([]);
    expect(relu.lignes).toEqual([]);
    expect(relu.refus).toHaveLength(3);
  });
});

describe("modification d'une fiche par l'administration", () => {
  const fiche = (x: import("@/data/studentStore").EtudiantRecord) => ({
    prenom: x.prenom, nom: x.nom, sexe: x.sexe, dateNaissance: x.dateNaissance, lieuNaissance: x.lieuNaissance ?? "", pays: x.pays ?? "",
    nationalite: x.nationalite ?? "", cni: x.cni ?? "", email: x.email, telephone: x.telephone, adresse: x.adresse ?? "",
    nomTuteur: x.nomTuteur ?? "", telTuteur: x.telTuteur ?? "", classeId: x.classeId,
  });

  it("complète une fiche importée : identité, naissance, contacts, tuteur, classe ; le compte suit, pas le matricule", async () => {
    const { e, lpig1 } = await etablissement();
    const { enregistrerFicheEtudiant } = await import("@/data/modificationEtudiant");
    const awa = e.inscrire("Awa", "SECK");
    const autre = e.St.getClasses().find((c) => c.annee === ANNEE_TEST && c.id !== e.classe.id && c.filiereId !== e.classe.filiereId)!;

    const { modifies, compteNonMisAJour } = await enregistrerFicheEtudiant(awa.id, {
      ...fiche(awa), prenom: "  Awa  Marie ", nom: "SECK", sexe: "F", lieuNaissance: "Thiès", cni: "1 234 567", email: "awa.marie@test.sn",
      telephone: "77 000 00 01", nomTuteur: "Moussa SECK", telTuteur: "+221 77 000 00 09", classeId: autre.id,
    }, e.admin.id);

    expect(compteNonMisAJour).toBe(false);
    expect(modifies).toEqual(["prenom", "lieuNaissance", "cni", "email", "telephone", "nomTuteur", "telTuteur", "classeId"]);
    const apres = e.S.getEtudiants().find((x) => x.id === awa.id)!;
    expect(apres).toMatchObject({
      prenom: "Awa Marie", matricule: awa.matricule, lieuNaissance: "Thiès", cni: "1 234 567", email: "awa.marie@test.sn",
      classeId: autre.id, classe: autre.nom, filiereId: autre.filiereId, filiere: autre.filiere, niveau: autre.niveau,
    });
    expect(e.S.getInscriptions().find((i) => i.etudiantId === awa.id && i.annee === ANNEE_TEST)).toMatchObject({ classeId: autre.id, filiereId: autre.filiereId });
    expect(e.S.getUserAccounts().find((u) => u.linkedId === awa.id)).toMatchObject({ displayName: "Awa Marie SECK", identifier: awa.matricule, email: "awa.marie@test.sn" });
    expect(e.S.getAuditLogs().find((l) => l.action === "modifier_fiche_etudiant")?.meta).toContain(`Awa Marie SECK (${awa.matricule})`);

    // Rien de changé : rien d'écrit.
    const journal = e.S.getAuditLogs().length;
    expect((await enregistrerFicheEtudiant(awa.id, fiche(apres), e.admin.id)).modifies).toEqual([]);
    expect(e.S.getAuditLogs()).toHaveLength(journal);
  });

  it("refus : champs invalides, classe d'une autre année, classe changée après des notes", async () => {
    const { e, lpig1 } = await etablissement();
    const awa = e.inscrire("Awa", "SECK");
    const base = fiche(awa);
    const modifier = (p: Partial<typeof base>) => e.S.modifierFicheEtudiant(awa.id, { ...base, ...p }, e.admin.id);
    expect(() => modifier({ nom: "  " })).toThrow("prénom et le nom");
    expect(() => modifier({ email: "awa@" })).toThrow("e-mail invalide");
    expect(() => modifier({ telephone: "12" })).toThrow("téléphone invalide");
    expect(() => modifier({ dateNaissance: "2004-02-30" })).toThrow("Date de naissance invalide");
    expect(() => modifier({ sexe: "X" as "M" })).toThrow("Sexe");

    const anneeSuivante = { ...lpig1, id: "cl-suivante", annee: "2026-2027" };
    e.St.getClasses().push(anneeSuivante);
    expect(() => modifier({ classeId: anneeSuivante.id })).toThrow(`classe de l'année ${ANNEE_TEST}`);

    const [ec] = e.ecsDe(e.uesDu("S5")[0].id);
    e.noter(awa.id, ec.id, "examen", 12, 100);
    expect(() => modifier({ classeId: lpig1.id })).toThrow("a déjà des notes ou des présences");
    expect(e.S.getEtudiants().find((x) => x.id === awa.id)).toMatchObject({ classeId: e.classe.id, nom: "SECK" });
  });
});

describe("avec la base : le compte de connexion suit le nouveau nom", () => {
  afterEach(() => {
    for (const m of ["@/lib/supabase", "@/lib/miroirServeur", "@/data/comptesServeurStore", "@/data/studentStore"]) vi.doUnmock(m);
  });
  async function avecBase(modifies: string[], echec = false) {
    vi.resetModules();
    const modifierCompteServeur = vi.fn(async () => {
      if (echec) throw new Error("Vous n'avez pas accès à la gestion des comptes.");
    });
    const compte = { id: "cpt-awa", role: "student", linkedId: "et-awa", email: "ancien@test.sn", telephone: "770000000", fonction: undefined, roleId: undefined };
    vi.doMock("@/lib/supabase", () => ({ modeSupabase: true }));
    vi.doMock("@/lib/miroirServeur", () => ({ attendreEnvois: vi.fn(async () => {}) }));
    vi.doMock("@/data/comptesServeurStore", () => ({
      comptesServeur: { rafraichir: vi.fn(async () => {}), lire: () => [{ ...compte, id: "cpt-autre", linkedId: "et-autre" }, compte] },
      modifierCompteServeur,
    }));
    vi.doMock("@/data/studentStore", () => ({ modifierFicheEtudiant: vi.fn(() => modifies) }));
    const M = await import("@/data/modificationEtudiant");
    return { M, modifierCompteServeur };
  }
  const payload = {
    prenom: " Awa ", nom: "SECK", sexe: "F" as const, dateNaissance: "", lieuNaissance: "", pays: "", nationalite: "", cni: "",
    email: "", telephone: "", adresse: "", nomTuteur: "", telTuteur: "", classeId: "",
  };

  it("nom changé : le compte de l'étudiant (et lui seul) est mis à jour, contacts gardés s'ils sont vides", async () => {
    const { M, modifierCompteServeur } = await avecBase(["prenom"]);
    expect(await M.enregistrerFicheEtudiant("et-awa", payload, "adm")).toEqual({ modifies: ["prenom"], compteNonMisAJour: false });
    expect(modifierCompteServeur.mock.calls).toEqual([["cpt-awa", { displayName: "Awa SECK", email: "ancien@test.sn", telephone: "770000000", fonction: undefined, roleId: undefined }]]);
  });

  it("seule la naissance change : le compte n'est pas touché ; refus du serveur : signalé, fiche gardée", async () => {
    const sansCompte = await avecBase(["lieuNaissance"]);
    await sansCompte.M.enregistrerFicheEtudiant("et-awa", payload, "adm");
    expect(sansCompte.modifierCompteServeur).not.toHaveBeenCalled();

    const refus = await avecBase(["nom"], true);
    expect(await refus.M.enregistrerFicheEtudiant("et-awa", payload, "adm")).toEqual({ modifies: ["nom"], compteNonMisAJour: true });
  });
});

describe("import des professeurs : même correction des titres", () => {
  it("« Nom » n'est plus lu dans la colonne « Prénom »", async () => {
    vi.resetModules();
    await preparerEtablissement();
    const { parseTeacherExcel } = await import("@/lib/teacherImportExport");
    const contenu = classeur({
      Enseignants: [
        ["Prénom", "Nom", "Sexe (M/F)", "Email", "Téléphone", "Spécialité", "Statut", "Adresse", "Niveau", "Dernier diplôme"],
        ["Ibrahima", "FALL", "M", "ibrahima.fall@test.sn", "77 123 45 67", "Algorithmique", "Vacataire", "Thiès", "Master", "Master en Informatique"],
      ],
    });
    const lignes = await parseTeacherExcel(new File([contenu], "enseignants.xlsx"));
    expect(lignes.map((l) => [l.payload.prenom, l.payload.nom])).toEqual([["Ibrahima", "FALL"]]);
  });
});
