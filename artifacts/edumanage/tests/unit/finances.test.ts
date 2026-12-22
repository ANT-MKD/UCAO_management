import { describe, expect, it } from "vitest";
import { preparerEtablissement } from "../fixtures/etablissement";

describe("facturation et encaissement", () => {
  it("un règlement partiel laisse le bon reste à payer", async () => {
    const e = await preparerEtablissement();
    const awa = e.inscrire("Awa", "SECK");
    const q = e.S.emettreQuittanceBrute({ etudiantId: awa.id, date: "2025-11-05", dateLimite: "2025-12-10", lignes: [{ label: "Scolarité — échéance 1", montant: 150000 }], reference: "FAC-1" });
    e.S.payerQuittance({ id: q.id, montant: 50000, moyen: "Espèces", reference: "CAISSE-1", date: "2025-11-20" });
    const apres = e.S.getPaiements().find((p) => p.id === q.id)!;
    const total = apres.lignes!.reduce((s, l) => s + l.montant, 0);
    expect(apres.montant).toBe(50000);
    expect(total - apres.montant).toBe(100000);
  });

  it("un paiement Wave déclaré n'efface la dette qu'après vérification par la caisse", async () => {
    const e = await preparerEtablissement();
    const Pd = await import("@/data/paiementDeclareStore");
    const awa = e.inscrire("Awa", "SECK");
    const q = e.S.emettreQuittanceBrute({ etudiantId: awa.id, date: "2025-11-05", dateLimite: "2025-12-10", lignes: [{ label: "Scolarité", montant: 100000 }], reference: "FAC-2" });
    // Impossible de déclarer plus que le reste à payer.
    expect(() => Pd.declarerPaiement({ quittanceId: q.id, etudiantId: awa.id, montant: 120000, moyen: "Wave", telephone: "771234567", referenceTransaction: "W1" })).toThrow();
    const d = Pd.declarerPaiement({ quittanceId: q.id, etudiantId: awa.id, montant: 100000, moyen: "Wave", telephone: "771234567", referenceTransaction: "W2" });
    expect(e.S.getPaiements().find((p) => p.id === q.id)!.montant).toBe(0);
    // La même somme ne peut pas être déclarée deux fois pendant la vérification.
    expect(() => Pd.declarerPaiement({ quittanceId: q.id, etudiantId: awa.id, montant: 1000, moyen: "Wave", telephone: "771234567", referenceTransaction: "W3" })).toThrow();
    Pd.confirmerPaiementDeclare(d.id, { id: e.admin.id, name: "Caisse" });
    expect(e.S.getPaiements().find((p) => p.id === q.id)!.montant).toBe(100000);
    const Enc = await import("@/data/encaissementStore");
    expect(Enc.getEncaissements().some((x) => x.quittanceId === q.id && x.montant === 100000)).toBe(true);
  });

  it("échéances égales, le même jour du mois à partir de la date de début", async () => {
    await preparerEtablissement();
    const G = await import("@/data/grilleFraisStore");
    const dates = (nbEcheances: number, dateDebut?: string, dateLimite?: string) => G.calculerEcheances(
      { id: "l1", intitule: "Scolarité", montant: 360000, modalite: "echeances", nbEcheances, dateDebut, dateLimite }, "2026-2027").map((x) => x.date);
    const ech = G.calculerEcheances({ id: "l1", intitule: "Scolarité", montant: 600000, modalite: "echeances", nbEcheances: 3, dateDebut: "2025-11-10", dateLimite: "2026-05-10" }, "2025-2026");
    expect(ech.map((x) => [x.date, x.montant])).toEqual([["2025-11-10", 200000], ["2026-02-10", 200000], ["2026-05-10", 200000]]);

    // Chaque mois ; la date de fin n'est jamais dépassée, même si elle laisse un mois de trop.
    const mensuel = ["2026-11-10", "2026-12-10", "2027-01-10", "2027-02-10", "2027-03-10", "2027-04-10", "2027-05-10", "2027-06-10"];
    expect(dates(8, "2026-11-10", "2027-06-10")).toEqual(mensuel);
    expect(dates(8, "2026-11-10", "2027-07-10")).toEqual(mensuel);
    expect(dates(8, "2026-11-10")).toEqual(mensuel);
    expect(dates(5, "2027-02-10", "2027-06-10")).toEqual(["2027-02-10", "2027-03-10", "2027-04-10", "2027-05-10", "2027-06-10"]);
    // Le 31 : dernier jour des mois courts, puis de nouveau le 31.
    expect(dates(4, "2026-12-31", "2027-03-31")).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]);
    // Sans date de début : chaque mois en remontant depuis la fin.
    expect(dates(3, undefined, "2027-03-31")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
    // Trop d'échéances pour la période : intervalles égaux, entre les deux dates.
    expect(dates(3, "2026-11-10", "2026-12-08")).toEqual(["2026-11-10", "2026-11-24", "2026-12-08"]);
    expect(dates(1, "2026-11-10", "2027-07-10")).toEqual(["2027-07-10"]);
  });

  it("rattache une ancienne date JJ/MM à la bonne année selon la rentrée (novembre)", async () => {
    await preparerEtablissement();
    const G = await import("@/data/grilleFraisStore");
    expect(G.resoudreDateGrille("2025-2026", "15/12")).toBe("2025-12-15");
    expect(G.resoudreDateGrille("2025-2026", "10/06")).toBe("2026-06-10");
  });
});
