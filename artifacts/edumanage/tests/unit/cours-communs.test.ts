import { describe, expect, it } from "vitest";
import { ANNEE_TEST, preparerEtablissement } from "../fixtures/etablissement";

/** Cours communs entre les options MO et RH du L3 Sciences de gestion : EC déclarés communs, une
 * séance commune (une séance par classe, une même clé), un cahier par classe, le professeur payé
 * une fois. Données fictives uniquement. */

const LUNDI = "2026-01-05";

async function etablissement() {
  const e = await preparerEtablissement();
  const F = await import("@/data/filiereStore");
  const N = await import("@/data/niveauStore");
  const O = await import("@/data/optionNiveauStore");
  const P = await import("@/data/pointageStore");
  const A = await import("@/data/coursCommunsActions");
  const lsg = F.getFilieres().find((f) => f.code === "LSG")!;
  const l3 = N.getNiveaux().find((n) => n.filiereId === lsg.id && n.alias === "L3")!;
  const mo = O.ajouterOption(lsg.id, l3.id, { code: "MO", intitule: "Management des Organisations" });
  const rh = O.ajouterOption(lsg.id, l3.id, { code: "RH", intitule: "Gestion des Ressources Humaines" });
  const classe = (code: string, optionId: string, nom = e.S.nomClasseStandard("LSG", "L3", ANNEE_TEST, code)) =>
    e.St.upsertClasse({ nom, filiereId: lsg.id, niveauId: l3.id, optionId, max: 40, annee: ANNEE_TEST });
  const classeMo = classe("MO", mo.id);
  const classeRh = classe("RH", rh.id);
  const [, u2, u3] = e.C.getUes().filter((u) => u.filiereId === lsg.id && u.niveau === "L3" && u.semestre === "S5").sort((a, b) => a.code.localeCompare(b.code));
  const ueMo = e.C.upsertUe({ ...u2, optionId: mo.id }, u2.id);
  const ueRh = e.C.upsertUe({ ...u3, optionId: rh.id }, u3.id);
  const ec = (code: string, libelle: string, ueId: string, volCm: number) =>
    e.C.upsertEc({ code, libelle, ueId, credits: 2, volCm, volTd: 0, volTp: 0, volTpe: 0, responsable: "" });
  const anglaisMo = ec("3GESMO1503", "Anglais des Affaires 3", ueMo.id, 4);
  const anglaisRh = ec("3GESRH1503", "ANGLAIS des affaires 3", ueRh.id, 2);
  const paieRh = ec("3GESRH1505", "Gestion de la paie", ueRh.id, 30);
  const salles = e.St.getSalles();
  const creneau = { ecId: anglaisMo.id, classeId: classeMo.id, salleId: salles[0].id, prof: "Mamadou KANE", profId: e.prof.id, jour: 1, semaineDu: LUNDI, heureDebut: "08:00", heureFin: "10:00", type: "CM" };
  return { ...e, P, A, lsg, mo, rh, classe, classeMo, classeRh, ueMo, ueRh, anglaisMo, anglaisRh, paieRh, salles, creneau };
}

type Etab = Awaited<ReturnType<typeof etablissement>>;

/** Anglais des Affaires 3 déclaré commun, puis une séance commune MO + RH (lundi 8 h par défaut). */
function seanceCommune(x: Etab, jour = 1) {
  expect(x.A.associerEcsCommuns([x.anglaisMo.id, x.anglaisRh.id]).ok).toBe(true);
  const r = x.S.addSeance({ ...x.creneau, jour, communAvec: [{ classeId: x.classeRh.id, ecId: x.anglaisRh.id }] });
  expect(r.conflicts).toEqual([]);
  return r.seances!;
}

describe("Cours communs : règles pures", () => {
  it("propose les EC de même intitulé dans des options différentes du même semestre", async () => {
    const x = await etablissement();
    const { suggestionsCoursCommuns, normaliserLibelle } = await import("@/lib/coursCommuns");
    expect(normaliserLibelle("ANGLAIS des affaires  3.")).toBe("anglais des affaires 3");
    const avant = suggestionsCoursCommuns(x.C.getUes(), x.C.getEcs());
    expect(avant.map((s) => [s.libelle, s.semestre, s.ecs.map((e) => e.id).sort(), s.declare])).toEqual([
      ["Anglais des Affaires 3", "S5", [x.anglaisMo.id, x.anglaisRh.id].sort(), false],
    ]);
    x.A.associerEcsCommuns([x.anglaisMo.id, x.anglaisRh.id]);
    expect(suggestionsCoursCommuns(x.C.getUes(), x.C.getEcs())[0].declare).toBe(true);
  });

  it("refuse un cours commun dans une même option, au tronc commun ou sur deux semestres", async () => {
    const x = await etablissement();
    const { motifRefusCoursCommun } = await import("@/lib/coursCommuns");
    const ues = x.C.getUes();
    const ecs = () => x.C.getEcs();
    expect(motifRefusCoursCommun([x.anglaisMo.id], ues, ecs())).toMatch(/au moins deux/);
    expect(motifRefusCoursCommun([x.anglaisRh.id, x.paieRh.id], ues, ecs())).toMatch(/un seul EC par option/);
    const tronc = ues.find((u) => u.filiereId === x.lsg.id && u.niveau === "L3" && u.semestre === "S5" && !u.optionId)!;
    const bureautique = x.C.upsertEc({ code: "1TC", libelle: "Bureautique", ueId: tronc.id, credits: 2, volCm: 10, volTd: 0, volTp: 0, volTpe: 0, responsable: "" });
    expect(motifRefusCoursCommun([x.anglaisMo.id, bureautique.id], ues, ecs())).toMatch(/tronc commun/);
    const s6Rh = x.C.upsertUe({ code: "GESRH1601", libelle: "Spécifique RH S6", credits: 6, filiere: "LSG", filiereId: x.lsg.id, niveau: "L3", semestre: "S6", type: "", obligatoire: true, optionId: x.rh.id });
    const gapRh = x.C.upsertEc({ code: "1GESRH1601", libelle: "Gestion administrative et prévisionnelle des RH", ueId: s6Rh.id, credits: 2, volCm: 20, volTd: 0, volTp: 0, volTpe: 0, responsable: "" });
    expect(motifRefusCoursCommun([x.anglaisMo.id, gapRh.id], ues.concat(s6Rh), ecs())).toMatch(/même semestre/);
    // Des intitulés différents sont permis, dans le même semestre.
    expect(motifRefusCoursCommun([x.anglaisMo.id, x.paieRh.id], ues, ecs())).toBeNull();
  });

  it("une classe rejoint la séance d'une autre si elle suit le même EC ou un EC déclaré commun", async () => {
    const x = await etablissement();
    const { partenairesPossibles } = await import("@/lib/coursCommuns");
    const partenaires = () => partenairesPossibles(x.C.getEcs().find((e) => e.id === x.anglaisMo.id)!, x.classeMo.id, x.C.getUes(), x.C.getEcs(), x.St.getClasses())
      .map((p) => [p.classe.nom, p.ec.id]);
    expect(partenaires()).toEqual([]);
    x.A.associerEcsCommuns([x.anglaisMo.id, x.anglaisRh.id]);
    expect(partenaires()).toEqual([["LSG3-RH-25/26", x.anglaisRh.id]]);
    // Un second groupe MO suit le même EC.
    x.classe("MO", x.mo.id, "LSG3-MO-B-25/26");
    expect(partenaires()).toEqual([["LSG3-MO-B-25/26", x.anglaisMo.id], ["LSG3-RH-25/26", x.anglaisRh.id]]);
  });

  it("séances d'un groupe : la séance payée est celle de plus petit identifiant, une par groupe pour le professeur", async () => {
    const { estSeanceCommune, estSeancePayee, seancesDuGroupe, uneSeanceParGroupe } = await import("@/lib/coursCommuns");
    const seances = [
      { id: "se-1-1", seanceCommune: "se-1" },
      { id: "se-2" },
      { id: "se-1-2", seanceCommune: "se-1" },
      { id: "se-3-1", seanceCommune: "se-3" },
    ];
    // La séance « se-1 » (MO) a été annulée : se-1-1 et se-1-2 gardent le cours commun.
    expect(seancesDuGroupe(seances[2], seances).map((s) => s.id)).toEqual(["se-1-1", "se-1-2"]);
    expect(seances.map((s) => estSeancePayee(s, seances))).toEqual([true, true, false, true]);
    expect(seances.map((s) => estSeanceCommune(s, seances))).toEqual([true, false, true, false]);
    expect(uneSeanceParGroupe(seances).map((s) => s.id)).toEqual(["se-1-1", "se-2", "se-3-1"]);
  });

  it("le miroir n'envoie jamais un cours commun en deux fois", async () => {
    const { enPaquets } = await import("@/lib/miroirServeur");
    const l = (id: string, g?: string) => ({ id, seance_commune: g ?? null });
    const lignes = [l("a"), l("b", "g"), l("c"), l("d", "g"), l("e", "g")];
    const paquets = enPaquets(lignes, (x) => String(x.seance_commune ?? x.id), 3);
    expect(paquets.map((p) => p.map((x) => x.id))).toEqual([["a"], ["b", "d", "e"], ["c"]]);
    expect(enPaquets(lignes, undefined, 2).map((p) => p.length)).toEqual([2, 2, 1]);
  });
});

describe("Cours communs : emploi du temps", () => {
  it("une séance commune : une séance par classe, même clé, sans conflit entre elles", async () => {
    const x = await etablissement();
    const [mo, rh] = seanceCommune(x);
    expect([mo.classe, rh.classe]).toEqual(["LSG3-MO-25/26", "LSG3-RH-25/26"]);
    expect([mo.seanceCommune, rh.seanceCommune]).toEqual([mo.id, mo.id]);
    expect([mo.ec, rh.ec, rh.salleId, rh.profId]).toEqual(["Anglais des Affaires 3", "ANGLAIS des affaires 3", x.salles[0].id, x.prof.id]);
    // Une autre classe ne prend ni la salle ni le professeur du cours commun.
    const conflits = x.S.addSeance({ ...x.creneau, classeId: x.classe("MO", x.mo.id, "LSG3-MO-B-25/26").id }).conflicts.map((c) => c.type).sort();
    expect(conflits).toEqual(["prof", "salle"]);
  });

  it("refuse une classe dont le cours n'est pas déclaré commun", async () => {
    const x = await etablissement();
    const r = x.S.addSeance({ ...x.creneau, communAvec: [{ classeId: x.classeRh.id, ecId: x.paieRh.id }] });
    expect(r.conflicts).toEqual([expect.objectContaining({ type: "commun", label: expect.stringMatching(/Gestion de la paie .* n'est pas déclaré commun/) })]);
    expect(x.S.getSeances()).toEqual([]);
  });

  it("déplacer ou modifier le cours commun le change pour toutes ses classes", async () => {
    const x = await etablissement();
    const [mo, rh] = seanceCommune(x);
    expect(x.S.updateSeancePosition(rh.id, 2, "10:00", "12:00").ok).toBe(true);
    const creneaux = () => x.S.getSeances().map((s) => `${s.classe} ${s.jour} ${s.heureDebut}-${s.heureFin} ${s.salleId}`);
    expect(creneaux()).toEqual([`LSG3-MO-25/26 2 10:00-12:00 ${x.salles[0].id}`, `LSG3-RH-25/26 2 10:00-12:00 ${x.salles[0].id}`]);
    expect(x.S.modifierSeance(mo.id, { ...x.creneau, salleId: x.salles[1].id, jour: 3 }, x.admin.id).ok).toBe(true);
    expect(creneaux()).toEqual([`LSG3-MO-25/26 3 08:00-10:00 ${x.salles[1].id}`, `LSG3-RH-25/26 3 08:00-10:00 ${x.salles[1].id}`]);
  });

  it("annuler pour une seule classe : les autres gardent le cours, la dernière redevient ordinaire", async () => {
    const x = await etablissement();
    const moB = x.classe("MO", x.mo.id, "LSG3-MO-B-25/26");
    x.A.associerEcsCommuns([x.anglaisMo.id, x.anglaisRh.id]);
    const { seances } = x.S.addSeance({ ...x.creneau, communAvec: [{ classeId: moB.id, ecId: x.anglaisMo.id }, { classeId: x.classeRh.id, ecId: x.anglaisRh.id }] });
    const [mo, moBis, rh] = seances!;
    const { estSeanceCommune, estSeancePayee } = await import("@/lib/coursCommuns");
    expect(x.S.annulerSeance(mo.id, "", x.admin.id, { seulementCetteClasse: true }).ok).toBe(true);
    const restantes = () => x.S.getSeances();
    expect(restantes().map((s) => [s.classe, s.seanceCommune])).toEqual([["LSG3-MO-B-25/26", mo.id], ["LSG3-RH-25/26", mo.id]]);
    expect(restantes().map((s) => [estSeanceCommune(s, restantes()), estSeancePayee(s, restantes())])).toEqual([[true, true], [true, false]]);
    expect(x.S.annulerSeance(moBis.id, "", x.admin.id, { seulementCetteClasse: true }).ok).toBe(true);
    expect(restantes()).toEqual([expect.objectContaining({ id: rh.id, classe: "LSG3-RH-25/26" })]);
    expect(restantes()[0].seanceCommune).toBeUndefined();
    // Annuler sans préciser : tout le cours commun.
    const autre = seanceCommune(x, 2);
    expect(x.S.annulerSeance(autre[1].id, "", x.admin.id).ok).toBe(true);
    expect(restantes().map((s) => s.id)).toEqual([rh.id]);
  });

  it("dupliquer la semaine garde les cours communs, avec une nouvelle clé", async () => {
    const x = await etablissement();
    const [mo] = seanceCommune(x);
    expect(x.S.dupliquerSemaine(LUNDI, "2026-01-12")).toBe(2);
    const copies = x.S.getSeances().filter((s) => s.semaineDu === "2026-01-12");
    expect(new Set(copies.map((s) => s.seanceCommune)).size).toBe(1);
    expect(copies[0].seanceCommune).not.toBe(mo.id);
    expect(copies.map((s) => s.id)).toContain(copies[0].seanceCommune);
  });

  it("suivi des heures par classe et par type, et alerte quand une séance dépasse le prévu", async () => {
    const x = await etablissement();
    seanceCommune(x);
    const { heuresCoursParType, alerteDepassement } = await import("@/lib/coursCommuns");
    const heures = (ecId: string, classeId: string) =>
      heuresCoursParType(x.C.getEcs().find((e) => e.id === ecId)!, classeId, ANNEE_TEST, x.S.getSeances(), x.P.getPointages());
    // 2 h de CM planifiées pour chaque classe : MO prévoit 4 h, RH 2 h.
    expect(heures(x.anglaisMo.id, x.classeMo.id).CM).toEqual({ prevu: 4, planifie: 2, effectue: 0 });
    expect(heures(x.anglaisRh.id, x.classeRh.id).CM).toEqual({ prevu: 2, planifie: 2, effectue: 0 });
    expect(alerteDepassement("LSG3-MO-25/26", "CM", heures(x.anglaisMo.id, x.classeMo.id), 2)).toBeNull();
    expect(alerteDepassement("LSG3-RH-25/26", "CM", heures(x.anglaisRh.id, x.classeRh.id), 2))
      .toBe("LSG3-RH-25/26 : CM prévu 2 h, déjà planifié 2 h — cette séance de 2 h dépasse de 2 h.");
    // Le tableau de l'écran « Cours communs » : une ligne par classe.
    const lignes = x.A.heuresDesClasses(x.C.getEcs().filter((e) => e.coursCommun), ANNEE_TEST);
    expect(lignes.map((l) => [l.classe.nom, l.heures.CM.planifie])).toEqual([["LSG3-MO-25/26", 2], ["LSG3-RH-25/26", 2]]);
  });

  it("un EC ne quitte pas son cours commun tant qu'une séance commune le réunit à un autre", async () => {
    const x = await etablissement();
    const [mo] = seanceCommune(x);
    expect(x.A.retirerEcDuCoursCommun(x.anglaisRh.id)).toEqual({ ok: false, motif: expect.stringMatching(/1 séance\(s\) commune\(s\)/) });
    x.S.annulerSeance(mo.id, "", x.admin.id);
    expect(x.A.retirerEcDuCoursCommun(x.anglaisRh.id)).toEqual({ ok: true });
    // Le dernier EC restant n'est plus commun non plus.
    expect(x.C.getEcs().filter((e) => e.coursCommun)).toEqual([]);
  });
});

describe("Cours communs : cahier, assiduité et paiement", () => {
  async function coursTenu() {
    const x = await etablissement();
    const [mo, rh] = seanceCommune(x);
    const inscrire = (prenom: string, nom: string, classe: typeof x.classeMo) => x.S.registerNewEtudiant(
      { prenom, nom, sexe: "F", dateNaissance: "2003-01-01", email: `${prenom.toLowerCase()}@test.sn`, filiereId: classe.filiereId, classeId: classe.id, niveau: classe.niveau, statut: "inscrit", annee: ANNEE_TEST, soldeDu: 0, inscriptionUniquePayee: true, motDePasse: "Provisoire1" },
      x.S.allocateMatricule(classe.filiere, ANNEE_TEST),
    );
    const awa = inscrire("Awa", "SECK", x.classeMo);
    const ousmane = inscrire("Ousmane", "DIALLO", x.classeRh);
    const cahiers = x.S.submitCahierCoursCommun({
      seanceId: mo.id, prof: "Mamadou KANE", date: LUNDI, sujet: "Business correspondence", resume: "Lettres commerciales", etatSeance: "realisee",
      presencesParSeance: {
        [mo.id]: [{ etudiantId: awa.id, nom: "Awa SECK", statut: "present" }],
        [rh.id]: [{ etudiantId: ousmane.id, nom: "Ousmane DIALLO", statut: "absent" }],
      },
    });
    return { ...x, mo, rh, awa, ousmane, cahiers };
  }

  it("un seul formulaire du professeur donne un cahier par classe, avec l'appel de la classe", async () => {
    const x = await coursTenu();
    expect(x.cahiers.map((c) => [c.classe, c.statut, c.presences.map((p) => `${p.nom} ${p.statut}`)])).toEqual([
      ["LSG3-MO-25/26", "soumis", ["Awa SECK present"]],
      ["LSG3-RH-25/26", "soumis", ["Ousmane DIALLO absent"]],
    ]);
    expect(x.S.nombreCahiersFreres(x.cahiers[1].id)).toBe(1);
    // Le cours a eu lieu : il ne s'annule plus, même pour une seule classe.
    expect(x.S.annulerSeance(x.rh.id, "", x.admin.id, { seulementCetteClasse: true }).ok).toBe(false);
  });

  it("valider un cahier valide ceux des autres classes : deux pointages, un seul payé", async () => {
    const x = await coursTenu();
    x.S.validateCahier(x.cahiers[1].id, x.admin.id, true);
    expect(x.S.getCahiers().filter((c) => x.cahiers.some((k) => k.id === c.id)).map((c) => c.statut)).toEqual(["valide", "valide"]);
    const pointages = x.P.getPointages();
    expect(pointages.map((p) => [p.classeId, p.volumePointe, x.P.pointageRemunere(p)])).toEqual(expect.arrayContaining([
      [x.classeMo.id, 2, true],
      [x.classeRh.id, 2, false],
    ]));
    expect(pointages).toHaveLength(2);
    // Chaque classe compte ses heures effectuées.
    const { heuresCoursParType } = await import("@/lib/coursCommuns");
    const rh = x.C.getEcs().find((e) => e.id === x.anglaisRh.id)!;
    expect(heuresCoursParType(rh, x.classeRh.id, ANNEE_TEST, x.S.getSeances(), pointages).CM.effectue).toBe(2);
    // Le décompte ne retient que le pointage payé.
    for (const p of pointages) x.P.updatePointageStatut(p.id, "valide");
    const T = await import("@/data/teacherStore");
    const Rt = await import("@/data/teacherRateStore");
    const { getTeacherCourseStatuses } = await import("@/data/teacherCourseStatusStore");
    const { analyserDecompteTauxHoraire } = await import("@/lib/decompteEligibility");
    const prof = T.getTeachers().find((t) => t.id === x.prof.id)!;
    const analyse = analyserDecompteTauxHoraire(prof, x.S.getSeances(), x.C.getEcs(), x.C.getUes(), x.St.getClasses(), ANNEE_TEST, Rt.getTeacherRates(), getTeacherCourseStatuses(), x.P.getPointages(), new Set());
    expect(analyse.diagnostic.coursCommun).toBe(1);
    expect(analyse.lines.map((l) => [l.classeId, l.duree])).toEqual([[x.classeMo.id, 2]]);
  });
});
