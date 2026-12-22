import { expect, test } from "@playwright/test";
import { connecter, MDP_ADMIN, preparerDonnees } from "./outils";

/** Grille tarifaire : duplication d'une grille vers une autre filière (cas signalé : après le
 * choix d'une autre filière, la liste affichait « Licence 1 » mais le bouton restait grisé).
 * Données fictives. */

test.describe("grille tarifaire", () => {
  test("dupliquer la grille L1 d'une filière vers une autre filière, puis la remplacer", async ({ page }) => {
    await preparerDonnees(page);
    const ids = await page.evaluate(async () => {
      const G = await import("/src/data/grilleFraisStore.ts");
      const M = await import("/src/data/mockData.ts");
      const S = await import("/src/data/studentStore.ts");
      const lpig = M.FILIERES.find((f) => f.code === "LPIG")!;
      const autre = M.FILIERES.find((f) => f.id !== lpig.id && M.NIVEAUX.some((n) => n.filiereId === f.id && n.alias === "L1"))!;
      const g = G.upsertGrilleFrais({
        filiereId: lpig.id,
        niveau: "L1",
        annee: S.getAnneeActuelle(),
        modeleFraisId: "mf-seed-2",
        lignes: [
          { id: "l-inscription", intitule: "Inscription", montant: 50000, modalite: "avant_inscription" },
          { id: "l-scolarite", intitule: "Scolarité", montant: 600000, modalite: "echeances", nbEcheances: 3, dateDebut: "2025-11-10", dateLimite: "2026-05-10" },
        ],
      });
      return { source: g.id, autre: autre.id, autreCode: autre.code, annee: g.annee };
    });
    const idCopie = `${ids.autre}:L1:${ids.annee}:mf-seed-2`;

    await connecter(page, "ADM-TEST", MDP_ADMIN);
    await page.goto("/admin/grille-frais");
    await page.getByTestId(`grille-frais-dupliquer-${ids.source}`).click();

    // Une seule année : la cible proposée est la source elle-même, ce qui est signalé.
    const confirmer = page.getByTestId("grille-frais-dupliquer-confirmer");
    await expect(page.getByTestId("grille-frais-dupliquer-identique")).toBeVisible();
    await expect(confirmer).toBeDisabled();

    // Choix d'une autre filière : le niveau reste « Licence 1 » et le bouton devient actif.
    await page.getByTestId("grille-frais-dupliquer-filiere").selectOption(ids.autre);
    await expect(page.getByTestId("grille-frais-dupliquer-niveau")).toHaveValue("L1");
    await expect(page.getByTestId("grille-frais-dupliquer-identique")).toHaveCount(0);
    await expect(confirmer).toBeEnabled();
    await expect(confirmer).toHaveText("Dupliquer");
    await confirmer.click();

    await expect(page.getByText(`Grille dupliquée : ${ids.autreCode} — `)).toBeVisible();
    await expect(page.getByTestId(`grille-frais-row-${idCopie}`)).toBeVisible();
    // La copie s'ouvre dans l'éditeur.
    await expect(page.getByTestId("grille-frais-filiere")).toHaveValue(ids.autre);
    await expect(page.getByTestId("grille-frais-niveau")).toHaveValue("L1");
    const copie = await page.evaluate(async (id) => {
      const G = await import("/src/data/grilleFraisStore.ts");
      return G.getGrillesFrais().find((g) => g.id === id)?.lignes.map((l) => [l.id, l.intitule, l.montant]);
    }, idCopie);
    expect(copie?.map(([, intitule, montant]) => [intitule, montant])).toEqual([["Inscription", 50000], ["Scolarité", 600000]]);
    expect(copie?.some(([id]) => id === "l-inscription" || id === "l-scolarite")).toBe(false);

    // Dupliquer de nouveau vers la même cible : la grille existante est annoncée puis remplacée.
    await page.getByTestId(`grille-frais-dupliquer-${ids.source}`).click();
    await page.getByTestId("grille-frais-dupliquer-filiere").selectOption(ids.autre);
    await expect(page.getByTestId("grille-frais-dupliquer-existante")).toContainText("2 ligne(s)");
    await expect(confirmer).toHaveText("Remplacer");
    await confirmer.click();
    await expect(page.getByText(`Grille remplacée : ${ids.autreCode} — `)).toBeVisible();
    await expect(page.locator('[data-testid^="grille-frais-row-"]')).toHaveCount(2);
  });

  test("dates des échéances : le même jour chaque mois, visibles dans la grille ; date de fin corrigée d'un clic", async ({ page }) => {
    await preparerDonnees(page);
    const id = await page.evaluate(async () => {
      const G = await import("/src/data/grilleFraisStore.ts");
      const M = await import("/src/data/mockData.ts");
      const S = await import("/src/data/studentStore.ts");
      return G.upsertGrilleFrais({
        filiereId: M.FILIERES.find((f) => f.code === "LPIG")!.id, niveau: "L1", annee: S.getAnneeActuelle(), modeleFraisId: "mf-seed-2",
        lignes: [{ id: "l-scolarite", intitule: "Scolarité", montant: 360000, modalite: "echeances", nbEcheances: 8, dateDebut: "2025-11-10", dateLimite: "2026-07-10" }],
      }).id;
    });
    await connecter(page, "ADM-TEST", MDP_ADMIN);
    await page.goto("/admin/grille-frais");
    await page.getByTestId(`grille-frais-editer-${id}`).click();

    const dates = page.getByTestId("grille-ligne-dates-l-scolarite");
    await expect(dates).toContainText("10/11/2025 · 10/12/2025 · 10/01/2026 · 10/02/2026 · 10/03/2026 · 10/04/2026 · 10/05/2026 · 10/06/2026");
    await expect(dates).toContainText("avant la date fin saisie (10/07/2026)");
    await page.getByTestId("grille-ligne-corriger-fin-l-scolarite").click();
    await expect(page.getByTestId("grille-ligne-date-fin-l-scolarite")).toHaveValue("2026-06-10");
    await expect(page.getByTestId("grille-ligne-corriger-fin-l-scolarite")).toHaveCount(0);

    // Trop d'échéances pour tenir dans l'année : refusé avant d'enregistrer.
    await page.getByTestId("grille-ligne-date-fin-l-scolarite").fill("");
    await page.getByTestId("grille-ligne-echeances-l-scolarite").fill("12");
    await expect(page.getByText("La dernière échéance tomberait le 10 oct. 2026")).toBeVisible();
  });
});
