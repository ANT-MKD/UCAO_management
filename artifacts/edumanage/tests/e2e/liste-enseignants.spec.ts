import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import * as XLSX from "xlsx";
import { connecter, MDP_ADMIN, preparerDonnees } from "./outils";

/** Liste des enseignants au modèle des listes d'étudiants : modèle sans ligne d'exemple,
 * importation avec aperçu et motifs de refus (fiches et comptes de connexion créés), exportation
 * relisible. Données fictives. */

async function telecharger(page: Page, declencher: () => Promise<void>) {
  const [fichier] = await Promise.all([page.waitForEvent("download"), declencher()]);
  const lu = XLSX.read(await readFile((await fichier.path())!), { type: "buffer" });
  return { nom: fichier.suggestedFilename(), lu };
}

test("enseignants : modèle, importation avec aperçu et comptes, exportation au même modèle", async ({ page }) => {
  await preparerDonnees(page);
  await connecter(page, "ADM-TEST", MDP_ADMIN);
  await page.goto("/admin/teachers");

  const modele = await telecharger(page, () => page.getByTestId("teacher-modele").click());
  expect(modele.nom).toBe("modele-liste-enseignants.xlsx");
  expect(modele.lu.SheetNames).toEqual(["Enseignants", "Mode d'emploi"]);
  const ws = modele.lu.Sheets.Enseignants;
  const lignesModele = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, defval: "" });
  expect(ws.A2.v).toBe("Liste des enseignants");
  expect(lignesModele[5].slice(0, 8)).toEqual(["Matricule", "Prénom", "Nom", "Sexe (M/F)", "N° Tél", "Email", "Spécialité", "Statut"]);
  // Aucune ligne d'exemple : rien sous les titres.
  expect(lignesModele.slice(6).every((l) => l.every((v) => v === ""))).toBe(true);

  // Le modèle rempli : deux enseignants valides, une ligne fautive.
  const donnees = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, defval: "" }).slice(0, 6);
  donnees.push(
    ["", "Ibrahima", "Fall", "M", "77 123 45 67", "ibrahima.fall@test.sn", "Algorithmique; Bases de données", "Permanent", "Doctorat", "Doctorat en informatique", "15/04/1980"],
    ["ENS-IMP-7", "Fatou", "SOW", "F", "780001122", "fatou.sow@test.sn", "Gestion", "", "Master"],
    ["", "Ousmane", "DIALLO", "M", "760000000", "ousmane@", "Droit"],
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(donnees), "Enseignants");
  await page.getByTestId("teacher-import-input").setInputFiles({
    name: "enseignants.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })),
  });

  await expect(page.getByTestId("import-enseignants-lignes")).toContainText("Ibrahima FALL");
  await expect(page.getByTestId("import-enseignants-lignes")).toContainText("ENS-IMP-7");
  await expect(page.getByTestId("import-enseignants-refus")).toContainText("ligne 9Ousmane DIALLO — e-mail « ousmane@ » invalide");
  // Rien n'est enregistré avant la confirmation.
  expect(await page.evaluate(async () => (await import("/src/data/teacherStore.ts")).getTeachers().some((t) => t.nom === "SOW"))).toBe(false);
  await page.getByTestId("import-enseignants-confirmer").click();
  await expect(page.getByTestId("import-enseignants-nb-crees")).toHaveText("2 enregistré(s)");
  await expect(page.getByTestId("import-enseignants-comptes")).toHaveCount(0);
  await page.getByTestId("import-enseignants-fermer").click();

  const enregistres = await page.evaluate(async () => {
    const T = await import("/src/data/teacherStore.ts");
    const S = await import("/src/data/studentStore.ts");
    return T.getTeachers().filter((t) => ["ibrahima.fall@test.sn", "fatou.sow@test.sn"].includes(t.email ?? "")).map((t) => ({
      nom: t.nom, matricule: t.matricule, grade: t.grade, specialites: t.specialites, taux: t.tauxHoraire,
      compte: S.getUserAccounts().find((u) => u.role === "teacher" && u.linkedId === t.id)?.identifier,
    }));
  });
  expect(enregistres).toEqual([
    { nom: "FALL", matricule: expect.stringMatching(/^ENS-\d{4}-\d{3}$/), grade: "Permanent", specialites: ["Algorithmique", "Bases de données"], taux: 0, compte: enregistres[0].matricule },
    { nom: "SOW", matricule: "ENS-IMP-7", grade: "Vacataire", specialites: ["Gestion"], taux: 0, compte: "ENS-IMP-7" },
  ]);

  // Export de la sélection : même présentation que le modèle.
  await page.getByPlaceholder("Rechercher un enseignant...").fill("ENS-IMP-7");
  await page.getByRole("checkbox", { name: "Sélectionner la ligne 1" }).click();
  const exporte = await telecharger(page, () => page.getByTestId("bulk-export-teachers").click());
  expect(exporte.nom).toMatch(/^liste-enseignants-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const lignes = XLSX.utils.sheet_to_json<string[]>(exporte.lu.Sheets.Enseignants, { header: 1, defval: "" });
  expect(lignes[1][0]).toBe("Liste des enseignants");
  expect(lignes[6].slice(0, 8)).toEqual(["ENS-IMP-7", "Fatou", "SOW", "F", "780001122", "fatou.sow@test.sn", "Gestion", "Vacataire"]);
  expect(lignes[7][12]).toBe("Total : 1 enseignant");

  // « Exporter » (la liste affichée) suit la recherche du tableau : seule la ligne trouvée part.
  await page.getByPlaceholder("Rechercher un enseignant...").fill("fatou.sow");
  await expect(page.getByText("1 enseignant(s) affiché(s)")).toBeVisible();
  const recherche = await telecharger(page, () => page.getByTestId("teacher-export").click());
  const lignesRecherche = XLSX.utils.sheet_to_json<string[]>(recherche.lu.Sheets.Enseignants, { header: 1, defval: "" });
  expect(lignesRecherche[6].slice(0, 3)).toEqual(["ENS-IMP-7", "Fatou", "SOW"]);
  expect(lignesRecherche[7][12]).toBe("Total : 1 enseignant");
  // Sans recherche, toute la liste repart.
  await page.getByPlaceholder("Rechercher un enseignant...").fill("");
  const tout = await telecharger(page, () => page.getByTestId("teacher-export").click());
  const nbEnseignants = await page.evaluate(async () => (await import("/src/data/teacherStore.ts")).getTeachers().length);
  const lignesTout = XLSX.utils.sheet_to_json<string[]>(tout.lu.Sheets.Enseignants, { header: 1, defval: "" });
  expect(lignesTout[6 + nbEnseignants][12]).toBe(`Total : ${nbEnseignants} enseignants`);
});
