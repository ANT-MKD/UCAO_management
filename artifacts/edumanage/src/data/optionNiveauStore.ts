import { createListStore } from "@/lib/createListStore";
import { getClasseById } from "./structureStore";

/** Option (spécialité) proposée à un niveau d'une filière : en Licence 3 Sciences de Gestion,
 * « MO » Management des Organisations ou « RH » Gestion des Ressources Humaines. Un niveau qui a
 * des options a une classe par option (LSG3-MO-25/26, LSG3-RH-25/26) ; une UE sans option est
 * du tronc commun et concerne toutes les classes du niveau. */
export interface OptionNiveauRecord {
  id: string;
  filiereId: string;
  niveauId: string;
  /** Code court, en capitales (MO, RH) : entre dans le nom des classes. */
  code: string;
  /** Intitulé imprimé sur le relevé (« Spécialité : MANAGEMENT DES ORGANISATIONS »). */
  intitule: string;
}

export const optionNiveauStore = createListStore<OptionNiveauRecord>("edumanage-option-niveau-v1", []);

export const getOptionsNiveau = () => optionNiveauStore.getAll();
export const subscribeOptionsNiveau = optionNiveauStore.subscribe;
export const remplacerOptionsNiveau = (records: OptionNiveauRecord[]) => optionNiveauStore.remplacer(records);

export function getOptionById(id: string | undefined): OptionNiveauRecord | undefined {
  if (!id) return undefined;
  return optionNiveauStore.getAll().find((o) => o.id === id);
}

/** Options d'un niveau, triées par code. */
export function optionsDuNiveau(niveauId: string | undefined): OptionNiveauRecord[] {
  if (!niveauId) return [];
  return optionNiveauStore
    .getAll()
    .filter((o) => o.niveauId === niveauId)
    .sort((a, b) => a.code.localeCompare(b.code));
}

export function niveauAOptions(niveauId: string | undefined): boolean {
  return optionsDuNiveau(niveauId).length > 0;
}

export const normaliserCodeOption = (code: string) => code.trim().toUpperCase().replace(/\s+/g, "");

export interface OptionNiveauSaisie {
  code: string;
  intitule: string;
}

/** Contrôle une option avant enregistrement : code de 1 à 12 caractères sans espace, intitulé
 * présent, code unique dans le niveau. Renvoie le message d'erreur, ou null. */
export function verifierOption(niveauId: string, saisie: OptionNiveauSaisie, idActuel?: string): string | null {
  const code = normaliserCodeOption(saisie.code);
  if (!code) return "Saisissez le code de l'option (ex. MO).";
  if (code.length > 12) return "Le code de l'option fait au plus 12 caractères.";
  if (!/^[A-Z0-9]+$/.test(code)) return "Le code de l'option ne contient que des lettres et des chiffres (ex. MO, RH).";
  if (!saisie.intitule.trim()) return "Saisissez l'intitulé de l'option (ex. Management des Organisations).";
  const doublon = optionsDuNiveau(niveauId).find((o) => o.id !== idActuel && o.code === code);
  if (doublon) return `Le code ${code} est déjà pris par l'option « ${doublon.intitule} » de ce niveau.`;
  return null;
}

export function ajouterOption(filiereId: string, niveauId: string, saisie: OptionNiveauSaisie): OptionNiveauRecord {
  const erreur = verifierOption(niveauId, saisie);
  if (erreur) throw new Error(erreur);
  return optionNiveauStore.add({ filiereId, niveauId, code: normaliserCodeOption(saisie.code), intitule: saisie.intitule.trim() });
}

export function modifierOption(id: string, saisie: OptionNiveauSaisie): void {
  const option = getOptionById(id);
  if (!option) throw new Error("Option introuvable.");
  const erreur = verifierOption(option.niveauId, saisie, id);
  if (erreur) throw new Error(erreur);
  optionNiveauStore.update(id, { code: normaliserCodeOption(saisie.code), intitule: saisie.intitule.trim() });
}

export function supprimerOption(id: string): void {
  optionNiveauStore.remove(id);
}

/** Une UE concerne une classe si elle est du tronc commun (sans option) ou de l'option de la
 * classe. Sans classe (vue d'ensemble d'un niveau), toutes les UE du niveau sont gardées. */
export function ueConcerneClasse(ue: { optionId?: string | null }, classe: { optionId?: string | null } | undefined | null): boolean {
  if (!ue.optionId) return true;
  if (!classe) return true;
  return ue.optionId === classe.optionId;
}

/** ueConcerneClasse à partir de l'identifiant de la classe choisie à l'écran. */
export function ueDansLaClasse(ue: { optionId?: string | null }, classeId: string | undefined): boolean {
  return ueConcerneClasse(ue, classeId ? getClasseById(classeId) : undefined);
}

/** Libellé court d'une option pour les listes : « MO — Management des Organisations ». */
export function libelleOption(option: OptionNiveauRecord | undefined): string {
  return option ? `${option.code} — ${option.intitule}` : "";
}
