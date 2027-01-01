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

/** « Payé une seule fois », coché dans la grille : facturé aux nouveaux, pas aux anciens, que la classe
 * soit mélangée (redoublants et nouveaux) ou composée d'anciens seulement. */
test("émission en masse : ce qui ne se paie qu'une fois n'est pas facturé aux anciens", async ({ page }) => {
  await preparerDonnees(page);
  const d = await page.evaluate(async () => {
    const S = await import("/src/data/studentStore.ts");
    const St = await import("/src/data/structureStore.ts");
    const M = await import("/src/data/mockData.ts");
    const G = await import("/src/data/grilleFraisStore.ts");
    const annee = S.getAnneeActuelle();
    const filiereId = M.FILIERES.find((f) => f.code === "LPIG")!.id;
    const niveauId = M.NIVEAUX.find((n) => n.filiereId === filiereId && n.alias === "L1")!.id;
    const classe = (nom: string, an = annee) => St.upsertClasse({ nom, filiereId, niveauId, max: 40, annee: an });
    const [melangee, anciens, anDernier] = [classe("L1-MELANGEE"), classe("L1-ANCIENS"), classe("L1-AN-DERNIER", "2024-2025")];
    const grille = G.upsertGrilleFrais({
      filiereId, niveau: "L1", annee, modeleFraisId: "mf-seed-2",
      lignes: [
        { id: "l-inscription", intitule: "Frais d'inscription", montant: 50000, modalite: "avant_inscription" },
        { id: "l-sante", intitule: "Santé", montant: 5000, modalite: "avant_inscription" },
      ],
    });
    const nouveau = (prenom: string, nom: string, c: { id: string }) => S.registerNewEtudiant(
      { prenom, nom, sexe: "F", dateNaissance: "", email: "", filiereId, classeId: c.id, niveau: "L1", statut: "inscrit", annee, soldeDu: 0, inscriptionUniquePayee: false },
      S.allocateMatricule("LPIG", annee),
    ).id;
    // Ancien : inscrit l'année précédente, puis réinscrit cette année.
    const ancien = (prenom: string, nom: string, c: { id: string }) => {
      const e = S.registerNewEtudiant(
        { prenom, nom, sexe: "M", dateNaissance: "", email: "", filiereId, classeId: anDernier.id, niveau: "L1", statut: "inscrit", annee: "2024-2025", soldeDu: 0, inscriptionUniquePayee: false },
        S.allocateMatricule("LPIG", "2024-2025"),
      );
      S.registerReinscription({ etudiantId: e.id, annee, filiereId, classeId: c.id, niveau: "L1", statut: "actif" });
      return e.id;
    };
    return {
      filiereId, niveauId, grille: grille.id, melangee: melangee.id, anciens: anciens.id,
      awa: nouveau("Awa", "SECK", melangee), ousmane: ancien("Ousmane", "DIALLO", melangee),
      mamadou: ancien("Mamadou", "KANE", anciens), ibrahima: ancien("Ibrahima", "FALL", anciens),
    };
  });
  const facture = (id: string) => page.evaluate(async (etudiantId) => {
    const S = await import("/src/data/studentStore.ts");
    return S.getPaiementsByEtudiant(etudiantId).flatMap((q) => q.lignes ?? []).map((l) => l.label).sort();
  }, id);

  // La case se coche dans la grille et s'enregistre avec elle.
  await connecter(page, "ADM-TEST", MDP_ADMIN);
  await page.goto("/admin/grille-frais");
  await page.getByTestId(`grille-frais-editer-${d.grille}`).click();
  await expect(page.getByTestId("grille-ligne-unique-l-inscription")).not.toBeChecked();
  await page.getByTestId("grille-ligne-unique-l-inscription").check();
  if (process.env.CAPTURES_DIR) await page.screenshot({ path: `${process.env.CAPTURES_DIR}/grille-une-seule-fois.png`, fullPage: true });
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Grille tarifaire enregistrée")).toBeVisible();

  const ouvrir = async (classeId: string) => {
    await page.goto("/admin/emissions-masse/new");
    await page.getByTestId("emm-filiere").selectOption(d.filiereId);
    await page.getByTestId("emm-niveau").selectOption(d.niveauId);
    await page.getByTestId("emm-classe").selectOption(classeId);
    await page.getByTestId("emm-modele-frais").selectOption("mf-seed-2");
  };
  const inscription = page.getByTestId("emm-ligne-l-inscription");
  const mention = page.getByTestId("emm-unique-l-inscription");

  // Classe mélangée : la ligne reste cochée, mais seul le nouveau la paie.
  await ouvrir(d.melangee);
  await expect(inscription).toBeChecked();
  await expect(mention).toHaveText("Payé une seule fois : facturé au nouveau, pas à l'ancien.");
  await expect(page.getByTestId(`emm-ancien-${d.ousmane}`)).toHaveText("Ancien");
  await expect(page.getByTestId(`emm-ancien-${d.awa}`)).toHaveCount(0);
  expect((await page.getByTestId("emm-montants").innerText()).replace(/[^\d\n]/g, "").split("\n").filter(Boolean)).toEqual(["55000", "5000"]);
  if (process.env.CAPTURES_DIR) await page.screenshot({ path: `${process.env.CAPTURES_DIR}/emission-anciens.png`, fullPage: true });
  // Seule cette ligne cochée : rien à facturer à l'ancien.
  await page.getByTestId("emm-ligne-l-sante").uncheck();
  await expect(page.getByTestId(`emm-etudiant-${d.ousmane}`)).toBeDisabled();
  await expect(page.getByTestId(`emm-etudiant-${d.ousmane}`)).not.toBeChecked();
  await expect(page.getByTestId(`emm-ancien-${d.ousmane}`)).toHaveText("Ancien : rien à facturer");
  await page.getByTestId("emm-ligne-l-sante").check();
  await page.getByTestId("emm-submit").click();
  await expect(page).toHaveURL(/emissions-masse\/emm-/);
  expect(await facture(d.awa)).toEqual(["Frais d'inscription", "Santé"]);
  expect(await facture(d.ousmane)).toEqual(["Santé"]);

  // Après coup, l'ancien n'apparaît pas comme facturé « en partie » : il ne lui manque rien.
  await ouvrir(d.melangee);
  await expect(page.getByTestId(`emm-deja-${d.ousmane}`)).toHaveText("Déjà facturé");

  // « Compléter le dossier » d'un ancien suit la même règle.
  await page.goto(`/admin/students/${d.mamadou}/modifier`);
  await page.getByTestId("dossier-etape-5").click();
  await page.getByTestId("frais-modele").selectOption("mf-seed-2");
  await expect(page.getByTestId("frais-non-refactures")).toHaveText("Payé une seule fois, non refacturé à un ancien : Frais d'inscription.");
  await expect(page.getByText("Frais obligatoires (à l'inscription)").locator("..")).not.toContainText("Frais d'inscription");

  // Classe d'anciens : la ligne est décochée. Recochée à la main, c'est annoncé ; changer de classe la remet.
  await ouvrir(d.anciens);
  await expect(inscription).not.toBeChecked();
  await expect(mention).toHaveText("Payé une seule fois : décoché, la classe n'a que des anciens.");
  await inscription.check();
  await expect(mention).toHaveText("Payé une seule fois, mais coché à la main : facturé aussi aux 2 anciens.");
  await page.getByTestId("emm-classe").selectOption(d.melangee);
  await page.getByTestId("emm-classe").selectOption(d.anciens);
  await expect(inscription).not.toBeChecked();
  await page.getByTestId("emm-submit").click();
  await expect(page).toHaveURL(/emissions-masse\/emm-/);
  expect([await facture(d.mamadou), await facture(d.ibrahima)]).toEqual([["Santé"], ["Santé"]]);
});
