import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import * as XLSX from "xlsx";
import { connecter, MDP_ADMIN, preparerDonnees } from "./outils";

/** Maquette des UE et des EC au format de la maquette officielle : modèle de la filière (une
 * feuille par niveau, un bloc par semestre), importation avec aperçu et motifs de refus,
 * exportation relisible. Données fictives. */

async function telecharger(page: Page, declencher: () => Promise<void>) {
  const [fichier] = await Promise.all([page.waitForEvent("download"), declencher()]);
  const lu = XLSX.read(await readFile((await fichier.path())!), { type: "buffer" });
  return { nom: fichier.suggestedFilename(), lu };
}

/** Écrit une ligne d'EC dans le modèle : code / intitulé / crédits de l'UE seulement sur sa
 * première ligne, comme sur la maquette officielle. */
function ecrire(ws: XLSX.WorkSheet, ligne: number, v: { codeUe?: string; ue?: string; credits?: number; ec: string; heures: [number, number, number, number] }) {
  if (v.codeUe) ws[`A${ligne}`] = { t: "s", v: v.codeUe };
  if (v.ue) ws[`B${ligne}`] = { t: "s", v: v.ue };
  ws[`C${ligne}`] = { t: "s", v: v.ec };
  ["D", "E", "F", "G"].forEach((c, i) => { ws[`${c}${ligne}`] = { t: "n", v: v.heures[i] }; });
  if (v.credits !== undefined) ws[`I${ligne}`] = { t: "n", v: v.credits };
}

test("maquette : modèle de la filière, importation avec aperçu et refus, exportation relisible", async ({ page }) => {
  await preparerDonnees(page);
  await connecter(page, "ADM-TEST", MDP_ADMIN);
  const lpig = await page.evaluate(async () => (await import("/src/data/filiereStore.ts")).getFilieres().find((f) => f.code === "LPIG")!.id);
  await page.goto("/admin/ues");

  await page.getByTestId("maquette-import").click();
  await page.getByTestId("maquette-filiere").selectOption(lpig);
  const modele = await telecharger(page, () => page.getByTestId("maquette-modele").click());
  expect(modele.nom).toBe("modele-maquette-LPIG.xlsx");
  expect(modele.lu.SheetNames).toEqual(["Licence 1", "Licence 2", "Licence 3", "Mode d'emploi"]);
  const l1 = modele.lu.Sheets["Licence 1"];
  expect(l1.A2.v).toBe("Diplôme : LICENCE INFORMATIQUE DE GESTION");
  expect(l1.A6.v).toBe("Semestre 1");
  expect([l1.A7.v, l1.B7.v, l1.C7.v, l1.H6.v, l1.I6.v]).toEqual(["Code UE", "Unités d'enseignements", "Éléments constitutifs d'unité", "VHT", "Crédits"]);
  expect(l1.A8?.v ?? "").toBe("");

  // Le modèle rempli : une UE de S1 à deux EC, une UE de S3 dont un EC reprend un code déjà pris.
  ecrire(l1, 8, { codeUe: "INF1101", ue: "Algorithmique (Obligatoire)", credits: 6, ec: "1INF1101 : Algorithmique", heures: [20, 10, 0, 20] });
  ecrire(l1, 9, { ec: "2INF1101 : Programmation", heures: [0, 5, 15, 30] });
  const l2 = modele.lu.Sheets["Licence 2"];
  expect(l2.A6.v).toBe("Semestre 3");
  ecrire(l2, 8, { codeUe: "INF1301", ue: "Réseaux (Obligatoire)", credits: 5, ec: "1INF1301 : Réseaux locaux", heures: [20, 10, 10, 20] });
  ecrire(l2, 9, { ec: "1INF1101 : Routage", heures: [10, 10, 10, 20] });
  await page.getByTestId("maquette-fichier").setInputFiles({
    name: "maquette-lpig.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(XLSX.write(modele.lu, { type: "buffer", bookType: "xlsx" })),
  });

  await expect(page.getByTestId("maquette-apercu")).toBeVisible();
  await expect(page.getByTestId("maquette-ue-INF1101")).toContainText("Algorithmique");
  await expect(page.getByTestId("maquette-ue-INF1301")).toBeVisible();
  await expect(page.getByTestId("maquette-refus")).toContainText("Code EC 1INF1101 déjà utilisé ligne 8 (« Algorithmique », UE INF1101) : corrigez-le, par exemple 2INF1301.");
  await expect(page.getByTestId("maquette-avertissements")).toContainText("Semestre 1 : 6 crédits au lieu de 30.");
  // Rien n'est enregistré avant la confirmation.
  expect(await page.evaluate(async () => (await import("/src/data/curriculumStore.ts")).getUes().some((u) => u.code === "INF1101"))).toBe(false);
  await expect(page.getByTestId("maquette-confirmer")).toHaveText("Enregistrer 2 UE et 3 EC");
  await page.getByTestId("maquette-confirmer").click();
  await expect(page.getByTestId("maquette-bilan-texte")).toHaveText("2 UE créées, 0 mise à jour · 3 EC créés, 0 mis à jour");
  await expect(page.getByTestId("maquette-refus-bilan")).toContainText("1INF1101 : Routage");
  await page.getByTestId("maquette-fermer").click();

  const enregistre = await page.evaluate(async () => {
    const C = await import("/src/data/curriculumStore.ts");
    const ue = C.getUes().find((u) => u.code === "INF1101")!;
    return { ue: [ue.filiere, ue.niveau, ue.semestre, ue.type, ue.credits], ecs: C.getEcs().filter((e) => e.ueId === ue.id).map((e) => [e.code, e.credits, e.vht]).sort() };
  });
  expect(enregistre).toEqual({ ue: ["LPIG", "L1", "S1", "Obligatoire", 6], ecs: [["1INF1101", 6, 50], ["2INF1101", 6, 50]] });

  // Export de la filière : même présentation, relu sans rien à changer.
  await page.getByLabel("Toutes les filières").selectOption(lpig);
  const exporte = await telecharger(page, () => page.getByTestId("maquette-export-excel").click());
  expect(exporte.nom).toMatch(/^maquette-LPIG-\d{4}-\d{2}-\d{2}\.xlsx$/);
  expect(exporte.lu.SheetNames).toEqual(["Licence 1", "Licence 2", "Licence 3"]);
  const lignes = XLSX.utils.sheet_to_json<unknown[]>(exporte.lu.Sheets["Licence 1"], { header: 1, defval: "" });
  const premiere = lignes.findIndex((l) => l[0] === "INF1101");
  expect(lignes[premiere].slice(0, 3)).toEqual(["INF1101", "Algorithmique (Obligatoire)", "1INF1101 : Algorithmique"]);
  expect(lignes[premiere + 1][2]).toBe("2INF1101 : Programmation");
  // Code UE fusionné sur les deux lignes de ses EC (sheet_to_json part de la première ligne écrite).
  const r = premiere + XLSX.utils.decode_range(exporte.lu.Sheets["Licence 1"]["!ref"]!).s.r;
  expect(exporte.lu.Sheets["Licence 1"]["!merges"]?.some((m) => m.s.c === 0 && m.s.r === r && m.e.r === r + 1)).toBe(true);

  await page.getByTestId("maquette-import").click();
  await page.getByTestId("maquette-filiere").selectOption(lpig);
  await page.getByTestId("maquette-fichier").setInputFiles({
    name: "maquette-exportee.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(XLSX.write(exporte.lu, { type: "buffer", bookType: "xlsx" })),
  });
  await expect(page.getByTestId("maquette-confirmer")).toHaveText("Déjà à jour");
  await expect(page.getByTestId("maquette-confirmer")).toBeDisabled();
  await expect(page.getByTestId("maquette-refus")).toHaveCount(0);
});
