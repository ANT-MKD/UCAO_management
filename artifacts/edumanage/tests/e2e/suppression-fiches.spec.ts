import { expect, test } from "@playwright/test";
import { connecter, MDP_ADMIN, preparerDonnees } from "./outils";

/** Suppression des fiches créées par erreur, depuis les listes (accès complet seulement). */
test.describe("suppression de fiches", () => {
  test("Liste étudiants : Awa (sans historique) supprimée, Ousmane (dossier d'abandon) conservé avec la raison", async ({ page }) => {
    const d = await preparerDonnees(page);
    const ousmaneId = await page.evaluate(async () => {
      const S = await import("/src/data/studentStore.ts");
      const A = await import("/src/data/abandonStore.ts");
      const awa = S.getEtudiants()[0];
      const o = S.registerNewEtudiant(
        { prenom: "Ousmane", nom: "DIALLO", sexe: "M", dateNaissance: "2002-03-04", email: "ousmane@test.sn", filiereId: awa.filiereId, classeId: awa.classeId, niveau: awa.niveau, statut: "inscrit", annee: awa.annee, soldeDu: 0, inscriptionUniquePayee: true, motDePasse: "Provisoire1" } as never,
        S.allocateMatricule(awa.filiere, awa.annee),
      );
      const admin = S.getUserAccounts().find((u) => u.identifier === "ADM-TEST")!;
      A.creerAbandon({ etudiantId: o.id, sessionsAbandonnees: [], dateAbandon: "2026-01-10", motif: "Départ", valideParId: admin.id, valideParLabel: "Admin" });
      return o.id;
    });
    await connecter(page, "ADM-TEST", MDP_ADMIN);
    await page.goto("/admin/students");
    await page.getByTestId(`select-row-${d.etudiantId}`).check();
    await page.getByTestId(`select-row-${ousmaneId}`).check();
    await page.getByTestId("bulk-delete-students").click();

    const fenetre = page.getByTestId("suppression-fiches");
    await expect(page.getByTestId("suppression-fiches-liste")).toContainText("Awa SECK");
    await expect(page.getByTestId("suppression-fiches-liste")).toContainText("Ousmane DIALLO");
    await expect(fenetre).toContainText("définitive");
    // Motif et phrase de confirmation exigés.
    await expect(page.getByTestId("suppression-fiches-confirmer")).toBeDisabled();
    await page.getByTestId("suppression-fiches-motif").fill("Importation en double");
    await expect(page.getByTestId("suppression-fiches-confirmer")).toBeDisabled();
    await page.getByTestId("suppression-fiches-phrase").fill("supprimer");
    await page.getByTestId("suppression-fiches-confirmer").click();

    await expect(page.getByTestId("suppression-fiches-nb-supprimes")).toHaveText("1 supprimé(s)");
    await expect(page.getByTestId(`suppression-fiches-conserve-${ousmaneId}`)).toContainText("Ousmane DIALLO — a déjà un dossier d'abandon");
    await expect(page.getByTestId("suppression-fiches-bilan")).toContainText("Nouvel abandon");
    await page.getByTestId("suppression-fiches-fermer").click();

    await expect(page.getByTestId(`select-row-${d.etudiantId}`)).toHaveCount(0);
    await expect(page.getByTestId(`select-row-${ousmaneId}`)).toBeVisible();
    // Ousmane reste coché (il n'a pas été supprimé) ; Awa a quitté la sélection.
    await expect(page.getByTestId("bulk-actions-bar")).toContainText("1 sélectionné(s)");
    const reste = await page.evaluate(async (id) => {
      const S = await import("/src/data/studentStore.ts");
      return { compte: S.getUserAccounts().some((u) => u.linkedId === id), journal: S.getAuditLogs().filter((l) => l.action === "suppression_fiche").map((l) => l.meta) };
    }, d.etudiantId);
    expect(reste.compte).toBe(false);
    expect(reste.journal).toEqual([`Awa SECK (${d.matricule}) — motif : Importation en double`]);
  });

  test("Liste professeurs : KANE, qui a des séances, est conservé ; un professeur sans historique est supprimé", async ({ page }) => {
    await preparerDonnees(page);
    const { kane, diop } = await page.evaluate(async () => {
      const T = await import("/src/data/teacherStore.ts");
      const S = await import("/src/data/studentStore.ts");
      const admin = S.getUserAccounts().find((u) => u.identifier === "ADM-TEST")!;
      const nouveau = T.addTeacher({ prenom: "Aminata", nom: "DIOP", matricule: "ENS-2026-099", telephone: "", specialite: "", grade: "Vacataire", tauxHoraire: 0 } as never, admin.id);
      return { kane: T.getTeachers().find((t) => t.nom === "KANE")!.id, diop: nouveau.id };
    });
    await connecter(page, "ADM-TEST", MDP_ADMIN);
    await page.goto("/admin/teachers");
    await page.getByTestId(`select-row-${kane}`).check();
    await page.getByTestId(`select-row-${diop}`).check();
    await page.getByTestId("bulk-delete-teachers").click();
    await page.getByTestId("suppression-fiches-motif").fill("Doublon de saisie");
    await page.getByTestId("suppression-fiches-phrase").fill("SUPPRIMER");
    await page.getByTestId("suppression-fiches-confirmer").click();
    await expect(page.getByTestId("suppression-fiches-nb-supprimes")).toHaveText("1 supprimé(s)");
    await expect(page.getByTestId(`suppression-fiches-conserve-${kane}`)).toContainText("a déjà des séances à l'emploi du temps");
    await expect(page.getByTestId("suppression-fiches-bilan")).toContainText("désactivez plutôt son compte");
    await page.getByTestId("suppression-fiches-fermer").click();
    await expect(page.getByTestId(`select-row-${diop}`)).toHaveCount(0);
    await expect(page.getByTestId(`select-row-${kane}`)).toBeVisible();
  });

  test("un compte limité par un rôle ne voit pas le bouton de suppression", async ({ page }) => {
    const d = await preparerDonnees(page);
    await page.evaluate(async () => {
      const S = await import("/src/data/studentStore.ts");
      const admin = S.getUserAccounts().find((u) => u.identifier === "ADM-TEST")!;
      const c = S.creerCompteStaff({ role: "admin", prenom: "Binta", nom: "SOW", identifier: "SEC-SOW", email: "sow@test.sn", password: "Provisoire1", roleId: "role-direction" }, admin.id);
      S.definirMotDePasseDefinitif(c.id, "Direction2027");
    });
    await connecter(page, "SEC-SOW", "Direction2027");
    await page.goto("/admin/students");
    await page.getByTestId(`select-row-${d.etudiantId}`).check();
    await expect(page.getByTestId("bulk-actions-bar")).toBeVisible();
    await expect(page.getByTestId("bulk-export-students")).toBeVisible();
    await expect(page.getByTestId("bulk-delete-students")).toHaveCount(0);
  });
});
