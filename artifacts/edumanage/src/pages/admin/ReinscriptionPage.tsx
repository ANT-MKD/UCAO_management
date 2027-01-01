import { useState, useMemo, useEffect } from "react";
import { useLocation } from "wouter";
import { useForm } from "react-hook-form";
import {
  ArrowLeft, ArrowRight, Check, Search, AlertTriangle, ClipboardCheck,
  CreditCard, GraduationCap,
} from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { UserAvatar } from "@/components/admin/UserAvatar";
import { FILIERES, NIVEAUX } from "@/data/mockData";
import { getModelesFraisDisponibles } from "@/data/grilleFraisStore";
import {
  appliquerFraisDeLAnnee, dateEcheanceLisible, fraisDeLaGrille, fraisSansExclus, libelleEcheance, lignesUneSeuleFois, quittancesDeLAnnee, repartitionFrais,
} from "@/data/fraisInscription";
import { useGrillesFrais } from "@/hooks/useGrilleFraisStore";
import { useClasses } from "@/hooks/useStructureStore";
import { useModelesFrais, useModesPaiementFinance } from "@/hooks/useFinanceSettingsStore";
import { STATUTS_INSCRIPTION } from "@/lib/inscriptionConstants";
import {
  estAncien,
  estDernierNiveau,
  getEtudiantByMatricule,
  inscriptionAConfirmer,
  inscriptionConfirmee,
  nextNiveau,
  registerReinscription,
  registerPaiement,
  type EtudiantRecord,
} from "@/data/studentStore";
import { decisionPassageAnnee } from "@/data/passageAnnee";
import { useAuth } from "@/contexts/AuthContext";
import { checkReinscriptionEligibility, getDerniereDecisionAnnuelle, getDerniereLigneDeliberation, LIBELLE_DECISION_REINSCRIPTION } from "@/data/reinscriptionEligibility";
import { DECISION_ANNUELLE_LABELS } from "@/data/deliberationAnnuelleStore";
import { DECISION_LABELS } from "@/data/deliberationStore";
import { useAnneeActuelle } from "@/hooks/useStudentStore";
import { useDerogationsPaiement } from "@/hooks/useDerogationPaiementStore";
import { derogationActivePour } from "@/data/derogationPaiementStore";
import { cn, formatCFA, formatShortDate } from "@/lib/utils";
import { toast } from "sonner";
import { formatNote } from "@/lib/notes";
import { getOptionById, optionsDuNiveau } from "@/data/optionNiveauStore";
import { useOptionsNiveau } from "@/hooks/useOptionNiveauStore";

const STEPS = [
  { id: 1, label: "Recherche", icon: Search },
  { id: 2, label: "Vérifications", icon: AlertTriangle },
  { id: 3, label: "Inscription N+1", icon: ClipboardCheck },
  { id: 4, label: "Frais", icon: CreditCard },
  { id: 5, label: "Confirmation", icon: Check },
];

interface Step3Data {
  filiereId: string;
  niveauId: string;
  classeId: string;
  statut: string;
}

export default function ReinscriptionPage() {
  const [, setLocation] = useLocation();
  const anneeActuelle = useAnneeActuelle();
  useGrillesFrais(); // s'abonne pour recalculer si la grille tarifaire change
  const classes = useClasses();
  useOptionsNiveau();
  const modesPaiement = useModesPaiementFinance();
  const [currentStep, setCurrentStep] = useState(1);
  const [searchMatricule, setSearchMatricule] = useState("");
  const [student, setStudent] = useState<EtudiantRecord | null>(null);
  const [searchError, setSearchError] = useState("");
  const [step3Data, setStep3Data] = useState<Step3Data | null>(null);
  const { currentUser } = useAuth();
  const modelesFrais = useModelesFrais();
  // Frais de l'année : grille tarifaire du modèle choisi, rubriques écartées, règlement du jour.
  const [modeleChoisi, setModeleChoisi] = useState("");
  const [exclusChoisis, setExclusChoisis] = useState<Set<string> | null>(null);
  const [echeancesReglees, setEcheancesReglees] = useState<Set<string>>(new Set());
  const [regle, setRegle] = useState(false);
  const [montantLibre, setMontantLibre] = useState("");
  const [moyen, setMoyen] = useState("");
  const [reference, setReference] = useState("");

  const form3 = useForm<Step3Data>({
    defaultValues: { filiereId: "", niveauId: "", classeId: "", statut: "actif" },
  });
  /** Filière, niveau et classe proposés : la préinscription du passage d'année, sinon ce que le
   * jury de l'année a décidé. */
  const proposerInscription = (found: EtudiantRecord) => {
    const pre = inscriptionAConfirmer(found.id, anneeActuelle);
    const monte = !pre && found.annee !== anneeActuelle && !estDernierNiveau(found.niveau) && decisionPassageAnnee(found) === "monter";
    const filiereId = pre?.filiereId ?? found.filiereId;
    const alias = pre?.niveau ?? (monte ? nextNiveau(found.niveau) : found.niveau);
    form3.setValue("filiereId", filiereId);
    form3.setValue("niveauId", NIVEAUX.find((n) => n.alias === alias && n.filiereId === filiereId)?.id ?? "");
    form3.setValue("classeId", pre?.classeId ?? "");
    setModeleChoisi("");
    setExclusChoisis(null);
    setEcheancesReglees(new Set());
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const m = params.get("matricule");
    if (m) {
      setSearchMatricule(m);
      const found = getEtudiantByMatricule(m);
      if (found) {
        setStudent(found);
        proposerInscription(found);
      }
    }
  }, [form3, anneeActuelle]);

  const selectedFiliere = form3.watch("filiereId");
  const selectedNiveau = form3.watch("niveauId");

  const niveauxFiliere = useMemo(
    () => NIVEAUX.filter((n) => n.filiereId === selectedFiliere),
    [selectedFiliere],
  );

  const classesDispo = useMemo(() => {
    const niveau = NIVEAUX.find((n) => n.id === selectedNiveau);
    if (!niveau) return [];
    // Niveau à options (L3 Sciences de Gestion) : choisir la classe, c'est choisir l'option ; une
    // classe sans option n'y est pas proposée.
    const aOptions = optionsDuNiveau(niveau.id).length > 0;
    return classes.filter(
      (c) => c.filiereId === selectedFiliere && c.niveau === niveau.alias && c.annee === anneeActuelle && (!aOptions || !!c.optionId),
    );
  }, [classes, selectedFiliere, selectedNiveau, anneeActuelle]);

  const niveauCible = NIVEAUX.find((n) => n.id === selectedNiveau);
  const modelesDisponibles = (() => {
    const ids = new Set(niveauCible ? getModelesFraisDisponibles(selectedFiliere, niveauCible.alias, anneeActuelle) : []);
    return modelesFrais.filter((m) => ids.has(m.id));
  })();
  const modeleFraisId = modeleChoisi
    || (modelesDisponibles.some((m) => m.id === student?.modeleFraisId) ? student?.modeleFraisId : undefined)
    || (modelesDisponibles.length === 1 ? modelesDisponibles[0].id : "");
  const grille = niveauCible && modeleFraisId ? fraisDeLaGrille(selectedFiliere, niveauCible.alias, anneeActuelle, modeleFraisId) : undefined;
  // Ce qui ne se paie qu'une fois dans la scolarité est décoché d'office pour un ancien.
  const uniques = lignesUneSeuleFois(grille);
  const ancien = !!student && estAncien(student.id, anneeActuelle);
  const exclus = exclusChoisis ?? new Set(ancien ? uniques.map((l) => l.id) : []);
  const lignesADecocher = grille ? [...grille.obligatoires, ...uniques.filter((l) => l.modalite === "echeances")] : [];
  const frais = fraisSansExclus(grille, exclus);
  const repartition = frais ? repartitionFrais(frais, regle ? echeancesReglees : new Set()) : undefined;
  const dejaFactures = student ? quittancesDeLAnnee(student.id, anneeActuelle) : [];
  const montantSansGrille = Math.max(0, Number(montantLibre) || 0);
  const encaisse = dejaFactures.length > 0 ? 0 : repartition ? (regle ? repartition.montantMaintenant : 0) : montantSansGrille;
  // Le mode de paiement se choisit : un encaissement ne prend pas le premier de la liste par défaut.
  const moyenManquant = encaisse > 0 && !moyen;
  const facture = dejaFactures.length > 0 ? 0 : repartition ? repartition.montantTotal : montantSansGrille;

  // Le passage se décide sur l'année : le jury de semestre ne sert de repère qu'en l'absence de délibération annuelle.
  const decisionAnnuelle = student ? getDerniereDecisionAnnuelle(student.id) : undefined;
  const ligneDeliberation = student && !decisionAnnuelle ? getDerniereLigneDeliberation(student.id) : undefined;
  const eligibility = student ? checkReinscriptionEligibility(student.id, niveauCible) : null;
  const dejaInscrit = student ? inscriptionConfirmee(student.id, anneeActuelle) : undefined;
  const derogations = useDerogationsPaiement();
  const derogationActive = student ? derogationActivePour(derogations, student.id, "reinscription") : undefined;

  const handleSearch = () => {
    setSearchError("");
    const found = getEtudiantByMatricule(searchMatricule);
    if (!found) {
      setSearchError("Aucun étudiant trouvé pour ce matricule.");
      setStudent(null);
      return;
    }
    setStudent(found);
    proposerInscription(found);
    setCurrentStep(2);
  };

  const handleStep3 = form3.handleSubmit((data) => {
    setStep3Data(data);
    setCurrentStep(4);
  });

  const handleConfirm = () => {
    if (!student || !step3Data || !currentUser) return;
    const niveau = NIVEAUX.find((n) => n.id === step3Data.niveauId);
    const modele = modelesFrais.find((m) => m.id === modeleFraisId);
    const today = new Date().toISOString().split("T")[0];
    try {
      // Le solde de l'étudiant n'est pas touché : un impayé de l'an passé reste dû, et les frais de
      // la nouvelle année s'y ajoutent par de vraies quittances.
      registerReinscription({
        etudiantId: student.id,
        annee: anneeActuelle,
        filiereId: step3Data.filiereId,
        classeId: step3Data.classeId,
        niveau: niveau?.alias ?? student.niveau,
        statut: step3Data.statut,
        modeleFraisId: modele?.id,
        modeleFrais: modele?.intitule,
        effectuePar: currentUser.name,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Réinscription impossible");
      return;
    }
    try {
      if (dejaFactures.length === 0 && frais && repartition && repartition.montantTotal > 0) {
        appliquerFraisDeLAnnee({
          etudiantId: student.id,
          modeleFraisId,
          modeleFraisIntitule: modele?.intitule ?? "",
          regleesMaintenant: regle ? echeancesReglees : new Set(),
          lignesExclues: exclus,
          dateOperation: today,
          reglement: regle && repartition.montantMaintenant > 0 ? { date: today, moyen, reference: reference.trim() } : undefined,
          acteurId: currentUser.id,
        });
      } else if (dejaFactures.length === 0 && !grille && montantSansGrille > 0) {
        // Pas de grille tarifaire : seul le montant versé est enregistré.
        registerPaiement({
          etudiantId: student.id,
          rubrique: "Réinscription — Scolarité",
          montant: montantSansGrille,
          moyen,
          reference: reference.trim(),
          date: today,
          statut: "paye",
          lignes: [{ label: "Réinscription — Scolarité", montant: montantSansGrille }],
          recordOnly: true,
        });
      }
      toast.success(`${student.prenom} ${student.nom} est réinscrit(e) en ${anneeActuelle}.`);
    } catch (err) {
      toast.error(`Réinscription enregistrée, mais les frais n'ont pas été émis : ${err instanceof Error ? err.message : "erreur inconnue"}`);
    }
    setLocation(`/admin/students/${student.id}`);
  };

  const inputClass =
    "w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30";

  return (
    <div>
      <PageHeader
        breadcrumb={[
          { label: "Admin" },
          { label: "Étudiants", href: "/admin/students" },
          { label: "Réinscription" },
        ]}
        title="Réinscription d'un étudiant"
        subtitle="Parcours court : recherche par matricule, vérifications, classe et frais de la nouvelle année"
        actions={
          <button
            onClick={() => setLocation("/admin/students")}
            className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm hover:bg-muted transition-colors"
          >
            <ArrowLeft size={15} /> Retour
          </button>
        }
      />

      <div className="flex items-center justify-center mb-8 overflow-x-auto pb-2">
        {STEPS.map((step, i) => (
          <div key={step.id} className="flex items-center shrink-0">
            <div className="flex flex-col items-center">
              <div
                className={cn(
                  "w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold transition-all",
                  currentStep === step.id
                    ? "bg-primary text-white shadow-lg shadow-primary/30"
                    : currentStep > step.id
                      ? "bg-emerald-500 text-white"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {currentStep > step.id ? <Check size={16} /> : step.id}
              </div>
              <span className="text-[10px] mt-1 text-muted-foreground hidden sm:block">{step.label}</span>
            </div>
            {i < STEPS.length - 1 && (
              <div className={cn("w-8 sm:w-16 h-0.5 mx-1", currentStep > step.id ? "bg-emerald-500" : "bg-muted")} />
            )}
          </div>
        ))}
      </div>

      {currentStep === 1 && (
        <div className="max-w-lg mx-auto bg-card border border-border rounded-2xl p-6" style={{ boxShadow: "var(--shadow-sm)" }}>
          <h3 className="font-bold text-foreground mb-1 flex items-center gap-2">
            <Search size={18} className="text-primary" /> Rechercher l'étudiant
          </h3>
          <p className="text-xs text-muted-foreground mb-4">
            Saisissez le matricule permanent — l'état civil n'est pas redemandé.
          </p>
          <input
            value={searchMatricule}
            onChange={(e) => setSearchMatricule(e.target.value.toUpperCase())}
            placeholder="Ex: 2025-LPIG-0001"
            className={cn(inputClass, "font-mono mb-2")}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
          />
          {searchError && <p className="text-xs text-red-500 mb-3">{searchError}</p>}
          <button
            onClick={handleSearch}
            className="w-full py-2.5 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 flex items-center justify-center gap-2"
          >
            Rechercher <ArrowRight size={15} />
          </button>
        </div>
      )}

      {currentStep === 2 && student && (
        <div className="max-w-2xl mx-auto space-y-4">
          <div className="bg-card border border-border rounded-2xl p-5 flex items-center gap-4">
            <UserAvatar name={`${student.prenom} ${student.nom}`} size="lg" />
            <div>
              <h3 className="font-bold text-lg">{student.prenom} {student.nom}</h3>
              <p className="font-mono text-sm text-muted-foreground">{student.matricule}</p>
              <p className="text-xs text-muted-foreground mt-1">
                {student.filiere} · {student.niveau} · {student.annee}
              </p>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div className={cn(
              "rounded-xl border p-4",
              student.soldeDu > 0 && derogationActive ? "border-blue-300 bg-blue-50" : student.soldeDu > 0 ? "border-amber-300 bg-amber-50" : "border-emerald-300 bg-emerald-50",
            )}>
              <p className="text-xs font-medium text-muted-foreground mb-1">Situation financière</p>
              {student.soldeDu > 0 && derogationActive ? (
                <p className="text-sm text-blue-800 flex items-center gap-1">
                  <AlertTriangle size={14} /> Impayés : {formatCFA(student.soldeDu)} — dérogation {derogationActive.reference} active jusqu'au {formatShortDate(derogationActive.dateFin)}
                </p>
              ) : student.soldeDu > 0 ? (
                <p className="text-sm text-amber-800 flex items-center gap-1">
                  <AlertTriangle size={14} /> Impayés : {formatCFA(student.soldeDu)}
                </p>
              ) : (
                <p className="text-sm text-emerald-700">Aucun impayé</p>
              )}
              {student.soldeDu > 0 && <p className="text-xs text-muted-foreground mt-1">Ce montant reste dû après la réinscription.</p>}
            </div>
            <div className="rounded-xl border border-border p-4 bg-card">
              <p className="text-xs font-medium text-muted-foreground mb-1">
                {decisionAnnuelle ? `Délibération annuelle ${decisionAnnuelle.annee}` : "Dernière délibération de semestre"}
              </p>
              {decisionAnnuelle ? (
                <p className="text-sm" data-testid="reinscription-deliberation">
                  <span className={cn("font-semibold", decisionAnnuelle.ligne.decisionFinale === "admis" ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400")}>
                    {DECISION_ANNUELLE_LABELS[decisionAnnuelle.ligne.decisionFinale]}
                  </span>
                  {" · "}{decisionAnnuelle.ligne.creditsObtenus}/{decisionAnnuelle.ligne.creditsTotal} crédits de l&apos;année
                </p>
              ) : ligneDeliberation ? (
                <p className="text-sm" data-testid="reinscription-deliberation">
                  <span className={cn("font-semibold", ligneDeliberation.decisionFinale === "admis" ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400")}>
                    {DECISION_LABELS[ligneDeliberation.decisionFinale]}
                  </span>
                  {" · "}Moyenne : {formatNote(ligneDeliberation.moyenne)}
                  <span className="block text-xs text-muted-foreground mt-0.5">L&apos;année n&apos;a pas encore été délibérée.</span>
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Pas encore de délibération enregistrée</p>
              )}
            </div>
          </div>

          {eligibility && (
            <div className={cn(
              "rounded-xl p-3 text-xs",
              eligibility.decision === "allowed" && "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
              eligibility.decision === "conditional" && "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200",
              eligibility.decision === "blocked" && "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300",
            )} data-testid="reinscription-decision">
              <p className="font-semibold mb-1">Réinscription{niveauCible ? ` en ${niveauCible.alias}` : ""} : {LIBELLE_DECISION_REINSCRIPTION[eligibility.decision]}</p>
              <ul className="list-disc ml-4">
                {eligibility.reasons.map((r) => <li key={r}>{r}</li>)}
              </ul>
            </div>
          )}
          {dejaInscrit && (
            <div className="rounded-xl p-3 text-xs bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300" data-testid="reinscription-deja-inscrit">
              <p className="font-semibold mb-1">Déjà inscrit(e) en {anneeActuelle} ({dejaInscrit.classe || dejaInscrit.niveau})</p>
              <p>Pour changer sa classe cette année : Scolarité &gt; Inscription &gt; Correction d&apos;inscription. Pour l&apos;inscrire l&apos;an prochain : définissez d&apos;abord la nouvelle année comme courante (Académiques &gt; Années académiques).</p>
            </div>
          )}
          <div className="flex gap-3">
            <button onClick={() => setCurrentStep(1)} className="flex-1 py-2.5 border border-border rounded-xl text-sm hover:bg-muted">
              Retour
            </button>
            <button
              onClick={() => setCurrentStep(3)}
              disabled={eligibility?.decision === "blocked" || !!dejaInscrit}
              title={eligibility?.decision === "blocked" ? "Réinscription bloquée : voir les motifs ci-dessus" : undefined}
              className="flex-1 py-2.5 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 flex items-center justify-center gap-2 disabled:bg-muted disabled:text-muted-foreground disabled:cursor-not-allowed"
              data-testid="reinscription-continuer"
            >
              Continuer <ArrowRight size={15} />
            </button>
          </div>
        </div>
      )}

      {currentStep === 3 && student && (
        <form noValidate onSubmit={handleStep3} className="max-w-2xl mx-auto bg-card border border-border rounded-2xl p-6 space-y-4">
          <h3 className="font-bold flex items-center gap-2">
            <GraduationCap size={18} className="text-primary" /> Inscription académique {anneeActuelle}
          </h3>

          <div>
            <label htmlFor="reinscription-champ-1" className="block text-xs font-medium text-muted-foreground mb-1.5">Filière</label>
            <select id="reinscription-champ-1" {...form3.register("filiereId", { required: true, onChange: () => { form3.setValue("niveauId", ""); form3.setValue("classeId", ""); } })} className={inputClass}>
              <option value="">— Choisir —</option>
              {FILIERES.filter((f) => f.statut === "actif").map((f) => (
                <option key={f.id} value={f.id}>{f.code} — {f.nom}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="reinscription-champ-2" className="block text-xs font-medium text-muted-foreground mb-1.5">Niveau</label>
            <select id="reinscription-champ-2" {...form3.register("niveauId", { required: true, onChange: () => form3.setValue("classeId", "") })} className={inputClass}>
              <option value="">— Choisir —</option>
              {niveauxFiliere.map((n) => (
                <option key={n.id} value={n.id}>{n.nom} ({n.alias})</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="reinscription-champ-3" className="block text-xs font-medium text-muted-foreground mb-1.5">{optionsDuNiveau(selectedNiveau).length > 0 ? "Classe (option MO, RH…)" : "Classe"}</label>
            <select id="reinscription-champ-3" {...form3.register("classeId", { required: true })} className={inputClass}>
              <option value="">— Choisir —</option>
              {classesDispo.map((c) => (
                <option key={c.id} value={c.id}>{c.nom}{getOptionById(c.optionId) ? ` — ${getOptionById(c.optionId)?.intitule}` : ""} ({c.inscrits}/{c.max})</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="reinscription-champ-4" className="block text-xs font-medium text-muted-foreground mb-1.5">Statut inscription</label>
            <select id="reinscription-champ-4" {...form3.register("statut", { required: true })} className={inputClass}>
              {STATUTS_INSCRIPTION.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </div>

          {eligibility?.decision === "blocked" && (
            <ul className="list-disc ml-4 text-xs text-red-600 dark:text-red-400" role="alert">{eligibility.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          )}

          <div className="flex gap-3 pt-2">
            <button type="button" onClick={() => setCurrentStep(2)} className="flex-1 py-2.5 border border-border rounded-xl text-sm hover:bg-muted">
              Retour
            </button>
            <button type="submit" disabled={eligibility?.decision === "blocked"} className="flex-1 py-2.5 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-40" data-testid="reinscription-vers-frais">
              Frais de l&apos;année
            </button>
          </div>
        </form>
      )}

      {currentStep === 4 && student && (
        <form noValidate onSubmit={(e) => { e.preventDefault(); setCurrentStep(5); }} className="max-w-2xl mx-auto bg-card border border-border rounded-2xl p-6 space-y-4">
          <h3 className="font-bold flex items-center gap-2">
            <CreditCard size={18} className="text-primary" /> Frais {anneeActuelle}
          </h3>

          {dejaFactures.length > 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="reinscription-deja-facture">
              Les frais {anneeActuelle} de cet étudiant sont déjà facturés ({dejaFactures.length} quittance{dejaFactures.length > 1 ? "s" : ""}) : rien n&apos;est réémis, les règlements se font à la caisse.
            </p>
          ) : (
            <>
              {modelesDisponibles.length > 0 ? (
                <div>
                  <label htmlFor="reinscription-modele" className="block text-xs font-medium text-muted-foreground mb-1.5">Modèle de frais</label>
                  <select id="reinscription-modele" value={modeleFraisId} onChange={(e) => { setModeleChoisi(e.target.value); setExclusChoisis(null); setEcheancesReglees(new Set()); }} className={inputClass} data-testid="reinscription-modele">
                    <option value="">Sélectionner</option>
                    {modelesDisponibles.map((m) => <option key={m.id} value={m.id}>{m.intitule}</option>)}
                  </select>
                </div>
              ) : (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  Aucune grille tarifaire pour {niveauCible?.alias} en {anneeActuelle} : seul un montant versé peut être enregistré ici. Configurez la grille dans Finances &gt; Configuration des frais, puis facturez par Émission en masse.
                </p>
              )}

              {grille && repartition && (
                <>
                  {lignesADecocher.length > 0 && (
                    <div className="rounded-xl border border-border p-3 space-y-1.5">
                      <p className="text-xs font-semibold text-foreground">Frais obligatoires — décochez ceux à ne pas facturer</p>
                      {lignesADecocher.map((l) => (
                        <label key={l.id} className="flex items-center gap-2 text-xs px-1 py-1 rounded-lg hover:bg-muted">
                          <input type="checkbox" checked={!exclus.has(l.id)} className="w-3.5 h-3.5 rounded" data-testid={`reinscription-frais-${l.id}`}
                            onChange={() => { const n = new Set(exclus); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); setExclusChoisis(n); }} />
                          <span className="flex-1 text-muted-foreground">{l.intitule}{exclus.has(l.id) && ancien && uniques.includes(l) ? " (payé une seule fois, non refacturé)" : ""}</span>
                          <span className="font-medium">{formatCFA(l.montant)}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  {frais && frais.echeances.length > 0 && (
                    <div className="rounded-xl border border-border p-3 space-y-1.5">
                      <p className="text-xs font-semibold text-foreground">Échéances{regle ? " — cochez celles réglées maintenant" : ""}</p>
                      {frais.echeances.map((e) => (
                        <label key={e.id} className="flex items-center gap-2 text-xs px-1 py-1 rounded-lg hover:bg-muted">
                          {regle && (
                            <input type="checkbox" checked={echeancesReglees.has(e.id)} className="w-3.5 h-3.5 rounded" data-testid={`reinscription-echeance-${e.index}`}
                              onChange={() => setEcheancesReglees((prev) => { const n = new Set(prev); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); return n; })} />
                          )}
                          <span className="flex-1 text-muted-foreground">{libelleEcheance(e)} — {dateEcheanceLisible(e)}</span>
                          <span className="font-medium">{formatCFA(e.montant)}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={regle} onChange={(e) => { setRegle(e.target.checked); if (!e.target.checked) setEcheancesReglees(new Set()); }} className="w-4 h-4 rounded" data-testid="reinscription-regle" />
                    L&apos;étudiant règle maintenant
                  </label>
                </>
              )}

              {modelesDisponibles.length === 0 && (
                <div>
                  <label htmlFor="reinscription-montant" className="block text-xs font-medium text-muted-foreground mb-1.5">Montant versé (facultatif)</label>
                  <input id="reinscription-montant" type="number" min={0} value={montantLibre} onChange={(e) => setMontantLibre(e.target.value)} className={inputClass} data-testid="reinscription-montant" />
                </div>
              )}

              {(grille ? regle : montantSansGrille > 0) && (
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="reinscription-moyen" className="block text-xs font-medium text-muted-foreground mb-1.5">Mode de paiement *</label>
                    <select id="reinscription-moyen" value={moyen} onChange={(e) => setMoyen(e.target.value)} className={inputClass} data-testid="reinscription-moyen">
                      <option value="">Sélectionner</option>
                      {modesPaiement.map((m) => <option key={m.id} value={m.intitule}>{m.intitule}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="reinscription-reference" className="block text-xs font-medium text-muted-foreground mb-1.5">N° reçu / référence</label>
                    <input id="reinscription-reference" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Auto si vide" className={cn(inputClass, "font-mono")} />
                  </div>
                </div>
              )}
            </>
          )}

          <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs space-y-1" data-testid="reinscription-recap">
            <div className="flex justify-between"><span>Impayé des années passées</span><span className="font-semibold">{formatCFA(student.soldeDu)}</span></div>
            <div className="flex justify-between"><span>Frais {anneeActuelle}</span><span className="font-semibold">{formatCFA(facture)}</span></div>
            <div className="flex justify-between"><span>Réglé maintenant</span><span className="font-semibold text-primary">{formatCFA(encaisse)}</span></div>
            <div className="flex justify-between"><span>Reste dû après la réinscription</span><span className="font-semibold">{formatCFA(student.soldeDu + facture - encaisse)}</span></div>
          </div>

          <div className="flex gap-3 pt-2">
            <button type="button" onClick={() => setCurrentStep(3)} className="flex-1 py-2.5 border border-border rounded-xl text-sm hover:bg-muted">
              Retour
            </button>
            <button type="submit" disabled={moyenManquant || (modelesDisponibles.length > 0 && !modeleFraisId && dejaFactures.length === 0)} className="flex-1 py-2.5 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-40" data-testid="reinscription-vers-confirmation">
              Confirmer
            </button>
          </div>
        </form>
      )}

      {currentStep === 5 && student && step3Data && (
        <div className="max-w-lg mx-auto bg-card border border-border rounded-2xl p-6 text-center">
          <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto mb-4">
            <Check size={28} />
          </div>
          <h3 className="font-bold text-xl mb-2">Confirmer la réinscription</h3>
          <p className="text-sm text-muted-foreground mb-4">
            {student.prenom} {student.nom} — {student.matricule}
            <br />
            {niveauCible?.alias} · {classes.find((c) => c.id === step3Data.classeId)?.nom} · {anneeActuelle}
            <br />
            Frais {formatCFA(facture)}, réglé maintenant {formatCFA(encaisse)}
            {student.soldeDu > 0 && <><br />Impayé conservé : {formatCFA(student.soldeDu)}</>}
          </p>
          <button
            onClick={handleConfirm}
            data-testid="reinscription-enregistrer"
            className="w-full py-2.5 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 mb-2"
          >
            Enregistrer et voir le dossier
          </button>
          <button onClick={() => setLocation("/admin/students")} className="w-full py-2 text-sm text-muted-foreground hover:text-foreground">
            Retour à la liste
          </button>
        </div>
      )}
    </div>
  );
}
