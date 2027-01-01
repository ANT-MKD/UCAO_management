import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { ANNEE_TEST, preparerEtablissement } from "../fixtures/etablissement";

/** Lignes de grille payées une seule fois dans la scolarité : facturées aux nouveaux, pas aux
 * anciens. Données fictives uniquement. */

vi.mock("xlsx", async (original) => ({ ...(await original<typeof import("xlsx")>()), writeFile: vi.fn() }));

const PRECEDENTE = "2024-2025";

async function preparer() {
  vi.resetModules();
  const e = await preparerEtablissement();
  const F = await import("@/data/fraisInscription");
  const G = await import("@/data/grilleFraisStore");
  const M = await import("@/data/emissionMasseStore");
  const cle = { filiereId: e.classe.filiereId, niveau: e.classe.niveau, annee: ANNEE_TEST, modeleFraisId: "mf-seed-2" };
  const inscrire = (prenom: string, nom: string, annee: string, statut = "inscrit") => e.S.registerNewEtudiant(
    { prenom, nom, sexe: "M", dateNaissance: "", email: "", filiereId: cle.filiereId, classeId: statut === "preinscrit" ? "" : e.classe.id, niveau: cle.niveau, statut, annee, soldeDu: 0, inscriptionUniquePayee: false },
    e.S.allocateMatricule(e.classe.filiere, annee),
  );
  return { ...e, F, G, M, cle, inscrire };
}

describe("frais payés une seule fois", () => {
  it("la case de la grille prime ; sans elle, seul un intitulé « unique » compte", async () => {
    const { G } = await preparer();
    expect(G.payeeUneSeuleFois({ intitule: "Inscription unique" })).toBe(true);
    expect(G.payeeUneSeuleFois({ intitule: "Avance uniforme" })).toBe(false);
    expect(G.payeeUneSeuleFois({ intitule: "Frais d'inscription" })).toBe(false);
    expect(G.payeeUneSeuleFois({ intitule: "Frais d'inscription", uneSeuleFois: true })).toBe(true);
    expect(G.payeeUneSeuleFois({ intitule: "Inscription unique", uneSeuleFois: false })).toBe(false);
  });

  it("ancien : inscrit une année précédente, pas cette année seulement ni une préinscription sans suite", async () => {
    const { S, inscrire } = await preparer();
    const ancien = inscrire("Ousmane", "DIALLO", PRECEDENTE);
    const nouveau = inscrire("Awa", "SECK", ANNEE_TEST);
    const jamaisVenu = inscrire("Modou", "GUEYE", PRECEDENTE, "preinscrit");
    expect([ancien, nouveau, jamaisVenu].map((e) => S.estAncien(e.id, ANNEE_TEST))).toEqual([true, false, false]);
    expect(S.estAncien(ancien.id, PRECEDENTE)).toBe(false);
  });

  it("émission en masse : la ligne écartée pour un ancien ne lui est pas facturée, échéances comprises", async () => {
    const { S, G, M, F, classe, cle, inscrire } = await preparer();
    G.upsertGrilleFrais({ ...cle, lignes: [
      { id: "l-inscription", intitule: "Frais d'inscription", montant: 50000, modalite: "avant_inscription", uneSeuleFois: true },
      { id: "l-sante", intitule: "Santé", montant: 5000, modalite: "avant_inscription" },
      { id: "l-uniforme", intitule: "Uniforme", montant: 20000, modalite: "echeances", uneSeuleFois: true,
        echeancesPersonnalisees: [{ date: "2025-12-10", montant: 10000 }, { date: "2026-01-10", montant: 10000 }] },
    ] });
    const frais = F.fraisDeLaGrille(cle.filiereId, cle.niveau, ANNEE_TEST, "mf-seed-2");
    const uniques = F.lignesUneSeuleFois(frais).map((l) => l.id);
    expect(uniques).toEqual(["l-inscription", "l-uniforme"]);
    expect(F.fraisSansExclus(frais, new Set(uniques))).toMatchObject({ obligatoires: [{ id: "l-sante" }], echeances: [] });
    const ancien = inscrire("Ousmane", "DIALLO", PRECEDENTE);
    const nouveau = inscrire("Awa", "SECK", ANNEE_TEST);
    M.addEmissionMasse({ ...cle, filiere: classe.filiere, niveauId: "", classeId: classe.id, classe: classe.nom, ligneIds: ["l-inscription", "l-sante", "l-uniforme"],
      dateFacturation: "2025-11-05", commentaire: "", emisPar: "Test", etudiantIds: [ancien.id, nouveau.id],
      lignesExclues: { [ancien.id]: ["l-inscription", "l-uniforme"] } });
    const facture = (id: string) => S.getPaiementsByEtudiant(id).flatMap((q) => q.lignes ?? []).reduce((s, l) => s + l.montant, 0);
    expect(facture(ancien.id)).toBe(5000);
    expect(facture(nouveau.id)).toBe(75000);
  });

  it("la case suit la duplication de la grille, l'export et l'import Excel ; un ancien fichier reste lisible", async () => {
    const { G, cle } = await preparer();
    const { exportGrillesFraisExcel, parseGrilleFraisExcel } = await import("@/lib/grilleFraisImport");
    const modeles = (await import("@/data/financeSettingsStore")).modeleFraisStore.getAll();
    const source = G.upsertGrilleFrais({ ...cle, lignes: [
      { id: "a", intitule: "Frais d'inscription", montant: 50000, modalite: "avant_inscription", uneSeuleFois: true },
      { id: "b", intitule: "Inscription unique", montant: 1000, modalite: "avant_inscription", uneSeuleFois: false },
      { id: "c", intitule: "Santé", montant: 5000, modalite: "avant_inscription" },
    ] });
    const copie = G.dupliquerGrilleFrais(source, { ...cle, modeleFraisId: modeles.find((m) => m.id !== "mf-seed-2")!.id });
    expect(copie.lignes.map(G.payeeUneSeuleFois)).toEqual([true, false, false]);

    exportGrillesFraisExcel([source], modeles);
    const classeur = vi.mocked((await import("xlsx")).writeFile).mock.calls.at(-1)![0];
    const relire = (wb: XLSX.WorkBook) => parseGrilleFraisExcel(new File([XLSX.write(wb, { type: "array", bookType: "xlsx" })], "grille.xlsx"), modeles);
    const [relue] = await relire(classeur);
    expect(relue.lignes.map((l) => [l.intitule, l.montant, G.payeeUneSeuleFois(l)])).toEqual([["Frais d'inscription", 50000, true], ["Inscription unique", 1000, false], ["Santé", 5000, false]]);

    const lignes = XLSX.utils.sheet_to_json<string[]>(classeur.Sheets[classeur.SheetNames[0]], { header: 1 }).map((l) => l.slice(0, 10));
    const ancien = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(ancien, XLSX.utils.aoa_to_sheet(lignes), "Grille");
    const [sansColonne] = await relire(ancien);
    expect(sansColonne.lignes.map(G.payeeUneSeuleFois)).toEqual([false, true, false]);
  });
});
