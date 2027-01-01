import { getDettesActivesPourEtudiant } from "./creditDetteStore";
import { getDeliberationAnnuelleForClasse } from "./deliberationAnnuelleStore";
import { estDernierNiveau, type DecisionPassageAnnee, type EtudiantRecord } from "./studentStore";

/** Décide le sort d'un étudiant au passage d'année à partir de la délibération annuelle de sa
 * classe : « admis » et « admis avec dette » (AJAC) montent, « redouble » reste au même niveau,
 * « exclu » ne reçoit aucune inscription. Tant que la délibération de sa classe n'est pas clôturée
 * (ou n'existe pas encore), on n'invente rien : l'étudiant attend. Règle unique de « Ouvrir l'année
 * suivante » et de « Bascule année ». */
export function decisionPassageAnnee(etudiant: EtudiantRecord): DecisionPassageAnnee {
  if (!etudiant.classeId) return "attendre";
  const deliberation = getDeliberationAnnuelleForClasse(etudiant.classeId);
  if (!deliberation || deliberation.statut !== "cloturee") return "attendre";
  const ligne = deliberation.lignes.find((l) => l.etudiantId === etudiant.id);
  if (!ligne) return "attendre";
  if (ligne.decisionFinale === "exclu") return "exclure";
  if (ligne.decisionFinale === "redouble") return "meme_niveau";
  // Dernière année : le diplôme demande toutes les UE du parcours, y compris celles d'une année
  // précédente passée avec dette.
  if (estDernierNiveau(etudiant.niveau)
    && (ligne.decisionFinale === "admis_avec_dette" || getDettesActivesPourEtudiant(etudiant.id).length > 0)) {
    return "solder_dettes";
  }
  return "monter";
}

/** Ce que la décision donne, en clair, pour un étudiant de ce niveau. */
export function libellePassage(decision: DecisionPassageAnnee, niveau: string, niveauSuivant: string): string {
  switch (decision) {
    case "monter": return estDernierNiveau(niveau) ? "Admis : diplômé" : `Admis : passe en ${niveauSuivant}`;
    case "meme_niveau": return `Redouble en ${niveau}`;
    case "exclure": return "Exclu : pas de réinscription";
    case "solder_dettes": return "Admis, mais UE en dette à valider avant le diplôme";
    case "attendre": return "Délibération annuelle non clôturée";
  }
}
