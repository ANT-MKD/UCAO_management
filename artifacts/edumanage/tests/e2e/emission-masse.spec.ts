import { expect, test } from "@playwright/test";
import { connecter, MDP_ADMIN, preparerDonnees } from "./outils";

/** Émission en masse : un étudiant déjà facturé pour les lignes choisies est décoché, avec la raison.
 * Données fictives uniquement. */
test("émission en masse : les étudiants déjà facturés sont décochés, sans double facturation", async ({ page }) => {
  await preparerDonnees(page);
  const d = await page.evaluate(async () => {
    const S = await import("/src/data/studentStore.ts");
    const St = await import("/src/data/structureStore.ts");
    const M = await import("/src/data/mockData.ts");
    const G = await import("/src/data/grilleFraisStore.ts");
    const F = await import("/src/data/fraisInscription.ts");
    const annee = S.getAnneeActuelle();
    const modele = St.getClasses().find((c) => c.niveau === "L3" && c.annee === annee)!;
    const niveauId = M.NIVEAUX.find((n) => n.filiereId === modele.filiereId && n.alias === "L3")!.id;
    const classe = St.upsertClasse({ nom: "L3-EMISSION", filiereId: modele.filiereId, niveauId, max: 40, annee });
    const dans = (jours: number) => new Date(Date.now() + jours * 86400000).toISOString().slice(0, 10);
    G.upsertGrilleFrais({
      filiereId: classe.filiereId, niveau: "L3", annee, modeleFraisId: "mf-seed-2",
      lignes: [
        { id: "l-inscription", intitule: "Inscription", montant: 50000, modalite: "avant_inscription" },
        { id: "l-scolarite", intitule: "Scolarité", montant: 200000, modalite: "echeances", echeancesPersonnalisees: [dans(30), dans(60)].map((date) => ({ date, montant: 100000 })) },
      ],
    });
    const inscrire = (prenom: string, nom: string) => S.registerNewEtudiant(
      { prenom, nom, sexe: "F", dateNaissance: "", email: "", filiereId: classe.filiereId, classeId: classe.id, niveau: "L3",
        statut: "inscrit", annee, soldeDu: 0, inscriptionUniquePayee: false },
      S.allocateMatricule(classe.filiere, annee),
    );
    const [fatou, mamadou, moussa] = [inscrire("Fatou", "SOW"), inscrire("Mamadou", "KANE"), inscrire("Moussa", "NDIAYE")];
    // Fatou : toute l'année facturée. Mamadou : seulement l'inscription. Moussa : rien.
    F.appliquerFraisDeLAnnee({ etudiantId: fatou.id, modeleFraisId: "mf-seed-2", modeleFraisIntitule: "Étudiant régulier", regleesMaintenant: new Set(),
      dateOperation: dans(0), acteurId: "test" });
    S.emettreQuittanceBrute({ etudiantId: mamadou.id, date: dans(0), lignes: [{ label: "Inscription", montant: 50000 }], reference: "" });
    return { fatou: fatou.id, mamadou: mamadou.id, moussa: moussa.id, filiereId: classe.filiereId, niveauId, classeId: classe.id };
  });
  const quittances = (id: string) => page.evaluate(async (etudiantId) => {
    const S = await import("/src/data/studentStore.ts");
    return S.getPaiementsByEtudiant(etudiantId).length;
  }, id);

  await connecter(page, "ADM-TEST", MDP_ADMIN);
  const ouvrir = async () => {
    await page.goto("/admin/emissions-masse/new");
    await page.getByTestId("emm-filiere").selectOption(d.filiereId);
    await page.getByTestId("emm-niveau").selectOption(d.niveauId);
    await page.getByTestId("emm-classe").selectOption(d.classeId);
    await page.getByTestId("emm-modele-frais").selectOption("mf-seed-2");
  };
  const caseDe = (id: string) => page.getByTestId(`emm-etudiant-${id}`);

  await ouvrir();
  await expect(caseDe(d.fatou)).not.toBeChecked();
  await expect(page.getByTestId(`emm-deja-${d.fatou}`)).toHaveText("Déjà facturé");
  await expect(caseDe(d.mamadou)).not.toBeChecked();
  await expect(page.getByTestId(`emm-deja-${d.mamadou}`)).toHaveText("Déjà facturé : Inscription");
  await expect(caseDe(d.moussa)).toBeChecked();
  await expect(page.getByTestId("emm-deja-factures")).toContainText("2 étudiants décochés : déjà facturés");
  if (process.env.CAPTURES_DIR) await page.screenshot({ path: `${process.env.CAPTURES_DIR}/emission-masse.png`, fullPage: true });

  // Recoché à la main : l'application demande confirmation, et un refus n'émet rien.
  await caseDe(d.fatou).check();
  page.once("dialog", (dialog) => { expect(dialog.message()).toContain("Fatou SOW"); void dialog.dismiss(); });
  await page.getByTestId("emm-submit").click();
  await expect(page).toHaveURL(/emissions-masse\/new$/);
  expect(await quittances(d.fatou)).toBe(3);
  await caseDe(d.fatou).uncheck();

  await page.getByTestId("emm-submit").click();
  await expect(page).toHaveURL(/emissions-masse\/emm-/);
  expect([await quittances(d.fatou), await quittances(d.mamadou), await quittances(d.moussa)]).toEqual([3, 1, 3]);

  // Deuxième émission sans la ligne « Inscription » : Mamadou, à qui il manque la scolarité, est coché.
  await ouvrir();
  await expect(caseDe(d.moussa)).not.toBeChecked();
  await page.locator("label", { hasText: "Avant inscription" }).getByRole("checkbox").uncheck();
  await expect(caseDe(d.mamadou)).toBeChecked();
  await expect(caseDe(d.fatou)).not.toBeChecked();
  await page.getByTestId("emm-submit").click();
  await expect(page).toHaveURL(/emissions-masse\/emm-/);
  expect([await quittances(d.fatou), await quittances(d.mamadou), await quittances(d.moussa)]).toEqual([3, 3, 3]);
});
