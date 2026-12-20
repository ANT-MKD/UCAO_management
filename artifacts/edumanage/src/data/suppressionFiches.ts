import { appelerFonction, modeSupabase } from "@/lib/supabase";
import { attendreEnvois, rechargerTables } from "@/lib/miroirServeur";
import { comptesServeur } from "./comptesServeurStore";
import {
  aAccesComplet, getCahiers, getEtudiants, getMouvementsSolde, getNotes, getPaiements, getSeances, inscriptionAnneeCloturee,
  retirerComptesLies, retirerEtudiantLocal,
} from "./studentStore";
import { getTeachers, retirerEnseignantLocal } from "./teacherStore";
import { deleteContact, getContactsPourEtudiant } from "./contactStore";
import { getAbsencesPeriode } from "./absencePeriodeStore";
import { getPortefeuilleCours } from "./portefeuilleCoursStore";
import { getLignesDeliberations } from "./deliberationStore";
import { getLignesDeliberationsAnnuelles } from "./deliberationAnnuelleStore";
import { getRepechages } from "./repechageStore";
import { getResultatsFigesLignes } from "./resultatsFigesStore";
import { getCreditDettes } from "./creditDetteStore";
import { getAttestations } from "./attestationStore";
import { getEncaissements } from "./encaissementStore";
import { getFraisEtudiant } from "./fraisEtudiantStore";
import { getReductionsFrais } from "./reductionFraisStore";
import { getAvoirDepots } from "./avoirDepotStore";
import { getRemboursementsAvoir } from "./remboursementAvoirStore";
import { getDerogationsPaiement } from "./derogationPaiementStore";
import { getRelances } from "./relancePaiementStore";
import { getReprisFrais } from "./reprisFraisStore";
import { getPrisesEnCharge } from "./priseEnChargeStore";
import { getPaiementsDeclares } from "./paiementDeclareStore";
import { getDevis } from "./devisStore";
import { getAbandons } from "./abandonStore";
import { getPointages } from "./pointageStore";
import { getTeacherAbsences } from "./teacherAbsenceStore";
import { getRallonges } from "./rallongeStore";
import { getTeacherContracts } from "./teacherContractStore";
import { getTeacherVolumes } from "./teacherVolumeStore";
import { getTeacherRates } from "./teacherRateStore";
import { getTeacherCourseStatuses } from "./teacherCourseStatusStore";
import { getVacations } from "./vacationStore";
import { getEvaluations } from "./evaluationStore";
import { getDecomptes } from "./decompteStore";
import { getDecomptePaiements } from "./decomptePaiementStore";

/** Suppression des fiches créées par erreur (doublon, importation ratée).
 *
 * Seule une fiche SANS HISTORIQUE se supprime : une fiche qui a des notes, des présences, des
 * paiements, des séances, des contrats… est conservée, avec la raison. Avec la base, c'est elle qui
 * en décide (fonction fiches_supprimer, appelée par la fonction serveur « comptes ») : ses liens
 * refusent l'effacement d'une fiche qui a servi. Sans base (tests, démonstration), les mêmes
 * éléments sont vérifiés ici. Réservé aux comptes à accès complet, avec un motif, au journal. */

export type TypeFiche = "etudiant" | "enseignant";

export interface ResultatSuppression {
  id: string;
  supprime: boolean;
  /** Raison d'un refus (« a déjà des notes »…). */
  motif?: string;
}

export interface BilanSuppression {
  resultats: ResultatSuppression[];
  /** Comptes de connexion que le serveur n'a pas pu retirer (ils ne permettent plus de se connecter). */
  identitesRestantes: number;
}

export const MOTIF_MIN = 3;
export const MOTIF_MAX = 300;
/** Fiches par appel au serveur (il en accepte 500). */
export const FICHES_PAR_ENVOI = 500;

/** Ce qui retient un étudiant, dans l'ordre où on le dit (mêmes mots que la base). */
function historiqueEtudiant(id: string): string | undefined {
  // Le champ doit exister dans le type des lignes : un nom erroné ne compile pas.
  const de = <T,>(liste: readonly T[] & ("etudiantId" extends keyof T ? unknown : never)) =>
    liste.some((r) => (r as { etudiantId?: string }).etudiantId === id);
  const verifications: [string, () => boolean][] = [
    ["des notes", () => de(getNotes())],
    ["des présences en cours", () => getCahiers().some((c) => c.presences?.some((p) => p.etudiantId === id))],
    ["des absences enregistrées", () => de(getAbsencesPeriode())],
    ["un portefeuille de cours", () => de(getPortefeuilleCours())],
    ["une délibération", () => de(getLignesDeliberations())],
    ["une délibération annuelle", () => de(getLignesDeliberationsAnnuelles())],
    ["un repêchage", () => de(getRepechages())],
    ["des résultats délibérés", () => de(getResultatsFigesLignes())],
    ["des crédits en dette", () => de(getCreditDettes())],
    ["des attestations", () => de(getAttestations())],
    ["des quittances", () => de(getPaiements())],
    ["des encaissements", () => de(getEncaissements())],
    ["des frais", () => de(getFraisEtudiant())],
    ["des mouvements de solde", () => de(getMouvementsSolde())],
    ["des réductions de frais", () => de(getReductionsFrais())],
    ["des avoirs", () => de(getAvoirDepots())],
    ["des remboursements d'avoir", () => de(getRemboursementsAvoir())],
    ["une dérogation de paiement", () => de(getDerogationsPaiement())],
    ["des relances de paiement", () => de(getRelances())],
    ["une reprise de frais", () => de(getReprisFrais())],
    ["une prise en charge", () => de(getPrisesEnCharge())],
    ["des paiements déclarés", () => de(getPaiementsDeclares())],
    ["un devis", () => getDevis().some((d) => d.convertiEtudiantId === id)],
    ["un dossier d'abandon", () => de(getAbandons())],
  ];
  return verifications.find(([, a]) => a())?.[0];
}

/** Ce qui retient un enseignant (mêmes mots que la base). */
function historiqueEnseignant(id: string): string | undefined {
  const de = <T,>(liste: readonly T[] & ("teacherId" extends keyof T ? unknown : never)) =>
    liste.some((r) => (r as { teacherId?: string }).teacherId === id);
  const verifications: [string, () => boolean][] = [
    ["des séances à l'emploi du temps", () => getSeances().some((s) => s.profId === id)],
    ["des cahiers de séance", () => getCahiers().some((c) => c.profId === id)],
    ["des pointages", () => de(getPointages())],
    ["des absences", () => de(getTeacherAbsences())],
    ["des rallonges", () => de(getRallonges())],
    ["des contrats", () => de(getTeacherContracts())],
    ["des volumes horaires", () => de(getTeacherVolumes())],
    ["des taux horaires", () => de(getTeacherRates())],
    ["des statuts de cours", () => de(getTeacherCourseStatuses())],
    ["des vacations", () => getVacations().some((v) => v.enseignantId === id)],
    ["des évaluations", () => getEvaluations().some((e) => e.professeurId === id)],
    ["des décomptes", () => de(getDecomptes())],
    ["des paiements", () => de(getDecomptePaiements())],
  ];
  return verifications.find(([, a]) => a())?.[0];
}

/** Sans base : une fiche, vérifiée puis retirée avec ce qui n'existe que par elle. */
function supprimerLocal(type: TypeFiche, id: string, motif: string, acteurId: string): ResultatSuppression {
  if (type === "etudiant") {
    const etudiant = getEtudiants().find((e) => e.id === id);
    if (!etudiant) return { id, supprime: false, motif: "fiche introuvable" };
    const historique = historiqueEtudiant(id);
    if (historique) return { id, supprime: false, motif: `a déjà ${historique}` };
    const cloturee = inscriptionAnneeCloturee(id);
    if (cloturee) return { id, supprime: false, motif: cloturee };
    for (const contact of getContactsPourEtudiant(id)) deleteContact(contact.id, acteurId);
    retirerEtudiantLocal(id, acteurId, `${etudiant.prenom} ${etudiant.nom} (${etudiant.matricule}) — motif : ${motif}`);
    return { id, supprime: true };
  }
  const enseignant = getTeachers().find((t) => t.id === id);
  if (!enseignant) return { id, supprime: false, motif: "fiche introuvable" };
  const historique = historiqueEnseignant(id);
  if (historique) return { id, supprime: false, motif: `a déjà ${historique}` };
  retirerComptesLies("teacher", id);
  retirerEnseignantLocal(id, acteurId, `${enseignant.prenom} ${enseignant.nom} (${enseignant.matricule}) — motif : ${motif}`);
  return { id, supprime: true };
}

/** Supprime les fiches choisies qui n'ont pas d'historique ; les autres sont conservées, avec la
 * raison. Avec la base, les écrans sont ensuite rechargés depuis elle. */
export async function supprimerFiches(type: TypeFiche, ids: readonly string[], motif: string, acteurId: string): Promise<BilanSuppression> {
  const m = motif.trim();
  if (m.length < MOTIF_MIN || m.length > MOTIF_MAX) throw new Error(`Indiquez le motif de la suppression (${MOTIF_MIN} à ${MOTIF_MAX} caractères).`);
  const uniques = [...new Set(ids.filter((id) => id.trim() !== ""))];
  if (uniques.length === 0) throw new Error("Choisissez au moins une fiche.");

  if (!modeSupabase) {
    if (!aAccesComplet(acteurId)) throw new Error("La suppression d'une fiche est réservée aux comptes à accès complet.");
    return { resultats: uniques.map((id) => supprimerLocal(type, id, m, acteurId)), identitesRestantes: 0 };
  }

  // Les modifications en cours partent d'abord : la base juge sur l'état à jour.
  await attendreEnvois();
  const resultats: ResultatSuppression[] = [];
  let identitesRestantes = 0;
  try {
    for (let i = 0; i < uniques.length; i += FICHES_PAR_ENVOI) {
      const r = await appelerFonction<{ resultats: ResultatSuppression[]; identites_restantes: number }>("comptes", {
        action: "supprimer_fiches", type, ids: uniques.slice(i, i + FICHES_PAR_ENVOI), motif: m,
      });
      resultats.push(...r.resultats);
      identitesRestantes += r.identites_restantes;
    }
  } finally {
    // Même après une erreur en cours de route, l'écran reflète ce que la base contient.
    await rechargerTables(type === "etudiant" ? ["etudiants", "contacts_etudiants", "demandes_etudiants", "releves"] : ["enseignants"]);
    await comptesServeur.rafraichir();
  }
  return { resultats, identitesRestantes };
}
