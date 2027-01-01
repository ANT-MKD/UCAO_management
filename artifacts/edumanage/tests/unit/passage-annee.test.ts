import { describe, expect, it, vi } from "vitest";
import { ANNEE_TEST, preparerEtablissement } from "../fixtures/etablissement";
import { cloturerJuryAnnuel } from "../fixtures/juryAnnuel";

/** Passage d'année : la décision du jury de chaque étudiant, une seule inscription par année, la
 * dette qui suit l'étudiant, les diplômés de dernière année. Données fictives uniquement. */

const SUIVANTE = "2026-2027";

async function etablissement() {
  vi.resetModules();
  const e = await preparerEtablissement();
  const F = await import("@/data/filiereStore");
  const N = await import("@/data/niveauStore");
  const P = await import("@/data/passageAnnee");
  const filiere = (code: string) => F.getFilieres().find((f) => f.code === code)!;
  const niveauDe = (code: string, alias: string) => N.getNiveaux().find((n) => n.filiereId === filiere(code).id && n.alias === alias)!;
  const classeDe = (code: string, alias: string, annee = ANNEE_TEST) => e.St.findClassePedagogique(filiere(code).id, alias, annee)!;
  const inscrireDans = (prenom: string, nom: string, classe: { id: string; filiereId: string; niveau: string; filiere: string }, soldeDu = 0) =>
    e.S.registerNewEtudiant(
      { prenom, nom, sexe: "M", dateNaissance: "2003-01-01", email: `${prenom.toLowerCase()}.${nom.toLowerCase()}@test.sn`, filiereId: classe.filiereId, classeId: classe.id, niveau: classe.niveau, statut: "inscrit", annee: ANNEE_TEST, soldeDu, inscriptionUniquePayee: true, motDePasse: "Provisoire1" },
      e.S.allocateMatricule(classe.filiere, ANNEE_TEST),
    );
  const ouvrir = () => e.S.ouvrirAnneeSuivante(e.S.getAnneesAcademiques().find((a) => a.libelle === ANNEE_TEST)!.id, P.decisionPassageAnnee);
  const inscriptions = (id: string, annee = SUIVANTE) => e.S.getInscriptions().filter((i) => i.etudiantId === id && i.annee === annee);
  return { ...e, F, N, P, filiere, niveauDe, classeDe, inscrireDans, ouvrir, inscriptions };
}

describe("Passage d'année selon le jury", () => {
  it("admis et AJAC montent, redoublant reste, exclu part, sans jury clôturé on attend", async () => {
    const x = await etablissement();
    const l1 = x.classeDe("LPIG", "L1");
    const awa = x.inscrireDans("Awa", "SECK", l1);
    const mamadou = x.inscrireDans("Mamadou", "KANE", l1);
    const ousmane = x.inscrireDans("Ousmane", "DIALLO", l1);
    const fatou = x.inscrireDans("Fatou", "SOW", l1);
    const modou = x.inscrireDans("Modou", "GUEYE", x.classeDe("LPIG", "L2"));
    await cloturerJuryAnnuel(l1.id, { [awa.id]: "admis", [mamadou.id]: "admis_avec_dette", [ousmane.id]: "redouble", [fatou.id]: "exclu" });

    const r = x.ouvrir();
    expect(r).toMatchObject({ nextLabel: SUIVANTE, count: 3, exclus: 1, enAttente: 1, diplomes: 0, dettesASolder: 0, optionAChoisir: 0 });
    expect(x.inscriptions(awa.id)).toMatchObject([{ niveau: "L2", classe: "LPIG2-26/27", statut: "preinscrit" }]);
    expect(x.inscriptions(mamadou.id)[0].niveau).toBe("L2");
    expect(x.inscriptions(ousmane.id)).toMatchObject([{ niveau: "L1", classe: "LPIG1-26/27" }]);
    expect(x.inscriptions(fatou.id)).toEqual([]);
    expect(x.inscriptions(modou.id)).toEqual([]);

    // Le jury de L2 clôture plus tard : on relance, sans doubler ceux déjà traités.
    await cloturerJuryAnnuel(x.classeDe("LPIG", "L2").id, { [modou.id]: "admis" });
    expect(x.ouvrir()).toMatchObject({ count: 1, enAttente: 0 });
    expect(x.inscriptions(modou.id)[0].niveau).toBe("L3");
    expect(x.inscriptions(awa.id)).toHaveLength(1);
  });

  it("l'admis de L3 est diplômé, jamais réinscrit en L3 ; avec une UE en dette il ne l'est pas encore", async () => {
    const x = await etablissement();
    const l3 = x.classeDe("LPIG", "L3");
    const ibrahima = x.inscrireDans("Ibrahima", "FALL", l3);
    const moussa = x.inscrireDans("Moussa", "NDIAYE", l3);
    const awa = x.inscrireDans("Awa", "SECK", l3);
    const { creerCreditDette } = await import("@/data/creditDetteStore");
    creerCreditDette({
      etudiantId: awa.id, etudiant: "Awa SECK", matricule: awa.matricule, ueId: "ue-l2", ueCode: "LPIGS3U1", ueLibelle: "UE de L2", ueCredits: 6,
      filiereId: l3.filiereId, filiere: "LPIG", niveauOrigine: "L2", niveauLabelOrigine: "Licence 2", semestreOrigine: "S3", annee: "2024-2025",
    });
    const jury = await cloturerJuryAnnuel(l3.id, { [ibrahima.id]: "admis", [moussa.id]: "redouble", [awa.id]: "admis" });

    expect(x.ouvrir()).toMatchObject({ count: 1, diplomes: 1, dettesASolder: 1 });
    const fiche = (id: string) => x.S.getEtudiantById(id)!;
    expect(fiche(ibrahima.id)).toMatchObject({ statut: "diplome", annee: ANNEE_TEST, classeId: l3.id });
    expect(x.inscriptions(ibrahima.id)).toEqual([]);
    expect(x.inscriptions(moussa.id)).toMatchObject([{ niveau: "L3", classe: "LPIG3-26/27" }]);
    expect(fiche(awa.id).statut).toBe("inscrit");
    expect(x.inscriptions(awa.id)).toEqual([]);

    const { checkReinscriptionEligibility } = await import("@/data/reinscriptionEligibility");
    expect(checkReinscriptionEligibility(ibrahima.id, x.niveauDe("LPIG", "L3"))).toMatchObject({ decision: "blocked" });
    // Relancer ne recompte pas le diplômé ; un jury rouvert et corrigé le remet en L3.
    expect(x.ouvrir()).toMatchObject({ count: 0, diplomes: 0 });
    const D = await import("@/data/deliberationAnnuelleStore");
    D.reouvrirDeliberationAnnuelle(jury);
    D.overrideDecisionAnnuelle(jury, ibrahima.id, "redouble", "Erreur de saisie", "Test");
    D.cloturerDeliberationAnnuelle(jury);
    expect(x.ouvrir()).toMatchObject({ count: 1, diplomes: 0 });
    expect(fiche(ibrahima.id).statut).toBe("inscrit");
    expect(x.inscriptions(ibrahima.id)[0].niveau).toBe("L3");
  });

  it("l'entrée en L3 à options : préinscrit sans classe, puis confirmé dans la classe de son option", async () => {
    const x = await etablissement();
    const O = await import("@/data/optionNiveauStore");
    const l3 = x.niveauDe("LSG", "L3");
    const mo = O.ajouterOption(l3.filiereId, l3.id, { code: "MO", intitule: "Management des Organisations" });
    O.ajouterOption(l3.filiereId, l3.id, { code: "RH", intitule: "Gestion des Ressources Humaines" });
    const l2 = x.classeDe("LSG", "L2");
    const awa = x.inscrireDans("Awa", "SECK", l2);
    await cloturerJuryAnnuel(l2.id, { [awa.id]: "admis" });
    expect(x.ouvrir()).toMatchObject({ count: 1, optionAChoisir: 1 });
    expect(x.inscriptions(awa.id)).toMatchObject([{ niveau: "L3", classeId: "", classe: "Option à choisir", statut: "preinscrit" }]);
    const classeMo = x.St.findClassePedagogique(l3.filiereId, "L3", SUIVANTE, mo.id)!;
    expect(x.St.getClasses().filter((c) => c.annee === SUIVANTE && c.filiereId === l3.filiereId && c.niveau === "L3").map((c) => c.nom).sort()).toEqual(["LSG3-MO-26/27", "LSG3-RH-26/27"]);
    x.S.registerReinscription({ etudiantId: awa.id, annee: SUIVANTE, filiereId: l3.filiereId, classeId: classeMo.id, niveau: "L3", statut: "actif" });
    expect(x.inscriptions(awa.id)).toMatchObject([{ classe: "LSG3-MO-26/27", specialite: "Management des Organisations", statut: "actif" }]);
  });
});

describe("Confirmer une inscription", () => {
  it("confirme la préinscription sur place, garde la dette, met les effectifs à jour", async () => {
    const x = await etablissement();
    const l1 = x.classeDe("LPIG", "L1");
    const avant = l1.inscrits;
    const ousmane = x.inscrireDans("Ousmane", "DIALLO", l1, 50000);
    await cloturerJuryAnnuel(l1.id, { [ousmane.id]: "admis" });
    x.ouvrir();
    const l2 = x.classeDe("LPIG", "L2", SUIVANTE);
    const payload = { etudiantId: ousmane.id, annee: SUIVANTE, filiereId: l2.filiereId, classeId: l2.id, niveau: "L2", statut: "actif" };
    x.S.registerReinscription(payload);

    expect(x.inscriptions(ousmane.id)).toMatchObject([{ statut: "actif", type: "reinscription", classe: "LPIG2-26/27", soldeDu: 50000 }]);
    expect(x.S.getEtudiantById(ousmane.id)).toMatchObject({ annee: SUIVANTE, niveau: "L2", statut: "actif", soldeDu: 50000 });
    expect(x.St.getClasseById(l1.id)!.inscrits).toBe(avant);
    expect(x.St.getClasseById(l2.id)!.inscrits).toBe(1);

    // Déjà inscrit : ni réinscription ni bascule une deuxième fois la même année.
    expect(() => x.S.registerReinscription(payload)).toThrow(/déjà inscrit\(e\) en 2026-2027/);
    expect(() => x.S.registerBasculeAnnee(payload)).toThrow(/correction d'inscription/);
    expect(x.inscriptions(ousmane.id)).toHaveLength(1);
  });

  it("un nouvel étudiant confirmé garde sa première inscription", async () => {
    const x = await etablissement();
    const l1 = x.classeDe("LPIG", "L1");
    const fatou = x.S.registerNewEtudiant(
      { prenom: "Fatou", nom: "SOW", sexe: "F", dateNaissance: "2004-01-01", email: "fatou.sow@test.sn", filiereId: l1.filiereId, classeId: "", niveau: "L1", statut: "preinscrit", annee: ANNEE_TEST, soldeDu: 0, inscriptionUniquePayee: false },
      x.S.allocateMatricule("LPIG", ANNEE_TEST),
    );
    const [premiere] = x.inscriptions(fatou.id, ANNEE_TEST);
    x.S.registerReinscription({ etudiantId: fatou.id, annee: ANNEE_TEST, filiereId: l1.filiereId, classeId: l1.id, niveau: "L1", statut: "actif" });
    expect(x.inscriptions(fatou.id, ANNEE_TEST)).toMatchObject([{ id: premiere.id, type: "premiere", dateInscription: premiere.dateInscription, statut: "actif", classe: l1.nom }]);
  });

  it("une préinscription corrigée se confirme sur sa dernière version", async () => {
    const x = await etablissement();
    const l1 = x.classeDe("LPIG", "L1");
    const fatou = x.S.registerNewEtudiant(
      { prenom: "Fatou", nom: "SOW", sexe: "F", dateNaissance: "2004-01-01", email: "fatou.sow@test.sn", filiereId: l1.filiereId, classeId: "", niveau: "L1", statut: "preinscrit", annee: ANNEE_TEST, soldeDu: 0, inscriptionUniquePayee: false },
      x.S.allocateMatricule("LPIG", ANNEE_TEST),
    );
    const lagb = x.classeDe("LAGB", "L1");
    const corrigee = { etudiantId: fatou.id, annee: ANNEE_TEST, filiereId: lagb.filiereId, classeId: lagb.id, niveau: "L1" };
    const correction = x.S.registerInscriptionCorrection({ ...corrigee, statut: "preinscrit" }, "Erreur de filière");
    expect(x.S.inscriptionAConfirmer(fatou.id, ANNEE_TEST)?.id).toBe(correction.id);
    x.S.registerReinscription({ ...corrigee, statut: "actif" });
    expect(x.S.inscriptionConfirmee(fatou.id, ANNEE_TEST)).toMatchObject({ id: correction.id, classe: lagb.nom });
  });

  it("les frais de la nouvelle année s'ajoutent à la dette, sans l'inscription unique déjà payée", async () => {
    const x = await etablissement();
    const { upsertGrilleFrais } = await import("@/data/grilleFraisStore");
    const Fr = await import("@/data/fraisInscription");
    const l1 = x.classeDe("LPIG", "L1");
    const ousmane = x.inscrireDans("Ousmane", "DIALLO", l1, 50000);
    await cloturerJuryAnnuel(l1.id, { [ousmane.id]: "admis" });
    x.ouvrir();
    const l2 = x.classeDe("LPIG", "L2", SUIVANTE);
    x.S.registerReinscription({ etudiantId: ousmane.id, annee: SUIVANTE, filiereId: l2.filiereId, classeId: l2.id, niveau: "L2", statut: "actif" });
    upsertGrilleFrais({
      filiereId: l2.filiereId, niveau: "L2", annee: SUIVANTE, modeleFraisId: "modele-test",
      lignes: [
        { id: "l-unique", intitule: "Inscription unique", montant: 100000, modalite: "avant_inscription" },
        { id: "l-mutuelle", intitule: "Mutuelle santé", montant: 10000, modalite: "avant_inscription" },
        { id: "l-scol", intitule: "Scolarité", montant: 300000, modalite: "echeances", nbEcheances: 3, dateDebut: "2026-12-10", dateLimite: "2027-02-10" },
      ],
    });
    const grille = Fr.fraisDeLaGrille(l2.filiereId, "L2", SUIVANTE, "modele-test");
    expect(x.S.estAncien(ousmane.id, SUIVANTE)).toBe(true);
    const exclus = new Set(Fr.lignesUneSeuleFois(grille).map((l) => l.id));
    expect([...exclus]).toEqual(["l-unique"]);
    Fr.appliquerFraisDeLAnnee({
      etudiantId: ousmane.id, modeleFraisId: "modele-test", modeleFraisIntitule: "Test", regleesMaintenant: new Set(["l-scol#1"]), lignesExclues: exclus,
      dateOperation: "2026-11-05", reglement: { date: "2026-11-05", moyen: "Espèces", reference: "" }, acteurId: x.admin.id,
    });
    // 50 000 de dette + 2 échéances de 100 000 restantes ; mutuelle et 1re échéance réglées.
    expect(x.S.getEtudiantById(ousmane.id)!.soldeDu).toBe(250000);
    const labels = x.S.getPaiementsByEtudiant(ousmane.id).flatMap((q) => (q.lignes ?? []).map((l) => l.label));
    expect(labels.some((l) => /Inscription unique/.test(l))).toBe(false);
    expect(labels).toContain("Mutuelle santé");
  });
});
