import { expect, test } from "@playwright/test";
import { connecter, MDP_ADMIN, viderNavigateur } from "./outils";

/** Relevé de notes au modèle officiel de l'ISAE, ouvert depuis le dossier d'une étudiante. */
test("aperçu du relevé du S6 d'Awa : disposition du modèle, crédits cumulés et moyennes de fin d'année", async ({ page }) => {
  await viderNavigateur(page);
  const { awaId, releveId } = await page.evaluate(async () => {
    const { preparerEtablissement } = await import("/tests/fixtures/etablissement.ts");
    const e = await preparerEtablissement();
    const awa = e.inscrire("Awa", "SECK");
    for (const semestre of ["S5", "S6"]) {
      for (const ue of e.uesDu(semestre)) for (const ec of e.ecsDe(ue.id)) e.noter(awa.id, ec.id, "examen", semestre === "S5" ? 12 : 14, 100);
    }
    const releve = e.S.getReleves().find((r) => r.etudiantId === awa.id && r.semestre.includes("(S6)"))!;
    return { awaId: awa.id, releveId: releve.id };
  });
  await connecter(page, "ADM-TEST", MDP_ADMIN);
  await page.goto(`/admin/students/${awaId}`);
  await page.getByTestId("tab-notes").click();
  await page.getByTestId(`dossier-bulletin-apercu-${releveId}`).click();
  const releve = page.frameLocator('[data-testid="releve-preview-iframe"]');
  await expect(releve.locator(".titre")).toHaveText("RELEVÉ DE NOTES Semestre 6");
  await expect(releve.locator(".identite")).toContainText("AWA SECK");
  await expect(releve.locator(".identite")).toContainText("PAS DE SPÉCIALITÉ");
  await expect(releve.locator("tr.ue").first()).toContainText("(Obligatoire)");
  await expect(releve.locator("tr.ue").first().locator("td.res")).toHaveText("UE Acquise");
  await expect(releve.locator("tr.moyenne")).toContainText("Moyenne Semestre 6");
  await expect(releve.locator("tr.moyenne")).toContainText("14,00");
  // Fin d'année et de cycle (S6) : cumul, moyenne annuelle et moyenne programme.
  const recap = releve.locator("table.recap");
  await expect(recap).toContainText("Cumul Crédits");
  await expect(recap.locator("tr", { hasText: "Moyenne Annuelle" })).toContainText("13,00");
  await expect(recap.locator("tr", { hasText: "Moyenne Programme" })).toContainText("13,00");
  await expect(releve.locator("body")).not.toContainText("N° REL");
});

test("imprimer les relevés de toute la classe : un document, un relevé par page ; l'étudiante bloquée est écartée", async ({ page }) => {
  await viderNavigateur(page);
  const { generationId } = await page.evaluate(async () => {
    const { preparerEtablissement, ANNEE_TEST } = await import("/tests/fixtures/etablissement.ts");
    const G = await import("/src/data/bulletinGenerationStore.ts");
    const M = await import("/src/data/motifBlocageStore.ts");
    const e = await preparerEtablissement();
    const etudiants = [e.inscrire("Awa", "SECK"), e.inscrire("Ousmane", "DIALLO"), e.inscrire("Fatou", "SOW")];
    for (const et of etudiants) for (const ue of e.uesDu("S5")) for (const ec of e.ecsDe(ue.id)) e.noter(et.id, ec.id, "examen", 13, 100);
    // Fatou : un motif de blocage interdit l'impression de son relevé.
    const motif = M.upsertMotifBlocage({ code: "IMPAYE", intitule: "Impayé", actionsInterdites: ["impression_bulletin"] }, e.admin.id);
    e.S.setEtudiantMotifBlocage(etudiants[2].id, motif.id, e.admin.id);
    const sem = e.semestreDe("S5");
    const g = G.creerGeneration({ filiereId: e.classe.filiereId, filiere: e.classe.filiere, annee: ANNEE_TEST, niveauAlias: "L3", niveauLabel: "Licence 3", classeId: e.classe.id,
      classe: e.classe.nom, semestreId: sem.id, semestreAlias: "S5", semestreLabel: "Semestre 5 (S5)", effectuePar: "Scolarité",
      etudiants: etudiants.map((et) => ({ id: et.id, prenom: et.prenom, nom: et.nom, matricule: et.matricule, classeId: e.classe.id, classe: e.classe.nom })) });
    return { generationId: g.id };
  });
  await connecter(page, "ADM-TEST", MDP_ADMIN);
  await page.goto("/admin/releves");
  await page.getByTestId(`generation-ouvrir-${generationId}`).click();
  await expect(page.getByTestId("generation-imprimer-classe")).toHaveText(/Imprimer les relevés de la classe \(3\)/);
  const [fenetre] = await Promise.all([page.waitForEvent("popup"), page.getByTestId("generation-imprimer-classe").click()]);
  await expect(fenetre.locator("section.releve")).toHaveCount(2);
  // Ordre alphabétique : DIALLO, puis SECK ; SOW (bloquée) n'y est pas.
  await expect(fenetre.locator("section.releve").nth(0).locator(".identite")).toContainText("OUSMANE DIALLO");
  await expect(fenetre.locator("section.releve").nth(1).locator(".identite")).toContainText("AWA SECK");
  await expect(fenetre.locator("body")).not.toContainText("FATOU SOW");
  await expect(fenetre.locator("section.releve").first().locator(".titre")).toHaveText("RELEVÉ DE NOTES Semestre 5");
  await fenetre.close();
  await expect(page.locator("body")).toContainText("2 relevé(s) à imprimer ; écartés : 1 bloqué(s) par un motif de blocage.");
});
