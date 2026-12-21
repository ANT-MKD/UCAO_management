import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { MOT_DE_PASSE_ADMIN, preparerEtablissement } from "../fixtures/etablissement";

describe("lecture des fichiers Excel importés", () => {
  it("SheetJS est une version corrigée (0.20.2 ou plus), pas la 0.18.5 de npm", () => {
    // Les fichiers importés viennent de l'extérieur. SheetJS 0.18.5, la dernière version publiée sur
    // npm, est exposée à une pollution de prototype (CVE-2023-30533, corrigée en 0.19.3) et à un déni
    // de service par expression régulière (corrigé en 0.20.2). Les versions corrigées ne sont publiées
    // que sur cdn.sheetjs.com : un « pnpm add xlsx » ramènerait la 0.18.5.
    const [majeure, mineure, correctif] = XLSX.version.split(".").map(Number);
    expect([majeure, mineure, correctif].every(Number.isInteger)).toBe(true);
    expect(majeure * 1_000_000 + mineure * 1_000 + correctif).toBeGreaterThanOrEqual(20_002);
  });
});

describe("installation et connexion", () => {
  it("ne s'installe qu'une seule fois, et plus aucun compte par défaut", async () => {
    const e = await preparerEtablissement();
    expect(e.S.installationRequise()).toBe(false);
    expect(() => e.S.installerEtablissement({ prenom: "X", nom: "Y", identifier: "ADM-2", email: "x@y.sn", password: "Password123", annee: { libelle: "2025-2026", dateDebut: "2025-11-03", dateFin: "2026-07-31" } })).toThrow();
    expect(e.S.authenticateUser("ADM-0001", "demo123")).toBeNull();
    expect(e.S.authenticateUser("ADM-TEST", MOT_DE_PASSE_ADMIN)?.role).toBe("admin");
    expect(e.S.authenticateUser("ADM-TEST", "mauvais")).toBeNull();
  });

  it("le compte créé à l'installation est l'« Administrateur principal » (ancien libellé converti)", async () => {
    const e = await preparerEtablissement();
    expect(e.S.getUserAccounts().find((u) => u.id === e.admin.id)?.fonction).toBe("Administrateur principal");
    const brut = JSON.parse(localStorage.getItem("edumanage-app-store-v2")!);
    brut.users = brut.users.map((u: { id: string; fonction?: string }) => (u.id === e.admin.id ? { ...u, fonction: "Super administrateur" } : u));
    localStorage.setItem("edumanage-app-store-v2", JSON.stringify(brut));
    vi.resetModules();
    const S = await import("@/data/studentStore");
    expect(S.getUserAccounts().find((u) => u.id === e.admin.id)?.fonction).toBe("Administrateur principal");
  });

  it("ancien administrateur resté sur demo123 : une seule entrée, pour changer son mot de passe", async () => {
    const { hashPassword } = await import("@/lib/passwordHash");
    localStorage.setItem("edumanage-app-store-v2", JSON.stringify({ users: [
      { id: "u-admin-1", role: "admin", email: "admin@edumanage.com", password: hashPassword("demo123"), identifier: "ADM-0001", displayName: "Administrateur", actif: true, doitChangerMotDePasse: false },
      { id: "u-etu", role: "student", email: "etu@test.sn", password: hashPassword("demo123"), identifier: "ETU-1", displayName: "Étudiant", actif: true },
    ] }));
    const S = await import("@/data/studentStore");
    expect(S.installationRequise()).toBe(false);
    const admin = S.authenticateUser("ADM-0001", "demo123");
    expect(admin?.doitChangerMotDePasse).toBe(true);
    expect(S.authenticateUser("ETU-1", "demo123")).toBeNull();
    expect(S.definirMotDePasseDefinitif("u-admin-1", "demo123").ok).toBe(false);
    expect(S.definirMotDePasseDefinitif("u-admin-1", "Direction2026").ok).toBe(true);
    expect(S.authenticateUser("ADM-0001", "demo123")).toBeNull();
    expect(S.authenticateUser("ADM-0001", "Direction2026")?.role).toBe("admin");
  });

  it("les mots de passe provisoires sont aléatoires et sans caractère ambigu", async () => {
    const { generateMotDePasse } = await import("@/lib/inscriptionConstants");
    const tirages = new Set(Array.from({ length: 50 }, () => generateMotDePasse()));
    expect(tirages.size).toBe(50);
    for (const m of tirages) expect(m).toMatch(/^[A-HJ-NP-Za-km-np-z2-9]{8}$/);
  });
});

describe("rattachement des professeurs", () => {
  it("identifie un professeur par son identifiant, jamais par son seul nom", async () => {
    const { matchesProf } = await import("@/lib/teacherUtils");
    const kane1 = { id: "t1", prenom: "Mamadou", nom: "KANE" } as never;
    const kane2 = { id: "t2", prenom: "Mamadou", nom: "KANE" } as never;
    expect(matchesProf(kane1, "Mamadou KANE", "t1")).toBe(true);
    expect(matchesProf(kane2, "Mamadou KANE", "t1")).toBe(false);
    expect(matchesProf(kane1, "Awa KANE")).toBe(false);
  });
});

describe("stockage plein", () => {
  it("un enregistrement impossible est signalé au lieu d'échouer en silence", async () => {
    const L = await import("@/lib/stockageLocal");
    const signal = vi.fn();
    window.addEventListener(L.EVENEMENT_STOCKAGE_PLEIN, signal);
    const espion = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new DOMException("plein", "QuotaExceededError"); });
    expect(L.ecrireStockage("cle", "valeur")).toBe(false);
    expect(signal).toHaveBeenCalledTimes(1);
    espion.mockRestore();
    expect(L.ecrireStockage("cle", "valeur")).toBe(true);
  });
});
