import { ecrireStockage, lireStockage, retirerStockage } from "@/lib/stockageLocal";
import { isPasswordValid, PASSWORD_HINT } from "@/lib/passwordPolicy";
import { emailValide, telephoneValide } from "@/lib/telephone";
import { FILIERES, NIVEAUX, ANNEES_ACADEMIQUES, SEMESTRES } from "./mockData";
import { getEcs, getUes } from "./curriculumStore";
import { getNotificationEvenementielleParCode } from "./notificationEvenementielleStore";
import { genererDerogation, type PorteeDerogation } from "./derogationPaiementStore";
import { estAutorise } from "./communicationRolesStore";
import { findClassePedagogique, fixerEffectifsClasses, getClasseById, getClasses, getSalleById, incrementClasseEffectif, upsertClasse } from "./structureStore";
import { getOptionById, optionsDuNiveau, ueConcerneClasse } from "./optionNiveauStore";
import { detectScheduleConflicts, type ScheduleConflict, type SeanceSlot } from "@/lib/scheduleUtils";
import { estSeancePayee, groupeSeance, seancesDuGroupe } from "@/lib/coursCommuns";
import { getEvaluations } from "./evaluationStore";
import { creerPointageDepuisCahier } from "./pointageStore";
import { hashPassword, verifyPassword, isPasswordHashed } from "@/lib/passwordHash";
import { decalerDUnAn, validerDatesAnnee } from "@/lib/anneeAcademique";
import { modeSupabase, supabase } from "@/lib/supabase";
import { apresEnvois, rechargerApres, rechargerTables } from "@/lib/miroirServeur";

export interface EtudiantRecord {
  id: string;
  prenom: string;
  nom: string;
  matricule: string;
  /** Vide : non renseigné (ex. liste importée sans la colonne Sexe), à compléter dans la fiche. */
  sexe: "M" | "F" | "";
  dateNaissance: string;
  email: string;
  telephone: string;
  filiere: string;
  filiereId: string;
  classe: string;
  classeId: string;
  niveau: string;
  statut: string;
  soldeDu: number;
  /** Crédit disponible (avoir) — utilisable comme moyen de paiement "AVOIR" sur une quittance. */
  soldeAvoir: number;
  annee: string;
  anneePremiereInscription: number;
  inscriptionUniquePayee: boolean;
  /** Modèle de frais choisi à l'inscription — détermine la grille tarifaire (Configuration des
   * frais / grille tarifaire) applicable à ses paiements ultérieurs. */
  modeleFraisId?: string;
  /** Dossier inscription enrichi (optionnel) */
  lieuNaissance?: string;
  pays?: string;
  nationalite?: string;
  cni?: string;
  adresse?: string;
  nomTuteur?: string;
  telTuteur?: string;
  photoDataUrl?: string;
  typeAdmission?: "nouveau" | "transfert";
  /** Scolarité antérieure — nouveau bachelier : série et année du bac ; transfert : université,
   * filière, niveau atteint et crédits validés ; dans les deux cas, le dernier établissement. */
  serieBac?: string;
  anneeBac?: number;
  dernierEtablissement?: string;
  universiteOrigine?: string;
  filiereOrigine?: string;
  niveauAtteint?: string;
  creditsValides?: number;
  documentsFournis?: string[];
  /** Scan (base64) de chaque pièce d'inscription déposée par l'étudiant lui-même depuis "Mes
   * documents" — indexé par le même id que DOCUMENTS_INSCRIPTION/documentsFournis. Distinct de
   * documentsFournis (qui ne fait que déclarer la pièce reçue, ex. à l'inscription au guichet) :
   * un id peut être dans documentsFournis sans fichier ici (déposé physiquement), jamais l'inverse. */
  documentsFichiers?: Record<string, string>;
  /** Pièces déposées par l'étudiant depuis « Mes documents » et pas encore vérifiées par le
   * secrétariat : elles ne comptent comme fournies (documentsFournis/documentsFichiers) qu'une
   * fois acceptées dans le dossier de l'étudiant. */
  piecesEnVerification?: Record<string, { dataUrl: string; deposeLe: string }>;
  /** Dernier refus motivé d'une pièce déposée — effacé quand l'étudiant en redépose une. */
  piecesRefusees?: Record<string, { motif: string; refuseLe: string }>;
  /** Référence vers motifBlocageStore.ts — restreint des actions précises (accès portail,
   * impression de documents) sans désactiver le dossier de l'étudiant. Absent = aucun blocage. */
  motifBlocageId?: string;
}

export interface InscriptionRecord {
  id: string;
  etudiantId: string;
  annee: string;
  filiere: string;
  filiereId: string;
  niveau: string;
  classe: string;
  classeId: string;
  statut: string;
  type: "premiere" | "reinscription" | "correction" | "bascule";
  dateInscription: string;
  soldeDu: number;
  specialite?: string;
  modeleFraisId?: string;
  modeleFrais?: string;
  motif?: string;
  effectuePar?: string;
}

export interface PaiementLigne {
  label: string;
  montant: number;
}

export interface PaiementRecord {
  id: string;
  date: string;
  etudiant: string;
  etudiantId: string;
  classe: string;
  /** Libellé synthèse (ex. "Facture unique") */
  rubrique: string;
  /** Détail multi-rubriques sur un seul reçu */
  lignes?: PaiementLigne[];
  montant: number;
  moyen: string;
  reference: string;
  numeroRecu: string;
  soldeRestant: number;
  statut: "paye" | "annule" | string;
  /** Date limite de règlement de la quittance */
  dateLimite?: string;
}

export interface AnneeAcademiqueRecord {
  id: string;
  libelle: string;
  actuelle: boolean;
  cloturee?: boolean;
  /** Archivée : conservée pour consultation de l'historique, mais plus modifiable ni sélectionnable comme courante. */
  archivee?: boolean;
  /** Date de rentrée et date de fin réelles (ISO) — même dates pour toute l'université. Absentes sur
   * les années créées avant leur ajout : on retombe alors sur septembre → août. */
  dateDebut?: string;
  dateFin?: string;
}

export interface CahierPresenceEntry {
  etudiantId: string;
  nom: string;
  statut: "present" | "absent" | "retard";
  justification?: string;
  /** Durée du retard en minutes — n'a de sens que si statut === "retard". */
  retardMinutes?: number;
}

export interface CahierAttachment {
  id: string;
  nom: string;
  type: string;
  tailleKo?: number;
  /** Référence locale (nom fichier) — conservée pour les pièces antérieures à dataUrl */
  ref: string;
  /** Contenu réel du fichier en base64 — absent sur les pièces jointes antérieures à cette
   * fonctionnalité (ref/nom seuls, non téléchargeables) */
  dataUrl?: string;
}

export interface CahierTravail {
  devoirDonne: string;
  dateLimite: string;
  fichierARemettre: string;
  bareme: string;
  statutRemises: "non_ouvert" | "ouvert" | "partiel" | "clos";
}

export interface CahierEvaluation {
  types: ("quiz" | "controle" | "tp" | "projet" | "examen")[];
  detail: string;
}

export interface CahierSeanceRecord {
  id: string;
  seanceId: string;
  /** Infos générales (corrélées app) */
  annee: string;
  semestre: string;
  departement: string;
  filiere: string;
  filiereId: string;
  niveau: string;
  ue: string;
  ueId: string;
  ec: string;
  ecId: string;
  classeId: string;
  classe: string;
  prof: string;
  /** Identifiant de la fiche enseignant (lien fiable, le nom seul pouvant être partagé). */
  profId?: string;
  salle: string;
  salleId: string;
  /** Séance */
  date: string;
  heureDebut: string;
  heureFin: string;
  typeSeance: string;
  sujet: string;
  resume: string;
  /** @deprecated alias résumé pour anciens cahiers */
  activite?: string;
  competences: string;
  liensExternes: string[];
  photosTableau: string[];
  piecesJointes: CahierAttachment[];
  /** Présences */
  presences: CahierPresenceEntry[];
  absents: string[];
  retards: string[];
  tauxPresence: number;
  /** Travaux & évaluations */
  travail?: CahierTravail;
  evaluation?: CahierEvaluation;
  /** Validation pédagogique */
  etatSeance: "preparee" | "realisee" | "annulee";
  motifAnnulation?: string;
  statut: "brouillon" | "soumis" | "valide" | "rejete";
  validatedBy?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface NoteRecord {
  id: string;
  etudiant: string;
  etudiantId: string;
  matricule: string;
  ec: string;
  ecId: string;
  type: string;
  note: number;
  statut: "brouillon_prof" | "soumis_admin" | "valide_admin" | "publie";
  classeId: string;
  annee: string;
  /** Note d'examen retentée en session de rattrapage : distincte de l'EF normal (jamais
   * écrasé), mais la plus récente fait foi pour le calcul de la moyenne finale. */
  session?: "rattrapage";
  /** Évaluation précise (evaluationStore) à laquelle cette note se rattache — optionnel, absent
   * sur les notes saisies avant l'introduction du Regroupement type de devoir ou via un flux
   * simplifié (ex. TeacherGradesPage). Indispensable dès qu'un EC a plusieurs évaluations du même
   * rôle (devoir/examen) : sans lui, deux devoirs distincts s'écraseraient l'un l'autre. */
  evaluationId?: string;
  /** Horodatage réel de la première saisie de cette note (jamais réécrit ensuite). */
  dateCreation: string;
  /** Horodatage réel de la dernière modification — absent tant que la note n'a jamais été
   * resaisie après sa création initiale. */
  dateModification?: string;
  /** Étudiant absent à l'évaluation : « ABS », compté 0 dans les moyennes (règle UCAO). */
  absent?: boolean;
}

export type UserRole = "admin" | "teacher" | "student";

export interface UserAccountRecord {
  id: string;
  role: UserRole;
  email: string;
  password: string;
  identifier: string;
  displayName: string;
  linkedId?: string;
  /** Descriptif libre du poste (ex. "Secrétariat", "Gestion des professeurs") — affiché comme
   * "Profile" dans Sécurité → Liste des utilisateurs. N'affecte jamais les permissions réelles,
   * toujours dérivées de `role` seul. */
  fonction?: string;
  telephone?: string;
  /** Image réelle encodée en base64 (plafonnée), même pattern que publiciteStore — jamais un nom
   * de fichier muet. */
  photoDataUrl?: string;
  /** Blocage individuel de connexion, indépendant du kill-switch par portail (portalAccessStore) —
   * un compte peut être désactivé seul sans couper l'accès à tout le portail. */
  actif: boolean;
  /** Référence vers roleStore.ts — restreint le sidebar admin et l'accès direct par URL aux
   * modules autorisés. Absent = accès complet (comportement historique, jamais cassé pour les
   * comptes existants). */
  roleId?: string;
  /** Horodatage du dernier changement de mot de passe réel (changeOwnPassword) — absent tant que
   * le compte n'a jamais changé son mot de passe initial. */
  passwordUpdatedAt?: string;
  /** Mot de passe provisoire (remis par l'administration, ou compte d'origine) : son titulaire doit
   * en choisir un nouveau à la prochaine connexion avant d'accéder à son portail. */
  doitChangerMotDePasse?: boolean;
}

export interface StudentRequestRecord {
  id: string;
  studentId: string;
  type: "justificatif_absence" | "attestation" | "reclamation_note" | "demande_rallonge" | "autre";
  subject: string;
  message: string;
  status: "nouveau" | "en_cours" | "valide" | "rejete" | "annule";
  createdAt: string;
  /** Dernière modification de statut — égale à createdAt tant que personne n'a touché à la
   * demande (secrétariat ou étudiant via annulation). */
  updatedAt: string;
  handledBy?: string;
  resolution?: string;
  /** Uniquement pour type "demande_rallonge" — la portée et la date de fin souhaitées par
   * l'étudiant ; utilisées pour générer la vraie dérogation de paiement à la validation. */
  porteeRallonge?: PorteeDerogation;
  dateFinSouhaitee?: string;
  /** Justificatif d'absence : l'absence visée (cahier de séance où elle a été constatée). Valider
   * la demande justifie réellement cette absence. */
  absenceCahierId?: string;
  absenceLibelle?: string;
  /** Réclamation de note : la note contestée. */
  noteId?: string;
  noteLibelle?: string;
  /** Attestation : le document demandé, puis celui réellement généré. */
  attestationType?: "scolarite" | "inscription";
  attestationId?: string;
  attestationNumero?: string;
  /** Pièce jointe déposée par l'étudiant (certificat médical, convocation…). */
  pieceJointe?: { nom: string; type: string; dataUrl: string };
}

/** Taille maximale d'une pièce jointe de demande : les données restent dans le navigateur. */
export const TAILLE_MAX_PIECE_DEMANDE = 800 * 1024;

export interface MessageRecord {
  id: string;
  fromUserId: string;
  toUserId: string;
  subject: string;
  content: string;
  createdAt: string;
  read: boolean;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  message: string;
  createdAt: string;
  read: boolean;
  /** Date de lecture : une notification lue depuis plus de 90 jours est purgée au chargement. */
  readAt?: string;
  /** Rangée sans être supprimée — jamais posée automatiquement, seulement par une action
   * explicite de l'utilisateur sur sa page Notifications. */
  archived?: boolean;
  /** Famille de notifications fusionnées tant qu'elles ne sont pas lues (ex. une par note
   * publiée → « 6 nouvelles notes publiées ») ; nombre = événements regroupés. */
  groupe?: string;
  nombre?: number;
}

export interface AuditLogRecord {
  id: string;
  actorUserId: string;
  action: string;
  targetType: string;
  targetId: string;
  createdAt: string;
  meta?: string;
}

export interface SeanceRecord {
  id: string;
  ec: string;
  ecId: string;
  classe: string;
  classeId: string;
  jour: number;
  /** Lundi (date ISO) de la semaine à laquelle cette séance appartient — l'emploi du temps
   * est confectionné semaine par semaine, pas un modèle qui se répète indéfiniment. */
  semaineDu: string;
  heureDebut: string;
  heureFin: string;
  salle: string;
  salleId: string;
  prof: string;
  /** Identifiant de la fiche enseignant — absent sur les séances créées avant son ajout. */
  profId?: string;
  type: string;
  annee: string;
  /** Cours commun à plusieurs classes (même créneau, même salle, même professeur) : clé partagée
   * par les séances du groupe (l'identifiant de la séance qui a créé le cours) ; vide sinon. Chaque
   * classe garde sa séance, son cahier et ses heures ; le professeur n'est payé qu'une fois. */
  seanceCommune?: string;
}

export interface ReleveRecord {
  id: string;
  etudiantId: string;
  etudiant: string;
  matricule: string;
  classe: string;
  filiere: string;
  semestre: string;
  statut: "genere" | "envoye" | "en_attente";
  dateGeneration: string;
  ecId: string;
  /** Identifie réellement le semestre (SEMESTRES) — optionnel pour compat avec les relevés créés
   * avant son introduction. Quand présent, c'est la vraie clé de déduplication (un relevé par
   * étudiant et par semestre, plus fragmenté par EC) ; sinon repli sur ecId (comportement historique). */
  semestreId?: string;
  /** Année académique réelle à laquelle ce semestre a été effectué — distincte de l'année
   * *actuelle* de l'étudiant (EtudiantRecord.annee), qui avance à chaque passage de niveau.
   * Indispensable pour qu'un redoublant ait deux relevés distincts pour un même semestreId
   * (stable d'une année sur l'autre) au lieu que le second écrase le premier. Optionnel pour
   * compat avec les relevés créés avant son introduction. */
  annee?: string;
}

interface StoreData {
  etudiants: EtudiantRecord[];
  inscriptions: InscriptionRecord[];
  matriculeCounters: Record<string, number>;
  annees: AnneeAcademiqueRecord[];
  paiements: PaiementRecord[];
  notes: NoteRecord[];
  seances: SeanceRecord[];
  releves: ReleveRecord[];
  users: UserAccountRecord[];
  requests: StudentRequestRecord[];
  messages: MessageRecord[];
  notifications: NotificationRecord[];
  auditLogs: AuditLogRecord[];
  cahiers: CahierSeanceRecord[];
  receiptCounter: number;
}

const STORAGE_KEY = "edumanage-app-store-v2";
const LEGACY_STORAGE_KEY = "edumanage-student-store-v1";
const AUTH_STORAGE_KEY = "edumanage-auth-session";

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function parseMatriculeYear(matricule: string): number {
  const m = matricule.match(/^(\d{4})-/);
  return m ? Number(m[1]) : new Date().getFullYear();
}

/** Aucun compte n'est livré avec l'application : l'administrateur principal est créé à
 * l'installation (installerEtablissement), avec le mot de passe qu'il choisit lui-même. Il n'existe
 * donc aucun identifiant ni mot de passe connu à l'avance. */
/** Hash d'un mot de passe aléatoire que personne ne connaît : un compte créé sans mot de passe
 * remis (import Excel, conversion de devis, compte recréé) existe mais reste inaccessible tant que
 * l'administration ne lui a pas remis un code PIN. Jamais un mot de passe devinable partagé. */
const COMPTE_SANS_MOT_DE_PASSE_HASH = hashPassword(
  `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`,
);

function seedUsers(etudiants: EtudiantRecord[]): UserAccountRecord[] {
  const users: UserAccountRecord[] = [];

  for (const e of etudiants) {
    users.push({
      id: `u-student-${e.id}`,
      role: "student",
      email: e.email,
      password: COMPTE_SANS_MOT_DE_PASSE_HASH,
      doitChangerMotDePasse: true,
      identifier: e.matricule,
      displayName: `${e.prenom} ${e.nom}`,
      linkedId: e.id,
      actif: true,
    });
  }

  return users;
}

/** Fonction affichée pour le compte créé à l'installation (accès complet, comme tout compte
 * d'administration sans rôle). */
export const FONCTION_ADMIN_PRINCIPAL = "Administrateur principal";

function mergeUsersWithSeed(existing: UserAccountRecord[], seed: UserAccountRecord[]): UserAccountRecord[] {
  const byEmail = new Map(seed.map((u) => [u.email.toLowerCase(), u]));
  const byId = new Map(seed.map((u) => [u.id, u]));
  for (const u of existing) {
    byEmail.set(u.email.toLowerCase(), u);
    byId.set(u.id, u);
  }
  return [...byId.values()];
}

function seedNotifications(): NotificationRecord[] {
  return [];
}

function buildFreshStore(): StoreData {
  // Aucune donnée d'établissement préchargée : tout part de zéro et se remplit par la saisie réelle.
  return {
    etudiants: [],
    inscriptions: [],
    matriculeCounters: {},
    annees: ANNEES_ACADEMIQUES.map((a) => ({ ...a, cloturee: false, archivee: false })),
    paiements: [],
    notes: [],
    seances: [],
    releves: [],
    users: seedUsers([]),
    requests: [],
    messages: [],
    notifications: seedNotifications(),
    auditLogs: [],
    cahiers: [],
    receiptCounter: 0,
  };
}

const DUREE_CONSERVATION_NOTIFICATION_LUE_MS = 90 * 24 * 3600 * 1000;

/** Les notifications s'accumulent à chaque événement (plusieurs centaines pour quelques étudiants
 * en une année) et occupent le stockage du navigateur : celles lues depuis plus de 90 jours
 * disparaissent. Les non lues et celles que l'utilisateur a rangées (archivées) sont gardées. */
export function purgerNotificationsLues(notifications: NotificationRecord[], maintenant = Date.now()): NotificationRecord[] {
  const limite = maintenant - DUREE_CONSERVATION_NOTIFICATION_LUE_MS;
  return notifications.filter((n) => !n.read || n.archived || new Date(n.readAt ?? n.createdAt).getTime() >= limite);
}

function loadStore(): StoreData {
  if (typeof window !== "undefined") {
    const raw = lireStockage(STORAGE_KEY) ?? lireStockage(LEGACY_STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<StoreData>;
        const fresh = buildFreshStore();
        const paiements = (parsed.paiements ?? fresh.paiements).map((p, i) => ({
          ...p,
          numeroRecu: p.numeroRecu || `RECU-2025-${String(i + 1).padStart(3, "0")}`,
        }));
        const etudiants = (parsed.etudiants ?? fresh.etudiants).map((e) => ({ ...e, soldeAvoir: e.soldeAvoir ?? 0 }));
        return {
          ...fresh,
          ...parsed,
          etudiants,
          inscriptions: parsed.inscriptions ?? fresh.inscriptions,
          matriculeCounters: parsed.matriculeCounters ?? fresh.matriculeCounters,
          annees: (parsed.annees ?? fresh.annees).map((a) => ({ ...a, cloturee: a.cloturee ?? false, archivee: a.archivee ?? false })),
          paiements,
          notes: parsed.notes ?? fresh.notes,
          seances: parsed.seances ?? fresh.seances,
          releves: parsed.releves ?? fresh.releves,
          // L'ancien libellé « Super administrateur » devient « Administrateur principal ».
          users: mergeUsersWithSeed(parsed.users ?? [], fresh.users).map((u) => (u.fonction === "Super administrateur" ? { ...u, fonction: FONCTION_ADMIN_PRINCIPAL } : u)),
          requests: parsed.requests ?? fresh.requests,
          messages: parsed.messages ?? fresh.messages,
          notifications: purgerNotificationsLues(parsed.notifications ?? fresh.notifications),
          auditLogs: parsed.auditLogs ?? fresh.auditLogs,
          cahiers: parsed.cahiers ?? fresh.cahiers,
          receiptCounter: parsed.receiptCounter ?? paiements.length,
        };
      } catch {
        /* fall through */
      }
    }
  }
  return buildFreshStore();
}

function writeStoreToLocalStorage(data: StoreData): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (!ecrireStockage(STORAGE_KEY, JSON.stringify(data))) return false;
    retirerStockage(LEGACY_STORAGE_KEY);
    return true;
  } catch (err) {
    console.error("[EduManage] Impossible d'enregistrer dans localStorage:", err);
    return false;
  }
}

/** ANNEES_ACADEMIQUES (data/mockData.ts) est importé et lu directement par une quarantaine
 * d'autres fichiers (finance, notes, plannings...). store.annees est la copie réellement gérée
 * (ajout, clôture, archivage) ; on la resynchronise en place dans ANNEES_ACADEMIQUES à chaque
 * mutation pour que ces lectures existantes restent à jour, sur le même principe que
 * filiereStore.ts/niveauStore.ts/semestreStore.ts. */
function syncAnneesToMockData() {
  const arr = ANNEES_ACADEMIQUES as unknown as AnneeAcademiqueRecord[];
  arr.splice(0, arr.length, ...store.annees);
}

let store: StoreData = loadStore();
syncAnneesToMockData();
let inscriptionsCache = new Map<string, InscriptionRecord[]>();
let paiementsByEtudiantCache = new Map<string, PaiementRecord[]>();
let cahiersCache: CahierSeanceRecord[] | null = null;

function invalidateDerivedCaches() {
  inscriptionsCache.clear();
  paiementsByEtudiantCache.clear();
  cahiersCache = null;
}

function persist() {
  syncAnneesToMockData();
  // Nouvelles références de tableau : useEtudiants()/useCahiers()/useStudentRequests()/... (tous
  // basés sur useSyncExternalStore) comparent leur snapshot par Object.is et ne re-rendent pas si
  // getX() renvoie la même référence de tableau — or de nombreuses fonctions de ce fichier (ex.
  // updateStudentRequestStatus, validateCahier) mutent un enregistrement en place sans jamais
  // réassigner le tableau qui le contient. Sans ce clonage, l'écran qui a déclenché l'action ne
  // se met à jour qu'après une navigation ou un rechargement complet.
  store = {
    ...store,
    etudiants: store.etudiants.slice(),
    inscriptions: store.inscriptions.slice(),
    annees: store.annees.slice(),
    paiements: store.paiements.slice(),
    notes: store.notes.slice(),
    seances: store.seances.slice(),
    releves: store.releves.slice(),
    users: store.users.slice(),
    requests: store.requests.slice(),
    messages: store.messages.slice(),
    notifications: store.notifications.slice(),
    auditLogs: store.auditLogs.slice(),
    cahiers: store.cahiers.slice(),
  };
  noterMouvementsSolde();
  writeStoreToLocalStorage(store);
  invalidateDerivedCaches();
  notify();
}

/** Première écriture après chargement : garantit que le store fusionné reste en local */
if (typeof window !== "undefined") {
  writeStoreToLocalStorage(store);
  window.addEventListener("storage", (event) => {
    // Avec la base, les autres onglets se tiennent à jour par elle, jamais par le navigateur.
    if (modeSupabase || event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as StoreData;
      store = { ...buildFreshStore(), ...parsed };
      // L'autre onglet envoie lui-même ses mouvements : ses soldes deviennent la référence d'ici.
      reprendreSoldesConnus();
      syncAnneesToMockData();
      invalidateDerivedCaches();
      notify();
    } catch {
      /* ignore corrupt payload from another tab */
    }
  });
}

export function resetStudentStore() {
  if (typeof window !== "undefined") {
    retirerStockage(STORAGE_KEY);
    retirerStockage(LEGACY_STORAGE_KEY);
  }
  store = buildFreshStore();
  persist();
}

/** Vide toutes les données opérationnelles de ce store (étudiants, inscriptions, paiements,
 * notes, séances, relevés, demandes, messages, notifications, audit, cahiers) tout en gardant
 * uniquement le compte utilisateur `keepUserId` (l'admin qui déclenche la remise à zéro — sans
 * ça il serait déconnecté par sa propre action) et une année académique par défaut. Utilisé par
 * la page Sécurité > Réinitialisation des données pour repartir de zéro sans perdre le
 * paramétrage (qui vit dans d'autres stores, non touchés ici). */
export function resetOperationalData(keepUserId: string) {
  const fresh = buildFreshStore();
  const keptUser = store.users.find((u) => u.id === keepUserId);
  store = {
    etudiants: [],
    inscriptions: [],
    matriculeCounters: {},
    // L'année en cours (et ses dates) fait partie du paramétrage : elle est conservée.
    annees: store.annees.filter((a) => a.actuelle).map((a) => ({ ...a, cloturee: false, archivee: false })),
    paiements: [],
    notes: [],
    seances: [],
    releves: [],
    users: keptUser ? [keptUser] : store.users.filter((u) => u.id === keepUserId),
    requests: [],
    messages: [],
    notifications: [],
    auditLogs: [],
    cahiers: [],
    receiptCounter: 0,
  };
  persist();
}

export interface AuthSessionSnapshot {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  identifier: string;
  linkedId?: string;
  roleId?: string;
  doitChangerMotDePasse?: boolean;
}

export function saveAuthSession(user: AuthSessionSnapshot) {
  if (typeof window === "undefined") return;
  try {
    ecrireStockage(AUTH_STORAGE_KEY, JSON.stringify(user));
  } catch (err) {
    console.error("[EduManage] Impossible de sauvegarder la session:", err);
  }
}

export function loadAuthSession(): AuthSessionSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = lireStockage(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthSessionSnapshot;
  } catch {
    return null;
  }
}

export function clearAuthSession() {
  if (typeof window === "undefined") return;
  retirerStockage(AUTH_STORAGE_KEY);
}

/** Scolarité antérieure du dossier (baccalauréat ou transfert). */
export const CHAMPS_SCOLARITE_ANTERIEURE = ["serieBac", "anneeBac", "dernierEtablissement", "universiteOrigine", "filiereOrigine",
  "niveauAtteint", "creditsValides"] as const;

export type ScolariteAnterieure = Pick<EtudiantRecord, (typeof CHAMPS_SCOLARITE_ANTERIEURE)[number]>;

/** Saisie de la scolarité antérieure (formulaires : nombres en texte ou en nombre). */
export interface SaisieScolariteAnterieure {
  typeAdmission?: "nouveau" | "transfert" | "";
  serieBac?: string;
  anneeBac?: number | string;
  dernierEtablissement?: string;
  universiteOrigine?: string;
  filiereOrigine?: string;
  niveauAtteint?: string;
  creditsValides?: number | string;
}

function texteBorne(valeur: string | undefined, max: number, libelle: string): string | undefined {
  const t = (valeur ?? "").trim().replace(/\s+/g, " ");
  if (!t) return undefined;
  if (t.length > max) throw new Error(`${libelle} : ${max} caractères au plus.`);
  return t;
}

function entierBorne(valeur: number | string | undefined, min: number, max: number, message: string): number | undefined {
  if (valeur === undefined || valeur === "" || (typeof valeur === "number" && Number.isNaN(valeur))) return undefined;
  const n = typeof valeur === "number" ? valeur : Number(String(valeur).trim());
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(message);
  return n;
}

/** Scolarité antérieure vérifiée (mêmes bornes que la base) : un nouveau bachelier garde la série et
 * l'année du bac, un transfert l'université, la filière, le niveau et les crédits ; les champs de
 * l'autre type d'admission sont écartés, et rien n'est gardé sans type d'admission. */
export function scolariteAnterieure(saisie: SaisieScolariteAnterieure): ScolariteAnterieure {
  const type = saisie.typeAdmission;
  if (type !== "nouveau" && type !== "transfert") return {};
  const anneeMax = new Date().getFullYear();
  const dernierEtablissement = texteBorne(saisie.dernierEtablissement, 200, "Dernier établissement");
  if (type === "nouveau") {
    return {
      serieBac: texteBorne(saisie.serieBac, 40, "Série du bac"),
      anneeBac: entierBorne(saisie.anneeBac, 1950, anneeMax, `Année du bac : entre 1950 et ${anneeMax}.`),
      dernierEtablissement,
    };
  }
  return {
    universiteOrigine: texteBorne(saisie.universiteOrigine, 200, "Université d'origine"),
    filiereOrigine: texteBorne(saisie.filiereOrigine, 200, "Filière précédente"),
    niveauAtteint: texteBorne(saisie.niveauAtteint, 100, "Niveau atteint"),
    creditsValides: entierBorne(saisie.creditsValides, 0, 600, "Crédits validés : un nombre entier entre 0 et 600."),
    dernierEtablissement,
  };
}

/** Champs du dossier personnel (table etudiants_dossiers) : lus par l'administration et par
 * l'étudiant lui-même. */
const CHAMPS_DOSSIER_ETUDIANT = ["email", "telephone", "dateNaissance", "lieuNaissance", "pays", "nationalite", "cni", "adresse",
  "nomTuteur", "telTuteur", "photoDataUrl", "typeAdmission", ...CHAMPS_SCOLARITE_ANTERIEURE, "documentsFournis", "inscriptionUniquePayee", "modeleFraisId",
  "motifBlocageId"] as const;

/** Fiches de la base (avec Supabase). Les soldes restent calculés par l'application jusqu'à la
 * partie Finances ; les effectifs des classes sont recomptés. */
export function remplacerEtudiants(records: EtudiantRecord[]) {
  store.etudiants = records.map((e) => ({ ...e, soldeDu: e.soldeDu ?? 0, soldeAvoir: e.soldeAvoir ?? 0 }));
  const effectifs = new Map<string, number>();
  for (const e of store.etudiants) if (e.classeId) effectifs.set(e.classeId, (effectifs.get(e.classeId) ?? 0) + 1);
  fixerEffectifsClasses(effectifs);
  persist();
}

/** Dossiers personnels de la base : un dossier que ce compte ne lit pas est vidé du navigateur. */
export function fusionnerDossiersEtudiants(dossiers: EtudiantRecord[]) {
  const parId = new Map(dossiers.map((d) => [d.id, d]));
  for (const e of store.etudiants) {
    const dossier = parId.get(e.id);
    for (const champ of CHAMPS_DOSSIER_ETUDIANT) (e as unknown as Record<string, unknown>)[champ] = dossier?.[champ];
    e.email ??= "";
    e.telephone ??= "";
    e.inscriptionUniquePayee ??= false;
  }
  persist();
}

/** Pièce d'inscription déposée ou vérifiée (table pieces_etudiants) : une ligne par pièce d'un
 * étudiant, lue par l'étudiant et par le secrétariat. */
export interface PieceEtudiantRecord {
  id: string;
  etudiantId: string;
  piece: string;
  fichier?: string;
  enVerification?: string;
  deposeLe?: string;
  motifRefus?: string;
  refuseLe?: string;
}

/** Pièces des dossiers, une ligne par pièce (fichier accepté, dépôt à vérifier ou refus). */
export function getPiecesEtudiants(): PieceEtudiantRecord[] {
  return store.etudiants.flatMap((e) => {
    const pieces = new Set([...Object.keys(e.documentsFichiers ?? {}), ...Object.keys(e.piecesEnVerification ?? {}), ...Object.keys(e.piecesRefusees ?? {})]);
    return [...pieces]
      .map((piece) => ({
        id: `${e.id}:${piece}`,
        etudiantId: e.id,
        piece,
        fichier: e.documentsFichiers?.[piece],
        enVerification: e.piecesEnVerification?.[piece]?.dataUrl,
        deposeLe: e.piecesEnVerification?.[piece]?.deposeLe,
        motifRefus: e.piecesRefusees?.[piece]?.motif,
        refuseLe: e.piecesRefusees?.[piece]?.refuseLe,
      }))
      .filter((p) => p.fichier || p.enVerification || p.motifRefus);
  });
}

/** Pièces de la base (avec Supabase) : un compte qui ne les lit pas n'en garde aucune. */
export function remplacerPiecesEtudiants(pieces: PieceEtudiantRecord[]) {
  const parEtudiant = new Map<string, PieceEtudiantRecord[]>();
  for (const p of pieces) parEtudiant.set(p.etudiantId, [...(parEtudiant.get(p.etudiantId) ?? []), p]);
  for (const e of store.etudiants) {
    const siennes = parEtudiant.get(e.id) ?? [];
    e.documentsFichiers = Object.fromEntries(siennes.flatMap((p) => (p.fichier ? [[p.piece, p.fichier]] : [])));
    e.piecesEnVerification = Object.fromEntries(siennes.flatMap((p) => (p.enVerification ? [[p.piece, { dataUrl: p.enVerification, deposeLe: p.deposeLe ?? "" }]] : [])));
    e.piecesRefusees = Object.fromEntries(siennes.flatMap((p) => (p.motifRefus ? [[p.piece, { motif: p.motifRefus, refuseLe: p.refuseLe ?? "" }]] : [])));
  }
  persist();
}

/** Inscriptions de la base (avec Supabase) : celle de l'année en cours de l'étudiant porte son
 * solde (tenu par la base) ; une année passée garde le dernier solde vu sur ce poste. */
export function remplacerInscriptions(records: InscriptionRecord[]) {
  const etudiants = new Map(store.etudiants.map((e) => [e.id, e]));
  store.inscriptions = records.map((i) => {
    const e = etudiants.get(i.etudiantId);
    return { ...i, soldeDu: e && e.annee === i.annee ? e.soldeDu : i.soldeDu ?? 0 };
  });
  persist();
}

// ——— Soldes tenus par la base (partie 7) ———
// Le solde dû et l'avoir d'un étudiant, et le montant réglé de chaque quittance, ne partent jamais
// en valeur : à chaque enregistrement, l'écart avec ce que la base connaît devient un mouvement
// (« −40 000 sur le solde d'Awa »), que la base additionne. Deux postes ne s'écrasent jamais.

/** Mouvement d'un solde ou du montant réglé d'une quittance (table mouvements_solde). */
export interface MouvementSoldeRecord {
  id: string;
  etudiantId: string;
  quittanceId?: string;
  deltaDu: number;
  deltaAvoir: number;
  deltaPaye: number;
  motif: string;
}

/** Solde d'un étudiant tel que la base le tient (table soldes_etudiants). */
export interface SoldeEtudiantLigne {
  id: string;
  soldeDu: number;
  soldeAvoir: number;
}

/** Mouvements pas encore partis (gardés en mémoire seulement : au rechargement, la base fait foi). */
let mouvementsSolde: MouvementSoldeRecord[] = [];
/** Soldes et montants réglés tels que la base les connaît ; nul tant que les soldes de la base
 * n'ont pas été lus (et toujours sans Supabase) : aucun mouvement n'est noté. */
let soldesConnus: Map<string, { du: number; avoir: number }> | null = null;
const payesConnus = new Map<string, number>();
let motifMouvement = "";
let numeroMouvement = 0;

/** Motif du prochain mouvement (ex. « Encaissement »), noté au prochain enregistrement. */
function motiver(motif: string) {
  if (!motifMouvement) motifMouvement = motif;
}

const arrondi = (n: number) => Math.round(n * 100) / 100;

function noterMouvementsSolde() {
  const connus = soldesConnus;
  if (!connus) return;
  const motif = motifMouvement || "Mise à jour du solde";
  motifMouvement = "";
  const nouveau = (m: Omit<MouvementSoldeRecord, "id" | "motif">) => {
    mouvementsSolde = [...mouvementsSolde, { id: `mv-${Date.now()}-${++numeroMouvement}-${Math.random().toString(36).slice(2, 7)}`, motif, ...m }];
  };
  for (const p of store.paiements) {
    const avant = payesConnus.get(p.id);
    // Une quittance enregistrée part avec un montant réglé nul : ce qui y est réglé suit en mouvement.
    // Une quittance annulée ne reçoit plus de règlement.
    const delta = arrondi(p.montant - (avant ?? 0));
    if (delta !== 0 && !(delta > 0 && p.statut === "annule")) {
      nouveau({ etudiantId: p.etudiantId, quittanceId: p.id, deltaDu: 0, deltaAvoir: 0, deltaPaye: delta });
    }
    payesConnus.set(p.id, p.montant);
  }
  for (const e of store.etudiants) {
    const avant = connus.get(e.id) ?? { du: 0, avoir: 0 };
    const deltaDu = arrondi(e.soldeDu - avant.du);
    const deltaAvoir = arrondi(e.soldeAvoir - avant.avoir);
    if (deltaDu !== 0 || deltaAvoir !== 0) nouveau({ etudiantId: e.id, deltaDu, deltaAvoir, deltaPaye: 0 });
    connus.set(e.id, { du: e.soldeDu, avoir: e.soldeAvoir });
  }
}

/** Les soldes actuels du store deviennent la référence (sans mouvement). */
function reprendreSoldesConnus() {
  if (!soldesConnus) return;
  for (const e of store.etudiants) soldesConnus.set(e.id, { du: e.soldeDu, avoir: e.soldeAvoir });
  for (const p of store.paiements) payesConnus.set(p.id, p.montant);
}

export function getMouvementsSolde(): MouvementSoldeRecord[] {
  return mouvementsSolde;
}

/** Mouvements restant à envoyer (le miroir retire ceux qui sont partis). */
export function remplacerMouvementsSolde(records: MouvementSoldeRecord[]) {
  mouvementsSolde = records;
}

export function getSoldesEtudiants(): SoldeEtudiantLigne[] {
  return store.etudiants.map((e) => ({ id: e.id, soldeDu: e.soldeDu, soldeAvoir: e.soldeAvoir }));
}

/** Soldes de la base (avec Supabase) : un étudiant sans ligne n'a encore rien de dû. Ils deviennent
 * la référence des prochains mouvements. */
export function remplacerSoldes(lignes: SoldeEtudiantLigne[]) {
  const parId = new Map(lignes.map((l) => [l.id, l]));
  const connus = new Map<string, { du: number; avoir: number }>();
  for (const e of store.etudiants) {
    const l = parId.get(e.id);
    e.soldeDu = Number(l?.soldeDu ?? 0);
    e.soldeAvoir = Number(l?.soldeAvoir ?? 0);
    connus.set(e.id, { du: e.soldeDu, avoir: e.soldeAvoir });
    const ins = store.inscriptions.find((i) => i.etudiantId === e.id && i.annee === e.annee);
    if (ins) ins.soldeDu = e.soldeDu;
  }
  soldesConnus = connus;
  persist();
}

/** Quittances de la base (avec Supabase) : leur montant réglé devient la référence des prochains
 * mouvements. */
export function remplacerQuittances(records: PaiementRecord[]) {
  store.paiements = records;
  payesConnus.clear();
  for (const p of records) payesConnus.set(p.id, p.montant);
  persist();
}

export function getEtudiants(): EtudiantRecord[] {
  return store.etudiants;
}

export function getEtudiantById(id: string): EtudiantRecord | undefined {
  return store.etudiants.find((e) => e.id === id);
}

export function getEtudiantByMatricule(matricule: string): EtudiantRecord | undefined {
  const q = matricule.trim().toUpperCase();
  return store.etudiants.find((e) => e.matricule.toUpperCase() === q);
}

/** Réassigne le tableau (jamais une mutation en place de store.etudiants) pour que useEtudiant()/
 * useStudentStore() se mettent à jour même sans qu'un autre hook du même composant ne change en
 * même temps — même précaution que pour les autres bugs de réactivité corrigés cette session. */
export function setEtudiantMotifBlocage(etudiantId: string, motifBlocageId: string | undefined, actorId: string): void {
  const etudiant = store.etudiants.find((e) => e.id === etudiantId);
  if (!etudiant) return;
  store.etudiants = store.etudiants.map((e) => (e.id === etudiantId ? { ...e, motifBlocageId } : e));
  logAudit(actorId, motifBlocageId ? "assign_motif_blocage" : "clear_motif_blocage", "etudiant", etudiantId, motifBlocageId ?? "");
  // Avec Supabase, c'est la base qui prévient l'étudiant.
  const notif = getNotificationEvenementielleParCode(motifBlocageId ? "NOTIFICATION_BLOCAGE_ETUDIANT" : "NOTIFICATION_DEBLOCAGE_ETUDIANT");
  if (!modeSupabase && notif?.actif && notif.envoyerEtudiant) {
    const studentUser = store.users.find((u) => u.linkedId === etudiantId && u.role === "student");
    if (studentUser) {
      pushNotification(studentUser.id, motifBlocageId ? "Un blocage a été appliqué à votre dossier. Contactez l'administration." : "Le blocage sur votre dossier a été levé.");
    }
  }
  persist();
}

/** Vrai tant qu'aucun compte administrateur actif n'existe : la page de connexion affiche alors
 * l'écran d'installation au lieu du formulaire de connexion. */
export function installationRequise(): boolean {
  return !store.users.some((u) => u.role === "admin" && u.actif !== false);
}

export interface InstallationPayload {
  prenom: string;
  nom: string;
  identifier: string;
  email: string;
  password: string;
  annee: { libelle: string; dateDebut: string; dateFin: string };
}

/** Première ouverture de l'application : crée l'administrateur principal (mot de passe choisi
 * par lui-même, jamais un mot de passe par défaut) et l'année académique en cours avec ses dates.
 * Refusé dès qu'un administrateur existe. */
export function installerEtablissement(payload: InstallationPayload): UserAccountRecord {
  if (!installationRequise()) throw new Error("L'application est déjà installée : connectez-vous.");
  const motifDates = validerDatesAnnee(payload.annee.libelle, payload.annee.dateDebut, payload.annee.dateFin);
  if (motifDates) throw new Error(motifDates);
  const identifiant = payload.identifier.trim().toUpperCase();
  const email = payload.email.trim().toLowerCase();
  if (!identifiant || !email || !payload.prenom.trim() || !payload.nom.trim()) throw new Error("Renseignez tous les champs.");
  if (payload.password.length < 8) throw new Error("Le mot de passe de l'administrateur principal doit contenir au moins 8 caractères.");
  if (store.users.some((u) => u.identifier.toUpperCase() === identifiant || u.email.toLowerCase() === email)) {
    throw new Error("Cet identifiant ou cet e-mail est déjà utilisé.");
  }
  const existante = store.annees.find((a) => a.libelle === payload.annee.libelle);
  if (existante) {
    store.annees = store.annees.map((a) => ({ ...a, actuelle: a.id === existante.id, ...(a.id === existante.id ? { dateDebut: payload.annee.dateDebut, dateFin: payload.annee.dateFin } : {}) }));
  } else {
    store.annees = [
      ...store.annees.map((a) => ({ ...a, actuelle: false })),
      { id: `aa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, libelle: payload.annee.libelle, actuelle: true, dateDebut: payload.annee.dateDebut, dateFin: payload.annee.dateFin },
    ];
  }
  const compte: UserAccountRecord = {
    id: store.users.some((u) => u.id === "u-admin-1") ? `u-admin-${Date.now()}` : "u-admin-1",
    role: "admin",
    email,
    password: hashPassword(payload.password),
    identifier: identifiant,
    displayName: `${payload.prenom.trim()} ${payload.nom.trim().toUpperCase()}`,
    fonction: FONCTION_ADMIN_PRINCIPAL,
    actif: true,
    doitChangerMotDePasse: false,
    passwordUpdatedAt: new Date().toISOString(),
  };
  store.users = [...store.users, compte];
  logAudit(compte.id, "installation", "user_account", compte.id, `Année ${payload.annee.libelle}`);
  persist();
  return compte;
}

/** Mode Supabase : le compte connecté (lu sur le serveur) est recopié parmi les comptes locaux,
 * pour les écrans pas encore branchés sur la base, qui le retrouvent par son id. Il n'a pas de mot
 * de passe local utilisable : on ne se connecte qu'au serveur. */
export function refleterCompteServeur(compte: {
  id: string;
  role: UserRole;
  email: string;
  identifier: string;
  displayName: string;
  linkedId?: string;
  roleId?: string;
  actif: boolean;
  doitChangerMotDePasse: boolean;
}): void {
  const existant = store.users.find((u) => u.id === compte.id);
  const reflet: UserAccountRecord = {
    ...(existant ?? { password: COMPTE_SANS_MOT_DE_PASSE_HASH }),
    ...compte,
    linkedId: compte.linkedId,
    roleId: compte.roleId,
  };
  store.users = existant ? store.users.map((u) => (u.id === compte.id ? reflet : u)) : [...store.users, reflet];
  persist();
}

export function getUserAccounts(): UserAccountRecord[] {
  return store.users;
}

/** Compte tel que l'annuaire de la base le décrit (avec Supabase) : tous les comptes, en détail,
 * pour l'administration ; pour un professeur ou un étudiant, ceux qu'il peut nommer dans sa
 * messagerie, sans leurs coordonnées. */
export interface CompteAnnuaire {
  id: string;
  typeCompte: "administration" | "enseignant" | "etudiant";
  identifiant: string;
  nomAffiche: string;
  fonction?: string;
  lienId?: string;
  roleId?: string;
  actif: boolean;
  email?: string;
  telephone?: string;
  doitChangerMotDePasse?: boolean;
  motDePasseChangeLe?: string;
}

const ROLE_DU_TYPE: Record<CompteAnnuaire["typeCompte"], UserRole> = { administration: "admin", enseignant: "teacher", etudiant: "student" };
const TYPE_DU_ROLE: Record<UserRole, CompteAnnuaire["typeCompte"]> = { admin: "administration", teacher: "enseignant", student: "etudiant" };

export function getAnnuaire(): CompteAnnuaire[] {
  return store.users.map((u) => ({
    id: u.id, typeCompte: TYPE_DU_ROLE[u.role], identifiant: u.identifier, nomAffiche: u.displayName, fonction: u.fonction, lienId: u.linkedId,
    roleId: u.roleId, actif: u.actif, email: u.email, telephone: u.telephone, doitChangerMotDePasse: u.doitChangerMotDePasse, motDePasseChangeLe: u.passwordUpdatedAt,
  }));
}

/** Les comptes de ce poste deviennent ceux de l'annuaire de la base : les comptes d'avant Supabase
 * qu'il ne contient pas disparaissent, rien n'en est gardé sinon le mot de passe local inutilisable. */
export function remplacerAnnuaire(records: CompteAnnuaire[]) {
  const existants = new Map(store.users.map((u) => [u.id, u]));
  store.users = records.map((r): UserAccountRecord => ({
    password: existants.get(r.id)?.password ?? COMPTE_SANS_MOT_DE_PASSE_HASH,
    id: r.id,
    role: ROLE_DU_TYPE[r.typeCompte],
    email: r.email ?? "",
    identifier: r.identifiant ?? "",
    displayName: r.nomAffiche,
    linkedId: r.lienId || undefined,
    fonction: r.fonction || undefined,
    telephone: r.telephone || undefined,
    actif: r.actif,
    roleId: r.roleId || undefined,
    passwordUpdatedAt: r.motDePasseChangeLe || undefined,
    doitChangerMotDePasse: r.doitChangerMotDePasse ?? false,
    photoDataUrl: existants.get(r.id)?.photoDataUrl,
  }));
  persist();
}

export function authenticateUser(identifierOrEmail: string, password: string): UserAccountRecord | null {
  const freshUsers = seedUsers(store.etudiants);
  const beforeCount = store.users.length;
  store.users = mergeUsersWithSeed(store.users, freshUsers);
  if (store.users.length !== beforeCount) {
    writeStoreToLocalStorage(store);
  }

  const q = identifierOrEmail.trim().toLowerCase();
  const qMatricule = identifierOrEmail.trim().toUpperCase();
  const user = store.users.find(
    (u) =>
      u.email.toLowerCase() === q ||
      u.identifier.toLowerCase() === q ||
      u.identifier.toUpperCase() === qMatricule,
  );
  if (!user || !verifyPassword(password, user.password)) return null;
  // Ancien mot de passe de démonstration : un compte resté dessus ne s'ouvre plus, son titulaire
  // obtient un code auprès de l'administration. Exception : un administrateur d'avant l'installation
  // (navigateur qui garde les anciennes données) — personne d'autre ne pourrait lui remettre un code,
  // il entre donc une dernière fois uniquement pour choisir aussitôt son propre mot de passe.
  if (password === "demo123") {
    if (user.role !== "admin" || user.actif === false) return null;
    user.doitChangerMotDePasse = true;
    writeStoreToLocalStorage(store);
  }
  if (!isPasswordHashed(user.password)) {
    // Migration transparente : un compte encore en clair (créé avant l'introduction du hachage)
    // est rehaché dès qu'il s'authentifie avec succès, sans jamais invalider le compte existant.
    user.password = hashPassword(password);
    writeStoreToLocalStorage(store);
  }
  return user;
}

/** Retrouve un compte par identifiant/email sans vérifier de mot de passe — utilisé par l'étape 1
 * du flux "mot de passe oublié" (on a besoin de savoir à qui envoyer le PIN avant d'en vérifier un). */
export function findUserAccountByIdentifier(identifierOrEmail: string): UserAccountRecord | undefined {
  const q = identifierOrEmail.trim().toLowerCase();
  const qMatricule = identifierOrEmail.trim().toUpperCase();
  return store.users.find(
    (u) =>
      u.email.toLowerCase() === q ||
      u.identifier.toLowerCase() === q ||
      u.identifier.toUpperCase() === qMatricule,
  );
}

/** Applique réellement un nouveau mot de passe — utilisé par le flux de réinitialisation par code
 * PIN (pinActivationStore) sur la page de connexion, pas seulement une simulation côté admin. */
export function updateUserPassword(userId: string, newPassword: string): void {
  const user = store.users.find((u) => u.id === userId);
  if (!user) return;
  user.password = hashPassword(newPassword);
  // Mot de passe choisi par le titulaire lui-même (flux PIN) : plus rien de provisoire.
  user.doitChangerMotDePasse = false;
  user.passwordUpdatedAt = new Date().toISOString();
  logAudit(userId, "reset_password_pin", "user_account", userId);
  persist();
}

/** Changement obligatoire après connexion avec un mot de passe provisoire : la session vient de
 * prouver l'identité ; le nouveau mot de passe ne peut pas être le mot de passe initial. */
export function definirMotDePasseDefinitif(userId: string, newPassword: string): { ok: boolean; reason?: string } {
  const user = store.users.find((u) => u.id === userId);
  if (!user) return { ok: false, reason: "Compte introuvable." };
  if (newPassword === "demo123") return { ok: false, reason: "Ce mot de passe est trop connu : choisissez-en un autre." };
  if (verifyPassword(newPassword, user.password)) return { ok: false, reason: "Le nouveau mot de passe doit être différent de l'actuel." };
  user.password = hashPassword(newPassword);
  user.doitChangerMotDePasse = false;
  user.passwordUpdatedAt = new Date().toISOString();
  logAudit(userId, "update_password", "user_account", userId);
  persist();
  return { ok: true };
}

/** Changement de mot de passe par le titulaire du compte lui-même — exige l'ancien mot de passe
 * (contrairement à updateUserPassword, utilisé par le flux PIN où l'identité est déjà vérifiée
 * autrement). Retourne false sans rien modifier si l'ancien mot de passe est incorrect. */
export function changeOwnPassword(userId: string, currentPassword: string, newPassword: string): boolean {
  const user = store.users.find((u) => u.id === userId);
  if (!user || !verifyPassword(currentPassword, user.password)) return false;
  if (!isPasswordValid(newPassword)) throw new Error(`Le nouveau mot de passe doit contenir ${PASSWORD_HINT.toLowerCase()} (hors espaces).`);
  if (newPassword === currentPassword) throw new Error("Le nouveau mot de passe doit être différent de l'actuel.");
  user.password = hashPassword(newPassword);
  user.passwordUpdatedAt = new Date().toISOString();
  user.doitChangerMotDePasse = false;
  logAudit(userId, "update_password", "user_account", userId);
  persist();
  return true;
}

export function getUserAccountById(id: string): UserAccountRecord | undefined {
  return store.users.find((u) => u.id === id);
}

/** Administrateur à accès complet : compte du portail admin sans rôle limité (Sécurité → Les
 * rôles) — c'est le cas des administrateurs principaux de l'établissement. */
export function aAccesComplet(userId: string | undefined): boolean {
  const u = userId ? store.users.find((x) => x.id === userId) : undefined;
  return !!u && u.role === "admin" && !u.roleId && u.actif !== false;
}

function estCompteAccesComplet(u: UserAccountRecord): boolean {
  return u.role === "admin" && !u.roleId;
}

/** Actions qui touchent aux droits ou à l'ensemble des données : un compte limité par un rôle ne
 * les fait jamais, même si son rôle lui ouvre la page (sinon il pourrait s'élever lui-même). */
export function exigerAccesComplet(actorUserId: string | undefined, action: string): void {
  if (!aAccesComplet(actorUserId)) throw new Error(`${action} : action réservée aux administrateurs à accès complet.`);
}

/** Un compte limité par un rôle ne modifie, ne bloque ni ne réinitialise jamais un compte à accès
 * complet — il pourrait sinon s'en emparer (code PIN) ou écarter les administrateurs principaux. */
export function peutGererCompte(actorUserId: string | undefined, cible: UserAccountRecord): boolean {
  return aAccesComplet(actorUserId) || !estCompteAccesComplet(cible);
}

/** Il reste toujours au moins un administrateur à accès complet actif : sans lui, plus personne ne
 * pourrait gérer les rôles ni débloquer un compte. */
function seraitDernierAccesComplet(cible: UserAccountRecord): boolean {
  return estCompteAccesComplet(cible) && cible.actif !== false
    && !store.users.some((u) => u.id !== cible.id && estCompteAccesComplet(u) && u.actif !== false);
}

/** Confirmation d'une action sensible par le mot de passe du compte connecté. */
export function verifierMotDePasseCompte(userId: string, motDePasse: string): boolean {
  const user = store.users.find((u) => u.id === userId);
  return !!user && verifyPassword(motDePasse, user.password);
}

export interface CreerCompteStaffPayload {
  role: "admin" | "teacher";
  prenom: string;
  nom: string;
  identifier: string;
  email: string;
  password: string;
  telephone?: string;
  fonction?: string;
  photoDataUrl?: string;
  roleId?: string;
  /** Fiche enseignant (teacherStore.ts) à relier — obligatoire pour role "teacher" : sans ce lien,
   * currentUser.linkedId ne résout jamais vers un TeacherRecord et tout le portail enseignant
   * ("Mes modules", "Mon EDT", "Mon contrat"...) resterait vide pour ce compte. Sans objet pour
   * role "admin", qui n'a pas de fiche séparée à relier. */
  linkedId?: string;
}

/** Crée un vrai compte de connexion admin/professeur (jamais un étudiant — géré par le parcours
 * d'inscription). Rejette un identifiant ou un email déjà pris, comme le ferait un vrai système
 * d'authentification, ainsi qu'une fiche enseignant déjà reliée à un autre compte. */
export function creerCompteStaff(payload: CreerCompteStaffPayload, creePar: string): UserAccountRecord {
  const idLower = payload.identifier.trim().toLowerCase();
  const emailLower = payload.email.trim().toLowerCase();
  if (store.users.some((u) => u.identifier.toLowerCase() === idLower)) {
    throw new Error("Cet identifiant est déjà utilisé par un autre compte.");
  }
  if (store.users.some((u) => u.email.toLowerCase() === emailLower)) {
    throw new Error("Cet email est déjà utilisé par un autre compte.");
  }
  if (payload.role === "teacher" && payload.linkedId && store.users.some((u) => u.role === "teacher" && u.linkedId === payload.linkedId)) {
    throw new Error("Cette fiche enseignant est déjà reliée à un autre compte.");
  }
  if (payload.role === "admin" && !payload.roleId && !aAccesComplet(creePar)) {
    throw new Error("Seul un administrateur à accès complet peut créer un compte sans rôle (accès complet). Choisissez un rôle.");
  }
  const account: UserAccountRecord = {
    id: `u-staff-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role: payload.role,
    email: payload.email.trim(),
    password: hashPassword(payload.password),
    doitChangerMotDePasse: true,
    identifier: payload.identifier.trim(),
    displayName: `${payload.prenom.trim()} ${payload.nom.trim()}`,
    telephone: payload.telephone?.trim() || undefined,
    fonction: payload.fonction?.trim() || undefined,
    photoDataUrl: payload.photoDataUrl,
    actif: true,
    roleId: payload.roleId,
    linkedId: payload.role === "teacher" ? payload.linkedId : undefined,
  };
  store.users = [...store.users, account];
  logAudit(creePar, "create_user_account", "user_account", account.id, account.displayName);
  persist();
  return account;
}

/** Blocage/déblocage individuel de connexion — distinct du kill-switch par portail. */
export function setUserAccountActif(userId: string, actif: boolean, actorUserId: string): void {
  const user = store.users.find((u) => u.id === userId);
  if (!user) return;
  if (!peutGererCompte(actorUserId, user)) throw new Error("Ce compte a un accès complet : seul un administrateur à accès complet peut le bloquer.");
  if (!actif && seraitDernierAccesComplet(user)) throw new Error("C'est le dernier administrateur à accès complet : il ne peut pas être désactivé.");
  user.actif = actif;
  logAudit(actorUserId, actif ? "activate_user_account" : "deactivate_user_account", "user_account", userId);
  persist();
}

export interface UpdateUserAccountInfoPayload {
  displayName: string;
  email: string;
  telephone?: string;
  fonction?: string;
  photoDataUrl?: string;
  roleId?: string;
}

/** Édition volontairement limitée : jamais l'identifiant (déjà communiqué, sert au login) ni le
 * rôle de portail admin/teacher (changement de portail hors périmètre d'un simple formulaire
 * d'édition) — mais le rôle granulaire (roleId, Sécurité → Les rôles) reste modifiable ici. */
export function updateUserAccountInfo(userId: string, payload: UpdateUserAccountInfoPayload, actorUserId: string): void {
  const user = store.users.find((u) => u.id === userId);
  if (!user) return;
  const nouveauRoleId = payload.roleId || undefined;
  if (!peutGererCompte(actorUserId, user)) throw new Error("Ce compte a un accès complet : seul un administrateur à accès complet peut le modifier.");
  if (nouveauRoleId !== user.roleId && !aAccesComplet(actorUserId)) {
    if (userId === actorUserId) throw new Error("Vous ne pouvez pas changer votre propre rôle.");
    if (user.role === "admin" && !nouveauRoleId) throw new Error("Seul un administrateur à accès complet peut donner l'accès complet.");
  }
  if (nouveauRoleId && seraitDernierAccesComplet(user)) throw new Error("C'est le dernier administrateur à accès complet : il doit le rester.");
  user.displayName = payload.displayName.trim();
  user.email = payload.email.trim();
  user.telephone = payload.telephone?.trim() || undefined;
  user.fonction = payload.fonction?.trim() || undefined;
  if (payload.photoDataUrl !== undefined) user.photoDataUrl = payload.photoDataUrl || undefined;
  user.roleId = nouveauRoleId;
  logAudit(actorUserId, "update_user_account", "user_account", userId);
  persist();
}

export function pushNotification(userId: string, message: string) {
  // Avec Supabase, la notification part par la base : elle arrive sur le poste de son destinataire.
  if (modeSupabase) {
    notifierParLaBase(userId, message);
    return;
  }
  pushNotificationLocale(userId, message);
}

/** Notification gardée sur ce poste seulement : messages, demandes et mails, dont le contenu ne
 * passe par la base qu'avec la partie Communication. */
export function pushNotificationLocale(userId: string, message: string) {
  store.notifications.unshift({
    id: `nt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    userId,
    message,
    createdAt: new Date().toISOString(),
    read: false,
  });
}

/** Notification regroupée : tant qu'une notification de la même famille n'est ni lue ni archivée,
 * on la met à jour (compteur, message, date) au lieu d'en empiler une nouvelle — la publication
 * des 12 notes d'un semestre donne une seule ligne, pas 12. Une fois lue, la suivante repart à 1. */
export function pushNotificationGroupee(userId: string, groupe: string, messageUnitaire: string, messageGroupe: (nombre: number) => string) {
  if (modeSupabase) {
    // La base regroupe elle-même : « {n} » y devient le nombre d'événements.
    const repere = 987654321;
    notifierParLaBase(userId, messageUnitaire, groupe, messageGroupe(repere).replace(String(repere), "{n}"));
    return;
  }
  const idx = store.notifications.findIndex((n) => n.userId === userId && n.groupe === groupe && !n.read && !n.archived);
  if (idx < 0) {
    store.notifications.unshift({
      id: `nt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId,
      message: messageUnitaire,
      createdAt: new Date().toISOString(),
      read: false,
      groupe,
      nombre: 1,
    });
    return;
  }
  const existante = store.notifications[idx];
  const nombre = (existante.nombre ?? 1) + 1;
  store.notifications.splice(idx, 1);
  store.notifications.unshift({ ...existante, message: messageGroupe(nombre), nombre, createdAt: new Date().toISOString() });
}

/** Pour un appelant externe au module (AuthContext.tsx, mailEnvoyeStore.ts, TeacherAbsencePage.tsx...)
 * qui n'a pas de persist() de suivi déjà prévu dans un flux existant — pushNotification() seul ne
 * suffit pas car il ne persiste pas lui-même (les appels internes s'appuient sur le persist() de la
 * fonction exportée englobante). */
export function pushNotificationEtPersister(userId: string, message: string, localeSeulement = false) {
  if (localeSeulement) pushNotificationLocale(userId, message);
  else pushNotification(userId, message);
  persist();
}

/** Envoie la notification par la base (fonction notifier), après les envois en cours pour qu'elle
 * arrive après ce qu'elle annonce ; la cloche de ce poste est relue si elle lui est destinée. */
function notifierParLaBase(userId: string, message: string, groupe?: string, messageGroupe?: string) {
  const client = supabase;
  if (!client) return;
  void apresEnvois(async () => {
    const { error } = await client.rpc("notifier", { p_destinataire: userId, p_message: message, p_groupe: groupe ?? null, p_message_groupe: messageGroupe ?? null });
    if (error) {
      console.warn("[EduManage] Notification non envoyée :", error.message);
      return;
    }
    const { data } = await client.auth.getSession();
    if (data.session?.user.id === userId) void rechargerTables(["notifications"]);
  });
}

/** Persiste et notifie elle-même (pas seulement une mutation en mémoire) : logAudit() est aussi
 * appelée depuis d'autres modules (roleStore.ts...) dont le persist() propre n'écrit jamais dans le
 * store studentStore — sans ceci, une entrée créée par une action "rôle" pouvait être perdue au
 * rechargement et jamais notifiée aux abonnés de useAuditLogs(). */
export function logAudit(actorUserId: string, action: string, targetType: string, targetId: string, meta?: string) {
  const entry: AuditLogRecord = {
    id: `au-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    actorUserId,
    action,
    targetType,
    targetId,
    createdAt: new Date().toISOString(),
    meta,
  };
  store.auditLogs = [entry, ...store.auditLogs];
  persist();
}

export function getInscriptionsByEtudiant(etudiantId: string): InscriptionRecord[] {
  if (!inscriptionsCache.has(etudiantId)) {
    const sorted = store.inscriptions
      .filter((i) => i.etudiantId === etudiantId)
      .sort((a, b) => b.annee.localeCompare(a.annee));
    inscriptionsCache.set(etudiantId, sorted);
  }
  return inscriptionsCache.get(etudiantId)!;
}

export function getInscriptions(): InscriptionRecord[] {
  return store.inscriptions;
}

/** Remplace les années académiques (contenu de la base, avec Supabase). */
export function remplacerAnneesAcademiques(annees: AnneeAcademiqueRecord[]) {
  store.annees = annees.slice();
  syncAnneesToMockData();
  persist();
}

export function getAnneesAcademiques() {
  return store.annees;
}

/** Année portée par le matricule : la première année civile de l'année académique d'inscription
 * (2026 pour 2026-2027), pas l'année du calendrier au jour de la saisie — un étudiant inscrit en
 * janvier 2027 pour 2026-2027 appartient à la promotion 2026. À défaut, l'année académique en cours. */
function anneeDuMatricule(anneeAcademique?: string): number {
  for (const libelle of [anneeAcademique, getAnneeActuelle()]) {
    if (libelle && /^\d{4}-\d{4}$/.test(libelle)) return Number(libelle.slice(0, 4));
  }
  return new Date().getFullYear();
}

export function allocateMatricule(filiereCode: string, anneeAcademique?: string): string {
  const year = anneeDuMatricule(anneeAcademique);
  const key = `${year}-${filiereCode}`;
  const next = (store.matriculeCounters[key] ?? 0) + 1;
  store.matriculeCounters[key] = next;
  persist();
  return `${year}-${filiereCode}-${String(next).padStart(4, "0")}`;
}

export function peekNextMatricule(filiereCode: string, anneeAcademique?: string): string {
  const year = anneeDuMatricule(anneeAcademique);
  const key = `${year}-${filiereCode}`;
  const next = (store.matriculeCounters[key] ?? 0) + 1;
  return `${year}-${filiereCode}-${String(next).padStart(4, "0")}`;
}

function nextAnneeLabel(annee: string): string {
  const [d, f] = annee.split("-").map(Number);
  return `${d + 1}-${f + 1}`;
}

/** Table de succession de niveau unique — utilisée par promoteAcademicYear() (passage en masse)
 * et par BasculeAnneePage.tsx (bascule manuelle par cohorte), pour éviter que ces deux flux
 * proposent des suites différentes (ex: L3 restait terminal ici mais menait à M1 côté bascule
 * manuelle, une même filière ne pouvant logiquement passer de L3 à M1 sans nouvelle admission). */
export function nextNiveau(niveau: string): string {
  const map: Record<string, string> = {
    L1: "L2",
    L2: "L3",
    L3: "L3",
    BTS1: "BTS2",
    BTS2: "BTS2",
    M1: "M2",
    M2: "M2",
  };
  return map[niveau] ?? niveau;
}

/** Dernier niveau d'un cycle : un étudiant admis n'y monte plus, il est diplômé. */
const DERNIERS_NIVEAUX = new Set(["L3", "BTS2", "M2"]);

export function estDernierNiveau(niveau: string): boolean {
  return DERNIERS_NIVEAUX.has(niveau);
}

function findClasse(filiereId: string, niveau: string, annee: string, optionId?: string) {
  return findClassePedagogique(filiereId, niveau, annee, optionId);
}

/** Nom de classe standard de l'établissement : SIGLE + numéro de niveau + année scolaire
 * compactée (ex: filière LPIG, niveau L2, année 2025-2026 → "LPIG2-25/26"). Une seule classe
 * existe par niveau et par année (pas de sections A/B), ou une par option quand le niveau en a
 * (L3 Sciences de Gestion → "LSG3-MO-25/26", "LSG3-RH-25/26") : le nom reste déterministe. */
export function nomClasseStandard(filiereCode: string, niveauAlias: string, annee: string, optionCode?: string): string {
  const numeroNiveau = niveauAlias.match(/\d+$/)?.[0] ?? niveauAlias;
  const [debut, fin] = annee.split("-");
  const anneeCourte = debut && fin ? `${debut.slice(-2)}/${fin.slice(-2)}` : annee;
  return optionCode ? `${filiereCode}${numeroNiveau}-${optionCode}-${anneeCourte}` : `${filiereCode}${numeroNiveau}-${anneeCourte}`;
}

export interface NewEtudiantPayload {
  prenom: string;
  nom: string;
  sexe: "M" | "F" | "";
  dateNaissance: string;
  email: string;
  telephone?: string;
  filiereId: string;
  /** Vide = affectation après paiement */
  classeId: string;
  niveau: string;
  statut: string;
  annee: string;
  soldeDu: number;
  inscriptionUniquePayee: boolean;
  modeleFraisId?: string;
  lieuNaissance?: string;
  pays?: string;
  nationalite?: string;
  cni?: string;
  adresse?: string;
  nomTuteur?: string;
  telTuteur?: string;
  photoDataUrl?: string;
  typeAdmission?: "nouveau" | "transfert";
  /** Scolarité antérieure telle que saisie (vérifiée par scolariteAnterieure). */
  serieBac?: string;
  anneeBac?: number | string;
  dernierEtablissement?: string;
  universiteOrigine?: string;
  filiereOrigine?: string;
  niveauAtteint?: string;
  creditsValides?: number | string;
  documentsFournis?: string[];
  /** Mot de passe provisoire affiché à l'admin à l'inscription, à remettre à l'étudiant. Absent
   * (import Excel, conversion de devis) = compte inaccessible jusqu'à la remise d'un code PIN. */
  motDePasse?: string;
}

export function registerNewEtudiant(payload: NewEtudiantPayload, matricule: string): EtudiantRecord {
  assertAnneeModifiable(payload.annee);
  const filiere = FILIERES.find((f) => f.id === payload.filiereId);
  const classe = payload.classeId ? getClasseById(payload.classeId) : undefined;
  // Matricule attribué par l'application (« 2026-LPIG-0001 ») : son année ; matricule repris d'une
  // liste (code de l'université) : l'année académique de l'inscription.
  const anneePremiere = /^\d{4}-/.test(matricule) ? parseMatriculeYear(matricule) : anneeDuMatricule(payload.annee);
  if (payload.soldeDu) motiver("Inscription");

  const etudiant: EtudiantRecord = {
    id: `et-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    prenom: payload.prenom,
    nom: payload.nom,
    matricule,
    sexe: payload.sexe,
    dateNaissance: payload.dateNaissance,
    email: payload.email,
    telephone: payload.telephone ?? "",
    filiere: filiere?.code ?? "",
    filiereId: payload.filiereId,
    classe: classe?.nom ?? "En attente d'affectation",
    classeId: payload.classeId || "",
    niveau: payload.niveau,
    statut: payload.classeId ? payload.statut : "preinscrit",
    soldeDu: payload.soldeDu,
    soldeAvoir: 0,
    annee: payload.annee,
    anneePremiereInscription: anneePremiere,
    inscriptionUniquePayee: payload.inscriptionUniquePayee,
    modeleFraisId: payload.modeleFraisId,
    lieuNaissance: payload.lieuNaissance,
    pays: payload.pays,
    nationalite: payload.nationalite,
    cni: payload.cni,
    adresse: payload.adresse,
    nomTuteur: payload.nomTuteur,
    telTuteur: payload.telTuteur,
    photoDataUrl: payload.photoDataUrl,
    typeAdmission: payload.typeAdmission,
    ...scolariteAnterieure(payload),
    documentsFournis: payload.documentsFournis,
  };

  store.etudiants.push(etudiant);
  store.users = [
    ...store.users,
    {
      id: `u-student-${etudiant.id}`,
      role: "student",
      email: etudiant.email,
      // Mot de passe remis par l'administration = provisoire (à changer à la 1re connexion) ; sans
      // mot de passe remis, le compte attend un code PIN de l'administration.
      password: payload.motDePasse ? hashPassword(payload.motDePasse) : COMPTE_SANS_MOT_DE_PASSE_HASH,
      doitChangerMotDePasse: true,
      identifier: etudiant.matricule,
      displayName: `${etudiant.prenom} ${etudiant.nom}`,
      linkedId: etudiant.id,
      actif: true,
    },
  ];
  if (payload.classeId) incrementClasseEffectif(payload.classeId, 1);
  store.inscriptions.push({
    id: `ins-${etudiant.id}-${payload.annee}`,
    etudiantId: etudiant.id,
    annee: payload.annee,
    filiere: etudiant.filiere,
    filiereId: payload.filiereId,
    niveau: payload.niveau,
    classe: etudiant.classe,
    classeId: payload.classeId || "",
    statut: etudiant.statut,
    type: "premiere",
    dateInscription: new Date().toISOString().slice(0, 10),
    soldeDu: payload.soldeDu,
  });

  persist();
  return etudiant;
}

export interface EtudiantInfosPayload {
  adresse?: string;
  telephone?: string;
  nomTuteur?: string;
  telTuteur?: string;
  lieuNaissance?: string;
  pays?: string;
  nationalite?: string;
  cni?: string;
  photoDataUrl?: string;
}

/** Édition des champs d'état civil / contact / photo depuis la fiche étudiant — distinct de
 * l'inscription (registerNewEtudiant), qui ne s'exécute qu'une fois à la création du dossier. */
export function updateEtudiantInfos(etudiantId: string, payload: EtudiantInfosPayload, actorId: string): void {
  const etudiant = store.etudiants.find((e) => e.id === etudiantId);
  if (!etudiant) return;
  if (!telephoneValide(payload.telephone ?? "") || !telephoneValide(payload.telTuteur ?? "")) {
    throw new Error("Numéro de téléphone invalide — saisissez 8 à 15 chiffres.");
  }
  store.etudiants = store.etudiants.map((e) => (e.id === etudiantId ? { ...e, ...payload } : e));
  logAudit(actorId, "update_etudiant_infos", "etudiant", etudiantId);
  persist();
}

/** Fiche complète modifiable par l'administration (Liste étudiants → crayon, Dossier → Modifier). */
export interface FicheEtudiantPayload {
  prenom: string;
  nom: string;
  sexe: "M" | "F" | "";
  dateNaissance: string;
  lieuNaissance: string;
  pays: string;
  nationalite: string;
  cni: string;
  email: string;
  telephone: string;
  adresse: string;
  nomTuteur: string;
  telTuteur: string;
  /** Classe de l'année de l'étudiant ; vide seulement s'il attend encore son affectation. */
  classeId: string;
}

const DATE_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Date « AAAA-MM-JJ » qui existe au calendrier (pas de 31 avril). */
export function dateIsoValide(valeur: string): boolean {
  const m = DATE_ISO_RE.exec(valeur);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** Modification d'une fiche par l'administration : identité, naissance, contacts, tuteur et classe
 * de l'année en cours. Le matricule ne change jamais (identifiant de connexion de l'étudiant). Le
 * changement de classe est refusé une fois des notes ou des présences enregistrées dans la classe :
 * elles y resteraient rattachées. Rend les champs modifiés, pour le journal et le compte. */
export function modifierFicheEtudiant(etudiantId: string, payload: FicheEtudiantPayload, acteurId: string): (keyof FicheEtudiantPayload)[] {
  const etudiant = store.etudiants.find((e) => e.id === etudiantId);
  if (!etudiant) throw new Error("Fiche étudiant introuvable.");
  const propre = (v: string) => v.trim().replace(/\s+/g, " ");
  const fiche: FicheEtudiantPayload = {
    ...payload,
    prenom: propre(payload.prenom),
    nom: propre(payload.nom),
    dateNaissance: payload.dateNaissance.trim(),
    lieuNaissance: propre(payload.lieuNaissance),
    pays: propre(payload.pays),
    nationalite: propre(payload.nationalite),
    cni: propre(payload.cni),
    email: payload.email.trim(),
    telephone: propre(payload.telephone),
    adresse: propre(payload.adresse),
    nomTuteur: propre(payload.nomTuteur),
    telTuteur: propre(payload.telTuteur),
  };
  if (!fiche.prenom || !fiche.nom) throw new Error("Le prénom et le nom sont obligatoires.");
  if (fiche.sexe !== "" && fiche.sexe !== "M" && fiche.sexe !== "F") throw new Error("Sexe : M ou F.");
  if (fiche.dateNaissance && !dateIsoValide(fiche.dateNaissance)) throw new Error("Date de naissance invalide.");
  if (!emailValide(fiche.email)) throw new Error("Adresse e-mail invalide.");
  if (!telephoneValide(fiche.telephone) || !telephoneValide(fiche.telTuteur)) {
    throw new Error("Numéro de téléphone invalide — saisissez 8 à 15 chiffres.");
  }

  const actuel: FicheEtudiantPayload = {
    prenom: etudiant.prenom, nom: etudiant.nom, sexe: etudiant.sexe ?? "", dateNaissance: etudiant.dateNaissance ?? "",
    lieuNaissance: etudiant.lieuNaissance ?? "", pays: etudiant.pays ?? "", nationalite: etudiant.nationalite ?? "", cni: etudiant.cni ?? "",
    email: etudiant.email ?? "", telephone: etudiant.telephone ?? "", adresse: etudiant.adresse ?? "",
    nomTuteur: etudiant.nomTuteur ?? "", telTuteur: etudiant.telTuteur ?? "", classeId: etudiant.classeId ?? "",
  };
  const modifies = (Object.keys(fiche) as (keyof FicheEtudiantPayload)[]).filter((k) => fiche[k] !== actuel[k]);
  if (modifies.length === 0) return [];

  let classe: ReturnType<typeof getClasseById>;
  if (modifies.includes("classeId")) {
    assertAnneeModifiable(etudiant.annee);
    classe = getClasseById(fiche.classeId);
    if (!classe) throw new Error("Choisissez la classe de l'étudiant.");
    if (classe.annee !== etudiant.annee) throw new Error(`Choisissez une classe de l'année ${etudiant.annee}.`);
    if (etudiant.classeId) {
      const dansLaClasse = store.notes.some((n) => n.etudiantId === etudiantId && n.classeId === etudiant.classeId)
        || store.cahiers.some((c) => c.classeId === etudiant.classeId && c.presences?.some((p) => p.etudiantId === etudiantId));
      if (dansLaClasse) {
        throw new Error(`${etudiant.prenom} ${etudiant.nom} a déjà des notes ou des présences en ${etudiant.classe} : la classe ne peut plus être changée ici.`);
      }
    }
  }

  const { classeId: _classe, ...identite } = fiche;
  store.etudiants = store.etudiants.map((e) => (e.id === etudiantId ? { ...e, ...identite } : e));
  if (classe) {
    const filiere = FILIERES.find((f) => f.id === classe!.filiereId);
    store.etudiants = store.etudiants.map((e) => (e.id === etudiantId ? { ...e, filiereId: classe!.filiereId, filiere: filiere?.code ?? classe!.filiere } : e));
    const ins = store.inscriptions.find((i) => i.etudiantId === etudiantId && i.annee === etudiant.annee);
    if (ins) {
      ins.filiereId = classe.filiereId;
      ins.filiere = filiere?.code ?? classe.filiere;
    }
    assignEtudiantToClasse(etudiantId, classe.id);
  }
  store.users = store.users.map((u) => (u.role === "student" && u.linkedId === etudiantId
    ? { ...u, displayName: `${fiche.prenom} ${fiche.nom}`, email: fiche.email || u.email, telephone: fiche.telephone || u.telephone }
    : u));
  logAudit(acteurId, "modifier_fiche_etudiant", "etudiant", etudiantId, `${fiche.prenom} ${fiche.nom} (${etudiant.matricule}) — ${modifies.join(", ")}`);
  persist();
  return modifies;
}

/** Complément du dossier par l'administration (Compléter le dossier) : photo, type d'admission et
 * scolarité antérieure, pièces remises au guichet (avec leur scan, facultatif). */
export interface ComplementDossierPayload extends SaisieScolariteAnterieure {
  /** Photo (data URL, ou chemin déjà enregistré) ; vide = pas de photo. */
  photoDataUrl: string;
  typeAdmission: "nouveau" | "transfert" | "";
  /** Pièces fournies (identifiants de DOCUMENTS_INSCRIPTION). */
  documentsFournis: string[];
  /** Scan de chaque pièce fournie, facultatif (data URL, ou chemin déjà enregistré). */
  documentsFichiers: Record<string, string>;
}

const PIECE_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

function memesListes(a: readonly string[], b: readonly string[]): boolean {
  const x = [...new Set(a)].sort();
  const y = [...new Set(b)].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

function memesFichiers(a: Record<string, string>, b: Record<string, string>): boolean {
  const cles = Object.keys(a);
  return cles.length === Object.keys(b).length && cles.every((k) => a[k] === b[k]);
}

/** Vérifie le complément d'un dossier et rend ce qu'il change, sans rien enregistrer : une pièce
 * déposée par l'étudiant et pas encore vérifiée s'accepte ou se refuse dans le dossier (onglet
 * Documents), pas ici ; une pièce décochée perd son scan. */
export function preparerComplementDossier(
  etudiantId: string,
  payload: ComplementDossierPayload,
  libelles: Readonly<Record<string, string>> = {},
): { maj: Partial<EtudiantRecord>; modifies: string[] } {
  const etudiant = store.etudiants.find((e) => e.id === etudiantId);
  if (!etudiant) throw new Error("Fiche étudiant introuvable.");
  if (payload.typeAdmission !== "" && payload.typeAdmission !== "nouveau" && payload.typeAdmission !== "transfert") {
    throw new Error("Type d'admission : nouveau bachelier ou transfert.");
  }
  const scolarite = scolariteAnterieure(payload);
  const fournis = [...new Set(payload.documentsFournis)];
  const inconnue = fournis.find((id) => !PIECE_ID_RE.test(id));
  if (inconnue !== undefined) throw new Error(`Pièce inconnue : ${inconnue}.`);
  const dejaFournis = etudiant.documentsFournis ?? [];
  const aVerifier = fournis.find((id) => !dejaFournis.includes(id) && etudiant.piecesEnVerification?.[id]);
  if (aVerifier) {
    throw new Error(`« ${libelles[aVerifier] ?? aVerifier} » a été déposée par l'étudiant : acceptez-la ou refusez-la dans l'onglet Documents du dossier.`);
  }
  const fichiers = Object.fromEntries(Object.entries(payload.documentsFichiers).filter(([id, f]) => fournis.includes(id) && !!f));

  const modifies: string[] = [];
  const maj: Partial<EtudiantRecord> = {};
  const photo = payload.photoDataUrl || undefined;
  if (photo !== (etudiant.photoDataUrl || undefined)) {
    maj.photoDataUrl = photo;
    modifies.push("photo");
  }
  const type = payload.typeAdmission || undefined;
  if (type !== etudiant.typeAdmission) {
    maj.typeAdmission = type;
    modifies.push("type d'admission");
  }
  // Lu de la base, un champ vide revient en "" ou null : il vaut « absent ».
  const valeur = (v: unknown) => (v === "" || v === null ? undefined : v);
  if (CHAMPS_SCOLARITE_ANTERIEURE.some((c) => valeur(scolarite[c]) !== valeur(etudiant[c]))) {
    for (const c of CHAMPS_SCOLARITE_ANTERIEURE) (maj as Record<string, unknown>)[c] = scolarite[c];
    modifies.push("scolarité antérieure");
  }
  if (!memesListes(fournis, dejaFournis) || !memesFichiers(fichiers, etudiant.documentsFichiers ?? {})) {
    maj.documentsFournis = fournis;
    maj.documentsFichiers = fichiers;
    // Une pièce reçue au guichet efface le refus d'un dépôt précédent.
    const refusees = { ...(etudiant.piecesRefusees ?? {}) };
    for (const id of fournis) delete refusees[id];
    maj.piecesRefusees = refusees;
    modifies.push("pièces");
  }
  return { maj, modifies };
}

/** Enregistre le complément du dossier ; rend ce qui a changé (photo, type d'admission,
 * scolarité antérieure, pièces). */
export function completerDossierEtudiant(
  etudiantId: string,
  payload: ComplementDossierPayload,
  acteurId: string,
  libelles: Readonly<Record<string, string>> = {},
): string[] {
  const { maj, modifies } = preparerComplementDossier(etudiantId, payload, libelles);
  if (modifies.length === 0) return [];
  store.etudiants = store.etudiants.map((e) => (e.id === etudiantId ? { ...e, ...maj } : e));
  const e = store.etudiants.find((x) => x.id === etudiantId)!;
  logAudit(acteurId, "completer_dossier_etudiant", "etudiant", etudiantId, `${e.prenom} ${e.nom} (${e.matricule}) — ${modifies.join(", ")}`);
  persist();
  return modifies;
}

/** Modèle de frais de l'étudiant pour son année (dossier et inscription de l'année). */
export function definirModeleFraisEtudiant(etudiantId: string, modeleFraisId: string, intitule: string): void {
  const etudiant = store.etudiants.find((e) => e.id === etudiantId);
  if (!etudiant) throw new Error("Fiche étudiant introuvable.");
  assertAnneeModifiable(etudiant.annee);
  store.etudiants = store.etudiants.map((e) => (e.id === etudiantId ? { ...e, modeleFraisId } : e));
  const ins = store.inscriptions.find((i) => i.etudiantId === etudiantId && i.annee === etudiant.annee);
  if (ins) {
    ins.modeleFraisId = modeleFraisId;
    ins.modeleFrais = intitule;
  }
  persist();
}

/** Dépôt d'une pièce d'inscription par l'étudiant lui-même (portail, "Mes documents") : la pièce
 * part en vérification (piecesEnVerification) et le secrétariat est prévenu. Elle ne devient
 * « fournie » qu'une fois acceptée dans le Dossier étudiant (verifierPieceEtudiant) — un dépôt
 * n'est jamais validé d'office. */
export function deposerDocumentEtudiant(etudiantId: string, docId: string, fileDataUrl: string, actorId: string, libellePiece = docId): void {
  const etudiant = store.etudiants.find((e) => e.id === etudiantId);
  if (!etudiant) return;
  if (etudiant.documentsFournis?.includes(docId)) throw new Error("Cette pièce figure déjà comme fournie à votre dossier.");
  const piecesEnVerification = { ...(etudiant.piecesEnVerification ?? {}), [docId]: { dataUrl: fileDataUrl, deposeLe: new Date().toISOString() } };
  const piecesRefusees = { ...(etudiant.piecesRefusees ?? {}) };
  delete piecesRefusees[docId];
  store.etudiants = store.etudiants.map((e) => (e.id === etudiantId ? { ...e, piecesEnVerification, piecesRefusees } : e));
  logAudit(actorId, "upload_document", "etudiant", etudiantId, docId);
  // Avec Supabase, c'est la base qui prévient le secrétariat (même depuis le poste de l'étudiant).
  for (const admin of modeSupabase ? [] : store.users.filter((u) => u.role === "admin" && u.actif !== false)) {
    pushNotification(admin.id, `Pièce à vérifier : ${etudiant.prenom} ${etudiant.nom} (${etudiant.matricule}) a déposé « ${libellePiece} ».`);
  }
  persist();
}

/** Vérification par le secrétariat d'une pièce déposée par l'étudiant : acceptée, elle devient
 * fournie avec son scan ; refusée, elle reste manquante avec le motif, que l'étudiant voit dans
 * « Mes documents » avant d'en redéposer une. L'étudiant est notifié dans les deux cas. */
export function verifierPieceEtudiant(
  etudiantId: string,
  docId: string,
  decision: "accepter" | "refuser",
  actorId: string,
  options: { motif?: string; libellePiece?: string } = {},
): void {
  const etudiant = store.etudiants.find((e) => e.id === etudiantId);
  const piece = etudiant?.piecesEnVerification?.[docId];
  if (!etudiant || !piece) throw new Error("Aucune pièce en attente de vérification pour ce document.");
  const motif = options.motif?.trim();
  if (decision === "refuser" && !motif) throw new Error("Indiquez le motif du refus : l'étudiant le verra.");
  const libelle = options.libellePiece ?? docId;
  const piecesEnVerification = { ...(etudiant.piecesEnVerification ?? {}) };
  delete piecesEnVerification[docId];
  const piecesRefusees = { ...(etudiant.piecesRefusees ?? {}) };
  let maj: Partial<EtudiantRecord> = { piecesEnVerification };
  if (decision === "accepter") {
    delete piecesRefusees[docId];
    maj = {
      ...maj,
      piecesRefusees,
      documentsFournis: etudiant.documentsFournis?.includes(docId) ? etudiant.documentsFournis : [...(etudiant.documentsFournis ?? []), docId],
      documentsFichiers: { ...(etudiant.documentsFichiers ?? {}), [docId]: piece.dataUrl },
    };
  } else {
    piecesRefusees[docId] = { motif: motif as string, refuseLe: new Date().toISOString() };
    maj = { ...maj, piecesRefusees };
  }
  store.etudiants = store.etudiants.map((e) => (e.id === etudiantId ? { ...e, ...maj } : e));
  logAudit(actorId, decision === "accepter" ? "accept_document" : "refuse_document", "etudiant", etudiantId, motif ? `${libelle} — motif : ${motif}` : libelle);
  const compte = modeSupabase ? undefined : store.users.find((u) => u.role === "student" && u.linkedId === etudiantId);
  if (compte) {
    pushNotification(compte.id, decision === "accepter"
      ? `Votre pièce « ${libelle} » a été acceptée : elle figure désormais comme fournie à votre dossier.`
      : `Votre pièce « ${libelle} » a été refusée — motif : ${motif}. Vous pouvez en déposer une nouvelle depuis Mes documents.`);
  }
  persist();
}

/** Un niveau à options (L3 Sciences de Gestion : MO ou RH) s'inscrit dans la classe d'une
 * option : une classe sans option n'y est pas acceptée. */
function verifierClasseDOption(filiereId: string, niveauAlias: string, classe: ReturnType<typeof getClasseById>) {
  if (!classe) return;
  const niveau = NIVEAUX.find((n) => n.filiereId === filiereId && n.alias === niveauAlias);
  const options = optionsDuNiveau(niveau?.id);
  if (options.length === 0 || (classe.optionId && options.some((o) => o.id === classe.optionId))) return;
  throw new Error(`En ${niveauAlias}, choisissez la classe d'une option (${options.map((o) => o.code).join(" ou ")}) : ${classe.nom} n'en a pas.`);
}

export interface ReinscriptionPayload {
  etudiantId: string;
  annee: string;
  filiereId: string;
  classeId: string;
  niveau: string;
  statut: string;
  specialite?: string;
  modeleFraisId?: string;
  modeleFrais?: string;
  effectuePar?: string;
}

/** Inscription pas encore confirmée : préinscription du passage d'année, nouvel étudiant en attente.
 * La dernière en date, si une correction a suivi la préinscription. */
const STATUTS_A_CONFIRMER = new Set(["preinscrit", "en_attente"]);

export function inscriptionAConfirmer(etudiantId: string, annee: string): InscriptionRecord | undefined {
  return store.inscriptions.filter((i) => i.etudiantId === etudiantId && i.annee === annee && STATUTS_A_CONFIRMER.has(i.statut)).at(-1);
}

/** Inscription confirmée de l'étudiant pour cette année (l'abandon n'en est plus une). */
export function inscriptionConfirmee(etudiantId: string, annee: string): InscriptionRecord | undefined {
  return store.inscriptions.find((i) => i.etudiantId === etudiantId && i.annee === annee && i.statut !== "abandon" && !STATUTS_A_CONFIRMER.has(i.statut));
}

/** Ancien pour cette année : il a déjà été inscrit une année précédente (redoublants compris). Une
 * préinscription jamais confirmée n'en fait pas un ancien. */
export function estAncien(etudiantId: string, annee: string): boolean {
  return getInscriptionsByEtudiant(etudiantId).some((i) => i.annee < annee && !STATUTS_A_CONFIRMER.has(i.statut));
}

/** Inscrit l'étudiant pour l'année et met sa fiche à jour. Une inscription par année : celle qui
 * attend d'être confirmée l'est sur place, et un étudiant déjà inscrit n'est pas réinscrit (un
 * changement de classe ou de filière passe par la correction, qui garde l'historique). Le solde
 * n'est jamais touché ici : une dette de l'année passée suit l'étudiant, seuls une facture, un
 * règlement ou un avoir la changent. */
function creerInscriptionEtMettreAJourEtudiant(
  payload: ReinscriptionPayload,
  type: InscriptionRecord["type"],
  motif?: string,
): InscriptionRecord {
  assertAnneeModifiable(payload.annee);
  const etudiant = getEtudiantById(payload.etudiantId);
  if (!etudiant) throw new Error("Étudiant introuvable");

  const filiere = FILIERES.find((f) => f.id === payload.filiereId);
  const classe = getClasseById(payload.classeId);
  verifierClasseDOption(payload.filiereId, payload.niveau, classe);
  // Niveau à options : la spécialité de l'année est l'intitulé de l'option de la classe, sauf
  // saisie explicite (relevé : « Spécialité : MANAGEMENT DES ORGANISATIONS »).
  const option = getOptionById(classe?.optionId);

  const enAttente = type === "correction" ? undefined : inscriptionAConfirmer(payload.etudiantId, payload.annee);
  const confirmee = type === "correction" ? undefined : inscriptionConfirmee(payload.etudiantId, payload.annee);
  if (confirmee) {
    throw new Error(`${etudiant.prenom} ${etudiant.nom} est déjà inscrit(e) en ${payload.annee} (${confirmee.classe || confirmee.niveau}) : pour changer sa classe, utilisez la correction d'inscription.`);
  }

  const inscription: InscriptionRecord = {
    id: enAttente?.id ?? `ins-${payload.etudiantId}-${payload.annee}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    etudiantId: payload.etudiantId,
    annee: payload.annee,
    filiere: filiere?.code ?? etudiant.filiere,
    filiereId: payload.filiereId,
    niveau: payload.niveau,
    classe: classe?.nom ?? "",
    classeId: payload.classeId,
    statut: payload.statut,
    // Un nouvel étudiant confirmé garde sa première inscription et sa date.
    type: enAttente?.type === "premiere" ? "premiere" : type,
    dateInscription: enAttente?.type === "premiere" ? enAttente.dateInscription : new Date().toISOString().slice(0, 10),
    soldeDu: etudiant.soldeDu,
    specialite: payload.specialite?.trim() || option?.intitule || enAttente?.specialite,
    modeleFraisId: payload.modeleFraisId ?? enAttente?.modeleFraisId,
    modeleFrais: payload.modeleFrais ?? enAttente?.modeleFrais,
    motif,
    effectuePar: payload.effectuePar,
  };

  if (enAttente) store.inscriptions = store.inscriptions.map((i) => (i.id === enAttente.id ? inscription : i));
  else store.inscriptions.push(inscription);

  if (etudiant.classeId !== payload.classeId) {
    if (etudiant.classeId) incrementClasseEffectif(etudiant.classeId, -1);
    if (payload.classeId) incrementClasseEffectif(payload.classeId, 1);
  }
  etudiant.annee = payload.annee;
  etudiant.filiere = inscription.filiere;
  etudiant.filiereId = payload.filiereId;
  etudiant.niveau = payload.niveau;
  etudiant.classe = inscription.classe;
  etudiant.classeId = payload.classeId;
  etudiant.statut = payload.statut;

  persist();
  return inscription;
}

export function registerReinscription(payload: ReinscriptionPayload): InscriptionRecord {
  return creerInscriptionEtMettreAJourEtudiant(payload, "reinscription");
}

export function registerBasculeAnnee(payload: ReinscriptionPayload): InscriptionRecord {
  return creerInscriptionEtMettreAJourEtudiant(payload, "bascule");
}

export function registerInscriptionCorrection(payload: ReinscriptionPayload, motif: string): InscriptionRecord {
  return creerInscriptionEtMettreAJourEtudiant(payload, "correction", motif);
}

/** Ce que devient un étudiant actif lors du passage d'année : "monter" (niveau suivant, cas
 * normal — admis ou admis avec dette AJAC ; en dernière année, il est diplômé), "meme_niveau"
 * (redouble), "exclure" (aucune préinscription, il quitte l'établissement), "attendre" (aucune
 * décision fiable disponible — on ne préinscrit personne au hasard, l'étudiant sera traité plus
 * tard, à la main ou en relançant l'ouverture d'année une fois la délibération faite),
 * "solder_dettes" (admis en dernière année mais une UE d'une année passée reste à valider : ni
 * diplômé, ni préinscrit). */
export type DecisionPassageAnnee = "monter" | "meme_niveau" | "exclure" | "attendre" | "solder_dettes";

/** Statut d'un étudiant admis en dernière année : il quitte les listes de l'année suivante, sa
 * fiche garde sa classe (relevés, attestations). */
export const STATUT_DIPLOME = "diplome";

/** Marque diplômé un étudiant admis en dernière année (sans changer ses inscriptions ni son solde). */
export function marquerDiplome(etudiantId: string): void {
  const etudiant = getEtudiantById(etudiantId);
  if (!etudiant || etudiant.statut === STATUT_DIPLOME) return;
  etudiant.statut = STATUT_DIPLOME;
  persist();
}

export interface ResultatPassageAnnee {
  count: number;
  nextLabel: string;
  classesCreated: number;
  enAttente: number;
  exclus: number;
  /** Étudiants préinscrits dans un niveau à options (L2 → L3 Sciences de Gestion) sans classe :
   * l'option (MO ou RH) se choisit à l'inscription définitive. Comptés dans `count`. */
  optionAChoisir: number;
  /** Admis en dernière année (L3, BTS2, M2). */
  diplomes: number;
  /** Admis en dernière année avec une UE encore en dette : ni diplômés, ni préinscrits. */
  dettesASolder: number;
}

export function promoteAcademicYear(
  sourceAnneeId: string,
  resoudreDecision?: (etudiant: EtudiantRecord) => DecisionPassageAnnee,
): ResultatPassageAnnee {
  const source = store.annees.find((a) => a.id === sourceAnneeId);
  if (!source) return { count: 0, nextLabel: "", classesCreated: 0, enAttente: 0, exclus: 0, optionAChoisir: 0, diplomes: 0, dettesASolder: 0 };

  const nextLabel = nextAnneeLabel(source.libelle);
  const exists = store.annees.some((a) => a.libelle === nextLabel);
  if (!exists) {
    // Reprend les dates de l'année source décalées d'un an (rentrée le même jour l'an prochain) —
    // modifiables ensuite depuis Années académiques si le calendrier change.
    store.annees = [
      ...store.annees,
      {
        id: `aa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        libelle: nextLabel,
        actuelle: false,
        dateDebut: source.dateDebut ? decalerDUnAn(source.dateDebut) : undefined,
        dateFin: source.dateFin ? decalerDUnAn(source.dateFin) : undefined,
      },
    ];
  }

  const actifs = store.etudiants.filter(
    (e) => e.annee === source.libelle && e.statut !== "suspendu" && e.statut !== "abandon",
  );

  // Une seule classe cible créée par (filière, niveau, option) même si plusieurs étudiants la
  // partagent.
  const classesCreees = new Map<string, ReturnType<typeof upsertClasse>>();
  let count = 0;
  let enAttente = 0;
  let exclus = 0;
  let optionAChoisir = 0;
  let diplomes = 0;
  let dettesASolder = 0;

  const classeCible = (e: EtudiantRecord, niveau: string, option?: { id: string; code: string }) => {
    const cacheKey = `${e.filiereId}|${niveau}|${option?.id ?? ""}`;
    const existante = findClasse(e.filiereId, niveau, nextLabel, option?.id) ?? classesCreees.get(cacheKey);
    const niveauRecord = NIVEAUX.find((n) => n.filiereId === e.filiereId && n.alias === niveau);
    if (existante || !niveauRecord) return existante;
    // La classe cible n'existe pas encore : on la crée automatiquement au lieu de rattacher
    // silencieusement l'étudiant à sa classe de l'année source (bug historique — l'étudiant se
    // retrouvait "préinscrit" dans une classe du mauvais niveau/année).
    const classeSource = e.classeId ? getClasseById(e.classeId) : undefined;
    const filiere = FILIERES.find((f) => f.id === e.filiereId);
    const creee = upsertClasse({
      nom: nomClasseStandard(filiere?.code ?? e.filiere, niveau, nextLabel, option?.code),
      filiereId: e.filiereId,
      niveauId: niveauRecord.id,
      optionId: option?.id,
      max: classeSource?.max ?? 40,
      annee: nextLabel,
      salleParDefautId: classeSource?.salleParDefautId,
    });
    classesCreees.set(cacheKey, creee);
    return creee;
  };

  for (const e of actifs) {
    const already = store.inscriptions.some(
      (i) => i.etudiantId === e.id && i.annee === nextLabel,
    );
    if (already) continue;

    const decision = resoudreDecision ? resoudreDecision(e) : "monter";
    if (decision === "exclure") { exclus++; continue; }
    if (decision === "attendre") { enAttente++; continue; }
    if (decision === "solder_dettes") { dettesASolder++; continue; }
    if (decision === "monter" && estDernierNiveau(e.niveau)) {
      if (e.statut !== STATUT_DIPLOME) { e.statut = STATUT_DIPLOME; diplomes++; }
      continue;
    }
    // Jury rouvert puis corrigé en « redouble » après un premier passage : il n'est plus diplômé.
    if (e.statut === STATUT_DIPLOME) e.statut = "inscrit";

    const niveau = decision === "meme_niveau" ? e.niveau : nextNiveau(e.niveau);
    const niveauRecord = NIVEAUX.find((n) => n.filiereId === e.filiereId && n.alias === niveau);
    const classeSource = e.classeId ? getClasseById(e.classeId) : undefined;

    // Niveau à options : l'étudiant qui y est déjà (redoublant de L3) garde son option ; celui qui
    // y monte est préinscrit sans classe et la choisit à l'inscription définitive — on ne l'affecte
    // pas au hasard à MO ou à RH. Les classes des options sont prêtes à le recevoir.
    const options = optionsDuNiveau(niveauRecord?.id);
    const optionSource = getOptionById(classeSource?.optionId);
    const option = options.find((o) => o.id === optionSource?.id) ?? options.find((o) => o.code === optionSource?.code);
    const sansOption = options.length > 0 && !option;
    if (sansOption) {
      for (const o of options) classeCible(e, niveau, o);
      optionAChoisir++;
    }
    const classe = sansOption ? undefined : classeCible(e, niveau, option);

    store.inscriptions.push({
      id: `ins-pre-${e.id}-${nextLabel}`,
      etudiantId: e.id,
      annee: nextLabel,
      filiere: e.filiere,
      filiereId: e.filiereId,
      niveau,
      classe: classe?.nom ?? (sansOption ? "Option à choisir" : "En attente d'affectation"),
      classeId: classe?.id ?? "",
      statut: "preinscrit",
      type: "reinscription",
      dateInscription: new Date().toISOString().slice(0, 10),
      soldeDu: e.soldeDu,
      specialite: option?.intitule,
    });
    count++;
  }

  persist();
  return { count, nextLabel, classesCreated: classesCreees.size, enAttente, exclus, optionAChoisir, diplomes, dettesASolder };
}

/** Un niveau est "d'entrée" pour sa filière s'il n'existe aucun autre niveau de la même filière
 * qui y mène (ex: L1 n'a personne qui "monte" vers lui, contrairement à L2 qui reçoit L1 via
 * nextNiveau). Sert à repérer L1/BTS1/M1... sans dépendre d'un ordre explicite sur les niveaux. */
function estNiveauEntree(niveauAlias: string, filiereId: string): boolean {
  return !NIVEAUX.some(
    (n) => n.filiereId === filiereId && n.alias !== niveauAlias && nextNiveau(n.alias) === niveauAlias,
  );
}

/** Ouverture d'année : combine promoteAcademicYear() (fait monter les cohortes existantes et crée
 * leurs classes cibles) avec la création automatique, pour chaque filière active, de la classe
 * d'entrée (L1/BTS1/M1...) de l'année cible si elle n'existe pas déjà — pour que les nouveaux
 * inscrits aient une classe disponible dès la rentrée, sans devoir la créer filière par filière.
 * Reprend capacité et salle par défaut de la dernière classe connue pour ce niveau/filière. */
export function ouvrirAnneeSuivante(
  sourceAnneeId: string,
  resoudreDecision?: (etudiant: EtudiantRecord) => DecisionPassageAnnee,
): ResultatPassageAnnee {
  const promo = promoteAcademicYear(sourceAnneeId, resoudreDecision);
  if (!promo.nextLabel) return promo;

  let classesEntreeCreees = 0;
  const toutesClasses = getClasses();
  for (const filiere of FILIERES.filter((f) => f.statut === "actif")) {
    const niveauxFiliere = NIVEAUX.filter((n) => n.filiereId === filiere.id);
    for (const niveauEntree of niveauxFiliere.filter((n) => estNiveauEntree(n.alias, filiere.id))) {
      // Niveau d'entrée à options : une classe par option.
      const options = optionsDuNiveau(niveauEntree.id);
      for (const option of options.length > 0 ? options : [undefined]) {
        if (findClasse(filiere.id, niveauEntree.alias, promo.nextLabel, option?.id)) continue;
        const historique = toutesClasses
          .filter((c) => c.filiereId === filiere.id && c.niveau === niveauEntree.alias && (c.optionId ?? "") === (option?.id ?? ""))
          .sort((a, b) => b.annee.localeCompare(a.annee));
        const derniere = historique[0];
        upsertClasse({
          nom: nomClasseStandard(filiere.code, niveauEntree.alias, promo.nextLabel, option?.code),
          filiereId: filiere.id,
          niveauId: niveauEntree.id,
          optionId: option?.id,
          max: derniere?.max ?? 40,
          annee: promo.nextLabel,
          salleParDefautId: derniere?.salleParDefautId,
        });
        classesEntreeCreees++;
      }
    }
  }

  return { ...promo, classesCreated: promo.classesCreated + classesEntreeCreees };
}

export function setAnneeActuelle(id: string) {
  store.annees = store.annees.map((a) => ({ ...a, actuelle: a.id === id }));
  persist();
}

export function addAnneeAcademique(libelle: string, dates?: { dateDebut: string; dateFin: string }) {
  store.annees = [...store.annees, { id: `aa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, libelle, actuelle: false, ...dates }];
  persist();
}

/** Renseigne ou corrige la rentrée et la fin d'une année ; refuse des dates incohérentes. */
export function setDatesAnnee(id: string, dateDebut: string, dateFin: string): { ok: boolean; reason?: string } {
  const annee = store.annees.find((a) => a.id === id);
  if (!annee) return { ok: false, reason: "Année académique introuvable." };
  const erreur = validerDatesAnnee(annee.libelle, dateDebut, dateFin);
  if (erreur) return { ok: false, reason: erreur };
  store.annees = store.annees.map((a) => (a.id === id ? { ...a, dateDebut, dateFin } : a));
  persist();
  return { ok: true };
}

export function archiveAnnee(id: string) {
  store.annees = store.annees.map((a) => (a.id === id ? { ...a, archivee: true, actuelle: false } : a));
  persist();
}

export function desarchiverAnnee(id: string) {
  store.annees = store.annees.map((a) => (a.id === id ? { ...a, archivee: false } : a));
  persist();
}

export function getAnneeActuelle(): string {
  return store.annees.find((a) => a.actuelle)?.libelle ?? "";
}

// ——— Paiements ———

export function getPaiements(): PaiementRecord[] {
  return store.paiements;
}

export function getPaiementsByEtudiant(etudiantId: string): PaiementRecord[] {
  if (!paiementsByEtudiantCache.has(etudiantId)) {
    const sorted = store.paiements
      .filter((p) => p.etudiantId === etudiantId)
      .sort((a, b) => b.date.localeCompare(a.date));
    paiementsByEtudiantCache.set(etudiantId, sorted);
  }
  return paiementsByEtudiantCache.get(etudiantId)!;
}

export interface RegisterPaiementPayload {
  etudiantId: string;
  rubrique: string;
  montant: number;
  moyen: string;
  reference: string;
  date: string;
  statut: string;
  montantAttendu?: number;
  /** Ne pas recalculer le solde (déjà fait à l'inscription) */
  recordOnly?: boolean;
  /** Affectation classe pédagogique après règlement */
  classeId?: string;
  /** Lignes de la facture unique */
  lignes?: PaiementLigne[];
  /** Date limite de règlement de la quittance */
  dateLimite?: string;
}

export function registerPaiement(payload: RegisterPaiementPayload): PaiementRecord {
  const etudiant = getEtudiantById(payload.etudiantId);
  if (!etudiant) throw new Error("Étudiant introuvable");
  assertAnneeModifiable(etudiant.annee);

  const year = new Date(payload.date || Date.now()).getFullYear();
  store.receiptCounter = (store.receiptCounter ?? 0) + 1;
  const numeroRecu = `RECU-${year}-${String(store.receiptCounter).padStart(3, "0")}`;

  const statut = payload.statut === "annule" ? "annule" : "paye";
  motiver(payload.recordOnly ? "Facture d'inscription réglée" : "Quittance et encaissement");

  const lignes =
    payload.lignes && payload.lignes.length > 0
      ? payload.lignes
      : [{ label: payload.rubrique, montant: payload.montant }];

  const factureTotal = lignes.reduce((s, l) => s + l.montant, 0);
  /** Montant réellement versé (peut être partiel) — les lignes détaillent la facture */
  const montantPaye = payload.montant > 0 ? payload.montant : factureTotal;
  const rubriqueSynthese =
    lignes.length > 1 ? `Facture unique (${lignes.length} rubriques)` : lignes[0]?.label || payload.rubrique;

  const soldeRestant = payload.recordOnly
    ? etudiant.soldeDu
    : statut === "paye"
      ? Math.max(0, etudiant.soldeDu - montantPaye)
      : etudiant.soldeDu;

  const paiement: PaiementRecord = {
    id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    date: payload.date,
    etudiant: `${etudiant.prenom} ${etudiant.nom}`,
    etudiantId: etudiant.id,
    classe: etudiant.classe,
    rubrique: rubriqueSynthese,
    lignes,
    montant: montantPaye,
    moyen: payload.moyen,
    reference: payload.reference || numeroRecu,
    numeroRecu,
    soldeRestant,
    statut,
    dateLimite: payload.dateLimite || undefined,
  };

  store.paiements.unshift(paiement);

  if (statut === "paye") {
    if (!payload.recordOnly) {
      etudiant.soldeDu = Math.max(0, etudiant.soldeDu - montantPaye);
      const hasInscription = lignes.some((l) => l.label.toLowerCase().includes("inscription") || l.label.toLowerCase().includes("pack"));
      if (hasInscription || payload.rubrique.toLowerCase().includes("inscription")) {
        etudiant.inscriptionUniquePayee = true;
      }
      const ins = store.inscriptions.find(
        (i) => i.etudiantId === etudiant.id && i.annee === etudiant.annee,
      );
      if (ins) ins.soldeDu = etudiant.soldeDu;

      // Avec Supabase, c'est la base qui prévient l'étudiant, avec le numéro définitif du reçu.
      const studentUser = modeSupabase ? undefined : store.users.find((u) => u.linkedId === etudiant.id && u.role === "student");
      const notifEncaissement = getNotificationEvenementielleParCode("NOTIFICATION_ENCAISSEMENT");
      if (studentUser && notifEncaissement?.actif && notifEncaissement.envoyerEtudiant) {
        pushNotification(studentUser.id, `Paiement validé — reçu ${numeroRecu} (${montantPaye} FCFA)`);
      }
    } else {
      const hasInscription = lignes.some((l) => l.label.toLowerCase().includes("inscription") || l.label.toLowerCase().includes("pack"));
      if (hasInscription) etudiant.inscriptionUniquePayee = true;
    }

    if (payload.classeId) {
      const classe = getClasseById(payload.classeId);
      const ins = store.inscriptions.find(
        (i) => i.etudiantId === etudiant.id && i.annee === etudiant.annee,
      );
      const studentUser = store.users.find((u) => u.linkedId === etudiant.id && u.role === "student");
      if (classe) {
        if (etudiant.classeId && etudiant.classeId !== payload.classeId) {
          incrementClasseEffectif(etudiant.classeId, -1);
        }
        if (etudiant.classeId !== payload.classeId) {
          incrementClasseEffectif(payload.classeId, 1);
        }
        etudiant.classeId = payload.classeId;
        etudiant.classe = classe.nom;
        etudiant.niveau = classe.niveau;
        if (etudiant.statut === "preinscrit") etudiant.statut = "inscrit";
        paiement.classe = classe.nom;
        if (ins) {
          ins.classeId = payload.classeId;
          ins.classe = classe.nom;
          ins.niveau = classe.niveau;
          ins.statut = etudiant.statut;
        }
        const notifInscription = getNotificationEvenementielleParCode("NOTIFICATION_INSCRIPTION");
        if (studentUser && notifInscription?.actif && notifInscription.envoyerEtudiant) {
          pushNotification(studentUser.id, `Affecté à la classe ${classe.nom}`);
        }
      }
    }
  }

  persist();
  return paiement;
}

/** Annule une quittance déjà enregistrée : retire sa part encore impayée du solde élève (la part déjà réglée n'est pas remboursée automatiquement — voir crediterAvoir côté appelant pour la part réglée par avoir). */
export function cancelPaiement(id: string): void {
  const idx = store.paiements.findIndex((p) => p.id === id);
  if (idx < 0) return;
  motiver("Annulation de quittance");
  const p = store.paiements[idx];
  if (p.statut !== "annule") {
    const etudiant = getEtudiantById(p.etudiantId);
    if (etudiant) {
      const montantFacture = p.lignes && p.lignes.length > 0 ? p.lignes.reduce((s, l) => s + l.montant, 0) : p.montant;
      const resteDu = Math.max(0, montantFacture - p.montant);
      etudiant.soldeDu = Math.max(0, etudiant.soldeDu - resteDu);
      const ins = store.inscriptions.find((i) => i.etudiantId === etudiant.id && i.annee === etudiant.annee);
      if (ins) ins.soldeDu = etudiant.soldeDu;
    }
  }
  // Nouvelle référence de tableau : useSyncExternalStore compare par Object.is
  // et ne re-rend pas si getPaiements() renvoie la même référence.
  store.paiements = store.paiements.map((pp) => (pp.id === id ? { ...pp, statut: "annule" } : pp));
  persist();
}

export interface EmettreQuittanceBrutePayload {
  etudiantId: string;
  date: string;
  dateLimite?: string;
  lignes: PaiementLigne[];
  reference: string;
}

/** Émet une quittance non encaissée (facturation) : le montant payé est nul, le solde de l'étudiant est augmenté d'autant. */
export function emettreQuittanceBrute(payload: EmettreQuittanceBrutePayload): PaiementRecord {
  const etudiant = getEtudiantById(payload.etudiantId);
  if (!etudiant) throw new Error("Étudiant introuvable");
  assertAnneeModifiable(etudiant.annee);

  const year = new Date(payload.date || Date.now()).getFullYear();
  store.receiptCounter = (store.receiptCounter ?? 0) + 1;
  const numeroRecu = `RECU-${year}-${String(store.receiptCounter).padStart(3, "0")}`;
  const montantFacture = payload.lignes.reduce((s, l) => s + l.montant, 0);
  motiver("Quittance émise");

  const paiement: PaiementRecord = {
    id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    date: payload.date,
    etudiant: `${etudiant.prenom} ${etudiant.nom}`,
    etudiantId: etudiant.id,
    classe: etudiant.classe,
    rubrique: payload.lignes.length > 1 ? `Facture unique (${payload.lignes.length} rubriques)` : payload.lignes[0]?.label ?? "Frais",
    lignes: payload.lignes,
    montant: 0,
    moyen: "",
    reference: payload.reference,
    numeroRecu,
    soldeRestant: etudiant.soldeDu + montantFacture,
    statut: "paye",
    dateLimite: payload.dateLimite,
  };

  store.paiements = [paiement, ...store.paiements];

  etudiant.soldeDu = etudiant.soldeDu + montantFacture;
  const ins = store.inscriptions.find((i) => i.etudiantId === etudiant.id && i.annee === etudiant.annee);
  if (ins) ins.soldeDu = etudiant.soldeDu;

  persist();
  return paiement;
}

/** Annule une quittance émise en masse et jamais payée : contrairement à cancelPaiement(), rembourse le solde élève. */
export function cancelQuittanceEmise(id: string): void {
  const idx = store.paiements.findIndex((p) => p.id === id);
  if (idx < 0) return;
  motiver("Annulation de quittance émise");
  const p = store.paiements[idx];
  if (p.statut !== "annule" && p.montant === 0) {
    const etudiant = getEtudiantById(p.etudiantId);
    if (etudiant) {
      const montantFacture = p.lignes && p.lignes.length > 0 ? p.lignes.reduce((s, l) => s + l.montant, 0) : p.montant;
      etudiant.soldeDu = Math.max(0, etudiant.soldeDu - montantFacture);
      const ins = store.inscriptions.find((i) => i.etudiantId === etudiant.id && i.annee === etudiant.annee);
      if (ins) ins.soldeDu = etudiant.soldeDu;
    }
  }
  store.paiements = store.paiements.map((pp) => (pp.id === id ? { ...pp, statut: "annule" } : pp));
  persist();
}

export interface PayerQuittancePayload {
  id: string;
  montant: number;
  moyen: string;
  reference: string;
  date: string;
}

/** Encaisse un règlement (total ou partiel) sur une quittance déjà émise (Impayé/Acompte). */
export function payerQuittance(payload: PayerQuittancePayload): PaiementRecord | undefined {
  const p = store.paiements.find((pp) => pp.id === payload.id);
  if (!p || p.statut === "annule") return undefined;
  const etudiant = getEtudiantById(p.etudiantId);
  if (etudiant) assertAnneeModifiable(etudiant.annee);

  const montantFacture = p.lignes && p.lignes.length > 0 ? p.lignes.reduce((s, l) => s + l.montant, 0) : p.montant;
  const nouveauMontantPaye = Math.min(montantFacture, p.montant + Math.max(0, payload.montant));
  const diff = nouveauMontantPaye - p.montant;
  motiver(payload.moyen === "Prise en charge" ? "Prise en charge" : "Règlement sur quittance");

  if (etudiant && diff > 0) {
    etudiant.soldeDu = Math.max(0, etudiant.soldeDu - diff);
    const ins = store.inscriptions.find((i) => i.etudiantId === etudiant.id && i.annee === etudiant.annee);
    if (ins) ins.soldeDu = etudiant.soldeDu;
    const studentUser = modeSupabase ? undefined : store.users.find((u) => u.linkedId === etudiant.id && u.role === "student");
    if (studentUser) {
      pushNotification(studentUser.id, `Paiement validé — reçu ${p.numeroRecu} : ${nouveauMontantPaye.toLocaleString("fr-FR")} F CFA réglés à ce jour sur cette facture`);
    }
  }

  const updated: PaiementRecord = {
    ...p,
    montant: nouveauMontantPaye,
    moyen: payload.moyen || p.moyen,
    reference: payload.reference || p.reference,
    date: payload.date || p.date,
  };
  store.paiements = store.paiements.map((pp) => (pp.id === payload.id ? updated : pp));
  persist();
  return updated;
}

/** Retire un règlement appliqué sur une quittance (ex. annulation d'une prise en charge) : opération symétrique de payerQuittance(). */
export function reverserReglementQuittance(id: string, montant: number): void {
  const p = store.paiements.find((pp) => pp.id === id);
  if (!p) return;

  const nouveauMontantPaye = Math.max(0, p.montant - Math.max(0, montant));
  const diff = p.montant - nouveauMontantPaye;
  motiver("Règlement retiré");

  const etudiant = getEtudiantById(p.etudiantId);
  if (etudiant && diff > 0) {
    etudiant.soldeDu = etudiant.soldeDu + diff;
    const ins = store.inscriptions.find((i) => i.etudiantId === etudiant.id && i.annee === etudiant.annee);
    if (ins) ins.soldeDu = etudiant.soldeDu;
  }

  store.paiements = store.paiements.map((pp) => (pp.id === id ? { ...pp, montant: nouveauMontantPaye } : pp));
  persist();
}

/** Crédite le solde d'avoir d'un étudiant (ex. dépôt avoir, annulation d'un règlement payé par avoir). */
export function crediterAvoir(etudiantId: string, montant: number): void {
  const etudiant = getEtudiantById(etudiantId);
  if (!etudiant || montant <= 0) return;
  motiver("Avoir crédité");
  etudiant.soldeAvoir = etudiant.soldeAvoir + montant;
  persist();
}

/** Débite le solde d'avoir d'un étudiant (ex. règlement d'une quittance payé par avoir). Renvoie false si le solde est insuffisant. */
export function debiterAvoir(etudiantId: string, montant: number): boolean {
  const etudiant = getEtudiantById(etudiantId);
  if (!etudiant || montant <= 0) return false;
  if (etudiant.soldeAvoir < montant) return false;
  motiver("Avoir utilisé");
  etudiant.soldeAvoir = etudiant.soldeAvoir - montant;
  persist();
  return true;
}

/** Applique une réduction définitive sur le solde dû d'un étudiant (contrairement à l'avoir, non remboursable). */
export function appliquerReductionSolde(etudiantId: string, montant: number): void {
  const etudiant = getEtudiantById(etudiantId);
  if (!etudiant || montant <= 0) return;
  motiver("Réduction");
  etudiant.soldeDu = Math.max(0, etudiant.soldeDu - montant);
  persist();
}

/** Annule une réduction déjà appliquée : restaure le montant sur le solde dû de l'étudiant. */
export function annulerReductionSolde(etudiantId: string, montant: number): void {
  const etudiant = getEtudiantById(etudiantId);
  if (!etudiant || montant <= 0) return;
  motiver("Annulation de réduction");
  etudiant.soldeDu = etudiant.soldeDu + montant;
  persist();
}

/** Pousse une notification de relance au portail étudiant pour chaque quittance non soldée et non annulée. Renvoie le nombre de relances envoyées. */
export function relancerQuittances(ids: string[]): number {
  let count = 0;
  for (const id of ids) {
    const p = store.paiements.find((pp) => pp.id === id);
    if (!p || p.statut === "annule") continue;
    const montantFacture = p.lignes && p.lignes.length > 0 ? p.lignes.reduce((s, l) => s + l.montant, 0) : p.montant;
    if (p.montant >= montantFacture) continue;
    const studentUser = store.users.find((u) => u.linkedId === p.etudiantId && u.role === "student");
    if (!studentUser) continue;
    const limite = p.dateLimite ? ` (date limite : ${p.dateLimite})` : "";
    pushNotification(studentUser.id, `Rappel — quittance ${p.numeroRecu} en attente de règlement${limite}`);
    count++;
  }
  if (count > 0) persist();
  return count;
}

/** Reporte la date limite d'un lot de quittances déjà émises et non soldées. Renvoie le nombre modifié. */
export function reporterEcheanceQuittances(ids: string[], nouvelleDateLimite: string): number {
  let count = 0;
  for (const id of ids) {
    const p = store.paiements.find((pp) => pp.id === id);
    if (!p || p.statut === "annule") continue;
    p.dateLimite = nouvelleDateLimite;
    count++;
  }
  if (count > 0) persist();
  return count;
}

/**
 * Autorise ou interdit l'accès portail des étudiants.
 * Interdit → statut `suspendu` (déjà utilisé dans le store / réinscription).
 * Autorisé → restaure `inscrit` si l'étudiant était suspendu.
 */
export function setEtudiantsAccess(
  etudiantIds: string[],
  access: "autorise" | "interdit",
): number {
  const ids = new Set(etudiantIds);
  let count = 0;
  for (const e of store.etudiants) {
    if (!ids.has(e.id)) continue;
    if (access === "interdit") {
      if (e.statut === "suspendu") continue;
      e.statut = "suspendu";
    } else {
      if (e.statut !== "suspendu") continue;
      e.statut = "inscrit";
    }
    const ins = store.inscriptions.find((i) => i.etudiantId === e.id && i.annee === e.annee);
    if (ins) ins.statut = e.statut;
    count++;
  }
  if (count > 0) persist();
  return count;
}

/** Bascule le statut d'un étudiant en "abandon" (dossier créé via Nouvel abandon) — mémorise
 * le statut précédent pour permettre à reintegrerEtudiantStatut() de le restaurer exactement. */
export function marquerEtudiantAbandon(etudiantId: string): string | undefined {
  const etudiant = store.etudiants.find((e) => e.id === etudiantId);
  if (!etudiant) return undefined;
  const statutAvant = etudiant.statut;
  etudiant.statut = "abandon";
  const ins = store.inscriptions.find((i) => i.etudiantId === etudiantId && i.annee === etudiant.annee);
  if (ins) ins.statut = "abandon";
  persist();
  return statutAvant;
}

/** Restaure le statut d'un étudiant après réintégration d'un dossier d'abandon. */
export function reintegrerEtudiantStatut(etudiantId: string, statutAvant: string): void {
  const etudiant = store.etudiants.find((e) => e.id === etudiantId);
  if (!etudiant) return;
  etudiant.statut = statutAvant || "actif";
  const ins = store.inscriptions.find((i) => i.etudiantId === etudiantId && i.annee === etudiant.annee);
  if (ins) ins.statut = etudiant.statut;
  persist();
}

/** Affecte l'étudiant à une classe pédagogique après paiement confirmé */
export function assignEtudiantToClasse(etudiantId: string, classeId: string) {
  const etudiant = getEtudiantById(etudiantId);
  const classe = getClasseById(classeId);
  if (!etudiant || !classe) return;
  if (etudiant.classeId && etudiant.classeId !== classeId) {
    incrementClasseEffectif(etudiant.classeId, -1);
  }
  if (etudiant.classeId !== classeId) {
    incrementClasseEffectif(classeId, 1);
  }
  etudiant.classeId = classeId;
  etudiant.classe = classe.nom;
  etudiant.niveau = classe.niveau;
  if (etudiant.statut === "preinscrit") etudiant.statut = "inscrit";
  const ins = store.inscriptions.find((i) => i.etudiantId === etudiantId && i.annee === etudiant.annee);
  if (ins) {
    ins.classeId = classeId;
    ins.classe = classe.nom;
    ins.niveau = classe.niveau;
    ins.statut = etudiant.statut;
  }
  persist();
}

export function cloturerAnnee(id: string) {
  store.annees = store.annees.map((a) => (a.id === id ? { ...a, cloturee: true, actuelle: false } : a));
  persist();
}

export function isAnneeCloturee(libelle?: string): boolean {
  const label = libelle ?? getAnneeActuelle();
  return !!store.annees.find((a) => a.libelle === label)?.cloturee;
}

/** Sans base : l'année clôturée d'une inscription de l'étudiant, qui interdit de la supprimer. */
export function inscriptionAnneeCloturee(etudiantId: string): string | undefined {
  const inscription = store.inscriptions.find((i) => i.etudiantId === etudiantId && isAnneeCloturee(i.annee));
  return inscription ? new AnneeClotureeError(inscription.annee).message : undefined;
}

/** Sans base : retire les comptes de connexion rattachés à une fiche, avec leurs messages et
 * notifications (comme les liens « on delete cascade » de la base). */
export function retirerComptesLies(role: UserRole, lienId: string): void {
  const ids = new Set(store.users.filter((u) => u.role === role && u.linkedId === lienId).map((u) => u.id));
  if (ids.size === 0) return;
  store.users = store.users.filter((u) => !ids.has(u.id));
  store.notifications = store.notifications.filter((n) => !ids.has(n.userId));
  store.messages = store.messages.filter((m) => !ids.has(m.fromUserId) && !ids.has(m.toUserId));
  persist();
}

/** Sans base : retire une fiche étudiant supprimée et ce qui n'existe que par elle (inscriptions,
 * demandes, relevés, compte de connexion). Son historique a été vérifié avant : il n'y en a pas. */
export function retirerEtudiantLocal(id: string, acteurId: string, details: string): void {
  store.etudiants = store.etudiants.filter((e) => e.id !== id);
  store.inscriptions = store.inscriptions.filter((i) => i.etudiantId !== id);
  store.requests = store.requests.filter((r) => r.studentId !== id);
  store.releves = store.releves.filter((r) => r.etudiantId !== id);
  retirerComptesLies("student", id);
  logAudit(acteurId, "suppression_fiche", "etudiant", id, details);
}

export class AnneeClotureeError extends Error {
  constructor(annee: string) {
    super(`L'année académique ${annee} est clôturée — aucune modification n'est plus possible.`);
    this.name = "AnneeClotureeError";
  }
}

/** Garde-fou appelé par tout point d'entrée qui crée ou modifie une donnée rattachée à une
 * année académique (inscription, paiement, note) : une année clôturée devient réellement figée
 * partout dans l'app, plutôt qu'un flag purement informatif. */
function assertAnneeModifiable(annee: string) {
  if (isAnneeCloturee(annee)) throw new AnneeClotureeError(annee);
}

// ——— Notes & relevés ———

export function getNotes(): NoteRecord[] {
  return store.notes;
}

/** Notes de la base (avec Supabase) : toutes pour l'administration, celles de ses cours pour un
 * professeur, ses notes publiées pour un étudiant. */
export function remplacerNotes(records: NoteRecord[]) {
  store.notes = records;
  persist();
}

export function getNotesByClasseEc(classeId: string, ecId: string): NoteRecord[] {
  return store.notes.filter((n) => n.classeId === classeId && n.ecId === ecId);
}

/** La note qui doit compter pour le calcul final : pour un EF, la reprise de rattrapage si
 * elle existe l'emporte toujours sur l'examen normal (jamais l'inverse), sans jamais effacer
 * l'historique — les deux NoteRecord coexistent dans le store. */
export function getEffectiveNote(etudiantId: string, classeId: string, ecId: string, type: "CC" | "EF"): NoteRecord | undefined {
  const matches = store.notes.filter((n) => n.etudiantId === etudiantId && n.classeId === classeId && n.ecId === ecId && n.type === type);
  if (type === "EF") {
    return matches.find((n) => n.session === "rattrapage") ?? matches.find((n) => n.session === undefined);
  }
  return matches.find((n) => n.session === undefined) ?? matches[0];
}

/** Une note validée ou publiée compte déjà dans les résultats : sa suppression exige un motif et
 * reste tracée au journal d'audit avec l'ancienne valeur (qui, quand, quelle note, pourquoi). */
export function noteOfficielle(note: Pick<NoteRecord, "statut">): boolean {
  return note.statut === "publie" || note.statut === "valide_admin";
}

const LIBELLE_STATUT_NOTE: Record<NoteRecord["statut"], string> = {
  brouillon_prof: "brouillon",
  soumis_admin: "soumise",
  valide_admin: "validée",
  publie: "publiée",
};

function decrireNote(n: NoteRecord): string {
  const type = `${n.type === "CC" ? "Devoir" : "Examen"}${n.session === "rattrapage" ? " de rattrapage" : ""}`;
  return `${n.etudiant} (${n.matricule}) — ${n.ec} — ${type} : ${String(n.note).replace(".", ",")} (${LIBELLE_STATUT_NOTE[n.statut]})`;
}

export function deleteNote(id: string, par: string, motif?: string): void {
  const note = store.notes.find((n) => n.id === id);
  if (!note) return;
  assertAnneeModifiable(note.annee);
  if (noteOfficielle(note) && !motif?.trim()) {
    throw new Error("Indiquez le motif : cette note est déjà validée ou publiée.");
  }
  store.notes = store.notes.filter((n) => n.id !== id);
  logAudit(par, "suppression_note", "note", id, `${decrireNote(note)}${motif?.trim() ? ` — motif : ${motif.trim()}` : ""}`);
}

/** Notes rattachées à une évaluation (via evaluationId). */
export function getNotesEvaluation(evaluationId: string): NoteRecord[] {
  return store.notes.filter((n) => n.evaluationId === evaluationId);
}

/** Retire les notes encore en brouillon ou soumises d'une évaluation supprimée (les notes
 * validées ou publiées bloquent la suppression en amont). Renvoie le nombre de notes retirées. */
export function deleteNotesNonOfficiellesEvaluation(evaluationId: string): number {
  const avant = store.notes.length;
  store.notes = store.notes.filter((n) => n.evaluationId !== evaluationId || noteOfficielle(n));
  const retirees = avant - store.notes.length;
  if (retirees) persist();
  return retirees;
}

export interface GridNoteInput {
  etudiantId: string;
  cc?: number;
  examen?: number;
  absent?: boolean;
}

export function saveNotesGrid(
  classeId: string,
  ecId: string,
  ecLabel: string,
  inputs: GridNoteInput[],
  publish: boolean,
  session?: "rattrapage",
): void {
  const annee = getAnneeActuelle();
  assertAnneeModifiable(annee);
  for (const input of inputs) {
    const etudiant = getEtudiantById(input.etudiantId);
    if (!etudiant || input.absent) continue;

    const pairs: { type: string; note: number }[] = [];
    if (input.cc !== undefined && !Number.isNaN(input.cc)) pairs.push({ type: "CC", note: input.cc });
    if (input.examen !== undefined && !Number.isNaN(input.examen)) pairs.push({ type: "EF", note: input.examen });

    for (const { type, note } of pairs) {
      // La note de rattrapage ne doit jamais matcher (ni écraser) l'EF normal : elle vit dans
      // un NoteRecord distinct, retrouvé uniquement par le même triplet + session.
      const existing = store.notes.find(
        (n) => n.etudiantId === input.etudiantId && n.ecId === ecId && n.type === type && n.session === session,
      );
      // Une note validée ou publiée ne change que par une demande de correction acceptée.
      if (existing && noteEstOfficielle(existing)) continue;
      const statut = publish ? "publie" as const : "brouillon_prof" as const;
      if (existing) {
        existing.note = note;
        existing.statut = statut;
        existing.dateModification = new Date().toISOString();
      } else {
        store.notes.push({
          id: `no-${input.etudiantId}-${ecId}-${type}-${session ?? "normale"}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          etudiant: `${etudiant.prenom} ${etudiant.nom}`,
          etudiantId: etudiant.id,
          matricule: etudiant.matricule,
          ec: ecLabel,
          ecId,
          type,
          note,
          statut,
          classeId,
          annee,
          session,
          dateCreation: new Date().toISOString(),
        });
      }
    }
  }

  if (publish) {
    generateRelevesForClasseEc(classeId, ecId);
  }
  persist();
}

/** La note d'un étudiant pour une évaluation précise — contrairement à getEffectiveNote (qui ne
 * connaît que "CC"/"EF" à plat), celle-ci distingue deux évaluations du même rôle (ex. deux
 * devoirs) puisqu'elle matche par evaluationId. */
export function getNoteForEvaluation(etudiantId: string, evaluationId: string): NoteRecord | undefined {
  return store.notes.find((n) => n.etudiantId === etudiantId && n.evaluationId === evaluationId);
}

export interface EvaluationGridInput {
  etudiantId: string;
  note?: number;
  absent?: boolean;
}

/** Note validée par la scolarité ou publiée : elle fait foi, le professeur ne la modifie plus
 * directement (il passe par une demande de correction, voir correctionNoteStore.ts). */
export function noteEstOfficielle(n: Pick<NoteRecord, "statut">): boolean {
  return n.statut === "valide_admin" || n.statut === "publie";
}

/** Sauvegarde les notes d'une évaluation précise (evaluationId), en plus du type CC/EF hérité
 * (conservé pour l'affichage des pages qui ne connaissent que le rôle, pas l'évaluation exacte).
 * Contrairement à saveNotesGrid — qui matche par (étudiant, EC, type, session) et donc écrase
 * toute évaluation existante du même rôle — celle-ci matche par evaluationId : deux devoirs
 * distincts pour le même EC ne se marchent jamais dessus. */
export function saveNoteEvaluationGrid(
  classeId: string,
  ecId: string,
  ecLabel: string,
  evaluationId: string,
  role: "devoir" | "examen",
  session: "rattrapage" | undefined,
  inputs: EvaluationGridInput[],
  publish: boolean,
  options: {
    /** Note maximale de la filière (Paramétrage scolarité) — 20 par défaut. */
    bareme?: number;
    /** Portail professeur : une case vidée retire la note encore en brouillon ou soumise. (Les notes
     * validées ou publiées ne sont jamais réécrites ni remises en brouillon, d'où qu'on saisisse :
     * elles ne changent que par une demande de correction acceptée.) */
    respecterVerrou?: boolean;
  } = {},
): void {
  const annee = getAnneeActuelle();
  assertAnneeModifiable(annee);
  const type = role === "devoir" ? "CC" : "EF";
  const statut = publish ? "publie" as const : "brouillon_prof" as const;
  const bareme = options.bareme ?? 20;

  // Toutes les notes sont vérifiées avant d'en enregistrer une seule.
  for (const input of inputs) {
    if (input.absent || input.note === undefined || Number.isNaN(input.note)) continue;
    if (input.note < 0 || input.note > bareme) {
      const etudiant = getEtudiantById(input.etudiantId);
      throw new Error(`Note invalide pour ${etudiant ? `${etudiant.prenom} ${etudiant.nom}` : "un étudiant"} : ${String(input.note).replace(".", ",")} — elle doit être comprise entre 0 et ${bareme}.`);
    }
  }

  for (const input of inputs) {
    const etudiant = getEtudiantById(input.etudiantId);
    if (!etudiant) continue;
    const existing = store.notes.find((n) => n.etudiantId === input.etudiantId && n.evaluationId === evaluationId);
    if (existing && noteEstOfficielle(existing)) continue;
    const vide = !input.absent && (input.note === undefined || Number.isNaN(input.note));
    if (vide) {
      // Case vidée : la note encore modifiable est retirée (portail professeur uniquement).
      if (existing && options.respecterVerrou) store.notes = store.notes.filter((n) => n.id !== existing.id);
      continue;
    }
    // Absent : « ABS », compté 0.
    const valeur = input.absent ? 0 : (input.note as number);

    if (existing) {
      existing.note = valeur;
      existing.absent = input.absent ? true : undefined;
      existing.statut = statut;
      existing.dateModification = new Date().toISOString();
    } else {
      store.notes.push({
        id: `no-${input.etudiantId}-${evaluationId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        etudiant: `${etudiant.prenom} ${etudiant.nom}`,
        etudiantId: etudiant.id,
        matricule: etudiant.matricule,
        ec: ecLabel,
        ecId,
        type,
        note: valeur,
        absent: input.absent ? true : undefined,
        statut,
        classeId,
        annee,
        session,
        evaluationId,
        dateCreation: new Date().toISOString(),
      });
    }
  }

  if (publish) {
    generateRelevesForClasseEc(classeId, ecId);
  }
  persist();
}

/** Correction d'une note officielle (validée ou publiée) acceptée par la scolarité : la note
 * change de valeur sans changer de statut, la correction est inscrite au journal avec l'ancienne
 * et la nouvelle valeur, et l'étudiant est prévenu si la note lui était déjà publiée. */
export function corrigerNoteOfficielle(noteId: string, nouvelleNote: number, absent: boolean, actorUserId: string, motif: string): NoteRecord {
  const note = store.notes.find((n) => n.id === noteId);
  if (!note) throw new Error("Note introuvable.");
  assertAnneeModifiable(note.annee);
  const libelle = (n: number, abs?: boolean) => (abs ? "ABS" : String(n).replace(".", ","));
  const avant = libelle(note.note, note.absent);
  note.note = absent ? 0 : nouvelleNote;
  note.absent = absent ? true : undefined;
  note.dateModification = new Date().toISOString();
  const apres = libelle(note.note, note.absent);
  const typeLabel = note.type === "EF" ? "Examen" : note.type === "CC" ? "Contrôle continu" : note.type;
  logAudit(actorUserId, "correction_note", "note", note.id, `${note.etudiant} (${note.matricule}) — ${note.ec} — ${typeLabel} : ${avant} → ${apres} — motif : ${motif}`);
  if (note.statut === "publie") {
    generateRelevesForClasseEc(note.classeId, note.ecId);
    // Avec Supabase, c'est la base qui prévient l'étudiant (en appliquant la correction).
    const compte = modeSupabase ? undefined : store.users.find((u) => u.role === "student" && u.linkedId === note.etudiantId);
    if (compte) pushNotification(compte.id, `Note corrigée — ${note.ec} (${typeLabel}) : ${avant} → ${apres}.`);
  }
  persist();
  return note;
}

export function publishNotesForClasseEc(classeId: string, ecId: string, session?: "rattrapage"): number {
  const anneeRef = store.notes.find((n) => n.classeId === classeId && n.ecId === ecId)?.annee;
  if (anneeRef) assertAnneeModifiable(anneeRef);
  let count = 0;
  const publiees: NoteRecord[] = [];
  for (const n of store.notes) {
    if (n.classeId === classeId && n.ecId === ecId && n.statut === "valide_admin" && n.session === session) {
      n.statut = "publie";
      count++;
      publiees.push(n);
    }
  }
  if (count > 0) generateRelevesForClasseEc(classeId, ecId);
  // Avec Supabase, c'est la base qui prévient les étudiants.
  const notifNote = getNotificationEvenementielleParCode("NOTIFICATION_UPDATE_NOTE");
  if (!modeSupabase && notifNote?.actif && notifNote.envoyerEtudiant) {
    for (const n of publiees) {
      const studentUser = store.users.find((u) => u.linkedId === n.etudiantId && u.role === "student");
      if (studentUser) {
        pushNotificationGroupee(studentUser.id, "notes-publiees", `Nouvelle note publiée — ${n.ec}`, (nb) => `${nb} nouvelles notes publiées — dernière : ${n.ec}`);
      }
    }
  }
  persist();
  return count;
}

export function submitNotesForValidation(classeId: string, ecId: string, session?: "rattrapage"): number {
  const anneeRef = store.notes.find((n) => n.classeId === classeId && n.ecId === ecId)?.annee;
  if (anneeRef) assertAnneeModifiable(anneeRef);
  let count = 0;
  for (const n of store.notes) {
    if (n.classeId === classeId && n.ecId === ecId && n.statut === "brouillon_prof" && n.session === session) {
      n.statut = "soumis_admin";
      count++;
    }
  }
  // Avec Supabase, c'est la base qui prévient la saisie des notes.
  if (count > 0 && !modeSupabase) {
    const admin = store.users.find((u) => u.role === "admin");
    if (admin) pushNotification(admin.id, "De nouvelles notes attendent validation.");
  }
  persist();
  return count;
}

export function validateNotesByAdmin(classeId: string, ecId: string, actorUserId: string, session?: "rattrapage"): number {
  const anneeRef = store.notes.find((n) => n.classeId === classeId && n.ecId === ecId)?.annee;
  if (anneeRef) assertAnneeModifiable(anneeRef);
  let count = 0;
  for (const n of store.notes) {
    if (n.classeId === classeId && n.ecId === ecId && n.statut === "soumis_admin" && n.session === session) {
      n.statut = "valide_admin";
      count++;
    }
  }
  if (count > 0) logAudit(actorUserId, "validate_notes", "ec", ecId, `classe:${classeId}`);
  persist();
  return count;
}

export function getReleves(): ReleveRecord[] {
  return store.releves;
}

/** Relevés de la base (avec Supabase) : tous pour l'administration, les siens pour un étudiant. */
export function remplacerReleves(records: ReleveRecord[]) {
  store.releves = records;
  persist();
}

/** Années de notes chargées depuis la base, en plus de celles des étudiants actuels : celles qu'un
 * écran a demandées (jury d'une ancienne promotion, attestation d'un diplômé…). */
const anneesNotesDemandees = new Set<string>();

/** Années dont les notes, évaluations et résultats sont lus dans la base (avec Supabase) :
 * l'année en cours et toutes celles où un étudiant actuel a été inscrit — ses moyennes de
 * programme, UE acquises et crédits cumulés en dépendent —, plus les années demandées. Les
 * années plus anciennes ne concernent que des étudiants partis. Sans étudiant actuel (ancien
 * étudiant connecté, installation neuve) : toutes. */
export function getAnneesNotesChargees(): string[] | undefined {
  const actuelle = getAnneeActuelle();
  if (!actuelle) return undefined;
  const actuels = new Set(store.etudiants.filter((e) => e.annee === actuelle).map((e) => e.id));
  if (actuels.size === 0) return undefined;
  const annees = new Set([actuelle, ...anneesNotesDemandees]);
  for (const i of store.inscriptions) if (actuels.has(i.etudiantId) && i.annee) annees.add(i.annee);
  return [...annees].sort();
}

/** Charge depuis la base les notes et résultats d'années plus anciennes, si ce n'est déjà fait. */
export function demanderNotesAnnees(annees: readonly (string | undefined)[]): void {
  if (!modeSupabase) return;
  const chargees = getAnneesNotesChargees();
  if (!chargees) return;
  const nouvelles = [...new Set(annees)].filter((a): a is string => !!a && !chargees.includes(a));
  if (nouvelles.length === 0) return;
  nouvelles.forEach((a) => anneesNotesDemandees.add(a));
  void rechargerTables(["evaluations", "notes", "deliberations", "resultats_figes", "deliberations_annuelles"]);
}

export function generateRelevesForClasseEc(classeId: string, ecId: string): void {
  const published = store.notes.filter(
    (n) => n.classeId === classeId && n.ecId === ecId && n.statut === "publie",
  );
  const studentIds = [...new Set(published.map((n) => n.etudiantId))];

  // La session réelle est déduite de l'évaluation posée pour cette classe/EC (Nouvelle évaluation),
  // jamais d'une chaîne fabriquée — sans quoi resolveBulletin() ne peut plus faire correspondre
  // ce relevé à un vrai semestre (voir RelevesPage.tsx). Sans évaluation posée, il n'existe donc
  // aucun relevé officiel à générer pour l'instant — mieux vaut ne rien créer que polluer
  // l'historique de l'étudiant avec une entrée "Semestre inconnu" à jamais irrésolvable.
  const evaluation = getEvaluations().find((e) => e.classeId === classeId && e.ecId === ecId);
  const semestreObj = evaluation ? SEMESTRES.find((s) => s.id === evaluation.semestreId) : undefined;
  if (!semestreObj) return;
  const semestre = `${semestreObj.nom} (${semestreObj.alias})`;

  for (const etudiantId of studentIds) {
    const etudiant = getEtudiantById(etudiantId);
    if (!etudiant) continue;
    upsertReleve({
      etudiantId,
      etudiant: `${etudiant.prenom} ${etudiant.nom}`,
      matricule: etudiant.matricule,
      classe: etudiant.classe,
      filiere: etudiant.filiere,
      semestreId: semestreObj.id,
      semestre,
      ecId,
      statut: "genere",
      annee: etudiant.annee,
    });
  }
}

export interface UpsertRelevePayload {
  etudiantId: string;
  etudiant: string;
  matricule: string;
  classe: string;
  filiere: string;
  /** Optionnel pour compat avec les appelants qui ne connaissent pas encore le vrai semestre. */
  semestreId?: string;
  semestre: string;
  ecId?: string;
  statut: "genere" | "envoye" | "en_attente";
  /** Année académique réelle de ce semestre (voir ReleveRecord.annee) — fait partie de la clé de
   * déduplication dès qu'elle est connue, pour qu'un redoublant garde un relevé distinct par
   * année au lieu que le second écrase le premier (semestreId, lui, est stable d'une année sur
   * l'autre). */
  annee?: string;
}

/** Crée ou met à jour LE relevé d'un étudiant pour un semestre et une année — un seul par
 * (étudiant, semestre, année) dès que semestreId et annee sont connus, au lieu d'un par EC noté
 * (qui fragmentait la liste en autant de lignes identiques que d'EC publiés). Repli sur ecId pour
 * les relevés créés avant l'ajout de semestreId, afin de ne pas dupliquer les entrées historiques
 * au prochain passage. */
export function upsertReleve(payload: UpsertRelevePayload): ReleveRecord {
  const dateGeneration = new Date().toISOString().slice(0, 10);
  const existing = payload.semestreId
    ? store.releves.find((r) => r.etudiantId === payload.etudiantId && r.semestreId === payload.semestreId && r.annee === payload.annee)
    : store.releves.find((r) => r.etudiantId === payload.etudiantId && r.ecId === payload.ecId);
  if (existing) {
    Object.assign(existing, payload, { dateGeneration });
    persist();
    return existing;
  }
  const record: ReleveRecord = {
    id: `rel-${payload.etudiantId}-${payload.semestreId ?? payload.ecId ?? Date.now()}-${payload.annee ?? "sa"}`,
    etudiantId: payload.etudiantId,
    etudiant: payload.etudiant,
    matricule: payload.matricule,
    classe: payload.classe,
    filiere: payload.filiere,
    semestreId: payload.semestreId,
    semestre: payload.semestre,
    ecId: payload.ecId ?? "",
    statut: payload.statut,
    dateGeneration,
    annee: payload.annee,
  };
  store.releves.push(record);
  persist();
  return record;
}

// ——— Emploi du temps ———

export function getSeances(): SeanceRecord[] {
  return store.seances;
}

/** Séances de la base (avec Supabase) : celles que ce compte lit (toutes pour l'administration,
 * les siennes pour un professeur, celles de sa classe pour un étudiant). */
export function remplacerSeances(records: SeanceRecord[]) {
  store.seances = records;
  persist();
}

export function checkSeanceConflicts(candidate: SeanceSlot, excludeId?: string) {
  return detectScheduleConflicts(store.seances, candidate, excludeId);
}

export interface NewSeancePayload {
  ecId: string;
  classeId: string;
  salleId: string;
  prof: string;
  profId?: string;
  jour: number;
  semaineDu: string;
  heureDebut: string;
  heureFin: string;
  type: string;
  /** Cours commun : autres classes réunies sur ce créneau (même salle, même professeur), chacune
   * avec son EC — le même, ou un EC déclaré commun avec lui. */
  communAvec?: { classeId: string; ecId: string }[];
}

/** « lundi 21/09 à 08:00 » — date réelle du créneau (semaine + jour), au lieu du numéro de jour. */
function libelleCreneau(seance: Pick<SeanceRecord, "semaineDu" | "jour" | "heureDebut">): string {
  const d = new Date(`${seance.semaineDu}T12:00:00`);
  d.setDate(d.getDate() + (seance.jour - 1));
  const jour = d.toLocaleDateString("fr-FR", { weekday: "long", day: "2-digit", month: "2-digit" });
  return `${jour} à ${seance.heureDebut}`;
}

/** Compte du professeur d'une séance : celui relié à sa fiche enseignant ; à défaut d'identifiant
 * (ancienne donnée), celui dont le nom complet est exactement celui de la séance — jamais le seul
 * nom de famille. */
function compteProfDeSeance(seance: Pick<SeanceRecord, "prof" | "profId">): UserAccountRecord | undefined {
  return store.users.find(
    (u) => u.role === "teacher" && (seance.profId ? u.linkedId === seance.profId : u.displayName.trim().toLowerCase() === seance.prof.trim().toLowerCase()),
  );
}

/** Prévient les étudiants de la classe et le professeur d'un changement d'emploi du temps, selon
 * le réglage NOTIFICATION_UPDATE_EDT. `autresProfs` : ancien professeur d'une séance réattribuée. */
function notifierChangementEdt(
  seance: SeanceRecord,
  messageEtudiant: string,
  messageProf: string,
  autresProfs: Pick<SeanceRecord, "prof" | "profId">[] = [],
  /** Création de créneau : regroupée (la construction d'un emploi du temps en crée des dizaines).
   * Modifications et annulations restent une notification chacune. */
  regroupement?: { groupe: string; etudiant: (nombre: number) => string; prof: (nombre: number) => string },
  /** Faux pour les autres classes d'un cours commun : le professeur n'est prévenu qu'une fois. */
  notifierProf = true,
) {
  // Avec Supabase, la base prévient elle-même les étudiants et les professeurs, quel que soit le
  // poste qui modifie l'emploi du temps.
  if (modeSupabase) return;
  const notifEdt = getNotificationEvenementielleParCode("NOTIFICATION_UPDATE_EDT");
  if (!notifEdt?.actif) return;
  if (notifEdt.envoyerEtudiant) {
    const studentUsers = store.users.filter(
      (u) => u.role === "student" && store.etudiants.some((e) => e.id === u.linkedId && e.classeId === seance.classeId),
    );
    for (const u of studentUsers) {
      if (regroupement) pushNotificationGroupee(u.id, regroupement.groupe, messageEtudiant, regroupement.etudiant);
      else pushNotification(u.id, messageEtudiant);
    }
  }
  if (notifEdt.envoyerProfesseur && notifierProf) {
    const deja = new Set<string>();
    for (const p of [seance, ...autresProfs]) {
      const compte = compteProfDeSeance(p);
      if (compte && !deja.has(compte.id)) {
        deja.add(compte.id);
        if (regroupement) pushNotificationGroupee(compte.id, regroupement.groupe, messageProf, regroupement.prof);
        else pushNotification(compte.id, messageProf);
      }
    }
  }
}

/** Un cahier de textes déjà soumis pour cette séance parle d'un jour, d'une heure et d'une salle
 * précis : la modifier ou l'annuler casserait silencieusement ce lien. */
function cahierSoumisPourSeance(id: string): boolean {
  return store.cahiers.some((c) => c.seanceId === id && c.statut !== "brouillon");
}

/** Séances du cours commun de cette séance (elle comprise, la séance payée d'abord) ; elle seule
 * pour une séance d'une seule classe. */
export function getSeancesDuGroupe(seance: SeanceRecord): SeanceRecord[] {
  return seancesDuGroupe(seance, store.seances);
}

/** Une classe ne rejoint une séance que sur le même EC ou un EC déclaré commun avec lui, et une
 * seule fois. Renvoie le motif du refus, ou null. */
function motifRefusPartenaire(ecPrincipal: string, classePrincipale: string, communAvec: { classeId: string; ecId: string }[]): string | null {
  const ec = getEcs().find((e) => e.id === ecPrincipal);
  const classes = new Set([classePrincipale]);
  for (const p of communAvec) {
    const classe = getClasseById(p.classeId);
    const ecP = getEcs().find((e) => e.id === p.ecId);
    if (!classe || !ecP) return "Classe ou EC du cours commun introuvable.";
    if (classes.has(p.classeId)) return `La classe ${classe.nom} figure déjà dans ce cours.`;
    classes.add(p.classeId);
    if (p.ecId !== ecPrincipal && !(ec?.coursCommun && ecP.coursCommun === ec.coursCommun)) {
      return `${ecP.libelle} (${classe.nom}) n'est pas déclaré commun avec ${ec?.libelle ?? "cet EC"}.`;
    }
  }
  return null;
}

/** Conflits d'un groupe de séances placé sur un créneau : chaque classe contre le reste de
 * l'emploi du temps (le groupe lui-même exclu), sans doublon (un cours commun déjà planifié ne
 * compte qu'une fois). */
function conflitsDuGroupe(candidats: SeanceSlot[], exclues: ReadonlySet<string>): ScheduleConflict[] {
  const vus = new Set<string>();
  const conflits: ScheduleConflict[] = [];
  for (const c of candidats) {
    for (const x of detectScheduleConflicts(store.seances, c, exclues)) {
      const cible = store.seances.find((s) => s.id === x.seanceId);
      const cle = `${x.type}-${cible ? groupeSeance(cible) : x.seanceId}`;
      if (vus.has(cle)) continue;
      vus.add(cle);
      conflits.push(candidats.length > 1 && x.type === "classe" ? { ...x, label: `${c.classe ?? c.classeId} — ${x.label}` } : x);
    }
  }
  return conflits;
}

export function addSeance(payload: NewSeancePayload): { seance?: SeanceRecord; seances?: SeanceRecord[]; conflicts: ReturnType<typeof detectScheduleConflicts> } {
  const { communAvec = [], ...base } = payload;
  const refus = motifRefusPartenaire(base.ecId, base.classeId, communAvec);
  if (refus) return { conflicts: [{ type: "commun", seanceId: "", label: refus }] };
  const salle = getSalleById(base.salleId);
  const idPrincipal = `se-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const commun = communAvec.length > 0;
  const membres = [{ classeId: base.classeId, ecId: base.ecId }, ...communAvec];
  const seances: SeanceRecord[] = membres.map((m, i) => {
    const ec = getEcs().find((e) => e.id === m.ecId);
    const classe = getClasseById(m.classeId);
    return {
      id: i === 0 ? idPrincipal : `${idPrincipal}-${i}`,
      ec: ec?.libelle ?? "",
      ecId: m.ecId,
      classe: classe?.nom ?? "",
      classeId: m.classeId,
      jour: base.jour,
      semaineDu: base.semaineDu,
      heureDebut: base.heureDebut,
      heureFin: base.heureFin,
      salle: salle?.nom ?? "",
      salleId: base.salleId,
      prof: base.prof,
      profId: base.profId,
      type: base.type,
      annee: getAnneeActuelle(),
      ...(commun ? { seanceCommune: idPrincipal } : {}),
    };
  });
  const conflicts = conflitsDuGroupe(seances, new Set(seances.map((x) => x.id)));
  if (conflicts.length > 0) return { conflicts };

  store.seances.push(...seances);
  const classes = seances.map((x) => x.classe).join(" + ");
  seances.forEach((seance, i) => {
    notifierChangementEdt(
      seance,
      `Emploi du temps : ${seance.ec} le ${libelleCreneau(seance)} — ${seance.salle}${commun ? ` (cours commun ${classes})` : ""}`,
      `Nouveau créneau : ${seance.ec} — ${commun ? classes : seance.classe} — ${libelleCreneau(seance)} — ${seance.salle}`,
      [],
      {
        groupe: "edt-nouveaux-creneaux",
        etudiant: (nb) => `Emploi du temps : ${nb} nouveaux créneaux ajoutés — dernier : ${seance.ec} le ${libelleCreneau(seance)}`,
        prof: (nb) => `${nb} nouveaux créneaux à votre emploi du temps — dernier : ${seance.ec} — ${commun ? classes : seance.classe} — ${libelleCreneau(seance)}`,
      },
      i === 0,
    );
  });

  persist();
  return { seance: seances[0], seances, conflicts: [] };
}

export function updateSeancePosition(
  id: string,
  jour: number,
  heureDebut: string,
  heureFin: string,
): { ok: boolean; conflicts: ReturnType<typeof detectScheduleConflicts> } {
  const seance = store.seances.find((s) => s.id === id);
  if (!seance) return { ok: false, conflicts: [] };
  // Un cours commun se déplace pour toutes ses classes à la fois.
  const groupe = getSeancesDuGroupe(seance);

  // Un cahier de textes déjà soumis pour cette séance parle d'un jour/heure précis — la
  // déplacer casserait silencieusement ce lien (le cahier resterait daté de l'ancien créneau).
  if (groupe.some((g) => cahierSoumisPourSeance(g.id))) {
    return {
      ok: false,
      conflicts: [{
        type: "cahier",
        seanceId: id,
        label: "Un cahier de textes a déjà été soumis pour cette séance cette semaine — déplacement bloqué pour ne pas casser la cohérence",
      }],
    };
  }

  const conflicts = conflitsDuGroupe(groupe.map((g) => ({ ...g, jour, heureDebut, heureFin })), new Set(groupe.map((g) => g.id)));
  if (conflicts.length > 0) return { ok: false, conflicts };

  groupe.forEach((membre, i) => {
    const avant = libelleCreneau(membre);
    const finAvant = membre.heureFin;
    membre.jour = jour;
    membre.heureDebut = heureDebut;
    membre.heureFin = heureFin;
    const apres = libelleCreneau(membre);
    if (avant !== apres || finAvant !== heureFin) {
      notifierChangementEdt(
        membre,
        `Cours déplacé : ${membre.ec} — ${avant} → ${apres} (${membre.heureDebut}–${membre.heureFin}) — ${membre.salle}`,
        `Créneau déplacé : ${membre.ec} — ${groupe.map((g) => g.classe).join(" + ")} — ${avant} → ${apres} — ${membre.salle}`,
        [],
        undefined,
        i === 0,
      );
    }
  });
  store.seances = [...store.seances];
  persist();
  return { ok: true, conflicts: [] };
}

export interface ModifierSeancePayload {
  salleId: string;
  prof: string;
  profId?: string;
  jour: number;
  semaineDu: string;
  heureDebut: string;
  heureFin: string;
  type: string;
}

/** Modifie une séance planifiée (date, horaire, salle, professeur, type) : mêmes contrôles de
 * conflit qu'à la création, et étudiants + professeur(s) prévenus de ce qui change. Un cours
 * commun change pour toutes ses classes à la fois. */
export function modifierSeance(
  id: string,
  patch: ModifierSeancePayload,
  acteurId: string,
): { ok: boolean; conflicts: ReturnType<typeof detectScheduleConflicts> } {
  const seance = store.seances.find((s) => s.id === id);
  if (!seance) return { ok: false, conflicts: [] };
  const groupe = getSeancesDuGroupe(seance);
  if (groupe.some((g) => cahierSoumisPourSeance(g.id))) {
    return { ok: false, conflicts: [{ type: "cahier", seanceId: id, label: "Un cahier de textes a déjà été soumis pour cette séance — elle ne peut plus être modifiée" }] };
  }
  const salle = getSalleById(patch.salleId);
  const conflicts = conflitsDuGroupe(groupe.map((g) => ({ ...g, ...patch, salle: salle?.nom })), new Set(groupe.map((g) => g.id)));
  if (conflicts.length > 0) return { ok: false, conflicts };

  const avant = { ...seance };
  // Même enseignant resaisi sans identifiant : on garde le lien existant plutôt que de le perdre.
  if (!patch.profId && avant.profId && patch.prof.trim().toLowerCase() === avant.prof.trim().toLowerCase()) {
    patch = { ...patch, profId: avant.profId };
  }
  const changements: string[] = [];
  const creneauAvant = `${libelleCreneau(avant)}–${avant.heureFin}`;
  for (const membre of groupe) Object.assign(membre, { ...patch, salle: salle?.nom ?? membre.salle });
  const creneauApres = `${libelleCreneau(seance)}–${seance.heureFin}`;
  if (creneauAvant !== creneauApres) changements.push(`${creneauAvant} → ${creneauApres}`);
  if (avant.salleId !== seance.salleId) changements.push(`salle ${avant.salle} → ${seance.salle}`);
  const changeProf = avant.profId && seance.profId
    ? avant.profId !== seance.profId
    : avant.prof.trim().toLowerCase() !== seance.prof.trim().toLowerCase();
  if (changeProf) changements.push(`professeur ${avant.prof} → ${seance.prof}`);
  if (avant.type !== seance.type) changements.push(`type ${avant.type} → ${seance.type}`);
  store.seances = [...store.seances];
  logAudit(acteurId, "modifier_seance", "seance", id, changements.join(" ; "));
  if (changements.length > 0) {
    const detail = changements.join(" ; ");
    const classes = groupe.map((g) => g.classe).join(" + ");
    groupe.forEach((membre, i) => notifierChangementEdt(
      membre,
      `Cours modifié : ${membre.ec} — ${detail}`,
      `Séance modifiée : ${membre.ec} — ${classes} — ${detail}`,
      changeProf ? [avant] : [],
      undefined,
      i === 0,
    ));
  }
  persist();
  return { ok: true, conflicts: [] };
}

/** Annule une séance planifiée : elle disparaît de l'emploi du temps et les étudiants comme le
 * professeur sont prévenus, avec le motif s'il est donné. Refusé si un cahier a déjà été soumis
 * (la séance a eu lieu). Un cours commun est annulé pour toutes ses classes, ou, avec
 * `seulementCetteClasse`, pour cette classe seulement (les autres gardent le cours). */
export function annulerSeance(
  id: string,
  motif: string,
  acteurId: string,
  options: { seulementCetteClasse?: boolean } = {},
): { ok: boolean; reason?: string } {
  const seance = store.seances.find((s) => s.id === id);
  if (!seance) return { ok: false, reason: "Séance introuvable." };
  const groupe = getSeancesDuGroupe(seance);
  const annulees = options.seulementCetteClasse ? [seance] : groupe;
  // Un cours commun qui a eu lieu pour une classe a eu lieu pour toutes : le retirer à une seule
  // changerait aussi la classe qui en est payée.
  if (groupe.some((g) => cahierSoumisPourSeance(g.id))) return { ok: false, reason: "Un cahier de textes a déjà été soumis pour cette séance : elle a eu lieu et ne peut plus être annulée." };
  const ids = new Set(annulees.map((g) => g.id));
  // Les autres classes gardent le cours commun (même clé). La dernière restante redevient une
  // séance ordinaire : ici tout de suite ; avec Supabase, la base le fait en retirant la séance
  // (changer sa clé avant ce retrait l'opposerait à la séance encore enregistrée), puis on relit.
  const restantes = groupe.filter((g) => !ids.has(g.id));
  if (restantes.length === 1 && !modeSupabase) delete restantes[0].seanceCommune;
  // Brouillons de cahier de ces séances : ils n'ont plus d'objet.
  store.cahiers = store.cahiers.filter((c) => !ids.has(c.seanceId));
  store.seances = store.seances.filter((s) => !ids.has(s.id));
  const suffixe = motif.trim() ? ` Motif : ${motif.trim()}.` : "";
  annulees.forEach((membre, i) => notifierChangementEdt(
    membre,
    `Cours annulé : ${membre.ec} du ${libelleCreneau(membre)} — ${membre.salle}.${suffixe}`,
    `Séance annulée : ${membre.ec} — ${annulees.map((g) => g.classe).join(" + ")} — ${libelleCreneau(membre)}.${suffixe}`,
    [],
    undefined,
    i === 0,
  ));
  logAudit(acteurId, "annuler_seance", "seance", id, `${seance.ec} ${annulees.map((g) => g.classe).join(" + ")} ${libelleCreneau(seance)}${suffixe}`);
  persist();
  if (restantes.length === 1 && modeSupabase) void rechargerTables(["seances"]);
  return { ok: true };
}

/** Duplique toutes les séances d'une semaine vers une autre — le point de départ du travail
 * hebdomadaire de l'administration (le vendredi, pour la semaine suivante) : on ne repart
 * jamais d'une grille vide, on copie la semaine précédente puis on ajuste. Les cours communs
 * restent communs (avec une nouvelle clé par cours copié). */
export function dupliquerSemaine(sourceSemaineDu: string, targetSemaineDu: string): number {
  const source = store.seances.filter((s) => s.semaineDu === sourceSemaineDu);
  const nouveauxIds = new Map(source.map((s) => [s.id, `se-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`]));
  // Chaque cours commun copié reçoit sa propre clé : l'identifiant de la copie de sa première séance.
  const nouvellesCles = new Map<string, string>();
  for (const s of [...source].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (s.seanceCommune && !nouvellesCles.has(s.seanceCommune)) nouvellesCles.set(s.seanceCommune, nouveauxIds.get(s.id)!);
  }
  const copies = source.map((s) => {
    const cle = s.seanceCommune && source.some((o) => o.id !== s.id && o.seanceCommune === s.seanceCommune) ? nouvellesCles.get(s.seanceCommune) : undefined;
    const copie: SeanceRecord = { ...s, id: nouveauxIds.get(s.id)!, semaineDu: targetSemaineDu };
    if (cle) copie.seanceCommune = cle;
    else delete copie.seanceCommune;
    return copie;
  });
  // Nouvelle référence de tableau : useSeances()/useSyncExternalStore compare par Object.is et
  // ne re-rend pas si un simple push() renvoie la même référence de tableau.
  store.seances = [...store.seances, ...copies];
  if (source.length > 0) persist();
  return source.length;
}

export function getStudentRequests(): StudentRequestRecord[] {
  return store.requests;
}

/** Demande telle que la base la range : la pièce jointe à plat (nom, type, fichier). */
export interface DemandeLigne extends Omit<StudentRequestRecord, "pieceJointe"> {
  pieceNom?: string;
  pieceType?: string;
  piece?: string;
}

export function getDemandesLignes(): DemandeLigne[] {
  return store.requests.map(({ pieceJointe, ...d }) => ({ ...d, pieceNom: pieceJointe?.nom, pieceType: pieceJointe?.type, piece: pieceJointe?.dataUrl }));
}

/** Demandes de la base (avec Supabase) : toutes pour l'administration, les siennes pour un étudiant. */
export function remplacerDemandes(lignes: DemandeLigne[]) {
  store.requests = lignes
    .map(({ pieceNom, pieceType, piece, ...d }) => ({ ...d, pieceJointe: piece ? { nom: pieceNom ?? "", type: pieceType ?? "", dataUrl: piece } : undefined }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  persist();
}

export function addStudentRequest(payload: Omit<StudentRequestRecord, "id" | "createdAt" | "updatedAt" | "status">): StudentRequestRecord {
  // Une seule demande en cours de traitement par absence ou par note : un doublon encombrerait
  // la file du secrétariat et resterait « Nouveau » une fois l'original traité.
  if (payload.type === "justificatif_absence" && !payload.absenceCahierId) throw new Error("Choisissez l'absence à justifier.");
  if (payload.type === "reclamation_note" && !payload.noteId) throw new Error("Choisissez la note contestée.");
  const enCours = store.requests.filter((r) => r.studentId === payload.studentId && (r.status === "nouveau" || r.status === "en_cours"));
  if (payload.type === "justificatif_absence" && payload.absenceCahierId && enCours.some((r) => r.type === "justificatif_absence" && r.absenceCahierId === payload.absenceCahierId)) {
    throw new Error("Un justificatif pour cette absence est déjà en cours de traitement.");
  }
  if (payload.type === "reclamation_note" && payload.noteId && enCours.some((r) => r.type === "reclamation_note" && r.noteId === payload.noteId)) {
    throw new Error("Une réclamation sur cette note est déjà en cours de traitement.");
  }
  const now = new Date().toISOString();
  const req: StudentRequestRecord = {
    id: `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: now,
    updatedAt: now,
    status: "nouveau",
    ...payload,
  };
  store.requests = [req, ...store.requests];
  // Avec Supabase, la base prévient elle-même le secrétariat (les comptes qui ont la page « Demandes »).
  const admin = modeSupabase ? undefined : store.users.find((u) => u.role === "admin");
  if (admin) pushNotificationLocale(admin.id, `Nouvelle demande étudiant: ${req.subject}`);
  const auteur = store.users.find((u) => u.linkedId === payload.studentId && u.role === "student");
  if (auteur) logAudit(auteur.id, "create_request", "request", req.id, req.subject);
  persist();
  return req;
}

/** Annulation par l'étudiant lui-même — uniquement tant que le secrétariat ne s'en est pas encore
 * saisi ("nouveau"). Une demande déjà prise en charge, validée ou rejetée n'est plus annulable
 * par l'étudiant : il doit passer par la messagerie pour toute modification à ce stade. */
export function cancelStudentRequest(id: string, studentId: string): void {
  const req = store.requests.find((r) => r.id === id);
  if (!req || req.studentId !== studentId || req.status !== "nouveau") return;
  req.status = "annule";
  req.updatedAt = new Date().toISOString();
  const auteur = store.users.find((u) => u.linkedId === studentId && u.role === "student");
  if (auteur) logAudit(auteur.id, "cancel_request", "request", req.id, req.subject);
  persist();
}

/** Valider une demande "demande_rallonge" exige que handledBy soit un validateur réellement
 * désigné (communicationRolesStore, rôle "validateur_rallonge") — jamais une validation de
 * complaisance. Une fois validée, elle crée une vraie DerogationPaiementRecord (Finance) à partir
 * de la portée et de la date de fin demandées par l'étudiant, avec le solde dû réellement constaté
 * au moment de la validation — connecte Communication → Finance sans étape manuelle intermédiaire. */
export function updateStudentRequestStatus(id: string, status: StudentRequestRecord["status"], handledBy: string, resolution?: string) {
  const req = store.requests.find((r) => r.id === id);
  if (!req || req.status === "annule") return;
  if (req.status === "valide" || req.status === "rejete") throw new Error("Cette demande est déjà traitée : elle ne change plus.");
  if (status === "valide" && req.type === "demande_rallonge" && !estAutorise("validateur_rallonge", handledBy)) {
    throw new Error("Seul un validateur désigné (Paramétrage communication) peut approuver une demande de rallonge.");
  }
  req.status = status;
  req.updatedAt = new Date().toISOString();
  req.handledBy = handledBy;
  req.resolution = resolution;

  // Justificatif accepté : l'absence visée devient réellement justifiée (assiduité, heures non
  // justifiées, portail de l'étudiant), sans ressaisie dans « Nouvelle assiduité ».
  if (status === "valide" && req.type === "justificatif_absence" && req.absenceCahierId) {
    const motif = [resolution?.trim(), req.pieceJointe ? `pièce : ${req.pieceJointe.nom}` : ""].filter(Boolean).join(" — ");
    justifierPresenceCahier(req.absenceCahierId, req.studentId, motif || `Justifiée (demande « ${req.subject} »)`, true);
  }

  if (status === "valide" && req.type === "demande_rallonge") {
    const etudiant = store.etudiants.find((e) => e.id === req.studentId);
    const personnel = store.users.find((u) => u.id === handledBy);
    if (etudiant && req.porteeRallonge && req.dateFinSouhaitee) {
      genererDerogation({
        etudiantId: etudiant.id,
        etudiantLabel: `${etudiant.prenom} ${etudiant.nom}`,
        soldeDuConstate: etudiant.soldeDu,
        portee: req.porteeRallonge,
        motif: `Rallonge accordée suite à la demande "${req.subject}"${resolution ? " — " + resolution : ""}`,
        personnelId: handledBy,
        personnelLabel: personnel?.displayName ?? handledBy,
        dateDebut: new Date().toISOString().slice(0, 10),
        dateFin: req.dateFinSouhaitee,
      });
    }
  }

  // Avec Supabase, la base prévient elle-même l'étudiant de la prise en charge et de la décision.
  const studentUser = modeSupabase ? undefined : store.users.find((u) => u.linkedId === req.studentId && u.role === "student");
  const etat = status === "valide" ? "a été acceptée" : status === "rejete" ? "a été refusée" : status === "en_cours" ? "est en cours de traitement" : "a été mise à jour";
  if (studentUser) pushNotificationLocale(studentUser.id, `Votre demande « ${req.subject} » ${etat}${resolution?.trim() ? ` : ${resolution.trim()}` : "."}`);
  logAudit(handledBy, "update_request", "request", id, status);
  persist();
}

/** Relie à la demande l'attestation générée pour y répondre (lien visible des deux côtés). */
export function rattacherAttestationDemande(id: string, attestationId: string, numero: string): void {
  const req = store.requests.find((r) => r.id === id);
  if (!req) return;
  req.attestationId = attestationId;
  req.attestationNumero = numero;
  persist();
}

export function getMessagesForUser(userId: string): MessageRecord[] {
  return store.messages
    .filter((m) => m.toUserId === userId || m.fromUserId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getMessages(): MessageRecord[] {
  return store.messages;
}

/** Messages de la base (avec Supabase) : ceux que ce compte a envoyés ou reçus. */
export function remplacerMessages(records: MessageRecord[]) {
  store.messages = [...records].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  persist();
}

/** Professeurs (comptes actifs) qui enseignent réellement dans une classe : un créneau d'emploi du
 * temps, une évaluation, ou la responsabilité d'un EC de la filière et du niveau de la classe —
 * rattachés par identifiant, ou à défaut par le nom complet (anciennes données). */
export function comptesProfsDeLaClasse(classeId: string): UserAccountRecord[] {
  const norm = (x: string) => x.trim().toLowerCase().replace(/\s+/g, " ");
  const ids = new Set<string>();
  const noms = new Set<string>();
  const ajouter = (id: string | undefined, nom: string | undefined) => {
    if (id) ids.add(id);
    else if (nom?.trim()) noms.add(norm(nom));
  };
  for (const se of store.seances) if (se.classeId === classeId) ajouter(se.profId, se.prof);
  for (const ev of getEvaluations()) if (ev.classeId === classeId) ajouter(ev.professeurId, ev.professeur);
  const classe = getClasseById(classeId);
  if (classe) {
    const ueIds = new Set(getUes().filter((u) => u.filiereId === classe.filiereId && u.niveau === classe.niveau && ueConcerneClasse(u, classe)).map((u) => u.id));
    for (const ec of getEcs()) if (ueIds.has(ec.ueId)) ajouter(ec.responsableId, ec.responsable);
  }
  return store.users.filter((u) => {
    if (u.role !== "teacher" || u.actif === false) return false;
    if (u.linkedId && ids.has(u.linkedId)) return true;
    const nom = norm(u.displayName);
    const inverse = nom.split(" ").reverse().join(" ");
    return noms.has(nom) || noms.has(inverse);
  });
}

/** Destinataires qu'un étudiant peut choisir pour un nouveau message : l'administration (scolarité,
 * caisse…) et les professeurs de sa classe — pas les autres professeurs de l'établissement. */
export function contactsMessagerieEtudiant(userId: string): UserAccountRecord[] {
  const compte = store.users.find((u) => u.id === userId);
  const etudiant = compte?.linkedId ? store.etudiants.find((e) => e.id === compte.linkedId) : undefined;
  const admins = store.users.filter((u) => u.role === "admin" && u.actif !== false && u.id !== userId);
  return [...admins, ...(etudiant?.classeId ? comptesProfsDeLaClasse(etudiant.classeId) : [])];
}

export function sendMessage(fromUserId: string, toUserId: string, subject: string, content: string): MessageRecord {
  // Un étudiant écrit à l'administration et aux professeurs de sa classe ; il peut toujours répondre
  // à quelqu'un qui lui a écrit le premier (conversation déjà ouverte).
  const auteur = store.users.find((u) => u.id === fromUserId);
  if (auteur?.role === "student") {
    const autorise = contactsMessagerieEtudiant(fromUserId).some((u) => u.id === toUserId);
    const conversationOuverte = store.messages.some((m) => m.fromUserId === toUserId && m.toUserId === fromUserId);
    if (!autorise && !conversationOuverte) {
      throw new Error("Vous pouvez écrire à l'administration et aux professeurs de votre classe uniquement.");
    }
  }
  const msg: MessageRecord = {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    fromUserId,
    toUserId,
    subject,
    content,
    createdAt: new Date().toISOString(),
    read: false,
  };
  store.messages.unshift(msg);
  // Avec Supabase, la base prévient elle-même le destinataire, sur son poste.
  if (!modeSupabase) pushNotificationLocale(toUserId, `Nouveau message: ${subject}`);
  logAudit(fromUserId, "send_message", "message", msg.id, `to:${toUserId}`);
  persist();
  return msg;
}

export function markMessageAsRead(messageId: string, userId: string) {
  const msg = store.messages.find((m) => m.id === messageId && m.toUserId === userId);
  if (!msg) return;
  msg.read = true;
  persist();
}

export function getNotificationsByUser(userId: string): NotificationRecord[] {
  return store.notifications
    .filter((n) => n.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getNotifications(): NotificationRecord[] {
  return store.notifications;
}

/** Une notification venue de la base a un numéro ; celles créées sur ce poste, un « nt-… ». */
export const estNotificationDeLaBase = (n: Pick<NotificationRecord, "id">) => /^\d+$/.test(n.id);

/** Notifications de la base (avec Supabase) : celles du compte connecté. Celles que l'application
 * crée encore sur ce poste (familles pas encore envoyées par la base) sont gardées. */
export function remplacerNotifications(records: NotificationRecord[]) {
  store.notifications = [...records, ...store.notifications.filter((n) => !estNotificationDeLaBase(n))];
  persist();
}

export function markNotificationRead(notificationId: string, userId: string) {
  const n = store.notifications.find((x) => x.id === notificationId && x.userId === userId);
  if (!n) return;
  if (!n.read) n.readAt = new Date().toISOString();
  n.read = true;
  persist();
}

export function markAllNotificationsRead(userId: string) {
  let changed = false;
  for (const n of store.notifications) {
    if (n.userId === userId && !n.read) {
      n.read = true;
      n.readAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) persist();
}

export function archiveNotification(notificationId: string, userId: string, archived = true) {
  const n = store.notifications.find((x) => x.id === notificationId && x.userId === userId);
  if (!n) return;
  n.archived = archived;
  if (archived && !n.read) {
    n.read = true;
    n.readAt = new Date().toISOString();
  }
  persist();
}

export function getAuditLogs(): AuditLogRecord[] {
  return store.auditLogs;
}

export function getCahiers(): CahierSeanceRecord[] {
  if (!cahiersCache) {
    cahiersCache = store.cahiers.map(normalizeCahier);
  }
  return cahiersCache;
}

/** Cahiers tels qu'enregistrés (sans les compléments d'affichage de normalizeCahier) : ce qui part
 * vers la base et en revient. */
export function getCahiersEnregistres(): CahierSeanceRecord[] {
  return store.cahiers;
}

/** Années dont les cahiers (avec leur appel et leurs fichiers) sont chargés depuis la base, en plus
 * de l'année en cours : celles qu'un écran a demandées (délibération d'une année passée…). */
const anneesCahiersDemandees = new Set<string>();

/** Années de cahiers à lire dans la base (avec Supabase) ; aucune année en cours : toutes. */
export function getAnneesCahiersChargees(): string[] | undefined {
  const actuelle = getAnneeActuelle();
  return actuelle ? [actuelle, ...[...anneesCahiersDemandees].filter((a) => a !== actuelle)] : undefined;
}

/** Charge depuis la base les cahiers d'une année passée, si ce n'est déjà fait. Avec Supabase, seuls
 * ceux de l'année en cours le sont à la connexion. */
export function demanderCahiersAnnee(annee: string | undefined): void {
  if (!modeSupabase || !annee || annee === getAnneeActuelle() || anneesCahiersDemandees.has(annee)) return;
  anneesCahiersDemandees.add(annee);
  void rechargerTables(["cahiers"]);
}

/** Cahiers de la base (avec Supabase) : ceux que ce compte lit, des années chargées. L'appel et les
 * fichiers arrivent ensuite (remplacerPresencesCahiers, remplacerFichiersCahiers). */
export function remplacerCahiers(records: CahierSeanceRecord[]) {
  store.cahiers = records;
  persist();
}

/** Présence d'un étudiant relevée dans un cahier (table presences), dans l'ordre de l'appel. */
export interface PresenceCahierRecord {
  id: string;
  cahierId: string;
  etudiantId: string;
  nom: string;
  statut: CahierPresenceEntry["statut"];
  justification?: string;
  retardMinutes?: number;
  ordre: number;
}

export function getPresencesCahiers(): PresenceCahierRecord[] {
  return store.cahiers.flatMap((c) => (c.presences ?? []).map((p, ordre) => ({
    id: `${c.id}:${p.etudiantId}`,
    cahierId: c.id,
    etudiantId: p.etudiantId,
    nom: p.nom,
    statut: p.statut,
    justification: p.justification,
    retardMinutes: p.retardMinutes,
    ordre,
  })));
}

/** Présences de la base : un étudiant ne reçoit que les siennes. */
export function remplacerPresencesCahiers(presences: PresenceCahierRecord[]) {
  const parCahier = new Map<string, PresenceCahierRecord[]>();
  for (const p of presences) parCahier.set(p.cahierId, [...(parCahier.get(p.cahierId) ?? []), p]);
  store.cahiers = store.cahiers.map((c) => {
    const appel = (parCahier.get(c.id) ?? []).sort((a, b) => a.ordre - b.ordre)
      .map(({ etudiantId, nom, statut, justification, retardMinutes }) => ({ etudiantId, nom, statut, justification, retardMinutes }));
    return {
      ...c,
      presences: appel,
      absents: appel.filter((p) => p.statut === "absent").map((p) => p.etudiantId),
      retards: appel.filter((p) => p.statut === "retard").map((p) => p.etudiantId),
    };
  });
  persist();
}

/** Photo du tableau ou pièce jointe d'un cahier (table cahiers_fichiers). */
export interface FichierCahierRecord {
  id: string;
  cahierId: string;
  genre: "photo" | "piece";
  ordre: number;
  nom: string;
  type: string;
  tailleKo?: number;
  ref?: string;
  /** Contenu choisi sur ce poste, ou lien signé de l'espace de fichiers. */
  fichier?: string;
}

export function getFichiersCahiers(): FichierCahierRecord[] {
  return store.cahiers.flatMap((c) => [
    ...(c.photosTableau ?? []).map((fichier, ordre) => ({
      id: `${c.id}:photo:${ordre}`, cahierId: c.id, genre: "photo" as const, ordre, nom: `Photo ${ordre + 1}`, type: "", fichier,
    })),
    ...(c.piecesJointes ?? []).map((pj, ordre) => ({
      id: `${c.id}:piece:${pj.id}`, cahierId: c.id, genre: "piece" as const, ordre, nom: pj.nom, type: pj.type, tailleKo: pj.tailleKo,
      ref: pj.ref || undefined, fichier: pj.dataUrl,
    })),
  ]);
}

export function remplacerFichiersCahiers(fichiers: FichierCahierRecord[]) {
  const parCahier = new Map<string, FichierCahierRecord[]>();
  for (const f of fichiers) parCahier.set(f.cahierId, [...(parCahier.get(f.cahierId) ?? []), f]);
  store.cahiers = store.cahiers.map((c) => {
    const siens = (parCahier.get(c.id) ?? []).sort((a, b) => a.ordre - b.ordre);
    return {
      ...c,
      photosTableau: siens.filter((f) => f.genre === "photo" && f.fichier).map((f) => f.fichier as string),
      piecesJointes: siens.filter((f) => f.genre === "piece").map((f) => ({
        id: f.id.slice(`${c.id}:piece:`.length), nom: f.nom, type: f.type, tailleKo: f.tailleKo, ref: f.ref ?? "", dataUrl: f.fichier,
      })),
    };
  });
  persist();
}

export function getCahierById(id: string): CahierSeanceRecord | undefined {
  const row = store.cahiers.find((c) => c.id === id);
  return row ? normalizeCahier(row) : undefined;
}

function normalizeCahier(c: CahierSeanceRecord): CahierSeanceRecord {
  const absents = c.absents ?? [];
  const retards = c.retards ?? [];
  const resume = c.resume || c.activite || "";
  const presences = c.presences?.length
    ? c.presences
    : [
        ...absents.map((id) => ({ etudiantId: id, nom: id, statut: "absent" as const })),
        ...retards.map((id) => ({ etudiantId: id, nom: id, statut: "retard" as const })),
      ];
  return {
    ...c,
    annee: c.annee || getAnneeActuelle(),
    semestre: c.semestre || "",
    departement: c.departement || "Études",
    filiere: c.filiere || "",
    filiereId: c.filiereId || "",
    niveau: c.niveau || "",
    ue: c.ue || "",
    ueId: c.ueId || "",
    ecId: c.ecId || "",
    salle: c.salle || "",
    salleId: c.salleId || "",
    heureDebut: c.heureDebut || "",
    heureFin: c.heureFin || "",
    typeSeance: c.typeSeance || "CM",
    sujet: c.sujet || resume.slice(0, 80),
    resume,
    activite: resume,
    competences: c.competences || "",
    liensExternes: c.liensExternes || [],
    photosTableau: c.photosTableau || [],
    piecesJointes: c.piecesJointes || [],
    presences,
    absents,
    retards,
    tauxPresence: c.tauxPresence ?? 0,
    etatSeance: c.etatSeance || "realisee",
    travail: c.travail,
    evaluation: c.evaluation,
  };
}

export function durationHours(debut: string, fin: string): number {
  const [sh, sm] = debut.split(":").map(Number);
  const [eh, em] = fin.split(":").map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return 2;
  return Math.max(0, (eh * 60 + em - (sh * 60 + sm)) / 60);
}

export function getCahierStatsForEc(ecId: string): {
  heuresEffectuees: number;
  heuresRestantes: number;
  vht: number;
  pctProgramme: number;
  seancesRealisees: number;
  tauxPresenceMoyen: number;
} {
  const ec = getEcs().find((e) => e.id === ecId);
  const vht = ec?.vht ?? 0;
  const done = store.cahiers
    .map(normalizeCahier)
    .filter((c) => c.ecId === ecId && c.etatSeance === "realisee" && (c.statut === "soumis" || c.statut === "valide"));
  const heuresEffectuees = done.reduce((s, c) => s + durationHours(c.heureDebut, c.heureFin), 0);
  const tauxPresenceMoyen = done.length
    ? done.reduce((s, c) => s + (c.tauxPresence || 0), 0) / done.length
    : 0;
  return {
    heuresEffectuees: Math.round(heuresEffectuees * 10) / 10,
    heuresRestantes: Math.max(0, Math.round((vht - heuresEffectuees) * 10) / 10),
    vht,
    pctProgramme: vht > 0 ? Math.min(100, Math.round((heuresEffectuees / vht) * 100)) : 0,
    seancesRealisees: done.length,
    tauxPresenceMoyen: Math.round(tauxPresenceMoyen * 10) / 10,
  };
}

export interface CahierSubmitPayload {
  seanceId: string;
  prof: string;
  date?: string;
  sujet: string;
  resume: string;
  competences?: string;
  liensExternes?: string[];
  photosTableau?: string[];
  piecesJointes?: CahierAttachment[];
  presences: CahierPresenceEntry[];
  travail?: CahierTravail;
  evaluation?: CahierEvaluation;
  etatSeance: "preparee" | "realisee" | "annulee";
  motifAnnulation?: string;
  asDraft?: boolean;
  cahierId?: string;
}

/** Date réelle d'une séance : le lundi de sa semaine + son jour (1 = lundi … 6 = samedi). */
export function dateDeLaSeance(seance: Pick<SeanceRecord, "semaineDu" | "jour">): string {
  const d = new Date(`${seance.semaineDu}T12:00:00`);
  d.setDate(d.getDate() + (seance.jour - 1));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Cahier « de secours » saisi par l'administration faute de cahier du professeur
 * (creerCahierSecoursAdmin) : le vrai cahier du professeur reste prioritaire sur lui. */
function estCahierSecours(c: Pick<CahierSeanceRecord, "sujet" | "resume">): boolean {
  return !c.sujet && c.resume.startsWith("Assiduité saisie par l'administration");
}

/** Un cahier décrit la séance réellement tenue : à sa date, une seule fois, et jamais à l'avance.
 * Lève une erreur au motif lisible sinon. */
function controlerCahier(seance: SeanceRecord, payload: Pick<CahierSubmitPayload, "seanceId" | "date" | "asDraft" | "etatSeance" | "cahierId">): void {
  const dateSeance = dateDeLaSeance(seance);
  const dateCahier = payload.date || dateSeance;
  const dateFr = (iso: string) => iso.split("-").reverse().join("/");
  if (dateCahier !== dateSeance) {
    throw new Error(`La date du cahier doit être celle de la séance : le ${dateFr(dateSeance)}.`);
  }
  const aujourdHui = new Date().toISOString().slice(0, 10);
  if (!payload.asDraft && payload.etatSeance === "realisee" && dateCahier > aujourdHui) {
    throw new Error(`La séance du ${dateFr(dateCahier)} n'a pas encore eu lieu : enregistrez-la comme « préparée » ou en brouillon.`);
  }
  const dejaSoumis = store.cahiers.find((c) =>
    c.id !== payload.cahierId && c.seanceId === payload.seanceId && c.date === dateCahier &&
    c.statut !== "brouillon" && c.statut !== "rejete" && !estCahierSecours(c),
  );
  if (dejaSoumis) {
    throw new Error(`Un cahier a déjà été soumis pour cette séance${seance.seanceCommune ? ` (${seance.classe})` : ""} le ${dateFr(dateCahier)} : ouvrez-le pour le modifier.`);
  }
}

export function submitCahierSeance(payload: CahierSubmitPayload): CahierSeanceRecord {
  const seance = store.seances.find((s) => s.id === payload.seanceId);
  if (!seance) throw new Error("Séance introuvable");
  controlerCahier(seance, payload);

  const ec = getEcs().find((e) => e.id === seance.ecId);
  const ue = getUes().find((u) => u.id === ec?.ueId);
  const classe = getClasseById(seance.classeId);
  const salle = getSalleById(seance.salleId);

  // Un retard compte comme une présence (règle UCAO, voir estPresentALaSeance).
  const presents = payload.presences.filter((p) => p.statut === "present" || p.statut === "retard").length;
  const total = payload.presences.length || 1;
  const tauxPresence = Math.round((presents / total) * 1000) / 10;
  const absents = payload.presences.filter((p) => p.statut === "absent").map((p) => p.etudiantId);
  const retards = payload.presences.filter((p) => p.statut === "retard").map((p) => p.etudiantId);

  const base: CahierSeanceRecord = {
    id: payload.cahierId || `cah-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    seanceId: payload.seanceId,
    annee: seance.annee || getAnneeActuelle(),
    semestre: ue?.semestre || "",
    departement: "Direction des études",
    filiere: classe?.filiere || ue?.filiere || "",
    filiereId: classe?.filiereId || ue?.filiereId || "",
    niveau: classe?.niveau || ue?.niveau || "",
    ue: ue ? `${ue.code} — ${ue.libelle}` : "",
    ueId: ue?.id || "",
    ec: ec ? `${ec.code} — ${ec.libelle}` : seance.ec,
    ecId: seance.ecId,
    classeId: seance.classeId,
    classe: seance.classe,
    prof: payload.prof,
    profId: seance.profId,
    salle: salle?.nom || seance.salle,
    salleId: seance.salleId,
    date: payload.date || new Date().toISOString().slice(0, 10),
    heureDebut: seance.heureDebut,
    heureFin: seance.heureFin,
    typeSeance: seance.type,
    sujet: payload.sujet,
    resume: payload.resume,
    activite: payload.resume,
    competences: payload.competences || "",
    liensExternes: payload.liensExternes || [],
    photosTableau: payload.photosTableau || [],
    piecesJointes: payload.piecesJointes || [],
    presences: payload.presences,
    absents,
    retards,
    tauxPresence,
    travail: payload.travail,
    evaluation: payload.evaluation,
    etatSeance: payload.etatSeance,
    motifAnnulation: payload.motifAnnulation,
    statut: payload.asDraft ? "brouillon" : "soumis",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const existingIdx = store.cahiers.findIndex((c) => c.id === base.id || (!payload.cahierId && c.seanceId === payload.seanceId && c.date === base.date && c.statut === "brouillon"));
  if (existingIdx >= 0) {
    base.id = store.cahiers[existingIdx].id;
    base.createdAt = store.cahiers[existingIdx].createdAt;
    // Un cahier rejeté puis corrigé garde la trace de qui l'a rejeté (le professeur n'y touche pas).
    base.validatedBy = store.cahiers[existingIdx].validatedBy;
    store.cahiers[existingIdx] = base;
  } else {
    store.cahiers.unshift(base);
  }

  // Avec Supabase, la base prévient elle-même l'administration et les étudiants absents.
  if (!payload.asDraft && !modeSupabase) {
    const admin = store.users.find((u) => u.role === "admin");
    if (admin) pushNotification(admin.id, `Cahier de texte soumis : ${base.ec} — ${base.classe} (${base.date.split("-").reverse().join("/")})`);

    const notifAbsence = getNotificationEvenementielleParCode("NOTIFICATION_ABSENCE");
    if (notifAbsence?.actif && notifAbsence.envoyerEtudiant) {
      for (const etudiantId of absents) {
        const studentUser = store.users.find((u) => u.linkedId === etudiantId && u.role === "student");
        if (studentUser) pushNotification(studentUser.id, `Absence constatée en ${base.ec} le ${base.date.split("-").reverse().join("/")}`);
      }
    }
  }
  persist();
  return normalizeCahier(base);
}

export interface CahierCoursCommunPayload extends Omit<CahierSubmitPayload, "presences" | "cahierId"> {
  /** Appel de chaque classe, par séance du cours commun. */
  presencesParSeance: Record<string, CahierPresenceEntry[]>;
  /** Cahier déjà commencé (brouillon, rejeté) de chaque classe. */
  cahierIdsParSeance?: Record<string, string | undefined>;
}

/** Cours commun : un seul formulaire, un cahier par classe (même contenu, l'appel de la classe),
 * pour que l'assiduité et les heures restent suivies classe par classe. Rien n'est enregistré si
 * le cahier d'une des classes est refusé. */
export function submitCahierCoursCommun(payload: CahierCoursCommunPayload): CahierSeanceRecord[] {
  const seance = store.seances.find((s) => s.id === payload.seanceId);
  if (!seance) throw new Error("Séance introuvable");
  const { presencesParSeance, cahierIdsParSeance = {}, ...contenu } = payload;
  const groupe = getSeancesDuGroupe(seance);
  for (const membre of groupe) controlerCahier(membre, { ...contenu, seanceId: membre.id, cahierId: cahierIdsParSeance[membre.id] });
  return groupe.map((membre) => submitCahierSeance({
    ...contenu,
    seanceId: membre.id,
    presences: presencesParSeance[membre.id] ?? [],
    cahierId: cahierIdsParSeance[membre.id],
  }));
}

/** Cahiers des autres classes du même cours commun, à la même date, en attente de décision. */
function cahiersFreres(row: CahierSeanceRecord): CahierSeanceRecord[] {
  const seance = store.seances.find((x) => x.id === row.seanceId);
  if (!seance?.seanceCommune) return [];
  const ids = new Set(getSeancesDuGroupe(seance).map((g) => g.id).filter((sid) => sid !== row.seanceId));
  return store.cahiers.filter((c) => ids.has(c.seanceId) && c.date === row.date && c.statut === "soumis" && !estCahierSecours(c));
}

/** Nombre de cahiers des autres classes du cours commun validés ou rejetés avec celui-ci. */
export function nombreCahiersFreres(id: string): number {
  const row = store.cahiers.find((c) => c.id === id);
  return row ? cahiersFreres(row).length : 0;
}

/** Renvoie le pointage créé automatiquement (séance réalisée validée), s'il y en a un. Un cours
 * commun est validé (ou rejeté) pour toutes ses classes à la fois ; le professeur n'est payé
 * qu'une fois (séance de plus petit identifiant). */
export function validateCahier(id: string, actorUserId: string, approve: boolean): { volumePointe: number } | undefined {
  const row = store.cahiers.find((c) => c.id === id);
  if (!row) return undefined;
  const freres = cahiersFreres(row);
  for (const c of [row, ...freres]) {
    c.statut = approve ? "valide" : "rejete";
    c.validatedBy = actorUserId;
  }
  const seance = store.seances.find((x) => x.id === row.seanceId);
  const profId = row.profId ?? seance?.profId;
  const teacher = compteProfDeSeance({ prof: row.prof, profId });
  if (modeSupabase) {
    // La base crée elle-même le pointage et prévient le professeur ; l'écran le reçoit juste après.
    for (const c of [row, ...freres]) logAudit(actorUserId, approve ? "validate_cahier" : "reject_cahier", "cahier", c.id);
    persist();
    void rechargerApres("edumanage-pointages-v1");
    return approve && row.etatSeance === "realisee" && durationHours(row.heureDebut, row.heureFin) > 0
      ? { volumePointe: Math.round(durationHours(row.heureDebut, row.heureFin) * 100) / 100 }
      : undefined;
  }
  // Séance réalisée et validée : le pointage est préparé, il ne reste qu'à le confirmer. Chaque
  // classe compte ses heures ; une seule séance d'un cours commun est payée.
  const pointerCahier = (c: CahierSeanceRecord) => {
    const s = store.seances.find((x) => x.id === c.seanceId);
    return creerPointageDepuisCahier({ ...c, remunere: s ? estSeancePayee(s, store.seances) : true }, c.profId ?? s?.profId ?? teacher?.linkedId ?? "");
  };
  const pointage = approve && row.etatSeance === "realisee" ? pointerCahier(row) : undefined;
  if (approve) for (const c of freres) if (c.etatSeance === "realisee") pointerCahier(c);
  const dateFr = row.date.split("-").reverse().join("/");
  if (teacher) {
    pushNotification(
      teacher.id,
      approve
        ? `Cahier ${row.ec} du ${dateFr} validé${pointage ? ` — ${pointage.volumePointe} h transmises au pointage` : ""}`
        : `Cahier ${row.ec} du ${dateFr} rejeté — à corriger avant transmission au pointage`,
    );
  }
  for (const c of [row, ...freres]) logAudit(actorUserId, approve ? "validate_cahier" : "reject_cahier", "cahier", c.id);
  persist();
  return pointage;
}

/** Marque une absence/retard déjà signalé par le prof dans son cahier comme justifié (ou non),
 * avec une pièce/justificatif — Nouvelle assiduité ne ressaisit jamais qui était absent, ça
 * reste la parole du cahier de textes ; seule la justification est modifiable ici. */
export function justifierPresenceCahier(cahierId: string, etudiantId: string, justification: string, justifie: boolean): void {
  const cahier = store.cahiers.find((c) => c.id === cahierId);
  if (!cahier) return;
  cahier.presences = cahier.presences.map((p) =>
    p.etudiantId === etudiantId ? { ...p, justification: justifie ? justification : "" } : p,
  );
  persist();
}

/** Cahier "de secours" créé directement par l'administration quand un professeur n'a soumis
 * aucun cahier de textes pour une séance déjà tenue — jamais confondu avec un vrai cahier :
 * resume porte explicitement la mention, sujet reste vide (aucun contenu pédagogique à
 * inventer), et le cahier existant du prof est toujours prioritaire si jamais soumis ensuite. */
export function creerCahierSecoursAdmin(
  seanceId: string,
  date: string,
  presences: CahierPresenceEntry[],
  effectuePar: string,
): CahierSeanceRecord {
  const seance = store.seances.find((s) => s.id === seanceId);
  return submitCahierSeance({
    seanceId,
    prof: seance?.prof ?? "",
    date,
    sujet: "",
    resume: `Assiduité saisie par l'administration (${effectuePar}) — aucun cahier de textes soumis par l'enseignant pour cette séance.`,
    presences,
    etatSeance: "realisee",
    asDraft: false,
  });
}

/** Cahier réel déjà soumis (brouillon exclu) pour une séance à une date donnée — utilisé par
 * Nouvelle assiduité pour retrouver les absents/retardataires réels du cahier, sans jamais les
 * ressaisir manuellement. */
export function getCahierPourSeanceEtDate(seanceId: string, date: string): CahierSeanceRecord | undefined {
  const row = store.cahiers.find((c) => c.seanceId === seanceId && c.date === date && c.statut !== "brouillon");
  return row ? normalizeCahier(row) : undefined;
}
