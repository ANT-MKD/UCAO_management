import { modeSupabase } from "@/lib/supabase";
import { attendreEnvois } from "@/lib/miroirServeur";
import { comptesServeur, modifierCompteServeur } from "./comptesServeurStore";
import { modifierFicheEtudiant, type FicheEtudiantPayload } from "./studentStore";

/** Champs de la fiche repris par le compte de connexion de l'étudiant (nom affiché, contacts). */
const CHAMPS_DU_COMPTE: readonly (keyof FicheEtudiantPayload)[] = ["prenom", "nom", "email", "telephone"];

export interface ResultatModificationEtudiant {
  modifies: (keyof FicheEtudiantPayload)[];
  /** Avec la base : le nom ou les contacts du compte de connexion n'ont pas pu suivre (droits de
   * gestion des comptes, serveur injoignable) ; la fiche, elle, est enregistrée. */
  compteNonMisAJour: boolean;
}

/** Enregistre la fiche modifiée, puis, avec la base, met le compte de connexion de l'étudiant au même
 * nom (sans base, modifierFicheEtudiant l'a déjà fait). Le matricule, identifiant du compte, ne
 * change pas. */
export async function enregistrerFicheEtudiant(etudiantId: string, payload: FicheEtudiantPayload, acteurId: string): Promise<ResultatModificationEtudiant> {
  const modifies = modifierFicheEtudiant(etudiantId, payload, acteurId);
  if (!modeSupabase || !modifies.some((k) => CHAMPS_DU_COMPTE.includes(k))) return { modifies, compteNonMisAJour: false };
  try {
    await attendreEnvois();
    await comptesServeur.rafraichir();
    const compte = comptesServeur.lire().find((c) => c.role === "student" && c.linkedId === etudiantId);
    if (compte) {
      await modifierCompteServeur(compte.id, {
        displayName: `${payload.prenom.trim()} ${payload.nom.trim()}`.replace(/\s+/g, " "),
        email: payload.email.trim() || compte.email,
        telephone: payload.telephone.trim() || compte.telephone,
        fonction: compte.fonction,
        roleId: compte.roleId,
      });
    }
    return { modifies, compteNonMisAJour: false };
  } catch {
    return { modifies, compteNonMisAJour: true };
  }
}
