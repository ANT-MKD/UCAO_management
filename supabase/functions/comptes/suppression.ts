// Action « supprimer_fiches » de la fonction serveur « comptes », à part pour être testée sur une
// base locale (tests/fonction_comptes.test.ts).
import { messageBase, refuser, repondre, texte } from "../_shared/commun.ts";
import type { SupabaseClient, User } from "npm:@supabase/supabase-js@2.118.0";

const INDISPONIBLE = "Action impossible pour le moment. Réessayez dans quelques instants.";

/** Fiches créées par erreur : la base supprime d'un seul coup, fiche par fiche, celles qui n'ont pas
 * d'historique (droits, motif et journal compris) et rend les comptes de connexion retirés ; leurs
 * identités sont ensuite retirées ici. Une identité qui résiste est signalée : sans compte, elle ne
 * permet plus de se connecter. */
export async function supprimerFiches(serveur: SupabaseClient, acteur: User, corps: Record<string, unknown>): Promise<Response> {
  const ids = Array.isArray(corps.ids) ? corps.ids.filter((id): id is string => typeof id === "string") : [];
  const { data, error } = await serveur.rpc("fiches_supprimer", {
    p_acteur: acteur.id, p_type: texte(corps.type), p_ids: ids, p_motif: texte(corps.motif),
  });
  if (error) return refuser(error.code === "42501" ? 403 : 400, messageBase(error, INDISPONIBLE));
  const lignes = (data ?? []) as { id: string; supprime: boolean; motif?: string; compte?: string | null }[];
  let identitesRestantes = 0;
  for (const ligne of lignes) {
    if (!ligne.supprime || !ligne.compte) continue;
    const { error: refus } = await serveur.auth.admin.deleteUser(ligne.compte);
    if (refus && refus.status !== 404) {
      console.error("supprimer_fiches : identité non retirée", ligne.compte, refus.code, refus.message);
      identitesRestantes++;
    }
  }
  return repondre(200, {
    resultats: lignes.map(({ id, supprime, motif }) => ({ id, supprime, ...(motif ? { motif } : {}) })),
    identites_restantes: identitesRestantes,
  });
}
