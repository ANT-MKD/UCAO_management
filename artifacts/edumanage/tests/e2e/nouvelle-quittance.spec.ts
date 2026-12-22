import { expect, test } from "@playwright/test";
import { connecter, MDP_ADMIN, preparerDonnees } from "./outils";

/** Nouvelle quittance → Facture unique : chaque échéance porte sa date complète et son état ; une
 * échéance déjà facturée se règle sur sa quittance au lieu d'être facturée une deuxième fois. */
test("nouvelle quittance : dates et suivi des échéances, date limite, règlement sans double facturation", async ({ page }) => {
  await preparerDonnees(page);
  const d = await page.evaluate(async () => {
    const S = await import("/src/data/studentStore.ts");
    const St = await import("/src/data/structureStore.ts");
    const G = await import("/src/data/grilleFraisStore.ts");
    const F = await import("/src/data/fraisInscription.ts");
    const annee = S.getAnneeActuelle();
    const classe = St.getClasses().find((c) => c.niveau === "L3" && c.annee === annee)!;
    const dans = (jours: number) => new Date(Date.now() + jours * 86400000).toISOString().slice(0, 10);
    const echeances = [dans(-40), dans(-10), dans(50), dans(80)];
    G.upsertGrilleFrais({
      filiereId: classe.filiereId, niveau: classe.niveau, annee, modeleFraisId: "mf-seed-2",
      lignes: [
        { id: "l-inscription", intitule: "Inscription", montant: 50000, modalite: "avant_inscription" },
        { id: "l-scolarite", intitule: "Scolarité", montant: 400000, modalite: "echeances", echeancesPersonnalisees: echeances.map((date) => ({ date, montant: 100000 })) },
      ],
    });
    const fatou = S.registerNewEtudiant(
      { prenom: "Fatou", nom: "SOW", sexe: "F", dateNaissance: "", email: "", filiereId: classe.filiereId, classeId: classe.id, niveau: classe.niveau,
        statut: "inscrit", annee, soldeDu: 0, inscriptionUniquePayee: false },
      S.allocateMatricule(classe.filiere, annee),
    );
    // Inscription et 1re échéance réglées ; 2e et 3e facturées ; 4e pas encore (quittance annulée).
    F.appliquerFraisDeLAnnee({ etudiantId: fatou.id, modeleFraisId: "mf-seed-2", modeleFraisIntitule: "Étudiant régulier", regleesMaintenant: new Set(["l-scolarite#1"]),
      dateOperation: dans(-40), reglement: { date: dans(-40), moyen: "Wave", reference: "W-001" }, acteurId: "test" });
    const quittance = (n: number) => S.getPaiementsByEtudiant(fatou.id).find((p) => p.rubrique.includes(`Échéance ${n}/4`))!;
    S.payerQuittance({ id: quittance(2).id, montant: 75000, moyen: "Wave", reference: "W-002", date: dans(-10) });
    S.cancelPaiement(quittance(4).id);
    return { id: fatou.id, matricule: fatou.matricule, dates: echeances, deuxieme: quittance(2).id };
  });
  const jma = (iso: string) => iso.split("-").reverse().join("/");

  await connecter(page, "ADM-TEST", MDP_ADMIN);
  await page.goto("/admin/paiements/new");
  await page.getByPlaceholder(/Nom, prénom/i).fill(d.matricule);
  await page.getByTestId(`student-option-${d.id}`).click();
  // Les quittances en attente disent de quelle échéance il s'agit.
  await expect(page.getByTestId(`quittance-attente-${d.deuxieme}`)).toContainText(`Scolarité — Échéance 2/4 (${jma(d.dates[1])})`);
  await expect(page.getByTestId(`quittance-attente-${d.deuxieme}`)).toContainText("en retard");
  await page.getByTestId("btn-next-step1").click();

  // Une date complète et un état par échéance ; seule celle qui n'est pas facturée se coche.
  await expect(page.getByTestId("addpaiement-modele-frais")).toHaveValue("mf-seed-2");
  for (const [i, date] of d.dates.entries()) await expect(page.getByTestId(`frais-l-scolarite#${i + 1}`)).toContainText(jma(date));
  await expect(page.getByTestId("etat-frais-l-inscription")).toHaveText("Réglée");
  await expect(page.getByTestId("etat-frais-l-scolarite#1")).toHaveText("Réglée");
  await expect(page.getByTestId("etat-frais-l-scolarite#2")).toHaveText(/En retard — reste 25\s000/);
  await expect(page.getByTestId("etat-frais-l-scolarite#3")).toHaveText("À venir");
  await expect(page.getByTestId("etat-frais-l-scolarite#4")).toHaveText("Pas encore facturée");
  await expect(page.locator('[data-testid^="frais-l-"] input[type="checkbox"]')).toHaveCount(1);
  await expect(page.getByTestId("btn-regler-frais-l-scolarite#1")).toHaveCount(0);
  await expect(page.getByTestId("btn-regler-frais-l-scolarite#3")).toBeVisible();

  // La date limite reprend celle de l'échéance cochée ; la confirmation et le reçu portent la date.
  await page.getByTestId("frais-l-scolarite#4").click();
  await expect(page.getByTestId("addpaiement-date-limite")).toHaveValue(d.dates[3]);
  await expect(page.getByTestId("input-montant")).toHaveValue("100000");
  await page.getByRole("button", { name: "Confirmer" }).click();
  await expect(page.getByText(`Scolarité — Échéance 4/4 (${jma(d.dates[3])})`)).toBeVisible();
  await page.getByRole("button", { name: "Valider et Générer Reçu" }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/students/${d.id}$`));

  // La 2e échéance se règle sur sa quittance : aucune nouvelle quittance n'est créée.
  await page.goto("/admin/paiements/new");
  await page.getByPlaceholder(/Nom, prénom/i).fill(d.matricule);
  await page.getByTestId(`student-option-${d.id}`).click();
  await page.getByTestId("btn-next-step1").click();
  await expect(page.getByTestId("etat-frais-l-scolarite#4")).toHaveText("Réglée");
  await expect(page.getByText("Tout est déjà facturé pour")).toBeVisible();
  await page.getByTestId("btn-regler-frais-l-scolarite#2").click();
  await expect(page.getByTestId("input-montant")).toHaveValue("25000");
  await page.getByRole("button", { name: "Confirmer" }).click();
  await page.getByRole("button", { name: "Valider le règlement" }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/paiements/${d.deuxieme}$`));

  const fin = await page.evaluate(async (id) => {
    const S = await import("/src/data/studentStore.ts");
    const F = await import("/src/data/fraisInscription.ts");
    const { recuOfficielHtml } = await import("/src/lib/recuPaiement.ts");
    const e = S.getEtudiantById(id)!;
    const suivi = F.suiviFraisDeLAnnee(id, e.annee, F.fraisDeLaGrille(e.filiereId, e.niveau, e.annee, "mf-seed-2")!, new Date().toISOString().slice(0, 10));
    return { etats: suivi.map((s) => s.etat), quittances: F.quittancesDeLAnnee(id, e.annee).length, recu: recuOfficielHtml(suivi[4].quittance!) };
  }, d.id);
  expect(fin.etats).toEqual(["reglee", "reglee", "reglee", "a_regler", "reglee"]);
  expect(fin.quittances).toBe(4);
  expect(fin.recu).toContain(`Scolarité — Échéance 4/4 (${jma(d.dates[3])})`);
});
