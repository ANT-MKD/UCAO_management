import { expect, test, type Page } from "@playwright/test";
import { connecter, executer, MDP_ADMIN, preparerDonnees } from "./outils";

/** Passage d'année à l'écran : ouvrir l'année suivante, confirmer une classe entière, réinscrire un
 * étudiant qui a un impayé, basculer une classe clôturée selon le jury. Données fictives. */

const CAPTURES = process.env.CAPTURES_DIR;
async function capture(page: Page, nom: string) {
  if (CAPTURES) await page.screenshot({ path: `${CAPTURES}/${nom}.png`, fullPage: true });
}

/** Trois étudiants en L1 (admis avec un impayé, admis, redoublant) et deux en L3 (admis, redoublant),
 * jurys de l'année clôturés. */
async function preparerCohortes(page: Page) {
  await preparerDonnees(page);
  return page.evaluate(async () => {
    const S = await import("/src/data/studentStore.ts");
    const St = await import("/src/data/structureStore.ts");
    const { getFilieres } = await import("/src/data/filiereStore.ts");
    const { getNiveaux } = await import("/src/data/niveauStore.ts");
    const { cloturerJuryAnnuel } = await import("/tests/fixtures/juryAnnuel.ts");
    const lpig = getFilieres().find((f) => f.code === "LPIG")!;
    const classe = (alias: string) => St.findClassePedagogique(lpig.id, alias, "2025-2026")!;
    const inscrire = (prenom: string, nom: string, alias: string, soldeDu = 0) => {
      const c = classe(alias);
      return S.registerNewEtudiant(
        { prenom, nom, sexe: "M", dateNaissance: "2004-01-01", email: `${prenom}.${nom}@test.sn`.toLowerCase(), filiereId: lpig.id, classeId: c.id, niveau: alias, statut: "inscrit", annee: "2025-2026", soldeDu, inscriptionUniquePayee: true },
        S.allocateMatricule("LPIG", "2025-2026"),
      );
    };
    const ousmane = inscrire("Ousmane", "DIALLO", "L1", 50000);
    const fatou = inscrire("Fatou", "SOW", "L1");
    const mamadou = inscrire("Mamadou", "KANE", "L1");
    const ibrahima = inscrire("Ibrahima", "FALL", "L3");
    const moussa = inscrire("Moussa", "NDIAYE", "L3");
    await cloturerJuryAnnuel(classe("L1").id, { [ousmane.id]: "admis", [fatou.id]: "admis", [mamadou.id]: "redouble" });
    await cloturerJuryAnnuel(classe("L3").id, { [ibrahima.id]: "admis", [moussa.id]: "redouble" });
    (await import("/src/data/grilleFraisStore.ts")).upsertGrilleFrais({
      filiereId: lpig.id, niveau: "L2", annee: "2026-2027", modeleFraisId: "mf-seed-2",
      lignes: [
        { id: "l-unique", intitule: "Inscription unique", montant: 100000, modalite: "avant_inscription" },
        { id: "l-mutuelle", intitule: "Mutuelle santé", montant: 10000, modalite: "avant_inscription" },
        { id: "l-scolarite", intitule: "Scolarité", montant: 300000, modalite: "echeances", nbEcheances: 3, dateDebut: "2026-12-10", dateLimite: "2027-02-10" },
      ],
    });
    const niveau = (alias: string) => getNiveaux().find((n) => n.filiereId === lpig.id && n.alias === alias)!.id;
    return {
      filiere: lpig.id, l1: niveau("L1"), l2: niveau("L2"), l3: niveau("L3"), classeL1: classe("L1").id, classeL3: classe("L3").id,
      ousmane: ousmane.id, matriculeOusmane: ousmane.matricule, fatou: fatou.id, mamadou: mamadou.id, ibrahima: ibrahima.id, moussa: moussa.id,
    };
  });
}

const fiche = (page: Page, id: string) => executer<{ annee: string; niveau: string; classe: string; statut: string; soldeDu: number }>(page, "return S.getEtudiantById(a)", id);
const inscriptions = (page: Page, id: string) => executer<{ classe: string; statut: string }[]>(page, "return S.getInscriptions().filter((i) => i.etudiantId === a && i.annee === '2026-2027')", id);

test("ouvrir l'année, confirmer la classe de L2 et réinscrire sans perdre l'impayé", async ({ page }) => {
  const d = await preparerCohortes(page);
  await connecter(page, "ADM-TEST", MDP_ADMIN);
  await page.goto("/admin/annees");
  await page.getByTestId("annee-ouvrir-suivante-2025-2026").click();
  const resultat = page.getByTestId("annee-ouverture-resultat");
  await expect(resultat).toContainText("Année 2026-2027 ouverte : 4 préinscriptions créées");
  await expect(resultat).toContainText("1 diplômé");
  await capture(page, "annees");

  // L'année courante ne se clôture pas tant que la suivante n'est pas définie comme courante.
  await page.getByRole("button", { name: "Clôturer" }).first().click();
  await expect(page.getByText("2025-2026 est l'année courante", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Définir comme courante" }).click();

  // Réinscription d'un étudiant qui doit 50 000 F : niveau et classe proposés, dette conservée.
  await page.goto("/admin/students/reinscription");
  await page.getByPlaceholder("Ex: 2025-LPIG-0001").fill(d.matriculeOusmane);
  await page.getByPlaceholder("Ex: 2025-LPIG-0001").press("Enter");
  await expect(page.getByTestId("reinscription-decision")).toContainText("Réinscription en L2");
  await capture(page, "reinscription-verifications");
  await page.getByTestId("reinscription-continuer").click();
  await expect(page.locator("#reinscription-champ-2")).toHaveValue(d.l2);
  await expect(page.locator("#reinscription-champ-3 option:checked")).toContainText("LPIG2-26/27");
  await page.getByTestId("reinscription-vers-frais").click();
  // Grille de L2 : l'inscription unique déjà payée n'est pas refacturée ; mutuelle et 1re échéance réglées.
  await expect(page.getByTestId("reinscription-modele")).toHaveValue("mf-seed-2");
  await expect(page.getByTestId("reinscription-frais-l-unique")).not.toBeChecked();
  await page.getByTestId("reinscription-regle").check();
  await page.getByTestId("reinscription-echeance-1").check();
  const recap = (await page.getByTestId("reinscription-recap").innerText()).replace(/[^\d\n]/g, "");
  expect(recap).toContain("310000");
  expect(recap).toContain("110000");
  expect(recap).toContain("250000");
  await expect(page.getByTestId("reinscription-vers-confirmation")).toBeDisabled();
  await page.getByTestId("reinscription-moyen").selectOption({ label: "Wave" });
  await capture(page, "reinscription-frais");
  await page.getByTestId("reinscription-vers-confirmation").click();
  await page.getByTestId("reinscription-enregistrer").click();
  await page.waitForURL(`**/admin/students/${d.ousmane}`);
  expect(await fiche(page, d.ousmane)).toMatchObject({ annee: "2026-2027", niveau: "L2", classe: "LPIG2-26/27", soldeDu: 250000 });
  expect(await inscriptions(page, d.ousmane)).toMatchObject([{ statut: "actif" }]);

  // Inscription définitive : la classe de L2 se confirme en une fois.
  await page.goto("/admin/inscription/definitive");
  await page.getByTestId("inscription-definitive-filiere").selectOption(d.filiere);
  await page.getByTestId("inscription-definitive-annee").selectOption("2026-2027");
  await page.getByTestId("inscription-definitive-niveau").selectOption(d.l2);
  const ligneFatou = page.getByTestId(`inscription-definitive-ligne-${d.fatou}`);
  await expect(ligneFatou).toContainText("LPIG1-25/26 (2025-2026)");
  await expect(ligneFatou).toContainText("Admis");
  await expect(page.getByTestId(`inscription-definitive-ligne-${d.ousmane}`)).toHaveCount(0);
  await expect(page.getByTestId(`inscription-definitive-ligne-${d.mamadou}`)).toHaveCount(0);
  await page.getByTestId("inscription-definitive-specialite").fill("Informatique de gestion");
  await page.getByTestId("inscription-definitive-tout-selectionner").check();
  await capture(page, "inscription-definitive");
  await page.getByTestId("inscription-definitive-sauvegarder").click();
  await expect(page.getByText("1 étudiant(s) définitivement inscrit(s) dans LPIG2-26/27", { exact: false })).toBeVisible();
  expect(await inscriptions(page, d.fatou)).toMatchObject([{ classe: "LPIG2-26/27", statut: "actif" }]);

  // Le diplômé garde sa classe de L3 et n'est pas réinscrit.
  expect(await fiche(page, d.ibrahima)).toMatchObject({ statut: "diplome", annee: "2025-2026" });
  expect(await inscriptions(page, d.ibrahima)).toEqual([]);
});

test("bascule d'une classe clôturée : chacun suit la décision du jury", async ({ page }) => {
  const d = await preparerCohortes(page);
  await executer(page, `
    S.addAnneeAcademique("2026-2027", { dateDebut: "2026-11-02", dateFin: "2027-07-30" });
    const St = await import("/src/data/structureStore.ts");
    St.cloturerClasses(a, {}, "Test");
  `, [d.classeL1, d.classeL3]);
  await connecter(page, "ADM-TEST", MDP_ADMIN);
  await page.goto("/admin/classe/bascule-annee");
  await page.getByTestId("bascule-annee-programme").selectOption(d.filiere);
  await page.getByTestId("bascule-annee-annee").selectOption("2025-2026");
  await page.getByTestId("bascule-annee-niveau").selectOption(d.l1);
  await page.getByTestId(`bascule-annee-check-${d.classeL1}`).check();
  await expect(page.getByTestId(`bascule-annee-etudiant-${d.fatou}`)).toContainText("Admis : passe en L2");
  await expect(page.getByTestId(`bascule-annee-etudiant-${d.mamadou}`)).toContainText("Redouble en L1");
  await expect(page.getByTestId("bascule-annee-resume")).toContainText("3 à inscrire en 2026-2027");
  await capture(page, "bascule-l1");
  await page.getByTestId("bascule-annee-creer-classe-cible").click();
  await page.getByTestId("bascule-annee-sauvegarder").click();
  await expect(page.getByText("2 dans LPIG2-26/27, 1 dans LPIG1-26/27", { exact: false })).toBeVisible();
  expect(await fiche(page, d.ousmane)).toMatchObject({ niveau: "L2", annee: "2026-2027", soldeDu: 50000 });
  expect(await fiche(page, d.mamadou)).toMatchObject({ niveau: "L1", annee: "2026-2027" });

  await page.getByTestId("bascule-annee-niveau").selectOption(d.l3);
  await page.getByTestId(`bascule-annee-check-${d.classeL3}`).check();
  await expect(page.getByTestId(`bascule-annee-etudiant-${d.ibrahima}`)).toContainText("Admis : diplômé");
  await page.getByTestId("bascule-annee-creer-classe-cible").click();
  await page.getByTestId("bascule-annee-sauvegarder").click();
  await expect(page.getByText("1 dans LPIG3-26/27, 1 diplômé(s)", { exact: false })).toBeVisible();
  await expect(page.getByTestId(`bascule-annee-etudiant-${d.ibrahima}`)).toContainText("Déjà diplômé");
  await capture(page, "bascule-l3");
  expect(await fiche(page, d.ibrahima)).toMatchObject({ statut: "diplome" });
  expect(await fiche(page, d.moussa)).toMatchObject({ niveau: "L3", annee: "2026-2027" });
  await page.goto("/admin/students");
  await expect(page.getByTestId("status-badge-diplome")).toBeVisible();
});
