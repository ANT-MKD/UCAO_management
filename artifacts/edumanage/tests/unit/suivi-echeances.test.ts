import { describe, expect, it, vi } from "vitest";
import { ANNEE_TEST, preparerEtablissement } from "../fixtures/etablissement";

/** Suivi des échéances de l'année (Nouvelle quittance) : date complète de chaque échéance, état lu
 * sur les quittances, et refus de facturer deux fois. Données fictives uniquement. */

const GRILLE = [
  { id: "l-inscription", intitule: "Inscription", montant: 50000, modalite: "avant_inscription" as const },
  { id: "l-scolarite", intitule: "Scolarité", montant: 600000, modalite: "echeances" as const,
    echeancesPersonnalisees: [{ date: "2025-11-10", montant: 200000 }, { date: "2026-02-10", montant: 200000 }, { date: "2026-05-10", montant: 200000 }] },
];

async function preparer(lignes: Parameters<typeof import("@/data/grilleFraisStore")["upsertGrilleFrais"]>[0]["lignes"] = GRILLE) {
  vi.resetModules();
  const e = await preparerEtablissement();
  const F = await import("@/data/fraisInscription");
  const G = await import("@/data/grilleFraisStore");
  const E = await import("@/data/encaissementStore");
  const cle = { filiereId: e.classe.filiereId, niveau: e.classe.niveau, annee: ANNEE_TEST, modeleFraisId: "mf-seed-2" };
  G.upsertGrilleFrais({ ...cle, lignes });
  const awa = e.S.registerNewEtudiant(
    { prenom: "Awa", nom: "SECK", sexe: "F", dateNaissance: "", email: "", filiereId: e.classe.filiereId, classeId: e.classe.id, niveau: e.classe.niveau,
      statut: "inscrit", annee: ANNEE_TEST, soldeDu: 0, inscriptionUniquePayee: false },
    e.S.allocateMatricule(e.classe.filiere, ANNEE_TEST),
  );
  const frais = () => F.fraisDeLaGrille(cle.filiereId, cle.niveau, ANNEE_TEST, "mf-seed-2")!;
  const suivi = (jour = "2026-01-15") => F.suiviFraisDeLAnnee(awa.id, ANNEE_TEST, frais(), jour);
  const etats = (jour?: string) => suivi(jour).map((s) => [s.id, s.etat, s.reste]);
  return { e, F, G, E, awa, frais, suivi, etats, cle };
}

describe("suivi des échéances de l'année", () => {
  it("rien de facturé : chaque échéance porte sa date complète, et la facture la reprend", async () => {
    const { F, suivi } = await preparer();
    expect(suivi().map((s) => [s.libelle, s.libelleFacture, s.etat])).toEqual([
      ["Inscription", "Inscription", "non_facturee"],
      ["Scolarité — Échéance 1/3", "Scolarité — Échéance 1/3 (10/11/2025)", "non_facturee"],
      ["Scolarité — Échéance 2/3", "Scolarité — Échéance 2/3 (10/02/2026)", "non_facturee"],
      ["Scolarité — Échéance 3/3", "Scolarité — Échéance 3/3 (10/05/2026)", "non_facturee"],
    ]);
    expect(F.lignesNouvelleFacture(suivi(), ["l-scolarite#2", "l-inscription"])).toEqual([
      { label: "Inscription", montant: 50000 },
      { label: "Scolarité — Échéance 2/3 (10/02/2026)", montant: 200000 },
    ]);
  });

  it("réglée, à venir, en retard, versement partiel, report de date limite, annulation", async () => {
    const { e, F, awa, suivi, etats } = await preparer();
    F.appliquerFraisDeLAnnee({ etudiantId: awa.id, modeleFraisId: "mf-seed-2", modeleFraisIntitule: "Étudiant régulier", regleesMaintenant: new Set(["l-scolarite#1"]),
      dateOperation: "2025-12-01", reglement: { date: "2025-12-01", moyen: "Wave", reference: "W-001" }, acteurId: e.admin.id });
    expect(etats()).toEqual([["l-inscription", "reglee", 0], ["l-scolarite#1", "reglee", 0], ["l-scolarite#2", "a_regler", 200000], ["l-scolarite#3", "a_regler", 200000]]);

    const deuxieme = suivi()[2].quittance!;
    e.S.payerQuittance({ id: deuxieme.id, montant: 150000, moyen: "Wave", reference: "W-002", date: "2026-01-20" });
    expect(etats("2026-02-10")[2]).toEqual(["l-scolarite#2", "a_regler", 50000]);
    expect(etats("2026-02-11")[2]).toEqual(["l-scolarite#2", "en_retard", 50000]);
    e.S.reporterEcheanceQuittances([deuxieme.id], "2026-03-01");
    expect(suivi("2026-02-11")[2]).toMatchObject({ etat: "a_regler", dateLimite: "2026-03-01" });

    // Quittance annulée : l'échéance redevient facturable.
    e.S.cancelPaiement(suivi()[3].quittance!.id);
    expect(etats()[3]).toEqual(["l-scolarite#3", "non_facturee", 200000]);
  });

  it("versement partiel sur une facture à plusieurs lignes : les premières lignes d'abord", async () => {
    const { e, F, awa, suivi, etats } = await preparer();
    e.S.registerPaiement({ etudiantId: awa.id, rubrique: "Facture unique", montant: 120000, moyen: "Wave", reference: "", date: "2025-12-01", statut: "paye",
      lignes: F.lignesNouvelleFacture(suivi(), ["l-inscription", "l-scolarite#1"]), dateLimite: "2025-11-10" });
    expect(etats().slice(0, 3)).toEqual([["l-inscription", "reglee", 0], ["l-scolarite#1", "en_retard", 130000], ["l-scolarite#2", "non_facturee", 200000]]);
  });

  it("une échéance déjà facturée ne se refacture pas ; un doublon ancien est signalé", async () => {
    const { e, F, awa, suivi } = await preparer();
    const q = e.S.emettreQuittanceBrute({ etudiantId: awa.id, date: "2025-11-10", dateLimite: "2025-11-10", lignes: [{ label: "Scolarité — Échéance 1/3", montant: 200000 }], reference: "EM" });
    expect(() => F.lignesNouvelleFacture(suivi(), ["l-scolarite#1", "l-scolarite#2"]))
      .toThrow(`« Scolarité — Échéance 1/3 » est déjà facturée (${q.numeroRecu}) : réglez cette quittance.`);
    // Avant ce contrôle, la caisse pouvait créer une seconde quittance, réglée, pour la même échéance.
    const seconde = e.S.registerPaiement({ etudiantId: awa.id, rubrique: "Facture unique", montant: 200000, moyen: "Wave", reference: "", date: "2025-12-01", statut: "paye",
      lignes: [{ label: "Scolarité — Échéance 1/3", montant: 200000 }] });
    const ligne = suivi()[1];
    expect([ligne.etat, ligne.quittance?.id, ligne.doublons.map((d) => d.id)]).toEqual(["reglee", seconde.id, [q.id]]);
    expect(() => F.lignesNouvelleFacture(suivi(), ["l-scolarite#1"])).toThrow("elle est réglée");
  });

  it("émission en masse : mêmes libellés datés, donc suivie elle aussi", async () => {
    const { e, awa, suivi, cle } = await preparer();
    const M = await import("@/data/emissionMasseStore");
    M.addEmissionMasse({ ...cle, filiere: e.classe.filiere, niveauId: "", classeId: e.classe.id, classe: e.classe.nom, ligneIds: ["l-inscription", "l-scolarite"],
      dateFacturation: "2025-11-05", commentaire: "", emisPar: "Test", etudiantIds: [awa.id] });
    expect(suivi().map((s) => s.etat)).toEqual(["en_retard", "en_retard", "a_regler", "a_regler"]);
    expect(suivi()[3].quittance?.lignes?.[0].label).toBe("Scolarité — Échéance 3/3 (10/05/2026)");
  });

  it("lignes déjà facturées : facturée ou réglée, une seule échéance suffit ; annulée ou d'une autre année, non", async () => {
    const { e, F, awa, cle } = await preparer();
    const { getGrilleFrais } = await import("@/data/grilleFraisStore");
    const lignes = getGrilleFrais(cle.filiereId, cle.niveau, ANNEE_TEST, "mf-seed-2")!.lignes;
    const deja = () => F.lignesDejaFacturees(awa.id, ANNEE_TEST, lignes).map((l) => l.id);
    const facturer = (label: string, date: string) => e.S.emettreQuittanceBrute({ etudiantId: awa.id, date, lignes: [{ label, montant: 1000 }], reference: "" });
    expect(deja()).toEqual([]);

    // L'an passé, et une autre prestation de cette année.
    facturer("Scolarité — Échéance 1/3 (10/11/2024)", "2024-11-10");
    facturer("Inscription", "2024-11-10");
    facturer("Inscription au concours", "2025-12-01");
    expect(deja()).toEqual([]);

    const inscription = facturer("Inscription", "2025-12-01");
    expect(deja()).toEqual(["l-inscription"]);
    // Une seule échéance, d'un découpage en 8 (autre modèle de frais).
    facturer("Scolarité — Échéance 2/8 (10/12/2025)", "2025-12-10");
    expect(deja()).toEqual(["l-inscription", "l-scolarite"]);
    e.S.cancelQuittanceEmise(inscription.id);
    expect(deja()).toEqual(["l-scolarite"]);
  });

  it("une dette de l'an passé payée cette année ne compte pas pour l'échéance de même rang de cette année", async () => {
    const { e, E, awa, etats } = await preparer();
    const encaisser = (q: { id: string; date: string }, annee: string, date: string) => E.enregistrerEncaissement({
      quittanceId: q.id, quittanceReference: "", quittanceDateEmission: q.date, montantQuittanceTotal: 200000, quittanceLignes: [], dejaPayeAvant: 0,
      etudiantId: awa.id, payeur: "", filiere: "", annee, montant: 200000, moyen: "Wave", date, encaissePar: "Test" });
    // Émise l'an passé (libellé sans date, comme avant), réglée en décembre : payerQuittance en change la date.
    const vieille = e.S.emettreQuittanceBrute({ etudiantId: awa.id, date: "2025-05-10", dateLimite: "2025-05-10", lignes: [{ label: "Scolarité — Échéance 3/3", montant: 200000 }], reference: "" });
    encaisser(vieille, ANNEE_TEST, "2025-12-02");
    e.S.payerQuittance({ id: vieille.id, montant: 200000, moyen: "Wave", reference: "", date: "2025-12-02" });
    // Facturée et payée en septembre au titre de l'année précédente, avant la réinscription.
    const septembre = e.S.registerPaiement({ etudiantId: awa.id, rubrique: "", montant: 200000, moyen: "Wave", reference: "", date: "2025-09-20", statut: "paye",
      lignes: [{ label: "Scolarité — Échéance 2/3", montant: 200000 }], dateLimite: "2025-10-20" });
    encaisser(septembre, "2024-2025", "2025-09-20");
    // Libellé daté de l'an passé.
    e.S.registerPaiement({ etudiantId: awa.id, rubrique: "", montant: 200000, moyen: "Wave", reference: "", date: "2025-12-03", statut: "paye",
      lignes: [{ label: "Scolarité — Échéance 1/3 (10/11/2024)", montant: 200000 }] });
    expect(etats().map((x) => x[1])).toEqual(["non_facturee", "non_facturee", "non_facturee", "non_facturee"]);
  });

  it("autre nombre d'échéances déjà facturé : signalé avant de facturer", async () => {
    const { e, F, awa, frais } = await preparer();
    expect(F.autresDecoupages(awa.id, ANNEE_TEST, frais())).toEqual([]);
    e.S.emettreQuittanceBrute({ etudiantId: awa.id, date: "2025-11-10", lignes: [{ label: "Scolarité — Échéance 1/8 (10/11/2025)", montant: 75000 }], reference: "" });
    e.S.emettreQuittanceBrute({ etudiantId: awa.id, date: "2025-12-10", lignes: [{ label: "Scolarité — Échéance 2/8 (10/12/2025)", montant: 75000 }], reference: "" });
    expect(F.autresDecoupages(awa.id, ANNEE_TEST, frais())).toEqual([{ intitule: "Scolarité", nbEcheances: 8 }]);
  });

  it("échéance sans date dans la grille : « à définir », jamais la date du jour", async () => {
    const { F, suivi } = await preparer([{ id: "l-stage", intitule: "Stage", montant: 90000, modalite: "echeances", nbEcheances: 1 }]);
    const [stage] = suivi();
    expect(stage.libelleFacture).toBe("Stage — Échéance 1/1");
    expect(F.dateEcheanceLisible(stage.echeance!)).toBe("date à définir dans la grille");
    expect(stage.dateLimite).toBeUndefined();
  });
});
