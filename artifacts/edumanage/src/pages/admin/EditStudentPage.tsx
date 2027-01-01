import { useMemo, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  AlertCircle, ArrowLeft, ArrowRight, Check, CheckCircle2, ClipboardCheck, CreditCard, FileText, GraduationCap, Lock, Phone, Save, Upload,
  User, X,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { useEtudiant, useInscriptions, usePaiementsByEtudiant } from "@/hooks/useStudentStore";
import { useClasses } from "@/hooks/useStructureStore";
import { useModelesFrais, useModesPaiementFinance } from "@/hooks/useFinanceSettingsStore";
import { useGrillesFrais } from "@/hooks/useGrilleFraisStore";
import { useAuth } from "@/contexts/AuthContext";
import { enregistrerFicheEtudiant } from "@/data/modificationEtudiant";
import { getModelesFraisDisponibles } from "@/data/grilleFraisStore";
import { appliquerFraisDeLAnnee, dateEcheanceLisible, fraisDeLaGrille, fraisSansExclus, libelleEcheance, lignesUneSeuleFois, quittancesDeLAnnee, repartitionFrais } from "@/data/fraisInscription";
import { FILIERES } from "@/data/mockData";
import { estAncien, type ComplementDossierPayload, type EtudiantRecord, type FicheEtudiantPayload } from "@/data/studentStore";
import { DOCUMENTS_INSCRIPTION, SERIES_BAC, TYPES_ADMISSION } from "@/lib/inscriptionConstants";
import { lireFichierPourStockage, ouvrirFichier } from "@/lib/stockageLocal";
import { TELEPHONE_EXEMPLE } from "@/lib/telephone";
import { cn, formatCFA, formatShortDate } from "@/lib/utils";

const inputClass = "w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60";
const TAILLE_MAX_PHOTO_OCTETS = 400 * 1024;
const LIBELLES_PIECES: Record<string, string> = Object.fromEntries(DOCUMENTS_INSCRIPTION.map((d) => [d.id, d.label]));

const ETAPES = [
  { id: 1, label: "État civil", icon: User },
  { id: 2, label: "Scolarité ant.", icon: GraduationCap },
  { id: 3, label: "Inscription", icon: ClipboardCheck },
  { id: 4, label: "Pièces", icon: FileText },
  { id: 5, label: "Frais", icon: CreditCard },
  { id: 6, label: "Récapitulatif", icon: Check },
] as const;

function Champ({ label, htmlFor, children, aide }: { label: string; htmlFor: string; children: ReactNode; aide?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-xs font-medium text-muted-foreground mb-1.5">{label}</label>
      {children}
      {aide && <p className="text-[11px] text-muted-foreground mt-1">{aide}</p>}
    </div>
  );
}

function Carte({ titre, sousTitre, children }: { titre: string; sousTitre?: string; children: ReactNode }) {
  return (
    <section className="bg-card border border-border rounded-2xl p-6 space-y-4" style={{ boxShadow: "var(--shadow-sm)" }}>
      <div>
        <h3 className="font-bold text-foreground text-lg" style={{ fontFamily: "Outfit, sans-serif" }}>{titre}</h3>
        {sousTitre && <p className="text-sm text-muted-foreground mt-0.5">{sousTitre}</p>}
      </div>
      {children}
    </section>
  );
}

function ficheDe(e: EtudiantRecord): FicheEtudiantPayload {
  return {
    prenom: e.prenom, nom: e.nom, sexe: e.sexe ?? "", dateNaissance: e.dateNaissance ?? "", lieuNaissance: e.lieuNaissance ?? "",
    pays: e.pays ?? "", nationalite: e.nationalite ?? "", cni: e.cni ?? "", email: e.email ?? "", telephone: e.telephone ?? "",
    adresse: e.adresse ?? "", nomTuteur: e.nomTuteur ?? "", telTuteur: e.telTuteur ?? "", classeId: e.classeId ?? "",
  };
}

function complementDe(e: EtudiantRecord): ComplementDossierPayload {
  const texte = (v: string | number | undefined | null) => (v === undefined || v === null ? "" : String(v));
  return {
    photoDataUrl: e.photoDataUrl ?? "",
    typeAdmission: e.typeAdmission ?? "",
    serieBac: texte(e.serieBac), anneeBac: texte(e.anneeBac), dernierEtablissement: texte(e.dernierEtablissement),
    universiteOrigine: texte(e.universiteOrigine), filiereOrigine: texte(e.filiereOrigine), niveauAtteint: texte(e.niveauAtteint),
    creditsValides: texte(e.creditsValides),
    documentsFournis: [...(e.documentsFournis ?? [])],
    documentsFichiers: { ...(e.documentsFichiers ?? {}) },
  };
}

/** Compléter le dossier d'un étudiant existant (importé d'une liste, saisi trop vite…) : les mêmes
 * étapes que l'inscription, sur la fiche existante. Rien n'est recréé : le matricule, le compte de
 * connexion, l'inscription de l'année, les notes et les paiements restent ceux de l'étudiant. Les
 * étapes se parcourent librement ; « Enregistrer » garde tout ce qui a été saisi. Seule l'étape
 * Frais agit tout de suite, et seulement si aucune quittance n'existe pour l'année. */
function CompleterDossier({ etudiant }: { etudiant: EtudiantRecord }) {
  const [, setLocation] = useLocation();
  const { currentUser } = useAuth();
  const classes = useClasses();
  const inscriptions = useInscriptions(etudiant.id);
  const paiements = usePaiementsByEtudiant(etudiant.id);
  const modelesFrais = useModelesFrais();
  const modesPaiement = useModesPaiementFinance();
  useGrillesFrais(); // s'abonne : la grille peut changer pendant la saisie
  const [etape, setEtape] = useState(1);
  const [fiche, setFiche] = useState<FicheEtudiantPayload>(() => ficheDe(etudiant));
  const [complement, setComplement] = useState<ComplementDossierPayload>(() => complementDe(etudiant));
  const [enCours, setEnCours] = useState(false);
  const retour = `/admin/students/${etudiant.id}`;

  const champ = <K extends keyof FicheEtudiantPayload>(cle: K) => ({
    id: `fiche-${cle}`,
    value: fiche[cle],
    disabled: enCours,
    onChange: (ev: { target: { value: string } }) => setFiche((f) => ({ ...f, [cle]: ev.target.value })),
    "data-testid": `fiche-${cle}`,
  });
  const champComplement = (cle: "serieBac" | "anneeBac" | "dernierEtablissement" | "universiteOrigine" | "filiereOrigine" | "niveauAtteint" | "creditsValides") => ({
    id: `fiche-${cle}`,
    value: String(complement[cle] ?? ""),
    disabled: enCours,
    onChange: (ev: { target: { value: string } }) => setComplement((c) => ({ ...c, [cle]: ev.target.value })),
    "data-testid": `fiche-${cle}`,
  });

  const classesAnnee = useMemo(
    () => classes.filter((c) => c.annee === etudiant.annee && (!c.cloturee || c.id === etudiant.classeId)).sort((a, b) => a.nom.localeCompare(b.nom, "fr")),
    [classes, etudiant.annee, etudiant.classeId],
  );
  const inscription = inscriptions.find((i) => i.annee === etudiant.annee);
  const filiere = FILIERES.find((f) => f.id === etudiant.filiereId);

  // ——— Photo et pièces ———
  const choisirPhoto = (file: File | undefined) => {
    if (!file) return;
    lireFichierPourStockage(file, { maxOctets: TAILLE_MAX_PHOTO_OCTETS, usagePhoto: "portrait" })
      .then((dataUrl) => setComplement((c) => ({ ...c, photoDataUrl: dataUrl })))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Fichier illisible."));
  };
  const basculerPiece = (id: string, fournie: boolean) => setComplement((c) => {
    const documentsFichiers = { ...c.documentsFichiers };
    if (!fournie) delete documentsFichiers[id];
    return { ...c, documentsFournis: fournie ? [...new Set([...c.documentsFournis, id])] : c.documentsFournis.filter((x) => x !== id), documentsFichiers };
  });
  const joindreScan = (id: string, file: File | undefined) => {
    if (!file) return;
    lireFichierPourStockage(file, { usagePhoto: "document" })
      .then((dataUrl) => setComplement((c) => ({
        ...c,
        documentsFournis: [...new Set([...c.documentsFournis, id])],
        documentsFichiers: { ...c.documentsFichiers, [id]: dataUrl },
      })))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Fichier illisible."));
  };
  const retirerScan = (id: string) => setComplement((c) => {
    const documentsFichiers = { ...c.documentsFichiers };
    delete documentsFichiers[id];
    return { ...c, documentsFichiers };
  });

  // ——— Frais de l'année ———
  const quittances = useMemo(() => quittancesDeLAnnee(etudiant.id, etudiant.annee), [etudiant.id, etudiant.annee, paiements]);
  const modelesDisponibles = useMemo(() => {
    const ids = new Set(getModelesFraisDisponibles(etudiant.filiereId, etudiant.niveau, etudiant.annee));
    return modelesFrais.filter((m) => ids.has(m.id));
  }, [modelesFrais, etudiant.filiereId, etudiant.niveau, etudiant.annee]);
  const [modeleFraisId, setModeleFraisId] = useState(() => etudiant.modeleFraisId ?? "");
  const [echeancesReglees, setEcheancesReglees] = useState<Set<string>>(new Set());
  const [regle, setRegle] = useState(false);
  const [moyen, setMoyen] = useState("");
  const [reference, setReference] = useState("");
  const [dateOperation, setDateOperation] = useState(() => new Date().toISOString().slice(0, 10));
  const grille = modeleFraisId ? fraisDeLaGrille(etudiant.filiereId, etudiant.niveau, etudiant.annee, modeleFraisId) : undefined;
  // Ce qui ne se paie qu'une fois dans la scolarité n'est pas refacturé à un ancien.
  const nonRefacturees = estAncien(etudiant.id, etudiant.annee) ? lignesUneSeuleFois(grille) : [];
  const lignesExclues = new Set(nonRefacturees.map((l) => l.id));
  const frais = fraisSansExclus(grille, lignesExclues);
  const repartition = frais ? repartitionFrais(frais, echeancesReglees) : undefined;

  const emettreFrais = () => {
    if (!currentUser || !frais || !repartition) return;
    const modele = modelesFrais.find((m) => m.id === modeleFraisId);
    const resume = regle
      ? `${formatCFA(repartition.montantMaintenant)} réglés maintenant (${moyen}), ${formatCFA(repartition.montantTotal - repartition.montantMaintenant)} facturés à leurs échéances`
      : `${formatCFA(repartition.montantTotal)} facturés, rien de réglé`;
    if (!confirm(`Émettre les frais ${etudiant.annee} de ${etudiant.prenom} ${etudiant.nom} (${modele?.intitule ?? ""}) : ${resume} ?`)) return;
    try {
      appliquerFraisDeLAnnee({
        etudiantId: etudiant.id,
        modeleFraisId,
        modeleFraisIntitule: modele?.intitule ?? "",
        regleesMaintenant: echeancesReglees,
        lignesExclues,
        dateOperation,
        reglement: regle ? { date: dateOperation, moyen, reference: reference.trim() } : undefined,
        acteurId: currentUser.id,
      });
      toast.success(`Frais ${etudiant.annee} émis pour ${etudiant.prenom} ${etudiant.nom}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Frais non émis.");
    }
  };

  // ——— Ce qui reste à compléter (point orange sur l'étape) ———
  const piecesManquantes = DOCUMENTS_INSCRIPTION.filter((d) => !complement.documentsFournis.includes(d.id)).length;
  const aCompleter: Record<number, boolean> = {
    1: !fiche.sexe || !fiche.dateNaissance || !fiche.lieuNaissance || !fiche.nationalite || !complement.photoDataUrl,
    2: !complement.typeAdmission,
    3: !fiche.classeId,
    4: piecesManquantes > 0,
    5: quittances.length === 0,
    6: false,
  };

  const enregistrer = async () => {
    if (!currentUser || enCours) return;
    setEnCours(true);
    try {
      const { modifies, completes = [], compteNonMisAJour } = await enregistrerFicheEtudiant(etudiant.id, fiche, currentUser.id, {
        payload: complement,
        libelles: LIBELLES_PIECES,
      });
      if (modifies.length === 0 && completes.length === 0) {
        toast.message("Aucune modification à enregistrer.");
        return;
      }
      toast.success(`Dossier de ${fiche.prenom.trim()} ${fiche.nom.trim()} enregistré.`);
      if (compteNonMisAJour) {
        toast.warning("Le compte de connexion garde son ancien nom : seul un administrateur qui gère les comptes peut le mettre à jour (Sécurité → Utilisateurs).");
      }
      setLocation(retour);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Enregistrement impossible.");
    } finally {
      setEnCours(false);
    }
  };

  const typeAdmission = complement.typeAdmission;
  const anneeMax = new Date().getFullYear();

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Étudiants", href: "/admin/students" }, { label: `${etudiant.prenom} ${etudiant.nom}`, href: retour }, { label: "Compléter le dossier" }]}
        title="Compléter le dossier"
        subtitle={`${etudiant.prenom} ${etudiant.nom} — ${etudiant.matricule}`}
        actions={
          <button onClick={() => setLocation(retour)} className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm hover:bg-muted transition-colors">
            <ArrowLeft size={15} /> Retour au dossier
          </button>
        }
      />

      {/* Étapes : même présentation que l'inscription, mais libres (on va où l'on veut). */}
      <nav className="flex items-start justify-center gap-0 mb-6 overflow-x-auto pb-1" aria-label="Étapes du dossier">
        {ETAPES.map((e, i) => (
          <div key={e.id} className="flex items-center shrink-0">
            <button type="button" onClick={() => setEtape(e.id)} className="flex flex-col items-center group" aria-current={etape === e.id ? "step" : undefined} data-testid={`dossier-etape-${e.id}`}>
              <span className={cn(
                "relative w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold transition-all",
                etape === e.id ? "bg-primary text-white shadow-lg shadow-primary/30" : "bg-muted text-muted-foreground group-hover:bg-muted/70",
              )}>
                <e.icon size={14} />
                {aCompleter[e.id] && <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-amber-500 border-2 border-background" title="À compléter" />}
              </span>
              <span className={cn("text-[10px] font-medium mt-1 whitespace-nowrap", etape === e.id ? "text-primary" : "text-muted-foreground")}>{e.label}</span>
            </button>
            {i < ETAPES.length - 1 && <div className="h-0.5 w-10 mx-1 mb-4 rounded-full bg-muted" />}
          </div>
        ))}
      </nav>

      <form className="max-w-3xl mx-auto space-y-5" onSubmit={(e) => { e.preventDefault(); void enregistrer(); }} data-testid="fiche-etudiant">
        {etape === 1 && (
          <Carte titre="État civil" sousTitre="Identité, naissance, contacts et photo de l'étudiant.">
            <div className="flex items-center gap-4">
              {complement.photoDataUrl ? (
                <img src={complement.photoDataUrl} alt="Photo de l'étudiant" className="w-16 h-16 rounded-full object-cover border border-border flex-shrink-0" data-testid="fiche-photo-apercu" />
              ) : (
                <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center flex-shrink-0"><User size={22} className="text-muted-foreground" /></div>
              )}
              <label className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm font-medium hover:bg-muted transition-colors cursor-pointer">
                <Upload size={14} /> {complement.photoDataUrl ? "Changer la photo" : "Photo de profil"}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => { choisirPhoto(e.target.files?.[0]); e.target.value = ""; }} data-testid="fiche-photo-input" />
              </label>
              {complement.photoDataUrl && (
                <button type="button" onClick={() => setComplement((c) => ({ ...c, photoDataUrl: "" }))} className="text-xs text-red-600 hover:underline" data-testid="fiche-photo-retirer">Retirer</button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Champ label="Matricule" htmlFor="fiche-matricule" aide="Identifiant de connexion de l'étudiant : il ne se modifie pas.">
                <div className="relative">
                  <input id="fiche-matricule" value={etudiant.matricule} disabled className={`${inputClass} font-mono pr-9`} />
                  <Lock size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                </div>
              </Champ>
              <Champ label="Sexe" htmlFor="fiche-sexe">
                <select {...champ("sexe")} className={inputClass}>
                  <option value="">Non renseigné</option>
                  <option value="M">Masculin</option>
                  <option value="F">Féminin</option>
                </select>
              </Champ>
              <Champ label="Prénom *" htmlFor="fiche-prenom"><input {...champ("prenom")} className={inputClass} required /></Champ>
              <Champ label="Nom *" htmlFor="fiche-nom"><input {...champ("nom")} className={inputClass} required /></Champ>
              <Champ label="Date de naissance" htmlFor="fiche-dateNaissance"><input type="date" {...champ("dateNaissance")} className={inputClass} /></Champ>
              <Champ label="Lieu de naissance" htmlFor="fiche-lieuNaissance"><input {...champ("lieuNaissance")} className={inputClass} /></Champ>
              <Champ label="Pays de naissance" htmlFor="fiche-pays"><input {...champ("pays")} className={inputClass} /></Champ>
              <Champ label="Nationalité" htmlFor="fiche-nationalite"><input {...champ("nationalite")} className={inputClass} /></Champ>
              <Champ label="N° CNI / passeport" htmlFor="fiche-cni"><input {...champ("cni")} className={inputClass} /></Champ>
            </div>
            <div className="border-t border-border pt-4">
              <p className="text-xs font-semibold text-muted-foreground mb-3 flex items-center gap-1.5"><Phone size={12} /> Contacts</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Champ label="Email" htmlFor="fiche-email"><input type="email" {...champ("email")} className={inputClass} /></Champ>
                <Champ label="Téléphone" htmlFor="fiche-telephone" aide={`Ex. ${TELEPHONE_EXEMPLE}`}><input {...champ("telephone")} className={inputClass} /></Champ>
                <Champ label="Adresse" htmlFor="fiche-adresse"><input {...champ("adresse")} className={inputClass} /></Champ>
                <Champ label="Nom du tuteur" htmlFor="fiche-nomTuteur"><input {...champ("nomTuteur")} className={inputClass} /></Champ>
                <Champ label="Téléphone du tuteur" htmlFor="fiche-telTuteur"><input {...champ("telTuteur")} className={inputClass} /></Champ>
              </div>
            </div>
          </Carte>
        )}

        {etape === 2 && (
          <Carte titre="Scolarité antérieure" sousTitre="Le parcours de l'étudiant avant son inscription dans l'établissement.">
            <fieldset>
              <legend className="block text-xs font-medium text-muted-foreground mb-1.5">Type d&apos;admission</legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {TYPES_ADMISSION.map((t) => (
                  <label key={t.value} className={cn(
                    "flex items-center gap-2 p-3 border rounded-xl cursor-pointer transition-all text-sm",
                    typeAdmission === t.value ? "border-primary bg-primary/5 text-primary font-medium" : "border-border hover:bg-muted",
                  )}>
                    <input type="radio" name="typeAdmission" value={t.value} checked={typeAdmission === t.value} disabled={enCours}
                      onChange={() => setComplement((c) => ({ ...c, typeAdmission: t.value }))} className="w-4 h-4" data-testid={`fiche-typeAdmission-${t.value}`} />
                    {t.label}
                  </label>
                ))}
              </div>
            </fieldset>
            {typeAdmission === "" && <p className="text-xs text-muted-foreground">Choisissez le type d&apos;admission pour renseigner le parcours.</p>}
            {typeAdmission === "nouveau" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Champ label="Série du bac" htmlFor="fiche-serieBac">
                  <select {...champComplement("serieBac")} className={inputClass}>
                    <option value="">Non renseignée</option>
                    {[...new Set([...SERIES_BAC, ...(complement.serieBac && !(SERIES_BAC as readonly string[]).includes(complement.serieBac) ? [complement.serieBac] : [])])]
                      .map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </Champ>
                <Champ label="Année d'obtention du bac" htmlFor="fiche-anneeBac">
                  <input type="number" min={1950} max={anneeMax} {...champComplement("anneeBac")} className={inputClass} placeholder={String(anneeMax - 1)} />
                </Champ>
                <div className="sm:col-span-2">
                  <Champ label="Dernier établissement" htmlFor="fiche-dernierEtablissement">
                    <input {...champComplement("dernierEtablissement")} className={inputClass} maxLength={200} placeholder="Lycée Malick Sy, Thiès" />
                  </Champ>
                </div>
              </div>
            )}
            {typeAdmission === "transfert" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Champ label="Université d'origine" htmlFor="fiche-universiteOrigine"><input {...champComplement("universiteOrigine")} className={inputClass} maxLength={200} placeholder="Université Iba Der Thiam, Thiès" /></Champ>
                <Champ label="Filière précédente" htmlFor="fiche-filiereOrigine"><input {...champComplement("filiereOrigine")} className={inputClass} maxLength={200} placeholder="Licence Informatique" /></Champ>
                <Champ label="Niveau atteint" htmlFor="fiche-niveauAtteint"><input {...champComplement("niveauAtteint")} className={inputClass} maxLength={100} placeholder="Licence 2" /></Champ>
                <Champ label="Crédits validés (ECTS)" htmlFor="fiche-creditsValides"><input type="number" min={0} max={600} {...champComplement("creditsValides")} className={inputClass} placeholder="120" /></Champ>
                <div className="sm:col-span-2">
                  <Champ label="Dernier établissement" htmlFor="fiche-dernierEtablissement"><input {...champComplement("dernierEtablissement")} className={inputClass} maxLength={200} /></Champ>
                </div>
              </div>
            )}
          </Carte>
        )}

        {etape === 3 && (
          <Carte titre="Inscription" sousTitre={`Année ${etudiant.annee}.`}>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
              {[
                ["Filière", filiere ? `${filiere.code} — ${filiere.nom}` : etudiant.filiere],
                ["Niveau", etudiant.niveau],
                ["Année", etudiant.annee],
                ["Statut", etudiant.statut],
                ["Spécialité", inscription?.specialite ?? ""],
                ["Modèle de frais", inscription?.modeleFrais ?? modelesFrais.find((m) => m.id === etudiant.modeleFraisId)?.intitule ?? ""],
              ].filter(([, v]) => v).map(([l, v]) => (
                <div key={l} className="flex gap-3 py-1.5 border-b border-border">
                  <dt className="text-xs text-muted-foreground w-28 flex-shrink-0">{l}</dt>
                  <dd className="font-medium text-foreground">{v}</dd>
                </div>
              ))}
            </dl>
            <Champ label="Classe" htmlFor="fiche-classeId" aide="Changement possible tant qu'aucune note ni présence n'est enregistrée dans la classe actuelle.">
              <select {...champ("classeId")} className={inputClass}>
                {!etudiant.classeId && <option value="">En attente d&apos;affectation</option>}
                {classesAnnee.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
              </select>
            </Champ>
            <p className="text-xs text-muted-foreground">
              Pour changer de filière ou de niveau, passez par la{" "}
              <Link href="/admin/inscription/correction" className="text-primary hover:underline">Correction d&apos;inscription</Link>.
            </p>
          </Carte>
        )}

        {etape === 4 && (
          <Carte titre="Pièces d'inscription" sousTitre="Cochez les pièces remises au guichet ; le scan est facultatif.">
            <div className="rounded-xl border border-border overflow-hidden divide-y divide-border">
              {DOCUMENTS_INSCRIPTION.map((d) => {
                const fournie = complement.documentsFournis.includes(d.id);
                const aVerifier = !fournie && !!etudiant.piecesEnVerification?.[d.id];
                const scan = complement.documentsFichiers[d.id];
                return (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 p-3 bg-card" data-testid={`piece-${d.id}`}>
                    <label className={cn("flex items-center gap-2.5 min-w-0", aVerifier ? "cursor-not-allowed" : "cursor-pointer")}>
                      <input type="checkbox" checked={fournie} disabled={enCours || aVerifier} onChange={(e) => basculerPiece(d.id, e.target.checked)}
                        className="w-4 h-4 rounded text-primary" data-testid={`piece-fournie-${d.id}`} />
                      {fournie ? <CheckCircle2 size={15} className="text-emerald-600 flex-shrink-0" /> : <AlertCircle size={15} className={cn("flex-shrink-0", aVerifier ? "text-sky-600" : "text-amber-600")} />}
                      <span className="text-sm text-foreground">{d.label}</span>
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      {aVerifier ? (
                        <Link href={`${retour}?onglet=documents`} className="text-xs text-sky-700 dark:text-sky-300 hover:underline">Déposée par l&apos;étudiant : à vérifier dans le dossier</Link>
                      ) : (
                        <>
                          {scan && <button type="button" onClick={() => ouvrirFichier(scan)} className="text-xs text-primary hover:underline" data-testid={`piece-voir-${d.id}`}>Voir le scan</button>}
                          {scan && <button type="button" onClick={() => retirerScan(d.id)} className="text-xs text-red-600 hover:underline" data-testid={`piece-retirer-scan-${d.id}`}>Retirer le scan</button>}
                          <label className="flex items-center gap-1.5 px-2.5 py-1 border border-border rounded-lg text-xs font-medium hover:bg-muted cursor-pointer">
                            <Upload size={12} /> {scan ? "Remplacer le scan" : "Joindre un scan"}
                            <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { joindreScan(d.id, e.target.files?.[0]); e.target.value = ""; }} data-testid={`piece-scan-${d.id}`} />
                          </label>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">{piecesManquantes === 0 ? "Toutes les pièces sont fournies." : `${piecesManquantes} pièce(s) manquante(s).`}</p>
          </Carte>
        )}

        {etape === 5 && (
          <Carte titre="Frais de l'année" sousTitre={`Frais ${etudiant.annee} selon la grille tarifaire de la filière et du niveau.`}>
            {quittances.length > 0 ? (
              <div className="space-y-3" data-testid="frais-existants">
                <p className="text-sm text-foreground">
                  Les frais {etudiant.annee} sont déjà émis : rien n&apos;est réémis ici. Les règlements se font à la caisse ou dans{" "}
                  <Link href={`${retour}?onglet=paiements`} className="text-primary hover:underline">l&apos;onglet Paiements du dossier</Link>.
                </p>
                <div className="rounded-xl border border-border divide-y divide-border">
                  {quittances.map((q) => (
                    <div key={q.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                      <span className="text-muted-foreground">{formatShortDate(q.date)} · {q.rubrique}</span>
                      <span className="font-medium">{q.montant > 0 ? `Réglé ${formatCFA(q.montant)}` : `À régler ${formatCFA((q.lignes ?? []).reduce((s, l) => s + l.montant, 0))}`}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-xs text-muted-foreground">Aucune quittance pour {etudiant.annee}. Les frais émis ici le sont tout de suite, indépendamment du bouton Enregistrer.</p>
                <Champ label="Modèle de frais" htmlFor="frais-modele">
                  <select id="frais-modele" value={modeleFraisId} onChange={(e) => { setModeleFraisId(e.target.value); setEcheancesReglees(new Set()); }} className={inputClass} data-testid="frais-modele">
                    <option value="">Sélectionner</option>
                    {modelesDisponibles.map((m) => <option key={m.id} value={m.id}>{m.intitule}</option>)}
                  </select>
                </Champ>
                {modelesDisponibles.length === 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">Aucune grille tarifaire pour {etudiant.niveau} {filiere?.code ?? ""} en {etudiant.annee} : configurez-la dans Finances → Configuration des frais.</p>
                )}
                {frais && repartition && (
                  <>
                    {nonRefacturees.length > 0 && (
                      <p className="text-xs text-muted-foreground" data-testid="frais-non-refactures">
                        Payé une seule fois, non refacturé à un ancien : {nonRefacturees.map((l) => l.intitule).join(", ")}.
                      </p>
                    )}
                    {frais.obligatoires.length > 0 && (
                      <div className="rounded-xl border border-border p-3 space-y-1.5">
                        <p className="text-xs font-semibold text-foreground">Frais obligatoires (à l&apos;inscription)</p>
                        {frais.obligatoires.map((l) => (
                          <div key={l.id} className="flex justify-between text-xs"><span className="text-muted-foreground">{l.intitule}</span><span className="font-medium">{formatCFA(l.montant)}</span></div>
                        ))}
                      </div>
                    )}
                    {frais.echeances.length > 0 && (
                      <div className="rounded-xl border border-border p-3 space-y-1.5">
                        <p className="text-xs font-semibold text-foreground">Échéances{regle ? " — cochez celles réglées maintenant" : ""}</p>
                        {frais.echeances.map((e) => (
                          <label key={e.id} className="flex items-center gap-2 text-xs px-1 py-1 rounded-lg hover:bg-muted">
                            {regle && (
                              <input type="checkbox" checked={echeancesReglees.has(e.id)} className="w-3.5 h-3.5 rounded text-primary" data-testid={`frais-echeance-${e.id}`}
                                onChange={() => setEcheancesReglees((s) => { const n = new Set(s); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); return n; })} />
                            )}
                            <span className="flex-1 text-muted-foreground">{libelleEcheance(e)} — {dateEcheanceLisible(e)}</span>
                            <span className="font-medium">{formatCFA(e.montant)}</span>
                          </label>
                        ))}
                      </div>
                    )}
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={regle} onChange={(e) => { setRegle(e.target.checked); if (!e.target.checked) setEcheancesReglees(new Set()); }} className="w-4 h-4 rounded" data-testid="frais-regle" />
                      L&apos;étudiant règle maintenant les frais obligatoires{frais.echeances.length > 0 ? " (et les échéances cochées)" : ""}
                    </label>
                    {regle && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <Champ label="Mode de paiement *" htmlFor="frais-mode">
                          <select id="frais-mode" value={moyen} onChange={(e) => setMoyen(e.target.value)} className={inputClass} data-testid="frais-mode">
                            <option value="">Sélectionner</option>
                            {modesPaiement.map((m) => <option key={m.id} value={m.intitule}>{m.intitule}</option>)}
                          </select>
                        </Champ>
                        <Champ label="N° reçu / référence" htmlFor="frais-reference"><input id="frais-reference" value={reference} onChange={(e) => setReference(e.target.value)} className={`${inputClass} font-mono`} placeholder="Auto si vide" data-testid="frais-reference" /></Champ>
                        <Champ label="Date" htmlFor="frais-date"><input id="frais-date" type="date" value={dateOperation} onChange={(e) => setDateOperation(e.target.value)} className={inputClass} data-testid="frais-date" /></Champ>
                      </div>
                    )}
                    <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs space-y-1">
                      <div className="flex justify-between"><span>Total de l&apos;année</span><span className="font-semibold">{formatCFA(repartition.montantTotal)}</span></div>
                      <div className="flex justify-between"><span>Réglé maintenant</span><span className="font-semibold text-primary">{formatCFA(regle ? repartition.montantMaintenant : 0)}</span></div>
                      <div className="flex justify-between"><span>Reste à régler</span><span className="font-semibold">{formatCFA(repartition.montantTotal - (regle ? repartition.montantMaintenant : 0))}</span></div>
                    </div>
                    <button type="button" onClick={emettreFrais} disabled={enCours || repartition.montantTotal === 0 || (regle && !moyen)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40" data-testid="frais-emettre">
                      <CreditCard size={14} /> Émettre les frais de l&apos;année
                    </button>
                  </>
                )}
              </div>
            )}
          </Carte>
        )}

        {etape === 6 && (
          <Carte titre="Récapitulatif" sousTitre="Ce qui reste à compléter ; « Enregistrer » garde toutes les étapes.">
            <ul className="space-y-2 text-sm" data-testid="dossier-recapitulatif">
              {ETAPES.filter((e) => e.id < 6).map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-1.5 border-b border-border last:border-0">
                  <span className="flex items-center gap-2">
                    {aCompleter[e.id] ? <AlertCircle size={15} className="text-amber-600" /> : <CheckCircle2 size={15} className="text-emerald-600" />}
                    {e.label}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {e.id === 1 && (aCompleter[1] ? "Naissance, nationalité ou photo à compléter" : "Complet")}
                    {e.id === 2 && (complement.typeAdmission === "nouveau" ? `Bac ${complement.serieBac || "?"} ${complement.anneeBac || ""}`.trim()
                      : complement.typeAdmission === "transfert" ? `Transfert — ${complement.universiteOrigine || "université ?"}` : "Type d'admission à choisir")}
                    {e.id === 3 && (classesAnnee.find((c) => c.id === fiche.classeId)?.nom ?? "En attente d'affectation")}
                    {e.id === 4 && (piecesManquantes === 0 ? "Toutes fournies" : `${piecesManquantes} manquante(s)`)}
                    {e.id === 5 && (quittances.length > 0 ? `${quittances.length} quittance(s) ${etudiant.annee}` : "Aucun frais émis")}
                  </span>
                </li>
              ))}
            </ul>
          </Carte>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <button type="button" onClick={() => setEtape((n) => Math.max(1, n - 1))} disabled={etape === 1}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium border border-border hover:bg-muted disabled:opacity-40" data-testid="etape-precedente">
              <ArrowLeft size={14} /> Précédent
            </button>
            <button type="button" onClick={() => setEtape((n) => Math.min(ETAPES.length, n + 1))} disabled={etape === ETAPES.length}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium border border-border hover:bg-muted disabled:opacity-40" data-testid="etape-suivante">
              Suivant <ArrowRight size={14} />
            </button>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setLocation(retour)} disabled={enCours} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium border border-border hover:bg-muted disabled:opacity-40">
              <X size={14} /> Annuler
            </button>
            <button type="submit" disabled={enCours}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-40"
              data-testid="fiche-enregistrer">
              <Save size={14} /> {enCours ? "Enregistrement…" : "Enregistrer"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

export default function EditStudentPage({ id }: { id: string }) {
  const etudiant = useEtudiant(id);
  const [, setLocation] = useLocation();
  if (!etudiant) {
    return (
      <div className="text-center py-16">
        <p className="text-sm text-muted-foreground mb-4">Étudiant introuvable.</p>
        <button onClick={() => setLocation("/admin/students")} className="px-4 py-2 border border-border rounded-xl text-sm hover:bg-muted">Retour à la liste</button>
      </div>
    );
  }
  // Clé : un autre étudiant ouvert dans la même page repart de sa propre fiche.
  return <CompleterDossier key={etudiant.id} etudiant={etudiant} />;
}
