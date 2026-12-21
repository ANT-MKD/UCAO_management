import { modeSupabase } from "@/lib/supabase";
import { attendreEnvois } from "@/lib/miroirServeur";
import { comptesServeur, modifierCompteServeur } from "./comptesServeurStore";
import {
  completerDossierEtudiant,
  modifierFicheEtudiant,
  preparerComplementDossier,
  type ComplementDossierPayload,
  type FicheEtudiantPayload,
} from "./studentStore";

/** Champs de la fiche repris par le compte de connexion de l'étudiant (nom affiché, contacts). */
const CHAMPS_DU_COMPTE: readonly (keyof FicheEtudiantPayload)[] = ["prenom", "nom", "email", "telephone"];

export interface ResultatModificationEtudiant {
  modifies: (keyof FicheEtudiantPayload)[];
  /** Avec la base : le nom ou les contacts du compte de connexion n'ont pas pu suivre (droits de
   * gestion des comptes, serveur injoignable) ; la fiche, elle, est enregistrée. */
  compteNonMisAJour: boolean;
  /** Avec un complément : ce qu'il a changé (photo, type d'admission, scolarité antérieure, pièces). */
  completes?: string[];
}

/** Complément du dossier enregistré avec la fiche (Compléter le dossier). */
export interface ComplementAEnregistrer {
  payload: ComplementDossierPayload;
  /** Libellés des pièces, pour les messages. */
  libelles?: Readonly<Record<string, string>>;
}

/** Enregistre la fiche modifiée (et son complément : rien n'est écrit si l'un ou l'autre est
 * refusé), puis, avec la base, met le compte de connexion de l'étudiant au même nom (sans base,
 * modifierFicheEtudiant l'a déjà fait). Le matricule, identifiant du compte, ne change pas. */
export async function enregistrerFicheEtudiant(
  etudiantId: string,
  payload: FicheEtudiantPayload,
  acteurId: string,
  complement?: ComplementAEnregistrer,
): Promise<ResultatModificationEtudiant> {
  if (complement) preparerComplementDossier(etudiantId, complement.payload, complement.libelles);
  const modifies = modifierFicheEtudiant(etudiantId, payload, acteurId);
  const completes = complement ? { completes: completerDossierEtudiant(etudiantId, complement.payload, acteurId, complement.libelles) } : {};
  if (!modeSupabase || !modifies.some((k) => CHAMPS_DU_COMPTE.includes(k))) return { modifies, compteNonMisAJour: false, ...completes };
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
    return { modifies, compteNonMisAJour: false, ...completes };
  } catch {
    return { modifies, compteNonMisAJour: true, ...completes };
  }
}
