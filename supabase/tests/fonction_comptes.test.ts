// Tests de l'action « supprimer_fiches » de la fonction serveur « comptes », sur une base locale
// neuve avec les migrations (lancer-fonctions.sh) : la vraie fonction de la base, appelée comme la
// fonction serveur l'appelle (clé secrète), et une administration des identités imitée.
import postgres from "npm:postgres@3.4.5";
import type { SupabaseClient, User } from "npm:@supabase/supabase-js@2.118.0";
import { supprimerFiches } from "../functions/comptes/suppression.ts";

const FALL = "00000000-0000-4000-8000-0000000000b1";
const SCOL = "00000000-0000-4000-8000-0000000000b2";
const AWA = "00000000-0000-4000-8000-0000000000b3";
const OUSMANE = "00000000-0000-4000-8000-0000000000b4";
const FATOU = "00000000-0000-4000-8000-0000000000b5";
const BASE = Deno.env.get("BASE_COMPTES") ?? "edumanage_comptes";

function connexion() {
  const hote = Deno.env.get("PGHOST") ?? "localhost";
  const port = Number(Deno.env.get("PGPORT") ?? 5432);
  const commun = { database: BASE, username: Deno.env.get("PGUSER") ?? "postgres", password: Deno.env.get("PGPASSWORD"),
    prepare: false, max: 1, onnotice: () => {} };
  return hote.startsWith("/") ? postgres({ ...commun, path: `${hote}/.s.PGSQL.${port}` }) : postgres({ ...commun, host: hote, port });
}

function verifier(condition: boolean, message: string, detail?: unknown): void {
  if (!condition) throw new Error(`ÉCHEC : ${message}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  console.log(`  ok  ${message}`);
}

const sql = connexion();
const identitesRetirees: string[] = [];
let identiteQuiResiste: string | null = null;

/** Client serveur imité : la fonction de la base sous le rôle de la clé secrète ; les identités. */
const serveur = {
  rpc: async (nom: string, p: Record<string, unknown>) => {
    if (nom !== "fiches_supprimer") throw new Error(`appel inattendu : ${nom}`);
    try {
      const [ligne] = await sql.begin(async (t) => {
        await t`set local role service_role`;
        return await t`select public.fiches_supprimer(${p.p_acteur as string}::uuid, ${p.p_type as string}, ${p.p_ids as string[]}::text[], ${p.p_motif as string}) as r`;
      });
      return { data: ligne.r, error: null };
    } catch (e) {
      const erreur = e as { code?: string; message?: string };
      return { data: null, error: { code: erreur.code, message: erreur.message } };
    }
  },
  auth: {
    admin: {
      deleteUser: async (id: string) => {
        identitesRetirees.push(id);
        return id === identiteQuiResiste ? { error: { status: 500, code: "unexpected_failure", message: "panne" } } : { error: null };
      },
    },
  },
} as unknown as SupabaseClient;

const acteur = (id: string) => ({ id } as User);
async function appeler(id: string, corps: Record<string, unknown>): Promise<{ statut: number; reponse: Record<string, unknown> }> {
  const r = await supprimerFiches(serveur, acteur(id), corps);
  return { statut: r.status, reponse: await r.json() };
}

Deno.test("supprimer_fiches : fiches sans historique supprimées avec leur identité, les autres conservées", async () => {
  await sql`insert into auth.users (id, email) values
    (${FALL}, 'fall.b1@comptes.edumanage.invalid'), (${SCOL}, 'scol.b2@comptes.edumanage.invalid'),
    (${AWA}, 'awa.b3@comptes.edumanage.invalid'), (${OUSMANE}, 'ousmane.b4@comptes.edumanage.invalid'),
    (${FATOU}, 'fatou.b5@comptes.edumanage.invalid')`;
  await sql`insert into public.roles (id, code, pages) values ('role-scol', 'ROLE_SCOL', array['etudiants-liste'])`;
  await sql`insert into public.annees_academiques (id, libelle, actuelle) values ('an-2026', '2026-2027', true)`;
  await sql`insert into public.filieres (id, code, nom) values ('fil-qhse', 'LQHSE', 'Licence QHSE')`;
  await sql`insert into public.etudiants (id, matricule, prenom, nom, filiere_id, statut, annee) values
    ('et-awa', '2026-LQHSE-0001', 'Awa', 'SECK', 'fil-qhse', 'inscrit', '2026-2027'),
    ('et-ousmane', '2026-LQHSE-0002', 'Ousmane', 'DIALLO', 'fil-qhse', 'inscrit', '2026-2027'),
    ('et-fatou', '2026-LQHSE-0003', 'Fatou', 'SOW', 'fil-qhse', 'inscrit', '2026-2027')`;
  await sql`insert into public.inscriptions (id, etudiant_id, annee, filiere_id, statut, type) values
    ('ins-awa', 'et-awa', '2026-2027', 'fil-qhse', 'inscrit', 'premiere'),
    ('ins-ousmane', 'et-ousmane', '2026-2027', 'fil-qhse', 'inscrit', 'premiere'),
    ('ins-fatou', 'et-fatou', '2026-2027', 'fil-qhse', 'inscrit', 'premiere')`;
  await sql`insert into public.abandons (id, etudiant_id, date_abandon, motif) values ('ab-ousmane', 'et-ousmane', '2026-11-02', 'Départ')`;
  await sql`insert into public.comptes (id, type_compte, identifiant, nom_affiche, role_id, lien_id, actif, doit_changer_mot_de_passe) values
    (${FALL}, 'administration', 'ADM', 'Ibrahima FALL', null, null, true, false),
    (${SCOL}, 'administration', 'SCOL-1', 'Scolarité', 'role-scol', null, true, false),
    (${AWA}, 'etudiant', '2026-LQHSE-0001', 'Awa SECK', null, 'et-awa', true, true),
    (${OUSMANE}, 'etudiant', '2026-LQHSE-0002', 'Ousmane DIALLO', null, 'et-ousmane', true, true),
    (${FATOU}, 'etudiant', '2026-LQHSE-0003', 'Fatou SOW', null, 'et-fatou', true, true)`;

  // Refus : droits, motif
  const scol = await appeler(SCOL, { type: "etudiant", ids: ["et-awa"], motif: "Importation en double" });
  verifier(scol.statut === 403 && String(scol.reponse.message).includes("accès complet"), "la scolarité est refusée (403), en clair", scol);
  const sansMotif = await appeler(FALL, { type: "etudiant", ids: ["et-awa"], motif: "" });
  verifier(sansMotif.statut === 400 && String(sansMotif.reponse.message).includes("motif"), "sans motif : refus (400)", sansMotif);
  verifier(identitesRetirees.length === 0, "un refus ne retire aucune identité");

  // Suppression
  const r = await appeler(FALL, { type: "etudiant", ids: ["et-awa", "et-ousmane", 42, null], motif: "Importation en double" });
  const resultats = r.reponse.resultats as { id: string; supprime: boolean; motif?: string }[];
  verifier(r.statut === 200 && resultats.length === 2, "un résultat par fiche ; ce qui n'est pas un identifiant est ignoré", r);
  verifier(resultats.some((l) => l.id === "et-awa" && l.supprime), "Awa est supprimée");
  verifier(resultats.some((l) => l.id === "et-ousmane" && !l.supprime && l.motif === "a déjà un dossier d'abandon"), "Ousmane est conservé, avec la raison");
  verifier(JSON.stringify(identitesRetirees) === JSON.stringify([AWA]), "seule l'identité d'Awa est retirée", identitesRetirees);
  verifier(!JSON.stringify(r.reponse).includes(AWA), "la réponse ne donne pas les identifiants de connexion");
  verifier(r.reponse.identites_restantes === 0, "aucune identité restante");
  const [{ n }] = await sql`select count(*)::int as n from public.comptes where id = ${AWA}`;
  verifier(n === 0, "le compte d'Awa n'existe plus dans la base");

  // Une identité qui résiste : la fiche est supprimée quand même, et c'est signalé.
  identiteQuiResiste = FATOU;
  const f = await appeler(FALL, { type: "etudiant", ids: ["et-fatou"], motif: "Importation en double" });
  verifier(f.statut === 200 && (f.reponse.resultats as { supprime: boolean }[])[0].supprime && f.reponse.identites_restantes === 1,
    "identité qui résiste : fiche supprimée, une identité restante signalée", f);

  await sql.end();
});
