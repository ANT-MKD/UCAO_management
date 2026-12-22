import { describe, expect, it, vi } from "vitest";
import { ANNEE_TEST, preparerEtablissement } from "../fixtures/etablissement";

/** « Compléter le dossier » d'un étudiant existant (importé d'une liste) : scolarité antérieure,
 * photo, pièces remises au guichet, frais de l'année ; et l'assistant d'inscription, qui enregistre
 * désormais sa scolarité antérieure. Données fictives uniquement. */

async function etablissement() {
  vi.resetModules();
  const e = await preparerEtablissement();
  const F = await import("@/data/fraisInscription");
  const G = await import("@/data/grilleFraisStore");
  const M = await import("@/data/modificationEtudiant");
  return { e, F, G, M };
}

/** Étudiant tel qu'une liste importée le crée : ni photo, ni scolarité, ni pièces, ni frais. */
function importer(e: Awaited<ReturnType<typeof preparerEtablissement>>, prenom: string, nom: string) {
  return e.S.registerNewEtudiant(
    { prenom, nom, sexe: "", dateNaissance: "", email: "", filiereId: e.classe.filiereId, classeId: e.classe.id, niveau: e.classe.niveau,
      statut: "inscrit", annee: ANNEE_TEST, soldeDu: 0, inscriptionUniquePayee: false },
    e.S.allocateMatricule(e.classe.filiere, ANNEE_TEST),
  );
}

const vide = {
  photoDataUrl: "", typeAdmission: "" as const, serieBac: "", anneeBac: "", dernierEtablissement: "", universiteOrigine: "", filiereOrigine: "",
  niveauAtteint: "", creditsValides: "", documentsFournis: [] as string[], documentsFichiers: {} as Record<string, string>,
};

const PHOTO = "data:image/png;base64,iVBORw0KGgo=";
const SCAN = "data:application/pdf;base64,JVBERi0=";

describe("scolarité antérieure", () => {
  it("garde les champs du type d'admission, nettoie les textes, vérifie les bornes", async () => {
    const { e } = await etablissement();
    const { scolariteAnterieure } = e.S;
    expect(scolariteAnterieure({ typeAdmission: "nouveau", serieBac: "S2", anneeBac: "2024", dernierEtablissement: "  Lycée  de Thiès ", universiteOrigine: "UCAD", creditsValides: 60 }))
      .toEqual({ serieBac: "S2", anneeBac: 2024, dernierEtablissement: "Lycée de Thiès" });
    expect(scolariteAnterieure({ typeAdmission: "transfert", serieBac: "S2", anneeBac: 2024, universiteOrigine: "Université de Thiès", filiereOrigine: "Licence Informatique", niveauAtteint: "Licence 2", creditsValides: "120" }))
      .toEqual({ universiteOrigine: "Université de Thiès", filiereOrigine: "Licence Informatique", niveauAtteint: "Licence 2", creditsValides: 120, dernierEtablissement: undefined });
    expect(scolariteAnterieure({ typeAdmission: "", serieBac: "S2" })).toEqual({});
    expect(scolariteAnterieure({ typeAdmission: "nouveau", anneeBac: Number.NaN })).toMatchObject({ anneeBac: undefined });
    expect(() => scolariteAnterieure({ typeAdmission: "nouveau", anneeBac: "1900" })).toThrow("Année du bac");
    expect(() => scolariteAnterieure({ typeAdmission: "nouveau", anneeBac: "2024.5" })).toThrow("Année du bac");
    expect(() => scolariteAnterieure({ typeAdmission: "transfert", creditsValides: -1 })).toThrow("Crédits validés");
    expect(() => scolariteAnterieure({ typeAdmission: "transfert", universiteOrigine: "x".repeat(201) })).toThrow("200 caractères");
  });

  it("l'inscription enregistre la scolarité saisie à l'étape 2 (et plus seulement le type d'admission)", async () => {
    const { e } = await etablissement();
    const awa = e.S.registerNewEtudiant(
      { prenom: "Awa", nom: "SECK", sexe: "F", dateNaissance: "2005-03-01", email: "awa@test.sn", filiereId: e.classe.filiereId, classeId: "", niveau: "L1",
        statut: "preinscrit", annee: ANNEE_TEST, soldeDu: 0, inscriptionUniquePayee: false, typeAdmission: "nouveau", serieBac: "S2", anneeBac: "2024",
        dernierEtablissement: "Lycée Malick Sy", universiteOrigine: "ignorée" },
      e.S.allocateMatricule(e.classe.filiere, ANNEE_TEST),
    );
    expect(e.S.getEtudiantById(awa.id)).toMatchObject({ typeAdmission: "nouveau", serieBac: "S2", anneeBac: 2024, dernierEtablissement: "Lycée Malick Sy" });
    expect(e.S.getEtudiantById(awa.id)?.universiteOrigine).toBeUndefined();
  });
});

describe("compléter le dossier d'un étudiant importé", () => {
  it("photo, scolarité et pièces s'ajoutent ; matricule, classe et compte ne bougent pas", async () => {
    const { e, M } = await etablissement();
    const awa = importer(e, "Awa", "SECK");
    const compte = e.S.getUserAccounts().find((u) => u.linkedId === awa.id)!;
    const fiche = { prenom: "Awa", nom: "SECK", sexe: "F" as const, dateNaissance: "2005-03-01", lieuNaissance: "Thiès", pays: "Sénégal", nationalite: "Sénégalaise",
      cni: "", email: "", telephone: "", adresse: "", nomTuteur: "", telTuteur: "", classeId: e.classe.id };

    const r = await M.enregistrerFicheEtudiant(awa.id, fiche, e.admin.id, {
      payload: { ...vide, photoDataUrl: PHOTO, typeAdmission: "nouveau", serieBac: "S2", anneeBac: "2024", dernierEtablissement: "Lycée Malick Sy",
        documentsFournis: ["extraitNaissance", "cni"], documentsFichiers: { cni: SCAN, diplomeBac: SCAN } },
    });
    expect(r.modifies).toEqual(["sexe", "dateNaissance", "lieuNaissance", "pays", "nationalite"]);
    expect(r.completes).toEqual(["photo", "type d'admission", "scolarité antérieure", "pièces"]);
    const apres = e.S.getEtudiantById(awa.id)!;
    expect(apres).toMatchObject({
      matricule: awa.matricule, classeId: e.classe.id, photoDataUrl: PHOTO, typeAdmission: "nouveau", serieBac: "S2", anneeBac: 2024,
      dernierEtablissement: "Lycée Malick Sy", documentsFournis: ["extraitNaissance", "cni"],
    });
    // Le scan d'une pièce non cochée n'est pas gardé.
    expect(apres.documentsFichiers).toEqual({ cni: SCAN });
    expect(e.S.getPiecesEtudiants().filter((p) => p.etudiantId === awa.id).map((p) => [p.piece, p.fichier])).toEqual([["cni", SCAN]]);
    expect(e.S.getUserAccounts().find((u) => u.linkedId === awa.id)).toMatchObject({ id: compte.id, identifier: awa.matricule });
    expect(e.S.getAuditLogs().find((l) => l.action === "completer_dossier_etudiant")?.meta).toContain(`Awa SECK (${awa.matricule}) — photo, type d'admission`);

    // Passage en transfert : les champs du bac sont écartés. Pièce décochée : son scan part avec.
    const journal = e.S.getAuditLogs().length;
    const r2 = await M.enregistrerFicheEtudiant(awa.id, fiche, e.admin.id, {
      payload: { ...vide, photoDataUrl: PHOTO, typeAdmission: "transfert", serieBac: "S2", universiteOrigine: "Université de Thiès", creditsValides: "60",
        documentsFournis: ["extraitNaissance"], documentsFichiers: { cni: SCAN } },
    });
    expect(r2).toMatchObject({ modifies: [], completes: ["type d'admission", "scolarité antérieure", "pièces"] });
    expect(e.S.getEtudiantById(awa.id)).toMatchObject({ serieBac: undefined, anneeBac: undefined, universiteOrigine: "Université de Thiès", creditsValides: 60,
      documentsFournis: ["extraitNaissance"], documentsFichiers: {} });
    expect(e.S.getPiecesEtudiants().filter((p) => p.etudiantId === awa.id)).toEqual([]);
    expect(e.S.getAuditLogs()).toHaveLength(journal + 1);

    // Rien de changé : rien d'écrit.
    const e3 = e.S.getEtudiantById(awa.id)!;
    const r3 = await M.enregistrerFicheEtudiant(awa.id, fiche, e.admin.id, {
      payload: { ...vide, photoDataUrl: PHOTO, typeAdmission: "transfert", universiteOrigine: e3.universiteOrigine ?? "", creditsValides: "60", documentsFournis: ["extraitNaissance"] },
    });
    expect(r3).toMatchObject({ modifies: [], completes: [] });
    expect(e.S.getAuditLogs()).toHaveLength(journal + 1);
  });

  it("refus : rien n'est écrit, ni la fiche ni le complément", async () => {
    const { e, M } = await etablissement();
    const awa = importer(e, "Awa", "SECK");
    const fiche = { prenom: "Awa", nom: "SECK", sexe: "F" as const, dateNaissance: "", lieuNaissance: "Thiès", pays: "", nationalite: "", cni: "", email: "",
      telephone: "", adresse: "", nomTuteur: "", telTuteur: "", classeId: e.classe.id };
    await expect(M.enregistrerFicheEtudiant(awa.id, fiche, e.admin.id, { payload: { ...vide, typeAdmission: "nouveau", anneeBac: "1800" } })).rejects.toThrow("Année du bac");
    await expect(M.enregistrerFicheEtudiant(awa.id, { ...fiche, email: "awa@" }, e.admin.id, { payload: { ...vide, typeAdmission: "nouveau", serieBac: "S1" } }))
      .rejects.toThrow("e-mail invalide");
    const intact = e.S.getEtudiantById(awa.id)!;
    expect([intact.lieuNaissance, intact.typeAdmission, intact.serieBac, intact.sexe]).toEqual([undefined, undefined, undefined, ""]);
  });

  it("pièce déposée par l'étudiant : elle se vérifie dans le dossier ; un refus s'efface quand la pièce est reçue au guichet", async () => {
    const { e } = await etablissement();
    const awa = importer(e, "Awa", "SECK");
    e.S.deposerDocumentEtudiant(awa.id, "cni", SCAN, awa.id, "CNI / Passeport");
    expect(() => e.S.completerDossierEtudiant(awa.id, { ...vide, documentsFournis: ["cni"] }, e.admin.id, { cni: "CNI / Passeport" }))
      .toThrow("« CNI / Passeport » a été déposée par l'étudiant");
    e.S.verifierPieceEtudiant(awa.id, "cni", "refuser", e.admin.id, { motif: "illisible" });
    expect(e.S.getEtudiantById(awa.id)?.piecesRefusees?.cni?.motif).toBe("illisible");
    expect(e.S.completerDossierEtudiant(awa.id, { ...vide, documentsFournis: ["cni"] }, e.admin.id)).toEqual(["pièces"]);
    expect(e.S.getEtudiantById(awa.id)).toMatchObject({ documentsFournis: ["cni"], piecesRefusees: {} });
    expect(() => e.S.completerDossierEtudiant(awa.id, { ...vide, documentsFournis: ["../cni"] }, e.admin.id)).toThrow("Pièce inconnue");
  });
});

describe("frais de l'année d'un étudiant importé", () => {
  async function avecGrille() {
    const x = await etablissement();
    x.G.upsertGrilleFrais({
      filiereId: x.e.classe.filiereId, niveau: x.e.classe.niveau, annee: ANNEE_TEST, modeleFraisId: "mf-seed-2",
      lignes: [
        { id: "l-inscription", intitule: "Inscription", montant: 50000, modalite: "avant_inscription" },
        { id: "l-scolarite", intitule: "Scolarité", montant: 600000, modalite: "echeances", nbEcheances: 3, dateDebut: "2025-11-10", dateLimite: "2026-05-10" },
      ],
    });
    return x;
  }

  it("émet la facture d'inscription et les échéances, fixe le modèle de frais, puis refuse une seconde émission", async () => {
    const { e, F } = await avecGrille();
    const awa = importer(e, "Awa", "SECK");
    const frais = F.fraisDeLaGrille(e.classe.filiereId, e.classe.niveau, ANNEE_TEST, "mf-seed-2")!;
    expect(frais.obligatoires.map((l) => l.intitule)).toEqual(["Inscription"]);
    expect(frais.echeances.map((x) => [x.id, x.montant])).toEqual([["l-scolarite#1", 200000], ["l-scolarite#2", 200000], ["l-scolarite#3", 200000]]);

    F.appliquerFraisDeLAnnee({ etudiantId: awa.id, modeleFraisId: "mf-seed-2", modeleFraisIntitule: "Étudiant régulier", regleesMaintenant: new Set(),
      dateOperation: "2025-12-01", acteurId: e.admin.id });
    const quittances = F.quittancesDeLAnnee(awa.id, ANNEE_TEST);
    expect(quittances.map((q) => [q.date, q.rubrique, q.montant])).toEqual(expect.arrayContaining([
      ["2025-12-01", "Inscription", 0],
      ["2025-11-10", "Scolarité — Échéance 1/3 (10/11/2025)", 0],
    ]));
    expect(quittances).toHaveLength(4);
    expect(e.S.getEtudiantById(awa.id)).toMatchObject({ modeleFraisId: "mf-seed-2", soldeDu: 650000 });
    expect(e.S.getInscriptions().find((i) => i.etudiantId === awa.id && i.annee === ANNEE_TEST)).toMatchObject({ modeleFraisId: "mf-seed-2", modeleFrais: "Étudiant régulier" });
    expect(e.S.getAuditLogs().find((l) => l.action === "emettre_frais_annee")?.meta).toContain("650000 FCFA, rien de réglé");

    expect(() => F.appliquerFraisDeLAnnee({ etudiantId: awa.id, modeleFraisId: "mf-seed-2", modeleFraisIntitule: "", regleesMaintenant: new Set(),
      dateOperation: "2025-12-02", acteurId: e.admin.id })).toThrow(`Des quittances existent déjà pour ${ANNEE_TEST}`);
    expect(F.quittancesDeLAnnee(awa.id, ANNEE_TEST)).toHaveLength(4);
  });

  it("réglé au guichet : la facture du jour (inscription + échéance cochée) est payée, le reste facturé", async () => {
    const { e, F } = await avecGrille();
    const fatou = importer(e, "Fatou", "SOW");
    F.appliquerFraisDeLAnnee({ etudiantId: fatou.id, modeleFraisId: "mf-seed-2", modeleFraisIntitule: "Étudiant régulier", regleesMaintenant: new Set(["l-scolarite#1"]),
      dateOperation: "2025-12-01", reglement: { date: "2025-12-01", moyen: "Wave", reference: "W-001" }, acteurId: e.admin.id });
    const q = F.quittancesDeLAnnee(fatou.id, ANNEE_TEST);
    const reglee = q.find((p) => p.montant > 0)!;
    expect(reglee).toMatchObject({ montant: 250000, moyen: "Wave", reference: "W-001" });
    expect(reglee.lignes?.map((l) => l.label)).toEqual(["Inscription", "Scolarité — Échéance 1/3 (10/11/2025)"]);
    expect(q.filter((p) => p.montant === 0).map((p) => p.rubrique)).toEqual(expect.arrayContaining(["Scolarité — Échéance 2/3 (09/02/2026)", "Scolarité — Échéance 3/3 (10/05/2026)"]));
    expect(e.S.getEtudiantById(fatou.id)?.soldeDu).toBe(400000);
  });

  it("frais déjà émis par ailleurs (quittance de la caisse) : rien n'est réémis ; sans grille : refus clair", async () => {
    const { e, F } = await avecGrille();
    const moussa = importer(e, "Moussa", "NDIAYE");
    e.S.emettreQuittanceBrute({ etudiantId: moussa.id, date: "2025-11-20", lignes: [{ label: "Inscription", montant: 50000 }], reference: "Émission en masse" });
    expect(() => F.appliquerFraisDeLAnnee({ etudiantId: moussa.id, modeleFraisId: "mf-seed-2", modeleFraisIntitule: "", regleesMaintenant: new Set(),
      dateOperation: "2025-12-01", acteurId: e.admin.id })).toThrow("rien n'est émis ici");
    expect(F.quittancesDeLAnnee(moussa.id, ANNEE_TEST)).toHaveLength(1);

    // Une quittance de l'année précédente ne compte pas ; une inscription réglée en octobre, avant
    // la rentrée de novembre, compte pour l'année qui commence.
    const modou = importer(e, "Modou", "GUEYE");
    e.S.emettreQuittanceBrute({ etudiantId: modou.id, date: "2025-06-15", lignes: [{ label: "Scolarité 2024-2025", montant: 10000 }], reference: "Ancienne" });
    expect(F.quittancesDeLAnnee(modou.id, ANNEE_TEST)).toHaveLength(0);
    e.S.emettreQuittanceBrute({ etudiantId: modou.id, date: "2025-10-15", lignes: [{ label: "Inscription", montant: 50000 }], reference: "Avant la rentrée" });
    expect(F.quittancesDeLAnnee(modou.id, ANNEE_TEST).map((q) => q.reference)).toEqual(["Avant la rentrée"]);

    const ibrahima = importer(e, "Ibrahima", "FALL");
    expect(() => F.appliquerFraisDeLAnnee({ etudiantId: ibrahima.id, modeleFraisId: "mf-inexistant", modeleFraisIntitule: "", regleesMaintenant: new Set(),
      dateOperation: "2025-12-01", acteurId: e.admin.id })).toThrow("Aucune grille tarifaire");
    expect(e.S.getEtudiantById(ibrahima.id)?.modeleFraisId).toBeUndefined();
  });
});
