import { expect, test } from "@playwright/test";
import { connecter, executer, MDP_ADMIN, preparerDonnees } from "./outils";

/** Le pays se saisit librement (aucune liste de pays dans l'application) : à l'ajout d'un
 * étudiant, et dans la fiche professeur, où un pays venu de l'importation doit être conservé.
 * Données fictives. */

test("ajouter un étudiant : le pays est écrit librement et enregistré tel quel", async ({ page }) => {
  await preparerDonnees(page);
  await connecter(page, "ADM-TEST", MDP_ADMIN);
  await page.goto("/admin/students/new");

  const pays = page.getByTestId("etudiant-pays");
  await expect(pays).toHaveJSProperty("tagName", "INPUT");
  await expect(pays).toHaveValue("Sénégal");

  await page.getByTestId("input-prenom").fill("Fatou");
  await page.locator('input[name="nom"]').fill("SOW");
  await page.locator('input[name="dateNaissance"]').fill("2004-03-12");
  await page.locator('input[name="lieuNaissance"]').fill("Ouagadougou");
  await page.locator('input[name="nationalite"]').fill("Burkinabè");
  await page.locator('input[name="email"]').fill("fatou.sow@test.sn");

  // Pays vide (ou fait d'espaces) : refusé avec un message.
  await pays.fill("   ");
  await page.getByRole("button", { name: "Suivant" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Pays requis" })).toBeVisible();

  // Un pays qui ne figurait pas dans l'ancienne liste déroulante.
  await pays.fill("  Burkina Faso  ");
  await page.getByRole("button", { name: "Suivant" }).click();

  // Étape 2 — admission.
  await page.locator('select[name="serieBac"]').selectOption({ index: 1 });
  await page.locator('input[name="anneeBac"]').fill("2023");
  await page.locator('input[name="dernierEtablissement"]').fill("Lycée de test");
  await page.getByRole("button", { name: "Suivant" }).click();

  // Étape 3 — filière et niveau.
  await page.locator('select[name="filiereId"]').selectOption({ index: 1 });
  await page.locator('select[name="niveauId"]').selectOption({ index: 1 });
  await page.getByRole("button", { name: "Suivant" }).click();

  // Étape 4 — documents (aucun), étape 5 — paiement sans affectation.
  await page.getByRole("button", { name: "Suivant" }).click();
  await page.locator('select[name="statutPaiement"]').selectOption("annule");
  await page.getByRole("button", { name: "Suivant" }).click();
  await page.getByTestId("btn-create-student").click();

  await expect.poll(() =>
    executer<string | null>(page, `return S.getEtudiants().find((e) => e.email === "fatou.sow@test.sn")?.pays ?? null;`),
  ).toBe("Burkina Faso");
  // La scolarité antérieure de l'étape 2 est enregistrée (et plus seulement le type d'admission).
  expect(await executer<unknown[]>(page, `const e = S.getEtudiants().find((x) => x.email === "fatou.sow@test.sn"); return [e.typeAdmission, !!e.serieBac, e.anneeBac, e.dernierEtablissement];`))
    .toEqual(["nouveau", true, 2023, "Lycée de test"]);
});

test("fiche professeur : un pays importé hors de l'ancienne liste est conservé à l'enregistrement", async ({ page }) => {
  await preparerDonnees(page);
  // Comme après une importation : pays écrit librement dans le fichier.
  const id = await page.evaluate(async () => {
    const T = await import("/src/data/teacherStore.ts");
    const prof = T.getTeachers().find((t) => t.matricule === "ENS-TEST-1")!;
    T.updateTeacher(prof.id, { paysNaissance: "Burkina Faso", dateNaissance: "1980-05-04" }, "test");
    return prof.id;
  });
  await connecter(page, "ADM-TEST", MDP_ADMIN);
  await page.goto(`/admin/teachers/${id}/edit`);

  const pays = page.getByTestId("enseignant-pays");
  await expect(pays).toHaveJSProperty("tagName", "INPUT");
  await expect(pays).toHaveValue("Burkina Faso");

  // Pays vide : refusé avec un message.
  await pays.fill(" ");
  await page.getByRole("button", { name: "Enregistrer les modifications" }).click();
  await expect(page.getByText("Pays requis")).toBeVisible();

  // On modifie un autre champ : l'enregistrement doit garder le pays importé.
  await pays.fill("Burkina Faso ");
  await page.locator("#teacher-form-champ-6").fill("Bobo-Dioulasso");
  await page.getByRole("button", { name: "Enregistrer les modifications" }).click();
  await expect.poll(() =>
    page.evaluate(async (pid) => {
      const T = await import("/src/data/teacherStore.ts");
      const t = T.getTeachers().find((x) => x.id === pid);
      return t ? `${t.lieuNaissance} / ${t.paysNaissance}` : null;
    }, id),
  ).toBe("Bobo-Dioulasso / Burkina Faso");
});
