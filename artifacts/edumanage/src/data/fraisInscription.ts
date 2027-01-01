import { premiereAnneeCivile } from "@/lib/anneeAcademique";
import { formatShortDate } from "@/lib/utils";
import { getEncaissements } from "./encaissementStore";
import {
  calculerEcheances,
  getGrilleFrais,
  nbEcheancesEffectif,
  payeeUneSeuleFois,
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
  /** La grille ne donne pas de date à cette échéance. */
  dateADefinir?: true;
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
      echeances.push({ ...e, id: `${ligne.id}#${e.index}`, ligne });
    }
  }
  return { obligatoires: grille.lignes.filter((l) => l.modalite === "avant_inscription"), echeances };
}

/** Les mêmes frais sans les lignes écartées (par id de ligne), échéances comprises. */
export function fraisSansExclus(frais: FraisDeLaGrille | undefined, exclus?: ReadonlySet<string>): FraisDeLaGrille | undefined {
  if (!frais || !exclus || exclus.size === 0) return frais;
  return {
    obligatoires: frais.obligatoires.filter((l) => !exclus.has(l.id)),
    echeances: frais.echeances.filter((e) => !exclus.has(e.ligne.id)),
  };
}

/** Lignes payées une seule fois dans la scolarité (« Inscription unique ») : elles ne se
 * refacturent pas à un ancien. */
export function lignesUneSeuleFois(frais: FraisDeLaGrille | undefined): LigneGrilleFrais[] {
  if (!frais) return [];
  return [...new Set([...frais.obligatoires, ...frais.echeances.map((e) => e.ligne)])].filter(payeeUneSeuleFois);
}

/** « Scolarité — Échéance 3/8 », avec sa date (jour, mois, année) si demandée : « … (10/01/2027) ».
 * Sans date dans la grille, le libellé n'en invente pas. */
export function libelleEcheance(e: Pick<EcheanceGrille, "ligne" | "index" | "date" | "dateADefinir">, avecDate = false): string {
  const base = `${e.ligne.intitule} — Échéance ${e.index}/${nbEcheancesEffectif(e.ligne)}`;
  return avecDate && !e.dateADefinir ? `${base} (${formatShortDate(e.date)})` : base;
}

/** Date d'une échéance à l'écran : « 10/01/2027 », ou ce qui manque dans la grille. */
export function dateEcheanceLisible(e: Pick<EcheanceGrille, "date" | "dateADefinir">): string {
  return e.dateADefinir ? "date à définir dans la grille" : formatShortDate(e.date);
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
      lignes: [{ label: libelleEcheance(e, true), montant: e.montant }],
      reference: libelleEcheance(e),
    });
  }
}

const DATE_LIBELLE_RE = /\((\d{2})\/(\d{2})\/(\d{4})\)$/;

/** Date écrite dans le libellé d'une échéance facturée (« … (10/01/2027) »), en ISO. */
function dateDuLibelle(label: string): string | undefined {
  const m = DATE_LIBELLE_RE.exec(label.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
}

function lignesQuittance(q: PaiementRecord): PaiementLigne[] {
  return q.lignes && q.lignes.length > 0 ? q.lignes : [{ label: q.rubrique, montant: q.montant }];
}

/** Quittances et règlements (non annulés) de l'étudiant pour son année : tout ce qui vient après la
 * fin de l'année précédente — une inscription réglée en octobre, avant la rentrée de novembre,
 * compte pour l'année qui commence. Une quittance ne porte pas son année ; on la reconnaît à la date
 * d'échéance de son libellé, sinon à la plus ancienne de ses dates (émission, date limite) : la
 * régler remplace sa date par celle du règlement, et une dette de l'an passé payée cette année
 * reste une quittance de l'an passé. */
export function quittancesDeLAnnee(etudiantId: string, annee: string): PaiementRecord[] {
  const an1 = premiereAnneeCivile(annee);
  const precedente = Number.isFinite(an1) ? periodeAnneeScolaire(`${an1 - 1}-${an1}`) : undefined;
  const apres = precedente?.fin ?? periodeAnneeScolaire(annee)?.debut;
  const encaissements = getEncaissements().filter((e) => e.etudiantId === etudiantId && !e.annulee);
  return getPaiementsByEtudiant(etudiantId).filter((q) => {
    if (q.statut === "annule") return false;
    if (!apres) return true;
    const echeances = lignesQuittance(q).map((l) => dateDuLibelle(l.label)).filter((d): d is string => !!d);
    if (echeances.length > 0) return echeances.some((d) => d > apres);
    const versements = encaissements.filter((e) => e.quittanceId === q.id);
    if (versements.some((e) => premiereAnneeCivile(e.annee) < an1)) return false;
    const dates = [q.date, q.dateLimite, ...versements.map((e) => e.quittanceDateEmission)].filter((d): d is string => !!d);
    return dates.every((d) => d > apres);
  });
}

/** Où en est un frais de l'année (rubrique obligatoire ou échéance) :
 * - non_facturee : aucune quittance ;
 * - a_regler : facturée, pas soldée, date limite pas encore passée ;
 * - en_retard : facturée, pas soldée, date limite passée ;
 * - reglee : soldée. */
export type EtatFrais = "non_facturee" | "a_regler" | "en_retard" | "reglee";

export interface SuiviFrais {
  /** Ligne de la grille, ou « idLigne#index » pour une échéance. */
  id: string;
  /** Libellé sans date (« Scolarité — Échéance 3/8 »). */
  libelle: string;
  /** Libellé de la facture et du reçu (avec la date d'une échéance). */
  libelleFacture: string;
  montant: number;
  /** Échéance (absente pour une rubrique payable à l'inscription). */
  echeance?: EcheanceGrille;
  etat: EtatFrais;
  /** Quittance où ce frais est facturé. */
  quittance?: PaiementRecord;
  /** Reste à payer sur ce frais (son montant entier s'il n'est pas facturé). */
  reste: number;
  /** Date limite de la quittance, qui a pu être reportée ; à défaut, la date de l'échéance. */
  dateLimite?: string;
  /** Autres quittances non soldées du même frais (facturé plusieurs fois par erreur). */
  doublons: PaiementRecord[];
}

/** Suivi des frais de l'année, dans l'ordre de la grille : ce qui est réglé, en retard, à venir ou
 * pas encore facturé. Le lien se fait par le libellé des lignes de quittance (inscription, émission
 * en masse et caisse écrivent les mêmes). Un versement partiel couvre les lignes dans l'ordre, comme
 * sur le reçu d'encaissement. */
export function suiviFraisDeLAnnee(etudiantId: string, annee: string, frais: FraisDeLaGrille, aujourdhui: string): SuiviFrais[] {
  const facturees = quittancesDeLAnnee(etudiantId, annee).flatMap((quittance) => {
    let couvert = quittance.montant;
    return lignesQuittance(quittance).map((l) => {
      const applique = Math.min(Math.max(0, couvert), l.montant);
      couvert -= applique;
      return { quittance, libelle: l.label.trim().replace(DATE_LIBELLE_RE, "").trim(), reste: Math.max(0, l.montant - applique) };
    });
  });
  const suivre = (id: string, libelle: string, libelleFacture: string, montant: number, echeance?: EcheanceGrille): SuiviFrais => {
    const base = { id, libelle, libelleFacture, montant, echeance };
    // Facturé deux fois : la quittance soldée l'emporte, sinon la plus avancée.
    const trouvees = facturees.filter((f) => f.libelle === libelle.trim()).sort((a, b) => a.reste - b.reste);
    if (trouvees.length === 0) return { ...base, etat: "non_facturee", reste: montant, doublons: [] };
    const { quittance, reste } = trouvees[0];
    const dateLimite = quittance.dateLimite ?? (echeance && !echeance.dateADefinir ? echeance.date : undefined);
    const etat: EtatFrais = reste <= 0 ? "reglee" : dateLimite && dateLimite < aujourdhui ? "en_retard" : "a_regler";
    return { ...base, etat, quittance, reste, dateLimite, doublons: trouvees.slice(1).filter((f) => f.reste > 0).map((f) => f.quittance) };
  };
  return [
    ...frais.obligatoires.map((l) => suivre(l.id, l.intitule, l.intitule, l.montant)),
    ...frais.echeances.map((e) => suivre(e.id, libelleEcheance(e), libelleEcheance(e, true), e.montant, e)),
  ];
}

/** Frais déjà facturés cette année avec un autre nombre d'échéances (autre modèle de frais, ou grille
 * modifiée depuis) : le suivi ne peut pas les rapprocher, l'écran prévient avant de facturer. */
export function autresDecoupages(etudiantId: string, annee: string, frais: FraisDeLaGrille): { intitule: string; nbEcheances: number }[] {
  const libelles = quittancesDeLAnnee(etudiantId, annee).flatMap((q) => lignesQuittance(q).map((l) => l.label));
  const vus = new Map<string, { intitule: string; nbEcheances: number }>();
  for (const ligne of new Set(frais.echeances.map((e) => e.ligne))) {
    const prefixe = `${ligne.intitule} — Échéance `;
    for (const libelle of libelles) {
      const nb = libelle.startsWith(prefixe) ? Number(/^\d+\/(\d+)/.exec(libelle.slice(prefixe.length))?.[1]) : Number.NaN;
      if (Number.isFinite(nb) && nb !== nbEcheancesEffectif(ligne)) vus.set(`${ligne.intitule}/${nb}`, { intitule: ligne.intitule, nbEcheances: nb });
    }
  }
  return [...vus.values()];
}

/** Parmi ces lignes de la grille, celles déjà facturées à l'étudiant pour l'année (réglées ou non),
 * quels que soient le modèle de frais et le nombre d'échéances : une seule échéance facturée suffit.
 * Une quittance annulée ne compte pas. */
export function lignesDejaFacturees(etudiantId: string, annee: string, lignes: readonly LigneGrilleFrais[]): LigneGrilleFrais[] {
  const libelles = quittancesDeLAnnee(etudiantId, annee).flatMap((q) => lignesQuittance(q).map((l) => l.label.trim()));
  return lignes.filter((ligne) => {
    const intitule = ligne.intitule.trim();
    return libelles.some((l) => l === intitule || l.startsWith(`${intitule} — Échéance `));
  });
}

/** Lignes d'une nouvelle facture pour les frais choisis. Refusé si l'un d'eux est déjà facturé
 * (un autre poste a pu le faire entre-temps) : il se règle sur sa quittance. */
export function lignesNouvelleFacture(suivi: readonly SuiviFrais[], choisis: readonly string[]): PaiementLigne[] {
  const retenus = suivi.filter((s) => choisis.includes(s.id));
  const dejaFacture = retenus.find((s) => s.quittance);
  if (dejaFacture) {
    throw new Error(`« ${dejaFacture.libelle} » est déjà facturée (${dejaFacture.quittance?.numeroRecu}) : `
      + (dejaFacture.reste > 0 ? "réglez cette quittance." : "elle est réglée."));
  }
  return retenus.map((s) => ({ label: s.libelleFacture, montant: s.montant }));
}

/** « Compléter le dossier » : émet les frais de l'année d'un étudiant qui n'en a encore aucun (cas
 * d'une liste importée). Refusé dès qu'une quittance existe pour l'année : jamais de double
 * facturation (émission en masse, caisse, inscription). */
export function appliquerFraisDeLAnnee(options: {
  etudiantId: string;
  modeleFraisId: string;
  modeleFraisIntitule: string;
  regleesMaintenant: ReadonlySet<string>;
  /** Lignes de la grille à ne pas facturer (payées une seule fois, pour un ancien). */
  lignesExclues?: ReadonlySet<string>;
  dateOperation: string;
  reglement?: ReglementInscription;
  acteurId: string;
}): void {
  const etudiant = getEtudiantById(options.etudiantId);
  if (!etudiant) throw new Error("Fiche étudiant introuvable.");
  if (quittancesDeLAnnee(etudiant.id, etudiant.annee).length > 0) {
    throw new Error(`Des quittances existent déjà pour ${etudiant.annee} : rien n'est émis ici, réglez-les à la caisse.`);
  }
  const frais = fraisSansExclus(fraisDeLaGrille(etudiant.filiereId, etudiant.niveau, etudiant.annee, options.modeleFraisId), options.lignesExclues);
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
