import { expect, test } from "@playwright/test";
import { connecter, MDP_ADMIN, viderNavigateur } from "./outils";

/** Repêchage d'UE : seuil posé dans la fiche UE, liste des étudiants à examiner avec les points
 * manquants à l'examen, repêchage groupé avec motif, puis annulation. Aucune note ne change.
 * Données fictives. */
test("repêcher une UE pour deux étudiants à partir du seuil de l'UE, puis annuler l'un d'eux", async ({ page }) => {
  await viderNavigateur(page);
  const d = await page.evaluate(async () => {
    const { preparerEtablissement } = await import("/tests/fixtures/etablissement.ts");
    const e = await preparerEtablissement();
    const ue = e.uesDu("S5")[0];
    const noter = (prenom: string, nom: string, examen: number) => {
      const et = e.inscrire(prenom, nom);
      for (const ec of e.ecsDe(ue.id)) e.noter(et.id, ec.id, "examen", examen, 100);
      return et.id;
    };
    return {
      awa: noter("Awa", "SECK", 9), ousmane: noter("Ousmane", "DIALLO", 8.6), fatou: noter("Fatou", "SOW", 5), mamadou: noter("Mamadou", "KANE", 12),
      filiereId: e.classe.filiereId, annee: e.classe.annee, niveauId: e.niveau.id, classeId: e.classe.id, semestreId: e.semestreDe("S5").id,
      ueId: ue.id, ueLibelle: ue.libelle, notes: JSON.stringify(e.S.getNotes()),
    };
  });
  await connecter(page, "ADM-TEST", MDP_ADMIN);

  // Seuil de repêchage propre à l'UE, saisi à la française.
  await page.goto(`/admin/ues/${d.ueId}/edit`);
  await page.getByTestId("ue-seuil-repechage").fill("8,5");
  await page.getByRole("button", { name: "Enregistrer les modifications" }).click();
  await page.waitForURL("**/admin/ues");
  expect(await page.evaluate(async (id) => (await import("/src/data/curriculumStore.ts")).getUeById(id)?.seuilRepechage, d.ueId)).toBe(8.5);

  await page.goto("/admin/repechage");
  await page.getByTestId("repechage-filiere").selectOption(d.filiereId);
  await page.getByTestId("repechage-annee").selectOption(d.annee);
  await page.getByTestId("repechage-niveau").selectOption(d.niveauId);
  await page.getByTestId("repechage-classe").selectOption(d.classeId);
  await page.getByTestId("repechage-session").selectOption(d.semestreId);
  await page.getByTestId("repechage-ue").selectOption(d.ueId);
  await expect(page.getByTestId("repechage-seuil")).toHaveAttribute("placeholder", "8,50");
  await page.getByTestId("repechage-afficher").click();

  // À partir de 8,50 : Awa (9) et Ousmane (8,60) ; ni Fatou (5), ni Mamadou (UE acquise).
  const resultats = page.getByTestId("repechage-resultats");
  await expect(resultats).toContainText("2 étudiant(s) à examiner à partir de 8,50");
  await expect(page.locator('[data-testid^="repechage-ligne-"]')).toHaveCount(2);
  await expect(page.getByTestId(`repechage-ligne-${d.fatou}`)).toHaveCount(0);
  await expect(page.getByTestId(`repechage-ligne-${d.mamadou}`)).toHaveCount(0);
  await expect(page.getByTestId(`repechage-moyenne-${d.awa}`)).toHaveText("9,00");
  await expect(page.getByTestId(`repechage-points-${d.awa}`)).toContainText("(examen 9,00 → ");
  await expect(page.getByTestId(`repechage-points-${d.awa}`)).toContainText("+");

  // Repêchage groupé : le motif est obligatoire.
  await page.getByTestId("repechage-tout").check();
  await page.getByTestId("repechage-repecher").click();
  await expect(page.getByTestId("repechage-motif")).toContainText("2 étudiant(s) : Awa SECK, Ousmane DIALLO");
  await expect(page.getByTestId("repechage-motif-valider")).toBeDisabled();
  await page.getByTestId("repechage-motif-motif").fill("Étudiants assidus, aucune absence");
  await page.getByTestId("repechage-motif-valider").click();
  await expect(page.getByText(`2 étudiant(s) : UE « ${d.ueLibelle} » acquise par décision du jury`)).toBeVisible();
  await expect(page.getByTestId(`repechage-decision-${d.awa}`)).toContainText("UE acquise par décision du jury");
  await expect(page.getByTestId(`repechage-decision-${d.ousmane}`)).toContainText("Étudiants assidus, aucune absence");
  // La vraie moyenne reste, et aucune note n'a changé.
  await expect(page.getByTestId(`repechage-moyenne-${d.awa}`)).toHaveText("9,00");
  const apres = await page.evaluate(async ({ awa, ueId, classeId }) => {
    const B = await import("/src/data/bulletinEngine.ts");
    const S = await import("/src/data/studentStore.ts");
    const ue = B.computeBulletinPourClasse(awa, classeId, "S5")!.ues.find((u) => u.id === ueId)!;
    return { validee: ue.validee, jury: !!ue.valideeParJury, moyenne: ue.moyenne, notes: JSON.stringify(S.getNotes()) };
  }, d);
  expect(apres).toEqual({ validee: true, jury: true, moyenne: 9, notes: d.notes });

  // Annulation pour Ousmane : son UE redevient non acquise.
  await page.getByTestId(`repechage-annuler-${d.ousmane}`).click();
  await expect(page.getByTestId(`repechage-decision-${d.ousmane}`)).toHaveText("Non acquise");
  await expect(page.getByTestId(`repechage-decision-${d.awa}`)).toContainText("UE acquise par décision du jury");
});
