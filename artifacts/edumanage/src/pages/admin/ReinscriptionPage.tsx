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
import { getGrilleFrais } from "@/data/grilleFraisStore";
import { useGrillesFrais } from "@/hooks/useGrilleFraisStore";
import { useClasses } from "@/hooks/useStructureStore";
import { useModesPaiementFinance } from "@/hooks/useFinanceSettingsStore";
import {
  STATUTS_INSCRIPTION, STATUTS_PAIEMENT, MODES_SCOLARITE,
} from "@/lib/inscriptionConstants";
import {
  getEtudiantByMatricule,
  registerReinscription,
  registerPaiement,
  emettreQuittanceBrute,
  type EtudiantRecord,
} from "@/data/studentStore";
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
  { id: 4, label: "Paiement", icon: CreditCard },
  { id: 5, label: "Confirmation", icon: Check },
];

interface Step3Data {
  filiereId: string;
  niveauId: string;
  classeId: string;
  statut: string;
}

interface Step4Data {
  modeScolarite: string;
  montant: number;
  moyenPaiement: string;
  statutPaiement: string;
  reference?: string;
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
  const [step4Data, setStep4Data] = useState<Step4Data | null>(null);

  const form3 = useForm<Step3Data>({
    defaultValues: { filiereId: "", niveauId: "", classeId: "", statut: "actif" },
  });
  const form4 = useForm<Step4Data>({
    defaultValues: {
      modeScolarite: "mensualite",
      montant: 0,
      moyenPaiement: "Wave",
      statutPaiement: "paye",
      reference: "",
    },
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const m = params.get("matricule");
    if (m) {
      setSearchMatricule(m);
      const found = getEtudiantByMatricule(m);
      if (found) {
        setStudent(found);
        form3.setValue("filiereId", found.filiereId);
        const niveau = NIVEAUX.find((n) => n.alias === found.niveau && n.filiereId === found.filiereId);
        if (niveau) form3.setValue("niveauId", niveau.id);
      }
    }
  }, [form3]);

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

  const fraisRef = useMemo(() => {
    const niveau = NIVEAUX.find((n) => n.id === selectedNiveau);
    if (!niveau || !student?.modeleFraisId) return null;
    const grille = getGrilleFrais(selectedFiliere, niveau.alias, anneeActuelle, student.modeleFraisId);
    if (!grille) return null;
    const scolariteAnnuelle = grille.lignes.filter((l) => l.modalite === "echeances").reduce((s, l) => s + l.montant, 0);
    return scolariteAnnuelle > 0 ? { scolariteAnnuelle } : null;
  }, [selectedFiliere, selectedNiveau, anneeActuelle, student]);

  const montantSuggere = useMemo(() => {
    if (!fraisRef) return 0;
    return form4.watch("modeScolarite") === "annuelle"
      ? fraisRef.scolariteAnnuelle
      : Math.round(fraisRef.scolariteAnnuelle / 10);
  }, [fraisRef, form4.watch("modeScolarite")]);

  // Le passage se décide sur l'année : le jury de semestre ne sert de repère qu'en l'absence de délibération annuelle.
  const decisionAnnuelle = student ? getDerniereDecisionAnnuelle(student.id) : undefined;
  const ligneDeliberation = student && !decisionAnnuelle ? getDerniereLigneDeliberation(student.id) : undefined;
  const niveauCible = NIVEAUX.find((n) => n.id === selectedNiveau);
  const eligibility = student ? checkReinscriptionEligibility(student.id, niveauCible) : null;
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
    form3.setValue("filiereId", found.filiereId);
    const niveau = NIVEAUX.find((n) => n.alias === found.niveau && n.filiereId === found.filiereId);
    if (niveau) form3.setValue("niveauId", niveau.id);
    setCurrentStep(2);
  };

  const handleStep3 = form3.handleSubmit((data) => {
    setStep3Data(data);
    if (fraisRef) {
      form4.setValue("montant", Math.round(fraisRef.scolariteAnnuelle / 10));
    }
    setCurrentStep(4);
  });

  const handleStep4 = form4.handleSubmit((data) => {
    setStep4Data(data);
    setCurrentStep(5);
  });

  const handleConfirm = () => {
    if (!student || !step3Data || !step4Data) return;
    const niveau = NIVEAUX.find((n) => n.id === step3Data.niveauId);
    // montantSuggere n'est qu'une suggestion (dérivée de la grille tarifaire si le modèle de
    // frais de l'étudiant est connu) — le montant réellement encaissé est celui saisi par
    // l'admin, sans le plafonner à 0 quand aucune grille n'est trouvée (étudiant historique sans
    // modeleFraisId, par exemple).
    const montantPaye = step4Data.statutPaiement === "impaye" ? 0 : Math.max(0, step4Data.montant);
    const resteDu = montantSuggere > 0 ? Math.max(0, montantSuggere - montantPaye) : 0;
    const today = new Date().toISOString().split("T")[0];
    const modeLabel = MODES_SCOLARITE.find((m) => m.value === step4Data.modeScolarite)?.label ?? "Scolarité";

    try {
      // Solde remis à 0 puis reconstruit par les mêmes primitives que l'inscription initiale
      // (registerPaiement/emettreQuittanceBrute) — pour qu'un vrai reçu/quittance existe au lieu
      // de se contenter d'écraser soldeDu.
      registerReinscription({
        etudiantId: student.id,
        annee: anneeActuelle,
        filiereId: step3Data.filiereId,
        classeId: step3Data.classeId,
        niveau: niveau?.alias ?? student.niveau,
        statut: step3Data.statut,
        soldeDu: 0,
      });

      if (montantPaye > 0) {
        registerPaiement({
          etudiantId: student.id,
          rubrique: `Réinscription — ${modeLabel}`,
          montant: montantPaye,
          moyen: step4Data.moyenPaiement,
          reference: step4Data.reference || "",
          date: today,
          statut: "paye",
          lignes: [{ label: `Réinscription — ${modeLabel}`, montant: montantPaye }],
          recordOnly: true,
        });
      }
      if (resteDu > 0) {
        emettreQuittanceBrute({
          etudiantId: student.id,
          date: today,
          lignes: [{ label: `Réinscription — ${modeLabel} (solde)`, montant: resteDu }],
          reference: `Réinscription ${student.matricule} — solde`,
        });
      }

      setLocation(`/admin/students/${student.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Réinscription impossible");
    }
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
        subtitle="Parcours court : recherche par matricule, vérifications et paiement scolarité uniquement"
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
                <p className="text-sm text-emerald-700">Aucun impayé sur l'année en cours</p>
              )}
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
              <p className="font-semibold mb-1">Réinscription : {LIBELLE_DECISION_REINSCRIPTION[eligibility.decision]}</p>
              <ul className="list-disc ml-4">
                {eligibility.reasons.map((r) => <li key={r}>{r}</li>)}
              </ul>
            </div>
          )}
          <div className="flex gap-3">
            <button onClick={() => setCurrentStep(1)} className="flex-1 py-2.5 border border-border rounded-xl text-sm hover:bg-muted">
              Retour
            </button>
            <button
              onClick={() => setCurrentStep(3)}
              disabled={eligibility?.decision === "blocked"}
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
            <select id="reinscription-champ-1" {...form3.register("filiereId", { required: true })} className={inputClass}>
              <option value="">— Choisir —</option>
              {FILIERES.filter((f) => f.statut === "actif").map((f) => (
                <option key={f.id} value={f.id}>{f.code} — {f.nom}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="reinscription-champ-2" className="block text-xs font-medium text-muted-foreground mb-1.5">Niveau</label>
            <select id="reinscription-champ-2" {...form3.register("niveauId", { required: true })} className={inputClass}>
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

          <div className="flex gap-3 pt-2">
            <button type="button" onClick={() => setCurrentStep(2)} className="flex-1 py-2.5 border border-border rounded-xl text-sm hover:bg-muted">
              Retour
            </button>
            <button type="submit" className="flex-1 py-2.5 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90">
              Paiement scolarité
            </button>
          </div>
        </form>
      )}

      {currentStep === 4 && student && (
        <form noValidate onSubmit={handleStep4} className="max-w-2xl mx-auto bg-card border border-border rounded-2xl p-6 space-y-4">
          <h3 className="font-bold flex items-center gap-2">
            <CreditCard size={18} className="text-primary" /> Paiement scolarité uniquement
          </h3>
          <p className="text-xs text-muted-foreground">
            Les frais d'inscription unique ne sont pas refacturés (déjà payés :{" "}
            {student.inscriptionUniquePayee ? "oui" : "non"}).
          </p>

          <div>
            <label htmlFor="reinscription-champ-5" className="block text-xs font-medium text-muted-foreground mb-1.5">Mode scolarité</label>
            <select id="reinscription-champ-5" {...form4.register("modeScolarite")} className={inputClass}>
              {MODES_SCOLARITE.map((m) => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </select>
          </div>

          {fraisRef && (
            <p className="text-sm text-muted-foreground">
              Montant suggéré : <strong>{formatCFA(montantSuggere)}</strong>
            </p>
          )}

          <div>
            <label htmlFor="reinscription-champ-6" className="block text-xs font-medium text-muted-foreground mb-1.5">Montant versé</label>
            <input id="reinscription-champ-6" type="number" {...form4.register("montant", { valueAsNumber: true })} className={inputClass} />
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="reinscription-champ-7" className="block text-xs font-medium text-muted-foreground mb-1.5">Moyen</label>
              <select id="reinscription-champ-7" {...form4.register("moyenPaiement")} className={inputClass}>
                {modesPaiement.map((m) => (
                  <option key={m.id} value={m.intitule}>{m.intitule}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="reinscription-champ-8" className="block text-xs font-medium text-muted-foreground mb-1.5">Statut</label>
              <select id="reinscription-champ-8" {...form4.register("statutPaiement")} className={inputClass}>
                {STATUTS_PAIEMENT.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex gap-3 pt-2">
            <button type="button" onClick={() => setCurrentStep(3)} className="flex-1 py-2.5 border border-border rounded-xl text-sm hover:bg-muted">
              Retour
            </button>
            <button type="submit" className="flex-1 py-2.5 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90">
              Confirmer
            </button>
          </div>
        </form>
      )}

      {currentStep === 5 && student && step3Data && step4Data && (
        <div className="max-w-lg mx-auto bg-card border border-border rounded-2xl p-6 text-center">
          <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto mb-4">
            <Check size={28} />
          </div>
          <h3 className="font-bold text-xl mb-2">Confirmer la réinscription</h3>
          <p className="text-sm text-muted-foreground mb-4">
            {student.prenom} {student.nom} — {student.matricule}
            <br />
            Année {anneeActuelle} · Scolarité {formatCFA(step4Data.montant)}
          </p>
          <button
            onClick={handleConfirm}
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
