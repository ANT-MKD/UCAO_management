import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import * as XLSX from "xlsx";
import { connecter, MDP_ADMIN, preparerDonnees } from "./outils";

/** Liste étudiants : modèle « Etudiants inscrits », importation avec aperçu et motifs de refus,
 * exportation par classe, et modification d'une fiche (crayon de la liste, « Modifier » du dossier).
 * Données fictives. */

async function telecharger(page: Page, declencher: () => Promise<void>) {
  const [fichier] = await Promise.all([page.waitForEvent("download"), declencher()]);
  const lu = XLSX.read(await readFile((await fichier.path())!), { type: "buffer" });
  return { nom: fichier.suggestedFilename(), lu };
}

async function classeLpig1(page: Page) {
  return page.evaluate(async () => {
    const St = await import("/src/data/structureStore.ts");
    const c = St.getClasses().find((x) => x.filiere === "LPIG" && x.niveau === "L1")!;
    return { id: c.id, nom: c.nom, annee: c.annee };
  });
}

test.describe("listes d'étudiants", () => {
  test("modèle de la classe, puis importation d'une liste IG1 : aperçu, refus motivés, inscription dans la classe", async ({ page }) => {
    await preparerDonnees(page);
    const lpig1 = await classeLpig1(page);
    await connecter(page, "ADM-TEST", MDP_ADMIN);
    await page.goto("/admin/students");

    await page.getByTestId("student-template").click();
    await page.getByTestId("modele-liste-classe").selectOption(lpig1.id);
    const modele = await telecharger(page, () => page.getByTestId("modele-liste-telecharger").click());
    expect(modele.nom).toBe(`modele-liste-etudiants-${lpig1.nom.replace("/", "-")}.xlsx`);
    const ws = modele.lu.Sheets[modele.lu.SheetNames[0]];
    expect([ws.A2.v, ws.A3.v, ws.G6.v]).toEqual(["Etudiants inscrits", `Année scolaire : ${lpig1.annee}`, `Classe : ${lpig1.nom}`]);
    expect(XLSX.utils.sheet_to_json<string[]>(ws, { header: 1 })[6].slice(0, 3)).toEqual(["Matricule", "Prénom", "Nom"]);
    expect(modele.lu.SheetNames[1]).toBe("Mode d'emploi");

    // Liste au format de la scolarité (titres en ligne 7, classe désignée par programme et niveau).
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ["", "", "", "", "", "", "", "Ref: OR_Etudiants_Inscrits"],
      ["Etudiants inscrits"],
      [`Année scolaire : ${lpig1.annee}`],
      ["Institut : UCAO"],
      ["Programme : INFORMATIQUE DE GESTION"],
      ["Niveau : Licence 1", "", "", "", "", "Classe : IG1"],
      ["Code", " Prénom", "Nom", "N° Tél", "Email", "", "Date naissance", "Lieu naissance", "Pays naissance", "Nationnalité"],
      ["1160546", "Fatou", "SOW", "+221 77 000 00 01", "fatou.sow@test.sn", "", "15/04/2005", "Thiès", "Sénégal", "Sénégalaise"],
      ["", "Ibrahima", "FALL", "770000002", "ibrahima.fall@test.sn", "", "02/03/2004", "Dakar", "Sénégal", "Sénégalaise"],
      ["", "Ousmane", "DIALLO", "", "ousmane@", "", "", "", "", ""],
      ["", "", "", "", "", "", "", "", "Total", 3],
    ]), "OR_Etudiants_Inscrits");
    await page.getByTestId("student-import-input").setInputFiles({
      name: "liste-ig1.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })),
    });

    await expect(page.getByTestId("import-etudiants-lots")).toContainText(`Classe ${lpig1.nom}`);
    await expect(page.getByTestId("import-etudiants-lots")).toContainText("2 étudiants");
    await expect(page.getByTestId("import-etudiants-refus")).toContainText("ligne 10Ousmane DIALLO — e-mail « ousmane@ » invalide");
    await page.getByTestId("import-etudiants-confirmer").click();
    await expect(page.getByTestId("import-etudiants-nb-crees")).toHaveText("2 inscrit(s)");
    await page.getByTestId("import-etudiants-fermer").click();

    const inscrits = await page.evaluate(async () => {
      const S = await import("/src/data/studentStore.ts");
      return S.getEtudiants().filter((e) => ["SOW", "FALL"].includes(e.nom)).map((e) => ({ prenom: e.prenom, nom: e.nom, matricule: e.matricule, classe: e.classe, sexe: e.sexe }));
    });
    expect(inscrits).toEqual([
      { prenom: "Fatou", nom: "SOW", matricule: "1160546", classe: lpig1.nom, sexe: "" },
      { prenom: "Ibrahima", nom: "FALL", matricule: expect.stringMatching(/^\d{4}-LPIG-\d{4}$/), classe: lpig1.nom, sexe: "" },
    ]);
    await page.getByPlaceholder("Rechercher par nom, matricule, email...").fill("1160546");
    await expect(page.getByRole("row", { name: /Fatou SOW/ })).toContainText(lpig1.nom);
  });

  test("exportation : une feuille par classe au même modèle", async ({ page }) => {
    const d = await preparerDonnees(page);
    await connecter(page, "ADM-TEST", MDP_ADMIN);
    await page.goto("/admin/students");
    const { nom, lu } = await telecharger(page, () => page.getByTestId("student-export").click());
    const classe = await page.evaluate(async (id) => (await import("/src/data/structureStore.ts")).getClasseById(id)!.nom, d.classeId);
    expect(nom).toBe(`liste-etudiants-${classe.replace("/", "-")}.xlsx`);
    const lignes = XLSX.utils.sheet_to_json<string[]>(lu.Sheets[lu.SheetNames[0]], { header: 1, defval: "" });
    expect(lignes[5][6]).toBe(`Classe : ${classe}`);
    expect(lignes[7].slice(0, 3)).toEqual([d.matricule, "Awa", "SECK"]);
    expect(lignes[8][9]).toBe("Total : 1 étudiant");

    // « Exporter » (la liste affichée) suit la recherche du tableau : une recherche sans résultat
    // n'exporte rien, au lieu de toute la liste.
    await page.getByPlaceholder("Rechercher par nom, matricule, email...").fill("introuvable");
    let telechargements = 0;
    page.on("download", () => telechargements++);
    await page.getByTestId("student-export").click();
    await expect(page.getByText("Aucun étudiant à exporter.")).toBeVisible();
    expect(telechargements).toBe(0);
    await page.getByPlaceholder("Rechercher par nom, matricule, email...").fill("SECK");
    const trouve = await telecharger(page, () => page.getByTestId("student-export").click());
    const lignesTrouve = XLSX.utils.sheet_to_json<string[]>(trouve.lu.Sheets[trouve.lu.SheetNames[0]], { header: 1, defval: "" });
    expect(lignesTrouve[7].slice(1, 3)).toEqual(["Awa", "SECK"]);
  });

  test("modifier une fiche : crayon de la liste et bouton du dossier ; le matricule reste verrouillé", async ({ page }) => {
    const d = await preparerDonnees(page);
    await connecter(page, "ADM-TEST", MDP_ADMIN);
    await page.goto("/admin/students");
    await page.getByTestId(`student-edit-${d.etudiantId}`).click();
    await expect(page).toHaveURL(new RegExp(`/admin/students/${d.etudiantId}/modifier$`));
    await expect(page.locator("#fiche-matricule")).toBeDisabled();
    await expect(page.locator("#fiche-matricule")).toHaveValue(d.matricule);

    await page.getByTestId("fiche-lieuNaissance").fill("Thiès");
    await page.getByTestId("fiche-cni").fill("1 234 567 890");
    await page.getByTestId("fiche-nomTuteur").fill("Moussa SECK");
    await page.getByTestId("fiche-telTuteur").fill("+221 77 000 00 09");
    await page.getByTestId("fiche-email").fill("awa@");
    await page.getByTestId("fiche-enregistrer").click();
    // Le navigateur refuse lui-même l'e-mail incomplet : la page ne change pas.
    await expect(page).toHaveURL(new RegExp("/modifier$"));
    await page.getByTestId("fiche-email").fill("awa.seck@test.sn");
    await page.getByTestId("fiche-enregistrer").click();
    await expect(page).toHaveURL(new RegExp(`/admin/students/${d.etudiantId}$`));
    await expect(page.getByText("Thiès").first()).toBeVisible();

    const fiche = await page.evaluate(async (id) => {
      const S = await import("/src/data/studentStore.ts");
      const e = S.getEtudiantById(id)!;
      return { lieu: e.lieuNaissance, cni: e.cni, tuteur: e.nomTuteur, tel: e.telTuteur, email: e.email, matricule: e.matricule };
    }, d.etudiantId);
    expect(fiche).toEqual({ lieu: "Thiès", cni: "1 234 567 890", tuteur: "Moussa SECK", tel: "+221 77 000 00 09", email: "awa.seck@test.sn", matricule: d.matricule });

    // Depuis le dossier, « Modifier » ouvre la même fiche (et non plus une nouvelle inscription).
    await page.getByTestId("dossier-modifier").click();
    await expect(page).toHaveURL(new RegExp(`/admin/students/${d.etudiantId}/modifier$`));
    await expect(page.getByTestId("fiche-lieuNaissance")).toHaveValue("Thiès");
  });
});
