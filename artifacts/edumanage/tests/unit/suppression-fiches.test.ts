import { describe, expect, it, vi } from "vitest";
import { preparerEtablissement } from "../fixtures/etablissement";

/** Suppression des fiches créées par erreur : sans base (mêmes règles vérifiées dans le navigateur)
 * et avec la base (la fonction serveur « comptes » décide ; l'écran est rechargé). */

async function etablissement() {
  vi.resetModules();
  const e = await preparerEtablissement();
  const F = await import("@/data/suppressionFiches");
  const T = await import("@/data/teacherStore");
  return { e, F, T };
}

describe("sans base : seules les fiches sans historique sont supprimées", () => {
  it("étudiants : Awa (importée par erreur) supprimée avec son inscription et son compte ; Ousmane (notes) et Fatou (abandon) conservés", async () => {
    const { e, F } = await etablissement();
    const C = await import("@/data/contactStore");
    const A = await import("@/data/abandonStore");
    const [awa, ousmane, fatou] = [e.inscrire("Awa", "SECK"), e.inscrire("Ousmane", "DIALLO"), e.inscrire("Fatou", "SOW")];
    C.addContact({ etudiantId: awa.id, role: "pere", nomComplet: "Moussa SECK", telephone: "", email: "", adresse: "", lien: "" } as never, e.admin.id);
    const [ec] = e.ecsDe(e.uesDu("S5")[0].id);
    e.noter(ousmane.id, ec.id, "examen", 12, 100);
    A.creerAbandon({ etudiantId: fatou.id, sessionsAbandonnees: [], dateAbandon: "2026-01-10", motif: "Départ", valideParId: e.admin.id, valideParLabel: "Admin" });
    expect(e.S.getUserAccounts().some((u) => u.linkedId === awa.id)).toBe(true);

    const bilan = await F.supprimerFiches("etudiant", [awa.id, ousmane.id, fatou.id, awa.id, "inconnu"], "  Importation en double  ", e.admin.id);

    expect(bilan.resultats).toEqual([
      { id: awa.id, supprime: true },
      { id: ousmane.id, supprime: false, motif: "a déjà des notes" },
      { id: fatou.id, supprime: false, motif: "a déjà un dossier d'abandon" },
      { id: "inconnu", supprime: false, motif: "fiche introuvable" },
    ]);
    expect(e.S.getEtudiants().some((x) => x.id === awa.id)).toBe(false);
    expect(e.S.getInscriptions().some((i) => i.etudiantId === awa.id)).toBe(false);
    expect(e.S.getUserAccounts().some((u) => u.linkedId === awa.id)).toBe(false);
    expect(C.getContactsPourEtudiant(awa.id)).toEqual([]);
    for (const garde of [ousmane, fatou]) {
      expect(e.S.getEtudiants().some((x) => x.id === garde.id)).toBe(true);
      expect(e.S.getInscriptions().some((i) => i.etudiantId === garde.id)).toBe(true);
      expect(e.S.getUserAccounts().some((u) => u.linkedId === garde.id)).toBe(true);
    }
    const journal = e.S.getAuditLogs().filter((l) => l.action === "suppression_fiche");
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ actorUserId: e.admin.id, targetType: "etudiant", targetId: awa.id, meta: `Awa SECK (${awa.matricule}) — motif : Importation en double` });
  });

  it("enseignants : sans historique supprimé avec son compte ; avec des séances conservé", async () => {
    const { e, F, T } = await etablissement();
    const sans = T.addTeacher({ prenom: "Aminata", nom: "DIOP", matricule: "ENS-2026-099", telephone: "", specialite: "", grade: "Vacataire", tauxHoraire: 0 }, e.admin.id);
    e.S.creerCompteStaff({ role: "teacher", prenom: "Aminata", nom: "DIOP", identifier: "PROF-DIOP", email: "diop@test.sn", password: "Provisoire1", linkedId: sans.id }, e.admin.id);
    const [ec] = e.ecsDe(e.uesDu("S5")[0].id);
    e.S.addSeance({ ecId: ec.id, classeId: e.classe.id, salleId: e.St.getSalles()[0].id, prof: "Mamadou KANE", profId: e.prof.id, jour: 1, semaineDu: "2026-01-12", heureDebut: "08:00", heureFin: "10:00", type: "CM" });

    const bilan = await F.supprimerFiches("enseignant", [sans.id, e.prof.id], "Doublon de saisie", e.admin.id);

    expect(bilan.resultats).toEqual([
      { id: sans.id, supprime: true },
      { id: e.prof.id, supprime: false, motif: "a déjà des séances à l'emploi du temps" },
    ]);
    expect(T.getTeachers().some((t) => t.id === sans.id)).toBe(false);
    expect(T.getTeachers().some((t) => t.id === e.prof.id)).toBe(true);
    expect(e.S.getUserAccounts().some((u) => u.identifier === "PROF-DIOP")).toBe(false);
  });

  it("refus : compte limité par un rôle, motif trop court, aucune fiche", async () => {
    const { e, F } = await etablissement();
    const awa = e.inscrire("Awa", "SECK");
    const limite = e.S.creerCompteStaff({ role: "admin", prenom: "Binta", nom: "SOW", identifier: "SEC-SOW", email: "sow@test.sn", password: "Provisoire1", roleId: "role-direction" }, e.admin.id);
    await expect(F.supprimerFiches("etudiant", [awa.id], "Importation en double", limite.id)).rejects.toThrow("accès complet");
    await expect(F.supprimerFiches("etudiant", [awa.id], " x ", e.admin.id)).rejects.toThrow("motif");
    await expect(F.supprimerFiches("etudiant", [" "], "Importation en double", e.admin.id)).rejects.toThrow("au moins une fiche");
    expect(e.S.getEtudiants().some((x) => x.id === awa.id)).toBe(true);
  });
});

describe("avec la base : la fonction serveur décide, l'écran est rechargé", () => {
  async function avecBase(reponses: (corps: Record<string, unknown>) => unknown) {
    vi.resetModules();
    vi.stubEnv("VITE_SUPABASE_URL", "https://exemple.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_essai");
    const requete = () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "eq", "in", "is", "limit"]) q[m] = () => q;
      q.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok, ko);
      return q;
    };
    const client = {
      from: vi.fn(() => requete()),
      rpc: vi.fn(async () => ({ data: null, error: null })),
      functions: { invoke: vi.fn(async (_nom: string, { body }: { body: Record<string, unknown> }) => ({ data: reponses(body), error: null })) },
      auth: { getSession: vi.fn(async () => ({ data: { session: null } })) },
    };
    vi.doMock("@supabase/supabase-js", async (original) => ({
      ...(await original<typeof import("@supabase/supabase-js")>()),
      createClient: () => client,
    }));
    return { client, F: await import("@/data/suppressionFiches") };
  }

  it("envoie la sélection par lots de 500 avec le motif, et rend le bilan de la base", async () => {
    const { client, F } = await avecBase((corps) => ({
      resultats: (corps.ids as string[]).map((id) => (id === "et-2" ? { id, supprime: false, motif: "a déjà des notes" } : { id, supprime: true })),
      identites_restantes: (corps.ids as string[]).length > 1 ? 1 : 0,
    }));
    const ids = Array.from({ length: 501 }, (_, i) => `et-${i}`);
    const bilan = await F.supprimerFiches("etudiant", [...ids, "et-1"], "  Importation en double ", "adm");

    const appels = client.functions.invoke.mock.calls.map(([nom, { body }]) => [nom, body.action, body.type, (body.ids as string[]).length, body.motif]);
    expect(appels).toEqual([
      ["comptes", "supprimer_fiches", "etudiant", 500, "Importation en double"],
      ["comptes", "supprimer_fiches", "etudiant", 1, "Importation en double"],
    ]);
    expect(bilan.resultats).toHaveLength(501);
    expect(bilan.resultats.find((r) => r.id === "et-2")).toEqual({ id: "et-2", supprime: false, motif: "a déjà des notes" });
    expect(bilan.identitesRestantes).toBe(1);
    // L'écran se recale sur la base : la liste des comptes est relue.
    expect(client.from).toHaveBeenCalledWith("comptes");
  });

  it("un refus du serveur (droits) remonte tel quel, et rien n'est retiré du navigateur", async () => {
    const { client, F } = await avecBase(() => null);
    const { FunctionsHttpError } = await import("@supabase/supabase-js");
    client.functions.invoke.mockImplementation(async () => ({
      data: null, error: new FunctionsHttpError(new Response(JSON.stringify({ message: "La suppression d'une fiche est réservée aux comptes à accès complet." }), { status: 403 })),
    }) as never);
    await expect(F.supprimerFiches("enseignant", ["en-kane"], "Doublon de saisie", "adm")).rejects.toThrow("réservée aux comptes à accès complet");
  });
});
