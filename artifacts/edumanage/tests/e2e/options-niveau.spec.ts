import { expect, test } from "@playwright/test";
import { connecter, MDP_ADMIN, preparerDonnees } from "./outils";

/** Options d'un niveau (Licence 3 Sciences de Gestion : MO et RH) : déclarées dans la fiche du
 * niveau, une classe par option, des UE propres à une option. Données fictives. */

test("options de L3 : déclarer MO et RH, créer la classe d'une option, rattacher une UE", async ({ page }) => {
  await preparerDonnees(page);
  await connecter(page, "ADM-TEST", MDP_ADMIN);
  const ids = await page.evaluate(async () => {
    const lsg = (await import("/src/data/filiereStore.ts")).getFilieres().find((f) => f.code === "LSG")!;
    const l3 = (await import("/src/data/niveauStore.ts")).getNiveaux().find((n) => n.filiereId === lsg.id && n.alias === "L3")!;
    const ue = (await import("/src/data/curriculumStore.ts")).getUes().find((u) => u.code === "LSGS5U2")!;
    return { filiere: lsg.id, niveau: l3.id, ue: ue.id };
  });

  // Fiche du niveau : les deux options, et un code en double refusé.
  await page.goto(`/admin/niveaux/${ids.niveau}/edit`);
  const section = page.getByTestId("options-niveau");
  for (const [code, intitule] of [["mo", "Management des Organisations"], ["RH", "Gestion des Ressources Humaines"]]) {
    await section.locator("#option-niveau-code").fill(code);
    await section.locator("#option-niveau-intitule").fill(intitule);
    await page.getByTestId("option-niveau-ajouter").click();
  }
  await expect(page.getByTestId("option-niveau-MO")).toContainText("Management des Organisations");
  await expect(page.getByTestId("option-niveau-RH")).toContainText("Gestion des Ressources Humaines");
  await section.locator("#option-niveau-code").fill("RH");
  await section.locator("#option-niveau-intitule").fill("Autre");
  await page.getByTestId("option-niveau-ajouter").click();
  await expect(page.getByText("Le code RH est déjà pris", { exact: false })).toBeVisible();

  // Nouvelle classe en L3 : l'option est obligatoire et entre dans le nom standard.
  await page.goto("/admin/classes/new");
  await page.locator("#classe-form-champ-2").selectOption(ids.filiere);
  await page.locator("#classe-form-champ-3").selectOption(ids.niveau);
  await page.locator("#classe-form-champ-1").fill("LSG3-TEST");
  await page.getByRole("button", { name: "Créer la classe" }).click();
  await expect(page.getByText("Ce niveau a des options : choisissez celle de la classe.")).toBeVisible();
  const mo = await page.evaluate(async (n) => (await import("/src/data/optionNiveauStore.ts")).optionsDuNiveau(n).find((o) => o.code === "MO")!.id, ids.niveau);
  await page.getByTestId("classe-form-option").selectOption(mo);
  await page.getByRole("button", { name: "Utiliser le nom standard LSG3-MO-25/26" }).click();
  await page.getByRole("button", { name: "Créer la classe" }).click();
  await page.waitForURL("**/admin/classes");
  const classe = await page.evaluate(async () => (await import("/src/data/structureStore.ts")).getClasses().find((c) => c.nom === "LSG3-MO-25/26"));
  expect(classe?.optionId).toBe(mo);

  // Une UE de S5 rattachée à l'option MO : le filtre des UE la range dans MO, hors du tronc commun.
  await page.goto(`/admin/ues/${ids.ue}/edit`);
  await page.getByTestId("ue-option").selectOption(mo);
  await page.getByRole("button", { name: "Enregistrer les modifications" }).click();
  await page.waitForURL("**/admin/ues");
  expect(await page.evaluate(async (id) => (await import("/src/data/curriculumStore.ts")).getUes().find((u) => u.id === id)?.optionId, ids.ue)).toBe(mo);
  await page.getByRole("combobox", { name: "Toutes les filières" }).selectOption(ids.filiere);
  await page.getByTestId("ues-filtre-option").selectOption(mo);
  await expect(page.getByText("LSGS5U2")).toBeVisible();
  await expect(page.getByText("LSGS5U1")).toHaveCount(0);
});
