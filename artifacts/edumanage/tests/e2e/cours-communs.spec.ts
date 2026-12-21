import { expect, test } from "@playwright/test";
import { connecter, MDP_ADMIN, MDP_PROF, preparerDonnees } from "./outils";

/** Cours communs (L3 Sciences de gestion, options MO et RH) : déclarer Anglais des Affaires 3
 * commun, planifier une séance commune aux deux classes, la voir une fois chez le professeur.
 * Données fictives. */

test("cours commun MO + RH : déclaration, séance commune, emploi du temps du professeur", async ({ page }) => {
  const donnees = await preparerDonnees(page);
  const ids = await page.evaluate(async () => {
    const lsg = (await import("/src/data/filiereStore.ts")).getFilieres().find((f) => f.code === "LSG")!;
    const l3 = (await import("/src/data/niveauStore.ts")).getNiveaux().find((n) => n.filiereId === lsg.id && n.alias === "L3")!;
    const O = await import("/src/data/optionNiveauStore.ts");
    const St = await import("/src/data/structureStore.ts");
    const C = await import("/src/data/curriculumStore.ts");
    const mo = O.ajouterOption(lsg.id, l3.id, { code: "MO", intitule: "Management des Organisations" });
    const rh = O.ajouterOption(lsg.id, l3.id, { code: "RH", intitule: "Gestion des Ressources Humaines" });
    const classe = (nom: string, optionId: string) => St.upsertClasse({ nom, filiereId: lsg.id, niveauId: l3.id, optionId, max: 40, annee: "2025-2026" });
    const classeMo = classe("LSG3-MO-25/26", mo.id);
    const classeRh = classe("LSG3-RH-25/26", rh.id);
    const ue = (code: string, optionId: string) => {
      const u = C.getUes().find((x) => x.code === code)!;
      return C.upsertUe({ ...u, optionId }, u.id);
    };
    const ec = (code: string, ueId: string, volCm: number) =>
      C.upsertEc({ code, libelle: "Anglais des Affaires 3", ueId, credits: 2, volCm, volTd: 0, volTp: 0, volTpe: 0, responsable: "" });
    const anglaisMo = ec("3GESMO1503", ue("LSGS5U2", mo.id).id, 30);
    const anglaisRh = ec("3GESRH1503", ue("LSGS5U3", rh.id).id, 20);
    const prof = (await import("/src/data/teacherStore.ts")).getTeachers().find((t) => t.matricule === "ENS-TEST-1")!.id;
    return { classeMo: classeMo.id, classeRh: classeRh.id, anglaisMo: anglaisMo.id, anglaisRh: anglaisRh.id, salle: St.getSalles()[1].id, prof };
  });
  await connecter(page, "ADM-TEST", MDP_ADMIN);

  // Écran « Cours communs » : la paire de même intitulé est proposée, puis déclarée.
  await page.goto("/admin/ecs");
  await page.getByTestId("ecs-cours-communs").click();
  await page.waitForURL("**/admin/ecs/cours-communs");
  await expect(page.getByTestId("cc-suggestion-0")).toContainText("Anglais des Affaires 3");
  await page.getByTestId("cc-declarer-0").click();
  await expect(page.getByTestId("cc-suggestion-0")).toContainText("Déclaré commun");
  await expect(page.getByTestId("cc-groupe")).toHaveCount(1);
  await expect(page.getByTestId("cc-heures")).toContainText("LSG3-MO-25/26");
  await expect(page.getByTestId("cc-heures")).toContainText("LSG3-RH-25/26");

  // Emploi du temps : la classe MO, et « Cours commun avec LSG3-RH » coché.
  const mardi = (() => { const d = new Date(`${donnees.lundi}T12:00:00`); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); })();
  await page.goto("/admin/schedule/new");
  await page.locator("#schedule-form-champ-1").selectOption(ids.anglaisMo);
  await page.locator("#schedule-form-champ-2").selectOption(ids.classeMo);
  await page.getByTestId(`seance-commun-${ids.classeRh}`).check();
  await page.locator("#schedule-form-champ-4").fill(mardi);
  await page.locator("#schedule-form-champ-5").selectOption(ids.salle);
  await page.locator("#schedule-form-champ-6").fill("10:00");
  await page.locator("#schedule-form-champ-7").fill("12:00");
  await page.locator("#schedule-form-champ-8").selectOption(ids.prof);
  await page.getByTestId("seance-enregistrer").click();
  await page.waitForURL("**/admin/schedule?week=*", { timeout: 8000 });
  const seances = await page.evaluate(async () => (await import("/src/data/studentStore.ts")).getSeances().filter((s) => s.seanceCommune));
  expect(seances.map((s) => s.classe).sort()).toEqual(["LSG3-MO-25/26", "LSG3-RH-25/26"]);
  expect(new Set(seances.map((s) => s.seanceCommune)).size).toBe(1);
  expect(seances.map((s) => [s.profId, s.jour, s.heureDebut])).toEqual([[ids.prof, 2, "10:00"], [ids.prof, 2, "10:00"]]);

  // Vue par enseignant : une seule carte, marquée « Commun », avec les deux classes.
  await page.goto(`/admin/schedule?week=${donnees.lundi}&mode=prof&teacherId=${ids.prof}`);
  await expect(page.getByTestId("edt-badge-commun")).toHaveCount(1);
  await expect(page.getByText("LSG3-MO-25/26 + LSG3-RH-25/26").first()).toBeVisible();

  // Le professeur voit le cours une fois : « Commun LSG3-MO-25/26 + LSG3-RH-25/26 ».
  await connecter(page, "PROF-KANE", MDP_PROF);
  await page.goto("/teacher/schedule");
  await expect(page.getByText("Commun LSG3-MO-25/26 + LSG3-RH-25/26")).toHaveCount(1);
});
