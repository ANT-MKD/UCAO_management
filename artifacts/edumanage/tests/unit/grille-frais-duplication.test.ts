import { describe, expect, it } from "vitest";
import { ANNEE_TEST, preparerEtablissement } from "../fixtures/etablissement";

/** Duplication d'une grille tarifaire vers une autre combinaison filière/niveau/année/modèle. */
async function preparer() {
  const e = await preparerEtablissement();
  const G = await import("@/data/grilleFraisStore");
  const M = await import("@/data/mockData");
  const [source, autre] = M.FILIERES;
  const grille = G.upsertGrilleFrais({
    filiereId: source.id,
    niveau: "L1",
    annee: ANNEE_TEST,
    modeleFraisId: "mf-seed-2",
    lignes: [
      { id: "l-inscription", intitule: "Inscription", montant: 50000, modalite: "avant_inscription" },
      { id: "l-scolarite", intitule: "Scolarité", montant: 600000, modalite: "echeances", nbEcheances: 3, dateDebut: "2025-11-10", dateLimite: "2026-05-10" },
      { id: "l-perso", intitule: "Stage", montant: 90000, modalite: "echeances", echeancesPersonnalisees: [{ date: "2026-01-15", montant: 90000 }] },
    ],
  });
  return { ...e, G, M, source, autre, grille };
}

describe("duplication d'une grille tarifaire", () => {
  it("garde le niveau quand la nouvelle filière l'a, sinon prend son premier niveau", async () => {
    const G = await import("@/data/grilleFraisStore");
    const niveaux = [
      { filiereId: "f-a", alias: "L1" },
      { filiereId: "f-a", alias: "L2" },
      { filiereId: "f-a", alias: "L3" },
      { filiereId: "f-b", alias: "L1" },
      { filiereId: "f-b", alias: "L2" },
      { filiereId: "f-c", alias: "M1" },
    ];
    expect(G.niveauPourFiliere(niveaux, "f-b", "L2")).toBe("L2");
    expect(G.niveauPourFiliere(niveaux, "f-b", "L3")).toBe("L1");
    expect(G.niveauPourFiliere(niveaux, "f-c", "L1")).toBe("M1");
    expect(G.niveauPourFiliere(niveaux, "f-b", "")).toBe("L1");
    expect(G.niveauPourFiliere(niveaux, "f-inconnue", "L1")).toBe("");
  });

  it("copie les lignes vers une autre filière sans toucher la source", async () => {
    const { G, grille, autre } = await preparer();
    const copie = G.dupliquerGrilleFrais(grille, { filiereId: autre.id, niveau: "L1", annee: ANNEE_TEST, modeleFraisId: "mf-seed-2" });
    expect(copie.id).toBe(G.makeGrilleFraisId(autre.id, "L1", ANNEE_TEST, "mf-seed-2"));
    expect(G.getGrillesFrais()).toHaveLength(2);
    expect(copie.lignes.map((l) => [l.intitule, l.montant, l.modalite])).toEqual(grille.lignes.map((l) => [l.intitule, l.montant, l.modalite]));
    // Même année : les dates ne bougent pas ; chaque ligne reçoit un identifiant neuf.
    expect(copie.lignes.map((l) => l.dateDebut)).toEqual(grille.lignes.map((l) => l.dateDebut));
    const idsSource = new Set(grille.lignes.map((l) => l.id));
    expect(copie.lignes.every((l) => !idsSource.has(l.id))).toBe(true);
    expect(new Set(copie.lignes.map((l) => l.id)).size).toBe(copie.lignes.length);
    // La source est intacte.
    const source = G.getGrilleFrais(grille.filiereId, "L1", ANNEE_TEST, "mf-seed-2")!;
    expect(source.lignes.map((l) => l.id)).toEqual(["l-inscription", "l-scolarite", "l-perso"]);
  });

  it("décale les dates complètes vers la nouvelle année scolaire", async () => {
    const { G, S, grille } = await preparer();
    S.addAnneeAcademique("2026-2027", { dateDebut: "2026-11-02", dateFin: "2027-07-30" });
    const copie = G.dupliquerGrilleFrais(grille, { filiereId: grille.filiereId, niveau: "L1", annee: "2026-2027", modeleFraisId: "mf-seed-2" });
    const scolarite = copie.lignes.find((l) => l.intitule === "Scolarité")!;
    expect([scolarite.dateDebut, scolarite.dateLimite]).toEqual(["2026-11-10", "2027-05-10"]);
    expect(copie.lignes.find((l) => l.intitule === "Stage")!.echeancesPersonnalisees).toEqual([{ date: "2027-01-15", montant: 90000 }]);
  });

  it("remplace une grille déjà présente sur la combinaison cible", async () => {
    const { G, grille, autre } = await preparer();
    G.upsertGrilleFrais({ filiereId: autre.id, niveau: "L1", annee: ANNEE_TEST, modeleFraisId: "mf-seed-3", lignes: [{ id: "x", intitule: "Ancienne", montant: 1, modalite: "avant_inscription" }] });
    G.dupliquerGrilleFrais(grille, { filiereId: autre.id, niveau: "L1", annee: ANNEE_TEST, modeleFraisId: "mf-seed-3" });
    const cible = G.getGrilleFrais(autre.id, "L1", ANNEE_TEST, "mf-seed-3")!;
    expect(cible.lignes.map((l) => l.intitule)).toEqual(["Inscription", "Scolarité", "Stage"]);
    expect(G.getGrillesFrais()).toHaveLength(2);
  });

  it("refuse une cible identique, incomplète ou dans une année clôturée", async () => {
    const { G, S, grille, autre } = await preparer();
    expect(() => G.dupliquerGrilleFrais(grille, { filiereId: grille.filiereId, niveau: "L1", annee: ANNEE_TEST, modeleFraisId: "mf-seed-2" })).toThrow(/différente/);
    expect(() => G.dupliquerGrilleFrais(grille, { filiereId: autre.id, niveau: "", annee: ANNEE_TEST, modeleFraisId: "mf-seed-2" })).toThrow(/niveau/);
    S.addAnneeAcademique("2024-2025", { dateDebut: "2024-11-04", dateFin: "2025-07-31" });
    S.cloturerAnnee(S.getAnneesAcademiques().find((a) => a.libelle === "2024-2025")!.id);
    expect(() => G.dupliquerGrilleFrais(grille, { filiereId: grille.filiereId, niveau: "L1", annee: "2024-2025", modeleFraisId: "mf-seed-2" })).toThrow(/clôturée/);
    expect(G.getGrillesFrais()).toHaveLength(1);
  });
});
