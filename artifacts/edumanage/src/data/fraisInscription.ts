import { premiereAnneeCivile } from "@/lib/anneeAcademique";
import { formatShortDate } from "@/lib/utils";
import {
  calculerEcheances,
  getGrilleFrais,
  nbEcheancesEffectif,
  periodeAnneeScolaire,
  type LigneGrilleFrais,
} from "./grilleFraisStore";
import {
  definirModeleFraisEtudiant,
  emettreQuittanceBrute,
  getEtudiantById,
  getPaiementsByEtudiant,
  logAudit,
  registerPaiement,
  type PaiementLigne,
  type PaiementRecord,
} from "./studentStore";

/** Frais de l'inscription d'une année, selon la grille tarifaire : les frais obligatoires (payables
 * à l'inscription) et les échéances des frais échelonnés. Partagé par l'assistant d'inscription et
 * par « Compléter le dossier » (étudiant importé d'une liste, sans frais émis). */

export interface EcheanceGrille {
  /** « idLigne#index » : identifie l'échéance dans la sélection « réglée maintenant ». */
  id: string;
  ligne: LigneGrilleFrais;
  index: number;
  date: string;
  montant: number;
}

export interface FraisDeLaGrille {
  obligatoires: LigneGrilleFrais[];
  echeances: EcheanceGrille[];
}

export function fraisDeLaGrille(filiereId: string, niveauAlias: string, annee: string, modeleFraisId: string): FraisDeLaGrille | undefined {
  const grille = filiereId && niveauAlias && annee && modeleFraisId ? getGrilleFrais(filiereId, niveauAlias, annee, modeleFraisId) : undefined;
  if (!grille) return undefined;
  const echeances: EcheanceGrille[] = [];
  for (const ligne of grille.lignes.filter((l) => l.modalite === "echeances")) {
    for (const e of calculerEcheances(ligne, annee)) {
      echeances.push({ id: `${ligne.id}#${e.index}`, ligne, index: e.index, date: e.date, montant: e.montant });
    }
  }
  return { obligatoires: grille.lignes.filter((l) => l.modalite === "avant_inscription"), echeances };
}

export function libelleEcheance(e: EcheanceGrille, avecDate = false): string {
  const base = `${e.ligne.intitule} — Échéance ${e.index}/${nbEcheancesEffectif(e.ligne)}`;
  return avecDate ? `${base} (${formatShortDate(e.date)})` : base;
}

/** Ce qui se règle maintenant (frais obligatoires + échéances cochées) et ce qui reste à régler. */
export function repartitionFrais(frais: FraisDeLaGrille, regleesMaintenant: ReadonlySet<string>) {
  const reglees = frais.echeances.filter((e) => regleesMaintenant.has(e.id));
  const restantes = frais.echeances.filter((e) => !regleesMaintenant.has(e.id));
  const lignesFacture: PaiementLigne[] = [
    ...frais.obligatoires.map((l) => ({ label: l.intitule, montant: l.montant })),
    ...reglees.map((e) => ({ label: libelleEcheance(e, true), montant: e.montant })),
  ];
  const montantMaintenant = lignesFacture.reduce((s, l) => s + l.montant, 0);
  const montantTotal = frais.obligatoires.reduce((s, l) => s + l.montant, 0) + frais.echeances.reduce((s, e) => s + e.montant, 0);
  return { lignesFacture, restantes, montantMaintenant, montantTotal };
}

export interface ReglementInscription {
  date: string;
  moyen: string;
  reference: string;
  /** Classe pédagogique où verser l'étudiant une fois les frais réglés (inscription). */
  classeId?: string;
}

/** Émet les frais : la facture du jour (frais obligatoires + échéances cochées), réglée si un
 * règlement est donné, sinon seulement facturée ; puis chaque échéance restante, facturée à sa
 * date. Mêmes écritures que l'assistant d'inscription a toujours faites. */
export function emettreFraisInscription(options: {
  etudiantId: string;
  frais: FraisDeLaGrille;
  regleesMaintenant: ReadonlySet<string>;
  dateOperation: string;
  reglement?: ReglementInscription;
  /** Référence de la facture non réglée (« Facture inscription 2026-LPIG-0001 »). */
  referenceFacture: string;
}): void {
  const { lignesFacture, restantes, montantMaintenant } = repartitionFrais(options.frais, options.regleesMaintenant);
  if (lignesFacture.length > 0) {
    if (options.reglement) {
      registerPaiement({
        etudiantId: options.etudiantId,
        rubrique: "Facture d'inscription",
        montant: montantMaintenant,
        moyen: options.reglement.moyen,
        reference: options.reglement.reference,
        date: options.reglement.date,
        statut: "paye",
        lignes: lignesFacture,
        classeId: options.reglement.classeId || undefined,
        recordOnly: true,
      });
    } else {
      emettreQuittanceBrute({
        etudiantId: options.etudiantId,
        date: options.dateOperation,
        lignes: lignesFacture,
        reference: options.referenceFacture,
      });
    }
  }
  for (const e of restantes) {
    emettreQuittanceBrute({
      etudiantId: options.etudiantId,
      date: e.date,
      dateLimite: e.date,
      lignes: [{ label: libelleEcheance(e), montant: e.montant }],
      reference: libelleEcheance(e),
    });
  }
}

/** Quittances et règlements (non annulés) de l'étudiant pour son année : tout ce qui est daté après
 * la fin de l'année précédente — une inscription réglée en octobre, avant la rentrée de novembre,
 * compte pour l'année qui commence. Une quittance ne porte pas son année : sa date en tient lieu. */
export function quittancesDeLAnnee(etudiantId: string, annee: string): PaiementRecord[] {
  const an1 = premiereAnneeCivile(annee);
  const precedente = Number.isFinite(an1) ? periodeAnneeScolaire(`${an1 - 1}-${an1}`) : undefined;
  const apres = precedente?.fin ?? periodeAnneeScolaire(annee)?.debut;
  return getPaiementsByEtudiant(etudiantId).filter((p) => p.statut !== "annule" && (!apres || !p.date || p.date > apres));
}

/** « Compléter le dossier » : émet les frais de l'année d'un étudiant qui n'en a encore aucun (cas
 * d'une liste importée). Refusé dès qu'une quittance existe pour l'année : jamais de double
 * facturation (émission en masse, caisse, inscription). */
export function appliquerFraisDeLAnnee(options: {
  etudiantId: string;
  modeleFraisId: string;
  modeleFraisIntitule: string;
  regleesMaintenant: ReadonlySet<string>;
  dateOperation: string;
  reglement?: ReglementInscription;
  acteurId: string;
}): void {
  const etudiant = getEtudiantById(options.etudiantId);
  if (!etudiant) throw new Error("Fiche étudiant introuvable.");
  if (quittancesDeLAnnee(etudiant.id, etudiant.annee).length > 0) {
    throw new Error(`Des quittances existent déjà pour ${etudiant.annee} : rien n'est émis ici, réglez-les à la caisse.`);
  }
  const frais = fraisDeLaGrille(etudiant.filiereId, etudiant.niveau, etudiant.annee, options.modeleFraisId);
  if (!frais || (frais.obligatoires.length === 0 && frais.echeances.length === 0)) {
    throw new Error("Aucune grille tarifaire pour ce modèle de frais sur la filière, le niveau et l'année de l'étudiant.");
  }
  if (options.reglement && !options.reglement.moyen.trim()) throw new Error("Choisissez le mode de paiement.");
  definirModeleFraisEtudiant(etudiant.id, options.modeleFraisId, options.modeleFraisIntitule);
  emettreFraisInscription({
    etudiantId: etudiant.id,
    frais,
    regleesMaintenant: options.regleesMaintenant,
    dateOperation: options.dateOperation,
    reglement: options.reglement ? { ...options.reglement, classeId: undefined } : undefined,
    referenceFacture: `Facture inscription ${etudiant.matricule}`,
  });
  const { montantMaintenant, montantTotal } = repartitionFrais(frais, options.regleesMaintenant);
  logAudit(options.acteurId, "emettre_frais_annee", "etudiant", etudiant.id,
    `${etudiant.prenom} ${etudiant.nom} (${etudiant.matricule}) — ${options.modeleFraisIntitule}, ${etudiant.annee} : ${montantTotal} FCFA`
      + (options.reglement ? `, ${montantMaintenant} FCFA réglés (${options.reglement.moyen})` : ", rien de réglé"));
}
