import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { ANNEE_TEST, preparerEtablissement } from "../fixtures/etablissement";

/** Options d'un niveau (L3 Sciences de Gestion : MO « Management des Organisations », RH « Gestion
 * des Ressources Humaines ») : une classe par option, des UE de tronc commun et des UE d'option,
 * chaque classe ne suivant que le tronc commun et son option. Données fictives uniquement. */

async function etablissement() {
  vi.resetModules();
  const e = await preparerEtablissement();
  const F = await import("@/data/filiereStore");
  const N = await import("@/data/niveauStore");
  const O = await import("@/data/optionNiveauStore");
  const lsg = F.getFilieres().find((f) => f.code === "LSG")!;
  const niveauDe = (alias: string) => N.getNiveaux().find((n) => n.filiereId === lsg.id && n.alias === alias)!;
  const l3 = niveauDe("L3");
  const mo = O.ajouterOption(lsg.id, l3.id, { code: "mo", intitule: "Management des Organisations" });
  const rh = O.ajouterOption(lsg.id, l3.id, { code: "RH", intitule: "Gestion des Ressources Humaines" });
  return { ...e, F, N, O, lsg, l3, niveauDe, mo, rh };
}

/** Crée les classes LSG3-MO et LSG3-RH de l'année de test. */
function classesOptions(x: Awaited<ReturnType<typeof etablissement>>) {
  const classeMo = x.St.upsertClasse({ nom: x.S.nomClasseStandard("LSG", "L3", ANNEE_TEST, x.mo.code), filiereId: x.lsg.id, niveauId: x.l3.id, optionId: x.mo.id, max: 40, annee: ANNEE_TEST });
  const classeRh = x.St.upsertClasse({ nom: x.S.nomClasseStandard("LSG", "L3", ANNEE_TEST, x.rh.code), filiereId: x.lsg.id, niveauId: x.l3.id, optionId: x.rh.id, max: 40, annee: ANNEE_TEST });
  return { classeMo, classeRh };
}

function inscrireDans(x: Awaited<ReturnType<typeof etablissement>>, prenom: string, nom: string, classe: { id: string; filiereId: string; niveau: string; filiere: string }) {
  return x.S.registerNewEtudiant(
    { prenom, nom, sexe: "M", dateNaissance: "2003-01-01", email: `${prenom.toLowerCase()}.${nom.toLowerCase()}@test.sn`, filiereId: classe.filiereId, classeId: classe.id, niveau: classe.niveau, statut: "inscrit", annee: ANNEE_TEST, soldeDu: 0, inscriptionUniquePayee: true, motDePasse: "Provisoire1" },
    x.S.allocateMatricule(classe.filiere, ANNEE_TEST),
  );
}

describe("Options d'un niveau", () => {
  it("se déclarent avec un code unique dans le niveau et un intitulé", async () => {
    const x = await etablissement();
    expect(x.mo.code).toBe("MO");
    expect(x.O.optionsDuNiveau(x.l3.id).map((o) => o.code)).toEqual(["MO", "RH"]);
    expect(() => x.O.ajouterOption(x.lsg.id, x.l3.id, { code: " Mo ", intitule: "Autre" })).toThrow(/déjà pris/);
    expect(() => x.O.ajouterOption(x.lsg.id, x.l3.id, { code: "M-O", intitule: "Autre" })).toThrow(/lettres et des chiffres/);
    expect(() => x.O.ajouterOption(x.lsg.id, x.l3.id, { code: "FIN", intitule: " " })).toThrow(/intitulé/);
    // Un autre niveau peut réutiliser le code.
    expect(x.O.ajouterOption(x.lsg.id, x.niveauDe("L2").id, { code: "MO", intitule: "Essai" }).code).toBe("MO");
  });

  it("donnent une classe par option, au nom standard LSG3-MO-25/26", async () => {
    const x = await etablissement();
    const { classeMo, classeRh } = classesOptions(x);
    expect(classeMo.nom).toBe("LSG3-MO-25/26");
    expect(classeRh.nom).toBe("LSG3-RH-25/26");
    expect(x.St.findClassePedagogique(x.lsg.id, "L3", ANNEE_TEST, x.rh.id)?.id).toBe(classeRh.id);
    // Sans option demandée : seule une classe sans option répond (celle d'avant les options).
    expect(x.St.findClassePedagogique(x.lsg.id, "L3", ANNEE_TEST)?.optionId).toBeUndefined();
    expect(x.S.nomClasseStandard("LPIG", "L2", ANNEE_TEST)).toBe("LPIG2-25/26");
  });

  it("le bulletin d'une classe ne compte que le tronc commun et les UE de son option", async () => {
    const x = await etablissement();
    const { classeMo, classeRh } = classesOptions(x);
    const [u1, u2, u3] = x.C.getUes().filter((u) => u.filiereId === x.lsg.id && u.semestre === "S5").sort((a, b) => a.code.localeCompare(b.code));
    x.C.upsertUe({ ...u2, optionId: x.mo.id }, u2.id);
    x.C.upsertUe({ ...u3, optionId: x.rh.id }, u3.id);
    const awa = inscrireDans(x, "Awa", "SECK", classeMo);
    const ousmane = inscrireDans(x, "Ousmane", "DIALLO", classeRh);
    const { computeBulletin } = await import("@/data/bulletinEngine");
    const uesDe = (etudiantId: string, classeId: string) => computeBulletin(etudiantId, classeId, x.lsg.id, "L3", "S5").ues.map((u) => u.code).sort();
    expect(uesDe(awa.id, classeMo.id)).toEqual([u1.code, u2.code]);
    expect(uesDe(ousmane.id, classeRh.id)).toEqual([u1.code, u3.code]);
    const { ueConcerneClasse } = x.O;
    expect(ueConcerneClasse({ optionId: x.mo.id }, classeRh)).toBe(false);
    expect(ueConcerneClasse({}, classeRh)).toBe(true);
  });

  it("l'inscription dans la classe d'une option donne la spécialité ; une classe sans option est refusée", async () => {
    const x = await etablissement();
    const { classeMo } = classesOptions(x);
    const l2 = x.St.findClassePedagogique(x.lsg.id, "L2", ANNEE_TEST)!;
    const fatou = inscrireDans(x, "Fatou", "SOW", l2);
    // Déjà inscrite cette année en L2 : un changement de classe est une correction.
    const ins = x.S.registerInscriptionCorrection({ etudiantId: fatou.id, annee: ANNEE_TEST, filiereId: x.lsg.id, classeId: classeMo.id, niveau: "L3", statut: "actif" }, "Changement de niveau");
    expect(ins.specialite).toBe("Management des Organisations");
    expect(ins.classe).toBe("LSG3-MO-25/26");
    const sansOption = x.St.findClassePedagogique(x.lsg.id, "L3", ANNEE_TEST)!;
    expect(() => x.S.registerReinscription({ etudiantId: fatou.id, annee: ANNEE_TEST, filiereId: x.lsg.id, classeId: sansOption.id, niveau: "L3", statut: "actif" }))
      .toThrow(/classe d'une option \(MO ou RH\)/);
  });

  it("à l'ouverture d'année, le redoublant garde son option et l'étudiant qui monte en L3 la choisira", async () => {
    const x = await etablissement();
    const { classeMo } = classesOptions(x);
    const l2 = x.St.findClassePedagogique(x.lsg.id, "L2", ANNEE_TEST)!;
    const mamadou = inscrireDans(x, "Mamadou", "KANE", l2);
    const ibrahima = inscrireDans(x, "Ibrahima", "FALL", classeMo);
    const annee = x.S.getAnneesAcademiques().find((a) => a.libelle === ANNEE_TEST)!;
    const resultat = x.S.ouvrirAnneeSuivante(annee.id, (e) => (e.id === ibrahima.id ? "meme_niveau" : e.id === mamadou.id ? "monter" : "exclure"));
    expect(resultat.optionAChoisir).toBe(1);
    const insMamadou = x.S.getInscriptionsByEtudiant(mamadou.id).filter((i) => i.annee === "2026-2027");
    expect(insMamadou).toMatchObject([{ niveau: "L3", classeId: "", statut: "preinscrit" }]);
    const insIbrahima = x.S.getInscriptionsByEtudiant(ibrahima.id).find((i) => i.annee === "2026-2027")!;
    expect(insIbrahima.classe).toBe("LSG3-MO-26/27");
    expect(insIbrahima.specialite).toBe("Management des Organisations");
    expect(x.St.getClasseById(insIbrahima.classeId)?.optionId).toBe(x.mo.id);
  });
});

// ——— Maquette ———

type Ligne = (string | number)[];
const TITRES: Ligne = ["Code UE", "Unités d'enseignements", "Eléments constitutifs d'unité", "CM", "TD", "TP", "TPE", "VHT", "Crédits"];

/** Une UE : première ligne avec code, intitulé et crédits, les EC suivants sur les lignes dessous. */
function ue(code: string, intitule: string, credits: number, ecs: [string, number, number][]): Ligne[] {
  return ecs.map(([ec, cm, td], i) => (i === 0 ? [code, `${intitule} (Obligatoire)`, ec, cm, td, 0, 10, cm + td + 10, credits] : ["", "", ec, cm, td, 0, 10, cm + td + 10, ""]));
}

function feuille(specialite: string | undefined, blocs: { numero: number; lignes: Ligne[] }[]): XLSX.WorkSheet {
  const aoa: Ligne[] = [["Diplôme : LICENCE EN SCIENCES DE GESTION"]];
  if (specialite) aoa.push([`Spécialité : ${specialite}`]);
  for (const b of blocs) aoa.push([`Semestre ${b.numero}`], TITRES, ...b.lignes, ["Total semestre"]);
  return XLSX.utils.aoa_to_sheet(aoa);
}

function classeur(feuilles: [string, XLSX.WorkSheet][]): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [nom, ws] of feuilles) XLSX.utils.book_append_sheet(wb, ws, nom);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

/** Tronc commun TCO1501 (10 crédits) écrit sous les deux options, une UE propre à chaque option. */
const TRONC: Ligne[] = ue("TCO1501", "Outils de gestion", 10, [["1TCO1501 : Bureautique", 10, 10], ["2TCO1501 : Communication digitale", 10, 5]]);
const MAQUETTE_OPTIONS = () => classeur([
  ["Licence 3 MO", feuille("MANAGEMENT DES ORGANISATIONS", [
    { numero: 5, lignes: [...TRONC, ...ue("XMO1502", "Management stratégique", 20, [["1XMO1502 : Stratégie", 20, 10], ["2XMO1502 : Contrôle de gestion", 20, 10]])] },
    // 2XMO1602 est écrit sous XMO1601 par erreur (il faut 2XMO1601) ; la ligne de XMO1602 est juste.
    { numero: 6, lignes: [
      ...ue("XMO1601", "Pilotage", 15, [["1XMO1601 : Tableaux de bord", 10, 10], ["2XMO1602 : Logiciel de projet", 10, 10]]),
      ...ue("XMO1602", "Prévisions", 15, [["1XMO1602 : Statistiques", 10, 10], ["2XMO1602 : Techniques de prévisions", 10, 10]]),
    ] },
  ])],
  // Pas de ligne « Spécialité » : le code à la fin du nom de la feuille désigne l'option.
  ["Licence 3 RH", feuille(undefined, [
    { numero: 5, lignes: [...TRONC, ...ue("XRH1502", "Fondements des RH", 20, [["1XRH1502 : Stratégies RH", 20, 10], ["2XRH1502 : Droit du travail", 20, 10]])] },
    { numero: 6, lignes: ue("XRH1601", "Gestion des carrières", 30, [["1XRH1601 : Recrutement", 20, 10], ["2XRH1601 : Paie", 20, 10]]) },
  ])],
]);

describe("Maquette d'un niveau à options", () => {
  it("lit une feuille par option, le tronc commun écrit deux fois et les crédits par option", async () => {
    const x = await etablissement();
    const M = await import("@/lib/maquetteImport");
    const a = M.analyserMaquette(M.lireClasseurMaquette(MAQUETTE_OPTIONS()), x.lsg.id);
    const option = (code: string) => a.ues.find((u) => u.code === code)?.optionCode ?? "tronc commun";
    expect(a.ues.map((u) => `${u.code}:${option(u.code)}`).sort()).toEqual([
      "TCO1501:tronc commun", "XMO1502:MO", "XMO1601:MO", "XMO1602:MO", "XRH1502:RH", "XRH1601:RH",
    ]);
    // Le tronc commun n'est compté qu'une fois : ses deux EC, sans doublon.
    expect(a.ues.find((u) => u.code === "TCO1501")!.ecs.map((e) => e.code)).toEqual(["1TCO1501", "2TCO1501"]);
    expect(a.creditsParSemestre).toEqual([
      { semestre: 5, option: "MO", credits: 30 }, { semestre: 5, option: "RH", credits: 30 },
      { semestre: 6, option: "MO", credits: 30 }, { semestre: 6, option: "RH", credits: 30 },
    ]);
    expect(a.avertissements).toEqual([]);
  });

  it("refuse la ligne fautive d'un code d'EC en double, pas la ligne juste qui suit", async () => {
    const x = await etablissement();
    const M = await import("@/lib/maquetteImport");
    const a = M.analyserMaquette(M.lireClasseurMaquette(MAQUETTE_OPTIONS()), x.lsg.id);
    expect(a.refus).toHaveLength(1);
    expect(a.refus[0]).toMatchObject({ feuille: "Licence 3 MO", element: "2XMO1602 : Logiciel de projet" });
    expect(a.refus[0].motif).toMatch(/placé sous l'UE XMO1601 .* par exemple 2XMO1601/);
    expect(a.ues.find((u) => u.code === "XMO1602")!.ecs.map((e) => e.libelle)).toEqual(["Statistiques", "Techniques de prévisions"]);
    expect(a.ues.find((u) => u.code === "XMO1601")!.ecs.map((e) => e.code)).toEqual(["1XMO1601"]);
  });

  it("refuse une spécialité qui n'est pas une option du niveau", async () => {
    const x = await etablissement();
    const M = await import("@/lib/maquetteImport");
    const fichier = classeur([["Licence 3", feuille("FINANCE", [{ numero: 5, lignes: ue("XFI1501", "Finance de marché", 30, [["1XFI1501 : Bourse", 20, 10]]) }])]]);
    const a = M.analyserMaquette(M.lireClasseurMaquette(fichier), x.lsg.id);
    expect(a.ues).toEqual([]);
    expect(a.refus[0].motif).toMatch(/Spécialité « FINANCE » inconnue .* MO \(Management des Organisations\), RH \(Gestion des Ressources Humaines\)/);
  });

  it("enregistre l'option des UE, exporte une feuille par option et se relit à l'identique", async () => {
    const x = await etablissement();
    const M = await import("@/lib/maquetteImport");
    const X = await import("@/lib/maquetteExcel");
    const a = M.analyserMaquette(M.lireClasseurMaquette(MAQUETTE_OPTIONS()), x.lsg.id);
    await M.importerMaquette(a, x.admin.id);
    const ues = x.C.getUes().filter((u) => u.filiereId === x.lsg.id && /^(TCO|X)/.test(u.code));
    expect(ues.find((u) => u.code === "XRH1502")?.optionId).toBe(x.rh.id);
    expect(ues.find((u) => u.code === "TCO1501")?.optionId).toBeUndefined();

    const feuilles = M.feuillesMaquette(ues, x.C.getEcs(), "Institut de test");
    expect(feuilles.map((f) => [f.nom, f.entete.specialite])).toEqual([
      ["Licence 3 MO", "MANAGEMENT DES ORGANISATIONS"],
      ["Licence 3 RH", "GESTION DES RESSOURCES HUMAINES"],
    ]);
    expect(feuilles[1].semestres[0].ues.map((u) => u.code)).toEqual(["TCO1501", "XRH1502"]);
    const relu = M.analyserMaquette(M.lireClasseurMaquette(new Uint8Array(await X.classeurMaquette(feuilles, new Date("2026-12-21")))), x.lsg.id);
    expect(relu.refus).toEqual([]);
    expect(relu.ues.filter((u) => u.etat !== "inchangee")).toEqual([]);

    expect(M.feuillesModele(x.lsg.id, "Institut de test").map((f) => `${f.nom} [${f.entete.specialite}]`)).toEqual([
      "Licence 1 []", "Licence 2 []", "Licence 3 MO [MANAGEMENT DES ORGANISATIONS]", "Licence 3 RH [GESTION DES RESSOURCES HUMAINES]",
    ].map((t) => t.replace("[]", `[${x.lsg.specialite ?? ""}]`)));
  });
});
