import type { DecisionAnnuelle } from "@/data/deliberationAnnuelleStore";

/** Clôture la délibération annuelle d'une classe de test avec la décision voulue pour chaque
 * étudiant (corrigée par le jury, comme à l'écran). Données fictives. */
export async function cloturerJuryAnnuel(classeId: string, decisions: Record<string, DecisionAnnuelle>): Promise<string> {
  const { getClasseById } = await import("@/data/structureStore");
  const { getNiveaux } = await import("@/data/niveauStore");
  const { getSemestres } = await import("@/data/semestreStore");
  const { getRegleValidation } = await import("@/data/reglesValidationStore");
  const { getEtudiantById } = await import("@/data/studentStore");
  const D = await import("@/data/deliberationAnnuelleStore");
  const classe = getClasseById(classeId)!;
  const niveau = getNiveaux().find((n) => n.filiereId === classe.filiereId && n.alias === classe.niveau)!;
  const deliberation = D.chargerDeliberationAnnuelle({
    filiereId: classe.filiereId, filiere: classe.filiere, annee: classe.annee, niveauId: niveau.id, niveauAlias: niveau.alias, niveauLabel: niveau.nom, niveau,
    classeId, classe: classe.nom, semestresAlias: getSemestres().filter((s) => s.niveauId === niveau.id).map((s) => s.alias),
    etudiants: Object.keys(decisions).map((id) => getEtudiantById(id)!), regle: getRegleValidation(classe.filiereId, "annee")!, effectuePar: "Test",
  });
  for (const [id, decision] of Object.entries(decisions)) D.overrideDecisionAnnuelle(deliberation.id, id, decision, "Décision de test", "Test");
  D.cloturerDeliberationAnnuelle(deliberation.id);
  return deliberation.id;
}
