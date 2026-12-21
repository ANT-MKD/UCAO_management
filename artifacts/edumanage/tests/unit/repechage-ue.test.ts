import { describe, expect, it } from "vitest";
import { ANNEE_TEST, preparerEtablissement } from "../fixtures/etablissement";

/** Écran « Repêchage d'UE » : points manquants à l'examen de chaque module, liste des étudiants
 * à examiner, repêchage groupé par le jury. Aucune note n'est jamais modifiée. Données fictives. */

async function preparer() {
  const e = await preparerEtablissement();
  const R = await import("@/data/repechageEngine");
  const B = await import("@/data/bulletinEngine");
  const S = e.S;
  const ue = e.uesDu("S5")[0];
  const ecs = e.ecsDe(ue.id);
  /** Note chaque module de l'UE : devoir 30 %, examen 70 % (règle UCAO). */
  const noterUe = (etudiantId: string, notes: [number, number][]) =>
    ecs.forEach((ec, i) => { const [devoir, examen] = notes[i % notes.length]; e.noter(etudiantId, ec.id, "devoir", devoir, 30); e.noter(etudiantId, ec.id, "examen", examen, 70); });
  const ueDe = (etudiantId: string) => B.computeBulletinPourClasse(etudiantId, e.classe.id, "S5")!.ues.find((u) => u.id === ue.id)!;
  const fiche = (x: { id: string; matricule: string; prenom: string; nom: string }) => ({ id: x.id, matricule: x.matricule, prenom: x.prenom, nom: x.nom });
  return { e, R, B, S, ue, ecs, noterUe, ueDe, fiche };
}

describe("repêchage d'UE", () => {
  it("chiffre, module par module, les points à ajouter à l'examen pour valider l'UE", async () => {
    const { e, R, S, ue, ecs, noterUe, ueDe } = await preparer();
    expect(ecs.length).toBeGreaterThanOrEqual(2);
    const awa = e.inscrire("Awa", "SECK");
    noterUe(awa.id, [[10, 9], [9, 8.5]]);
    const avant = ueDe(awa.id);
    expect(avant.validee).toBe(false);
    const notesAvant = JSON.stringify(S.getNotes());

    const modules = R.pointsPourValiderUe(awa.id, e.classe.id, "S5", ue.id);
    // Moyenne d'UE pondérée par les crédits : il manque (10 − moyenne) × Σcrédits ÷ crédits du
    // module sur sa moyenne, soit ÷ 0,7 sur son examen ; arrondi au centième supérieur.
    const totalCredits = ecs.reduce((s, ec) => s + ec.credits, 0);
    for (const m of modules) {
      const ec = ecs.find((x) => x.id === m.ecId)!;
      const attendu = Math.ceil(((10 - avant.moyenne!) * totalCredits / ec.credits / 0.7) * 100 - 1e-6) / 100;
      expect(m.points).toBeCloseTo(attendu, 9);
      expect(m.examen).toBe(avant.ecs.find((x) => x.id === m.ecId)!.ef);
    }
    // Calcul sans effet : aucune note n'a bougé.
    expect(JSON.stringify(S.getNotes())).toBe(notesAvant);
    expect(ueDe(awa.id).moyenne).toBe(avant.moyenne);
  });

  it("suit les formules du règlement de l'année (note plancher comprise)", async () => {
    const { e, R, ue, ecs } = await preparer();
    const Rg = await import("@/data/reglementCalculStore");
    const awa = e.inscrire("Awa", "SECK");
    const [ec1, ec2, ...autres] = ecs;
    e.noter(awa.id, ec1.id, "devoir", 16, 30); e.noter(awa.id, ec1.id, "examen", 15, 70);
    e.noter(awa.id, ec2.id, "devoir", 7, 30); e.noter(awa.id, ec2.id, "examen", 6, 70);
    autres.forEach((ec) => { e.noter(awa.id, ec.id, "devoir", 15, 30); e.noter(awa.id, ec.id, "examen", 15, 70); });
    // 40 % / 60 % ; UE acquise dès 9,5 si aucune matière sous 7.
    expect(Rg.enregistrerReglement({ nom: "Essai", annee: ANNEE_TEST, filiereIds: [e.classe.filiereId], formules: {
      noteEc: "DEVOIR × 0,4 + EXAMEN_RETENU × 0,6",
      creditsUe: "SI(ET(MOYENNE_UE >= 9,5 ; NOTE_MIN >= 7) ; CREDITS_UE ; 0)",
    } }, undefined, "Test").ok).toBe(true);
    const modules = R.pointsPourValiderUe(awa.id, e.classe.id, "S5", ue.id);
    // ec2 vaut 7 × 0,4 + 6 × 0,6 = 6,4 : il lui faut 0,6 de moyenne, soit 1 point d'examen.
    expect(modules.find((m) => m.ecId === ec2.id)!.points).toBeCloseTo(1, 9);
    // Relever un autre module ne lève jamais la note plancher d'ec2.
    expect(modules.find((m) => m.ecId === ec1.id)!.impossible).toBe(true);
  });

  it("signale quand même la note maximale à l'examen ne suffirait pas", async () => {
    const { e, R, ue, noterUe } = await preparer();
    const fatou = e.inscrire("Fatou", "SOW");
    noterUe(fatou.id, [[0, 0]]);
    const modules = R.pointsPourValiderUe(fatou.id, e.classe.id, "S5", ue.id);
    expect(modules.every((m) => m.impossible && m.points === undefined)).toBe(true);
  });

  it("liste les étudiants à partir du seuil, du plus proche au plus éloigné de la validation", async () => {
    const { e, R, ue, noterUe, fiche } = await preparer();
    const C = await import("@/data/curriculumStore");
    const awa = e.inscrire("Awa", "SECK"); noterUe(awa.id, [[10, 9.5]]);
    const ousmane = e.inscrire("Ousmane", "DIALLO"); noterUe(ousmane.id, [[9, 8.5]]);
    const fatou = e.inscrire("Fatou", "SOW"); noterUe(fatou.id, [[5, 4]]);
    const mamadou = e.inscrire("Mamadou", "KANE"); noterUe(mamadou.id, [[12, 11]]);
    const ibrahima = e.inscrire("Ibrahima", "FALL");
    const etudiants = [awa, ousmane, fatou, mamadou, ibrahima].map(fiche);

    const tous = R.candidatsRepechage({ classeId: e.classe.id, semestreAlias: "S5", ueId: ue.id, etudiants });
    // UE acquise (Mamadou) et UE sans moyenne (Ibrahima, pas encore noté) : rien à repêcher.
    expect(tous.map((c) => c.nom)).toEqual(["SECK", "DIALLO", "SOW"]);
    expect(tous[0].meilleur?.points).toBeGreaterThan(0);

    const aPartirDe85 = R.candidatsRepechage({ classeId: e.classe.id, semestreAlias: "S5", ueId: ue.id, etudiants, seuil: 8.5 });
    expect(aPartirDe85.map((c) => c.nom)).toEqual(["SECK", "DIALLO"]);

    // Seuil propre à l'UE quand l'écran n'en saisit pas.
    const u = C.getUeById(ue.id)!;
    C.upsertUe({ code: u.code, libelle: u.libelle, credits: u.credits, filiere: u.filiere, filiereId: u.filiereId, niveau: u.niveau, semestre: u.semestre, type: u.type, obligatoire: u.obligatoire, seuilRepechage: 9 }, u.id);
    expect(R.seuilRepechageEffectif(ue.id)).toBe(9);
    expect(R.seuilRepechageEffectif(ue.id, 8)).toBe(8);
    expect(R.candidatsRepechage({ classeId: e.classe.id, semestreAlias: "S5", ueId: ue.id, etudiants, seuil: R.seuilRepechageEffectif(ue.id) }).map((c) => c.nom)).toEqual(["SECK"]);
  });

  it("repêche plusieurs étudiants avec un motif : l'UE est acquise, la vraie moyenne reste", async () => {
    const { e, R, S, ue, noterUe, ueDe, fiche } = await preparer();
    const Rep = await import("@/data/repechageStore");
    const awa = e.inscrire("Awa", "SECK"); noterUe(awa.id, [[10, 9.5]]);
    const ousmane = e.inscrire("Ousmane", "DIALLO"); noterUe(ousmane.id, [[9, 8.5]]);
    const etudiants = [awa, ousmane].map(fiche);
    const sem = e.semestreDe("S5");
    const candidats = R.candidatsRepechage({ classeId: e.classe.id, semestreAlias: "S5", ueId: ue.id, etudiants });
    const moyennes = candidats.map((c) => c.moyenne);
    const notesAvant = JSON.stringify(S.getNotes());
    const base = { classeId: e.classe.id, semestreId: sem.id, semestreAlias: "S5", ueId: ue.id, ueLibelle: ue.libelle, candidats, decidePar: e.admin.id, majDeliberation: true };

    expect(R.repecherEtudiants({ ...base, motif: "  " })).toEqual({ repeches: 0, refus: ["Indiquez le motif de la décision du jury."] });
    expect(R.repecherEtudiants({ ...base, motif: "Étudiants assidus, aucune absence" })).toEqual({ repeches: 2, refus: [] });

    for (const [i, c] of candidats.entries()) {
      const u = ueDe(c.etudiantId);
      expect(u.validee).toBe(true);
      expect(u.valideeParJury?.motif).toBe("Étudiants assidus, aucune absence");
      expect(u.moyenne).toBe(moyennes[i]);
      expect(u.creditsObtenus).toBe(u.credits);
    }
    expect(JSON.stringify(S.getNotes())).toBe(notesAvant);
    expect(Rep.getRepechages()).toHaveLength(2);
    // Toujours listés, marqués repêchés, même sous le seuil ; un second repêchage est refusé.
    const apres = R.candidatsRepechage({ classeId: e.classe.id, semestreAlias: "S5", ueId: ue.id, etudiants, seuil: 9.9 });
    expect(apres.every((c) => c.repechage?.motif === "Étudiants assidus, aucune absence")).toBe(true);
    // Les points restent ceux des vraies notes : le repêchage ne les efface pas.
    expect(apres.every((c) => (c.meilleur?.points ?? 0) > 0)).toBe(true);
    expect(R.repecherEtudiants({ ...base, candidats: candidats.slice(0, 1), motif: "Encore" }).refus).toEqual(["Awa SECK : Cette UE est déjà repêchée."]);
  });

  it("refuse tant que le jury de la session est clôturé, et met à jour la délibération ouverte", async () => {
    const { e, R, ue, noterUe, fiche } = await preparer();
    const D = await import("@/data/deliberationStore");
    const Rv = await import("@/data/reglesValidationStore");
    const awa = e.inscrire("Awa", "SECK"); noterUe(awa.id, [[10, 9.5]]);
    e.uesDu("S5").slice(1).forEach((u) => e.ecsDe(u.id).forEach((ec) => { e.noter(awa.id, ec.id, "devoir", 15, 30); e.noter(awa.id, ec.id, "examen", 15, 70); }));
    const sem = e.semestreDe("S5");
    const d = D.chargerDeliberation({ filiereId: e.classe.filiereId, filiere: e.classe.filiere, annee: ANNEE_TEST, niveauAlias: "L3", niveauLabel: "Licence 3", classeId: e.classe.id, classe: e.classe.nom, semestreId: sem.id, semestreAlias: "S5", semestreLabel: "Semestre 5 (S5)", etudiants: [{ id: awa.id, prenom: "Awa", nom: "SECK", matricule: awa.matricule }], regle: Rv.getRegleValidation(e.classe.filiereId, "semestre")!, effectuePar: "Test" });
    const creditsAvant = d.lignes[0].creditsObtenus;
    const candidats = R.candidatsRepechage({ classeId: e.classe.id, semestreAlias: "S5", ueId: ue.id, etudiants: [fiche(awa)] });
    const base = { classeId: e.classe.id, semestreId: sem.id, semestreAlias: "S5", ueId: ue.id, ueLibelle: ue.libelle, candidats, motif: "Assiduité", decidePar: e.admin.id, majDeliberation: true };

    D.cloturerDeliberation(d.id);
    expect(R.juryDeLaSession(e.classe.id, sem.id).cloture).toBe(true);
    expect(R.repecherEtudiants(base).repeches).toBe(0);

    D.reouvrirDeliberation(d.id);
    expect(R.repecherEtudiants(base).repeches).toBe(1);
    expect(D.getDeliberationById(d.id)!.lignes[0].creditsObtenus).toBe(creditsAvant + ue.credits);
  });
});
