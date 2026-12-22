import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, ArrowRight, Check, Search, ClipboardCheck, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { UserAvatar } from "@/components/admin/UserAvatar";
import { useStudentStore, usePaiements } from "@/hooks/useStudentStore";
import { registerPaiement, payerQuittance, debiterAvoir } from "@/data/studentStore";
import type { EtudiantRecord, PaiementLigne, PaiementRecord } from "@/data/studentStore";
import { enregistrerEncaissement } from "@/data/encaissementStore";
import { getModelesFraisDisponibles } from "@/data/grilleFraisStore";
import { autresDecoupages, dateEcheanceLisible, fraisDeLaGrille, lignesNouvelleFacture, suiviFraisDeLAnnee, type SuiviFrais } from "@/data/fraisInscription";
import { useGrillesFrais } from "@/hooks/useGrilleFraisStore";
import { STATUTS_PAIEMENT } from "@/lib/inscriptionConstants";
import { useModesPaiementFinance, useModelesFrais } from "@/hooks/useFinanceSettingsStore";
import { useClasses } from "@/hooks/useStructureStore";
import { useAuth } from "@/contexts/AuthContext";
import { montantQuittance } from "@/pages/admin/PaiementsPage";
import { formatCFA, formatShortDate, moyenPaiementColor, cn } from "@/lib/utils";

const AUJOURDHUI = () => new Date().toISOString().slice(0, 10);

function dansTrenteJours(): string {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d.toISOString().slice(0, 10);
}

/** Où en est un frais, en clair : « Réglée », « En retard — reste 25 000 F CFA »… */
function etatLisible(s: SuiviFrais): { texte: string; classe: string } {
  const reste = s.reste < s.montant ? ` — reste ${formatCFA(s.reste)}` : "";
  if (s.etat === "reglee") return { texte: "Réglée", classe: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" };
  if (s.etat === "en_retard") return { texte: `En retard${reste}`, classe: "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300" };
  if (s.etat === "a_regler") return { texte: `${s.echeance && s.dateLimite ? "À venir" : "À régler"}${reste}`, classe: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300" };
  return { texte: "Pas encore facturée", classe: "bg-muted text-muted-foreground" };
}

/** Ce que facture une quittance : « Inscription, Scolarité — Échéance 1/8 (10/11/2026) ». */
function objetQuittance(q: PaiementRecord): string {
  return q.lignes && q.lignes.length > 0 ? q.lignes.map((l) => l.label).join(", ") : q.rubrique;
}

const STEP_LABELS = ["Sélectionner l'étudiant", "Facture unique", "Confirmation"];

export default function AddPaiementPage() {
  const [, setLocation] = useLocation();
  const etudiants = useStudentStore();
  const classes = useClasses();
  const paiements = usePaiements();
  const modesPaiement = useModesPaiementFinance();
  const modelesFrais = useModelesFrais();
  useGrillesFrais(); // s'abonne pour recalculer si la grille tarifaire change
  const { currentUser } = useAuth();
  const [step, setStep] = useState(1);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedStudent, setSelectedStudent] = useState<EtudiantRecord | null>(null);
  const [payMode, setPayMode] = useState<"nouvelle" | "existante">("nouvelle");
  const [selectedQuittance, setSelectedQuittance] = useState<PaiementRecord | null>(null);
  const [selectedMoyen, setSelectedMoyen] = useState("Wave");
  const [modeleFraisId, setModeleFraisId] = useState("");
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [montantVerse, setMontantVerse] = useState("");
  const [dateOperation, setDateOperation] = useState(new Date().toISOString().split("T")[0]);
  const [dateLimite, setDateLimite] = useState(dansTrenteJours);
  /** Date limite choisie à la main : cocher une échéance ne la remplace plus. */
  const [dateLimiteChoisie, setDateLimiteChoisie] = useState(false);
  const [statutPaiement, setStatutPaiement] = useState("paye");
  const [reference, setReference] = useState("");
  const [classeId, setClasseId] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const modelesDisponibles = useMemo(() => {
    if (!selectedStudent) return [];
    const ids = new Set(getModelesFraisDisponibles(selectedStudent.filiereId, selectedStudent.niveau, selectedStudent.annee));
    return modelesFrais.filter((m) => ids.has(m.id));
  }, [selectedStudent, modelesFrais]);

  const frais = selectedStudent && modeleFraisId
    ? fraisDeLaGrille(selectedStudent.filiereId, selectedStudent.niveau, selectedStudent.annee, modeleFraisId)
    : undefined;
  // Relu à chaque affichage : un autre poste a pu facturer ou régler entre-temps (paiements suivis).
  const suivi: SuiviFrais[] = selectedStudent && frais ? suiviFraisDeLAnnee(selectedStudent.id, selectedStudent.annee, frais, AUJOURDHUI()) : [];
  const decoupages = selectedStudent && frais ? autresDecoupages(selectedStudent.id, selectedStudent.annee, frais) : [];
  const aFacturer = suivi.filter((s) => s.etat === "non_facturee" && selectedItemIds.includes(s.id));

  useEffect(() => {
    setModeleFraisId(selectedStudent?.modeleFraisId ?? "");
    setSelectedItemIds([]);
    setDateLimite(dansTrenteJours());
    setDateLimiteChoisie(false);
  }, [selectedStudent]);

  /** Coche ou décoche un frais : le montant versé suit le total, et la date limite reprend la
   * première échéance cochée (30 jours sans échéance datée), sauf si elle a été choisie à la main. */
  const basculerFrais = (id: string) => {
    const choisis = selectedItemIds.includes(id) ? selectedItemIds.filter((v) => v !== id) : [...selectedItemIds, id];
    setSelectedItemIds(choisis);
    const retenus = suivi.filter((s) => s.etat === "non_facturee" && choisis.includes(s.id));
    setMontantVerse(String(retenus.reduce((s, x) => s + x.montant, 0)));
    if (!dateLimiteChoisie) {
      const dates = retenus.flatMap((s) => (s.echeance && !s.echeance.dateADefinir ? [s.echeance.date] : [])).sort();
      setDateLimite(dates[0] ?? dansTrenteJours());
    }
  };

  const pendingQuittances = useMemo(() => {
    if (!selectedStudent) return [];
    return paiements
      .filter((p) => p.etudiantId === selectedStudent.id && p.statut !== "annule" && p.montant < montantQuittance(p))
      .sort((a, b) => (a.dateLimite ?? a.date).localeCompare(b.dateLimite ?? b.date));
  }, [paiements, selectedStudent]);

  const pickQuittance = (q: PaiementRecord) => {
    setSelectedQuittance(q);
    setPayMode("existante");
    const reste = montantQuittance(q) - q.montant;
    setMontantVerse(String(reste));
    setDateOperation(new Date().toISOString().split("T")[0]);
    setReference("");
    setStep(2);
  };

  const lignes: PaiementLigne[] = aFacturer.map((s) => ({ label: s.libelleFacture, montant: s.montant }));
  const totalFacture = lignes.reduce((s, l) => s + l.montant, 0);

  const needsClasse = statutPaiement === "paye" && !selectedStudent?.classeId;

  const filteredStudents = searchQuery.length > 1
    ? etudiants.filter((e) =>
        `${e.prenom} ${e.nom}`.toLowerCase().includes(searchQuery.toLowerCase()) ||
        e.matricule.toLowerCase().includes(searchQuery.toLowerCase())
      ).slice(0, 5)
    : [];

  const isAvoir = selectedMoyen.toUpperCase() === "AVOIR";
  const soldeAvoirDisponible = selectedStudent?.soldeAvoir ?? 0;
  const avoirInsuffisant = isAvoir && Number(montantVerse) > soldeAvoirDisponible;

  const handleSubmit = () => {
    if (!selectedStudent) return;
    const encaissePar = currentUser?.name ?? "Administration";
    try {
    if (payMode === "existante") {
      if (!selectedQuittance) return;
      const montantEvent = Number(montantVerse) || 0;
      const quittanceLignes =
        selectedQuittance.lignes && selectedQuittance.lignes.length > 0
          ? selectedQuittance.lignes
          : [{ label: selectedQuittance.rubrique, montant: selectedQuittance.montant || montantQuittance(selectedQuittance) }];
      payerQuittance({
        id: selectedQuittance.id,
        montant: montantEvent,
        moyen: selectedMoyen,
        reference,
        date: dateOperation,
      });
      if (montantEvent > 0) {
        enregistrerEncaissement({
          quittanceId: selectedQuittance.id,
          quittanceReference: selectedQuittance.numeroRecu,
          quittanceDateEmission: selectedQuittance.date,
          quittanceDateLimite: selectedQuittance.dateLimite,
          montantQuittanceTotal: montantQuittance(selectedQuittance),
          quittanceLignes,
          dejaPayeAvant: selectedQuittance.montant,
          etudiantId: selectedStudent.id,
          payeur: `${selectedStudent.matricule} - ${selectedStudent.prenom} ${selectedStudent.nom}`,
          filiere: selectedStudent.filiere,
          annee: selectedStudent.annee,
          montant: montantEvent,
          moyen: selectedMoyen,
          referenceBancaire: reference || undefined,
          date: dateOperation,
          encaissePar,
        });
      }
      if (isAvoir && montantEvent > 0) {
        const ok = debiterAvoir(selectedStudent.id, montantEvent);
        if (!ok) toast.error("Solde avoir insuffisant au moment de la validation — le règlement a tout de même été enregistré.");
      }
      setSubmitted(true);
      setTimeout(() => setLocation(`/admin/paiements/${selectedQuittance.id}`), 1500);
      return;
    }
    // Relu au moment de valider : refusé si un frais choisi vient d'être facturé par un autre poste.
    const lignesFacture = frais
      ? lignesNouvelleFacture(suiviFraisDeLAnnee(selectedStudent.id, selectedStudent.annee, frais, AUJOURDHUI()), selectedItemIds)
      : [];
    if (lignesFacture.length === 0) return;
    const verse = Number(montantVerse) || totalFacture;
    const created = registerPaiement({
      etudiantId: selectedStudent.id,
      rubrique: "Facture unique",
      montant: verse,
      moyen: selectedMoyen,
      reference,
      date: dateOperation,
      statut: statutPaiement,
      lignes: lignesFacture,
      classeId: classeId || undefined,
      dateLimite: dateLimite || undefined,
    });
    if (verse > 0) {
      enregistrerEncaissement({
        quittanceId: created.id,
        quittanceReference: created.numeroRecu,
        quittanceDateEmission: created.date,
        quittanceDateLimite: created.dateLimite,
        montantQuittanceTotal: totalFacture,
        quittanceLignes: lignesFacture,
        dejaPayeAvant: 0,
        etudiantId: selectedStudent.id,
        payeur: `${selectedStudent.matricule} - ${selectedStudent.prenom} ${selectedStudent.nom}`,
        filiere: selectedStudent.filiere,
        annee: selectedStudent.annee,
        montant: verse,
        moyen: selectedMoyen,
        referenceBancaire: reference || undefined,
        date: dateOperation,
        encaissePar,
      });
    }
    if (isAvoir && verse > 0) {
      const ok = debiterAvoir(selectedStudent.id, verse);
      if (!ok) toast.error("Solde avoir insuffisant au moment de la validation — le règlement a tout de même été enregistré.");
    }
    setSubmitted(true);
    setTimeout(() => setLocation(`/admin/students/${selectedStudent.id}`), 1500);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Paiement impossible");
    }
  };

  const restantQuittance = selectedQuittance ? montantQuittance(selectedQuittance) - selectedQuittance.montant : 0;
  const canConfirmStep2Existante = !!selectedQuittance && Number(montantVerse) > 0 && !avoirInsuffisant;
  const canConfirmStep2 =
    (payMode === "existante" ? canConfirmStep2Existante : lignes.length > 0 && (!needsClasse || !!classeId)) && !avoirInsuffisant;

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Finances" }, { label: "Paiements", href: "/admin/paiements" }, { label: "Enregistrer" }]}
        title="Enregistrer un Paiement"
        subtitle="Facture unique multi-rubriques — un seul reçu détaillé"
        actions={
          <button onClick={() => setLocation("/admin/paiements")} className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm hover:bg-muted transition-colors">
            <ArrowLeft size={15} /> Retour
          </button>
        }
      />

      <div className="flex items-center justify-center mb-8">
        {STEP_LABELS.map((label, i) => (
          <div key={i} className="flex items-center">
            <div className="flex flex-col items-center">
              <div className={cn(
                "w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold transition-all",
                step === i + 1 ? "bg-primary text-white shadow-lg shadow-primary/30" :
                step > i + 1 ? "bg-emerald-500 text-white" : "bg-muted text-muted-foreground"
              )}>
                {step > i + 1 ? <Check size={14} /> : i + 1}
              </div>
              <span className={cn("text-xs font-medium mt-1.5 whitespace-nowrap max-w-24 text-center", step === i + 1 ? "text-primary" : "text-muted-foreground")}>
                {label}
              </span>
            </div>
            {i < STEP_LABELS.length - 1 && (
              <div className={cn("h-0.5 w-14 mx-2 mb-5 rounded-full transition-all", step > i + 1 ? "bg-emerald-500" : "bg-muted")} />
            )}
          </div>
        ))}
      </div>

      <div className="max-w-xl mx-auto">
        {step === 1 && (
          <div className="bg-card border border-border rounded-2xl p-6" style={{ boxShadow: "var(--shadow-sm)" }}>
            <h3 className="font-bold text-foreground text-lg mb-4" style={{ fontFamily: "Outfit, sans-serif" }}>Rechercher l&apos;étudiant</h3>
            <div className="relative mb-4">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input aria-label="Nom, prénom ou matricule"
                autoFocus
                type="search"
                placeholder="Nom, prénom ou matricule..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-3 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
                data-testid="search-student"
              />
            </div>
            {filteredStudents.map((stu) => (
              <div
                key={stu.id}
                className={cn(
                  "flex items-center gap-3 p-4 rounded-xl border cursor-pointer transition-all mb-2",
                  selectedStudent?.id === stu.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted"
                )}
                onClick={() => setSelectedStudent(stu)}
                data-testid={`student-option-${stu.id}`}
              >
                <UserAvatar name={`${stu.prenom} ${stu.nom}`} size="sm" />
                <div className="flex-1">
                  <div className="font-medium text-foreground text-sm">{stu.prenom} {stu.nom}</div>
                  <div className="text-xs text-muted-foreground font-mono" style={{ fontFamily: "JetBrains Mono, monospace" }}>{stu.matricule}</div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-semibold text-foreground">{stu.classe}</div>
                  {stu.soldeDu > 0 && <div className="text-xs text-red-500">Doit {formatCFA(stu.soldeDu)}</div>}
                </div>
              </div>
            ))}
            {searchQuery.length > 1 && filteredStudents.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-4">Aucun étudiant trouvé</p>
            )}

            {selectedStudent && pendingQuittances.length > 0 && (
              <div className="mt-4 border border-amber-200 bg-amber-50/60 rounded-xl p-4">
                <p className="text-xs font-semibold text-amber-800 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                  <ReceiptText size={13} /> Quittances en attente de règlement
                </p>
                <div className="space-y-2">
                  {pendingQuittances.map((q) => (
                    <div key={q.id} className="flex items-center justify-between gap-3 bg-card border border-border rounded-lg px-3 py-2">
                      <div className="min-w-0" data-testid={`quittance-attente-${q.id}`}>
                        <p className="text-sm font-medium">{objetQuittance(q)}</p>
                        <p className="text-xs text-muted-foreground">
                          {q.numeroRecu} — reste {formatCFA(montantQuittance(q) - q.montant)}
                          {q.dateLimite && !objetQuittance(q).includes(formatShortDate(q.dateLimite)) && ` — à régler avant le ${formatShortDate(q.dateLimite)}`}
                          {q.dateLimite && q.dateLimite < AUJOURDHUI() && <span className="text-red-600 dark:text-red-400 font-medium"> (en retard)</span>}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => pickQuittance(q)}
                        className="px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-lg hover:bg-primary/90 transition-colors"
                        data-testid={`btn-payer-quittance-${q.id}`}
                      >
                        Régler
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button
              onClick={() => {
                if (selectedStudent) {
                  setPayMode("nouvelle");
                  setSelectedQuittance(null);
                  setMontantVerse("");
                  setClasseId(selectedStudent.classeId && !selectedStudent.classe.includes("attente") ? "" : "");
                  setStep(2);
                }
              }}
              disabled={!selectedStudent}
              className="w-full py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary/90 disabled:opacity-40 transition-colors mt-4 flex items-center justify-center gap-2"
              data-testid="btn-next-step1"
            >
              Nouvelle facture <ArrowRight size={16} />
            </button>
          </div>
        )}

        {step === 2 && selectedStudent && payMode === "existante" && selectedQuittance && (
          <div className="bg-card border border-border rounded-2xl p-6 space-y-5" style={{ boxShadow: "var(--shadow-sm)" }}>
            <div className="flex items-center gap-3 p-3 bg-muted/30 rounded-xl border border-border">
              <UserAvatar name={`${selectedStudent.prenom} ${selectedStudent.nom}`} size="sm" />
              <div>
                <div className="font-semibold text-foreground text-sm">{selectedStudent.prenom} {selectedStudent.nom}</div>
                <div className="text-xs text-muted-foreground">Règlement de la quittance {selectedQuittance.numeroRecu}</div>
              </div>
            </div>

            <div className="bg-muted/30 border border-border rounded-xl p-4 space-y-2">
              {(selectedQuittance.lignes && selectedQuittance.lignes.length > 0
                ? selectedQuittance.lignes
                : [{ label: selectedQuittance.rubrique, montant: selectedQuittance.montant }]
              ).map((l, i) => (
                <div key={i} className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{l.label}</span>
                  <span>{formatCFA(l.montant)}</span>
                </div>
              ))}
              {selectedQuittance.dateLimite && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Date limite</span>
                  <span>{formatShortDate(selectedQuittance.dateLimite)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm border-t border-border pt-2 font-semibold">
                <span>Déjà payé</span>
                <span>{formatCFA(selectedQuittance.montant)}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-primary">
                <span>Reste à payer</span>
                <span>{formatCFA(restantQuittance)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="add-paiement-champ-1" className="block text-xs font-medium text-muted-foreground mb-1.5">Montant versé (FCFA) *</label>
                <input id="add-paiement-champ-1"
                  type="number"
                  value={montantVerse}
                  onChange={(e) => setMontantVerse(e.target.value)}
                  max={restantQuittance}
                  className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 font-mono"
                  data-testid="input-montant"
                />
                {Number(montantVerse) > 0 && Number(montantVerse) < restantQuittance && (
                  <p className="text-[11px] text-amber-600 mt-1">Versement partiel — la quittance restera en statut Acompte.</p>
                )}
              </div>
              <div>
                <label htmlFor="add-paiement-champ-2" className="block text-xs font-medium text-muted-foreground mb-1.5">Date d&apos;opération *</label>
                <input id="add-paiement-champ-2" type="date" value={dateOperation} onChange={(e) => setDateOperation(e.target.value)} className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-3">Mode de paiement *</label>
              <div className="grid grid-cols-3 gap-2">
                {modesPaiement.map((m) => {
                  const colors = moyenPaiementColor(m.intitule);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedMoyen(m.intitule)}
                      className={cn(
                        "flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 transition-all text-xs font-semibold",
                        selectedMoyen === m.intitule ? "border-current" : "border-border hover:border-muted-foreground",
                      )}
                      style={selectedMoyen === m.intitule ? { background: colors.bg, color: colors.color, borderColor: colors.color } : {}}
                      data-testid={`moyen-${m.code}`}
                    >
                      <div className="w-5 h-5 rounded-full" style={{ background: colors.color }} />
                      {m.intitule}
                    </button>
                  );
                })}
              </div>
              {isAvoir && (
                <p className={cn("text-[11px] mt-2", avoirInsuffisant ? "text-red-600 font-medium" : "text-muted-foreground")}>
                  Solde avoir disponible : {formatCFA(soldeAvoirDisponible)}
                  {avoirInsuffisant && " — insuffisant pour ce montant"}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="add-paiement-champ-3" className="block text-xs font-medium text-muted-foreground mb-1.5">N° reçu / Référence</label>
              <input id="add-paiement-champ-3"
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Auto si vide"
                className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 font-mono"
              />
            </div>

            <div className="flex gap-3">
              <button onClick={() => setStep(1)} className="flex items-center gap-2 flex-1 justify-center py-3 border border-border rounded-xl font-medium hover:bg-muted transition-colors">
                <ArrowLeft size={16} /> Retour
              </button>
              <button
                onClick={() => canConfirmStep2 && setStep(3)}
                disabled={!canConfirmStep2}
                className="flex items-center gap-2 flex-1 justify-center py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary/90 disabled:opacity-40 transition-colors"
              >
                Confirmer <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 2 && selectedStudent && payMode === "nouvelle" && (
          <div className="bg-card border border-border rounded-2xl p-6 space-y-5" style={{ boxShadow: "var(--shadow-sm)" }}>
            <div className="flex items-center gap-3 p-3 bg-muted/30 rounded-xl border border-border">
              <UserAvatar name={`${selectedStudent.prenom} ${selectedStudent.nom}`} size="sm" />
              <div>
                <div className="font-semibold text-foreground text-sm">{selectedStudent.prenom} {selectedStudent.nom}</div>
                <div className="text-xs text-muted-foreground">{selectedStudent.classe} · Solde dû : <span className="text-red-500 font-medium">{formatCFA(selectedStudent.soldeDu)}</span></div>
              </div>
            </div>

            <div>
              <label htmlFor="add-paiement-champ-4" className="block text-xs font-medium text-muted-foreground mb-1.5">Modèle de frais *</label>
              <select id="add-paiement-champ-4"
                value={modeleFraisId}
                onChange={(e) => { setModeleFraisId(e.target.value); setSelectedItemIds([]); }}
                className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
                data-testid="addpaiement-modele-frais"
              >
                <option value="">Sélectionner…</option>
                {modelesDisponibles.map((m) => (
                  <option key={m.id} value={m.id}>{m.intitule}</option>
                ))}
              </select>
              {modeleFraisId && !frais && (
                <p className="text-xs text-amber-600 mt-1.5">Aucune grille tarifaire configurée pour ce modèle sur cette filière/niveau/année.</p>
              )}
            </div>

            {frais && (
              <div>
                <p className="block text-xs font-medium text-muted-foreground mb-2">Rubriques de la facture *</p>
                {decoupages.length > 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-300 mb-2" data-testid="autre-decoupage">
                    {decoupages.map((d) => `« ${d.intitule} » est déjà facturée cette année en ${d.nbEcheances} échéance${d.nbEcheances > 1 ? "s" : ""}`).join(" ; ")}
                    {" "}: vérifiez le modèle de frais et les quittances en attente avant de facturer.
                  </p>
                )}
                <div className="space-y-2">
                  {suivi.map((s) => {
                    const etat = etatLisible(s);
                    const facturable = s.etat === "non_facturee";
                    const checked = facturable && selectedItemIds.includes(s.id);
                    const reportee = s.reste > 0 && s.echeance && s.dateLimite && s.quittance && s.dateLimite !== s.echeance.date;
                    const detail = (
                      <span className="flex-1 min-w-[9rem]">
                        <span className="block text-sm font-medium text-foreground">{s.libelle}</span>
                        {(s.echeance || s.quittance) && (
                          <span className="block text-xs text-muted-foreground">
                            {[
                              s.echeance && dateEcheanceLisible(s.echeance),
                              reportee && `date limite ${formatShortDate(s.dateLimite)}`,
                              s.quittance?.numeroRecu,
                            ].filter(Boolean).join(" · ")}
                          </span>
                        )}
                        {s.doublons.length > 0 && (
                          <span className="block text-xs text-amber-700 dark:text-amber-300">Facturée plusieurs fois : {s.doublons.map((q) => q.numeroRecu).join(", ")} encore en attente.</span>
                        )}
                      </span>
                    );
                    const droite = (
                      <span className="flex flex-col items-end gap-1 ml-auto">
                        <span className="text-sm font-semibold text-foreground">{formatCFA(s.montant)}</span>
                        <span className={cn("px-2 py-0.5 rounded-full text-[11px] font-medium", etat.classe)} data-testid={`etat-frais-${s.id}`}>{etat.texte}</span>
                      </span>
                    );
                    const cadre = "flex flex-wrap items-center gap-x-3 gap-y-2 p-3 rounded-xl border transition-colors";
                    if (facturable) {
                      return (
                        <label key={s.id} className={cn(cadre, "cursor-pointer", checked ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40")} data-testid={`frais-${s.id}`}>
                          <input type="checkbox" checked={checked} onChange={() => basculerFrais(s.id)} className="w-4 h-4 rounded border-border text-primary" />
                          {detail}
                          {droite}
                        </label>
                      );
                    }
                    return (
                      <div key={s.id} className={cn(cadre, "border-border bg-muted/20")} data-testid={`frais-${s.id}`}>
                        {s.etat === "reglee" ? <Check size={16} className="text-emerald-600 shrink-0" aria-hidden /> : <ReceiptText size={16} className="text-amber-600 shrink-0" aria-hidden />}
                        {detail}
                        <span className="flex items-center gap-3 ml-auto">
                          {droite}
                          {s.quittance && s.reste > 0 && (
                            <button
                              type="button"
                              onClick={() => pickQuittance(s.quittance!)}
                              className="px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-lg hover:bg-primary/90 transition-colors shrink-0"
                              data-testid={`btn-regler-frais-${s.id}`}
                            >
                              Régler
                            </button>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {suivi.length > 0 && suivi.every((s) => s.etat !== "non_facturee") && (
                  <p className="text-xs text-muted-foreground mt-2">Tout est déjà facturé pour {selectedStudent.annee} : « Régler » ouvre la quittance concernée.</p>
                )}
                <div className="flex justify-between mt-3 pt-3 border-t border-border text-sm font-bold">
                  <span>Total facture</span>
                  <span className="text-primary">{formatCFA(totalFacture)}</span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="add-paiement-champ-5" className="block text-xs font-medium text-muted-foreground mb-1.5">Montant versé (FCFA) *</label>
                <input id="add-paiement-champ-5"
                  type="number"
                  value={montantVerse}
                  onChange={(e) => setMontantVerse(e.target.value)}
                  placeholder={String(totalFacture)}
                  className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 font-mono"
                  data-testid="input-montant"
                />
                {Number(montantVerse) > 0 && Number(montantVerse) < totalFacture && (
                  <p className="text-[11px] text-amber-600 mt-1">Versement partiel — la quittance restera en statut Acompte.</p>
                )}
              </div>
              <div>
                <label htmlFor="add-paiement-champ-6" className="block text-xs font-medium text-muted-foreground mb-1.5">Date d&apos;opération *</label>
                <input id="add-paiement-champ-6" type="date" value={dateOperation} onChange={(e) => setDateOperation(e.target.value)} className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
              <div>
                <label htmlFor="add-paiement-champ-7" className="block text-xs font-medium text-muted-foreground mb-1.5">Date limite</label>
                <input id="add-paiement-champ-7" type="date" value={dateLimite} onChange={(e) => { setDateLimite(e.target.value); setDateLimiteChoisie(true); }} data-testid="addpaiement-date-limite" className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
            </div>

            <div>
              <label htmlFor="add-paiement-champ-8" className="block text-xs font-medium text-muted-foreground mb-1.5">Statut du paiement *</label>
              <select id="add-paiement-champ-8" value={statutPaiement} onChange={(e) => setStatutPaiement(e.target.value)} className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30">
                {STATUTS_PAIEMENT.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-3">Mode de paiement *</label>
              <div className="grid grid-cols-3 gap-2">
                {modesPaiement.map((m) => {
                  const colors = moyenPaiementColor(m.intitule);
                  return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMoyen(m.intitule)}
                    className={cn(
                      "flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 transition-all text-xs font-semibold",
                      selectedMoyen === m.intitule ? "border-current" : "border-border hover:border-muted-foreground"
                    )}
                    style={selectedMoyen === m.intitule ? { background: colors.bg, color: colors.color, borderColor: colors.color } : {}}
                    data-testid={`moyen-${m.code}`}
                  >
                    <div className="w-5 h-5 rounded-full" style={{ background: colors.color }} />
                    {m.intitule}
                  </button>
                );})}
              </div>
              {isAvoir && (
                <p className={cn("text-[11px] mt-2", avoirInsuffisant ? "text-red-600 font-medium" : "text-muted-foreground")}>
                  Solde avoir disponible : {formatCFA(soldeAvoirDisponible)}
                  {avoirInsuffisant && " — insuffisant pour ce montant"}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="add-paiement-champ-9" className="block text-xs font-medium text-muted-foreground mb-1.5">N° reçu / Référence</label>
              <input id="add-paiement-champ-9"
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Auto si vide"
                className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 font-mono"
              />
            </div>

            {statutPaiement === "paye" && (
              <div>
                <label htmlFor="add-paiement-champ-10" className="block text-xs font-medium text-muted-foreground mb-1.5">
                  Affecter à une classe {needsClasse ? "*" : "(optionnel)"}
                </label>
                <select id="add-paiement-champ-10"
                  value={classeId}
                  onChange={(e) => setClasseId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                  <option value="">
                    {selectedStudent.classeId && !selectedStudent.classe.includes("attente")
                      ? `Conserver ${selectedStudent.classe}`
                      : "Choisir la classe pédagogique"}
                  </option>
                  {classes
                    .filter((c) => c.filiereId === selectedStudent.filiereId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>{c.nom} · {c.niveau} ({c.inscrits}/{c.max})</option>
                    ))}
                </select>
                <p className="text-[11px] text-muted-foreground mt-1">
                  L&apos;affectation en classe pédagogique se fait après validation du paiement.
                </p>
              </div>
            )}

            <div className="flex gap-3">
              <button onClick={() => setStep(1)} className="flex items-center gap-2 flex-1 justify-center py-3 border border-border rounded-xl font-medium hover:bg-muted transition-colors">
                <ArrowLeft size={16} /> Retour
              </button>
              <button
                onClick={() => canConfirmStep2 && setStep(3)}
                disabled={!canConfirmStep2 || !montantVerse}
                className="flex items-center gap-2 flex-1 justify-center py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary/90 disabled:opacity-40 transition-colors"
              >
                Confirmer <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 3 && selectedStudent && payMode === "existante" && selectedQuittance && (
          <div className="bg-card border border-border rounded-2xl p-6" style={{ boxShadow: "var(--shadow-sm)" }}>
            {submitted ? (
              <div className="text-center py-8">
                <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-3">
                  <Check size={28} className="text-emerald-600" />
                </div>
                <h3 className="font-bold text-foreground text-lg" style={{ fontFamily: "Outfit, sans-serif" }}>Règlement enregistré</h3>
                <p className="text-sm text-muted-foreground mt-1">Quittance mise à jour — redirection...</p>
              </div>
            ) : (
              <>
                <div className="text-center mb-6">
                  <div className="w-14 h-14 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-3">
                    <ClipboardCheck size={24} className="text-primary" />
                  </div>
                  <h3 className="font-bold text-foreground text-lg" style={{ fontFamily: "Outfit, sans-serif" }}>Confirmation — règlement de quittance</h3>
                </div>
                <div className="bg-muted/30 rounded-xl border border-border p-4 space-y-3 mb-6">
                  {[
                    { label: "Étudiant", value: `${selectedStudent.prenom} ${selectedStudent.nom}` },
                    { label: "Quittance", value: selectedQuittance.numeroRecu, mono: true },
                    { label: "Montant versé", value: formatCFA(parseInt(montantVerse || "0", 10)), primary: true },
                    {
                      label: "Reste après ce règlement",
                      value: formatCFA(Math.max(0, restantQuittance - (parseInt(montantVerse || "0", 10)))),
                    },
                    { label: "Date", value: formatShortDate(dateOperation) },
                    { label: "Moyen", value: selectedMoyen },
                    ...(reference ? [{ label: "Référence", value: reference, mono: true }] : []),
                  ].map((row) => (
                    <div key={row.label} className="flex items-center justify-between text-sm border-b border-border last:border-0 pb-2 last:pb-0">
                      <span className="text-muted-foreground">{row.label}</span>
                      <span className={cn("font-medium text-foreground", "mono" in row && row.mono && "font-mono text-xs", "primary" in row && row.primary && "text-primary font-bold text-base")}>
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex gap-3">
                  <button onClick={() => setStep(2)} className="flex items-center gap-2 flex-1 justify-center py-3 border border-border rounded-xl font-medium hover:bg-muted transition-colors">
                    <ArrowLeft size={16} /> Retour
                  </button>
                  <button onClick={handleSubmit} className="flex items-center gap-2 flex-1 justify-center py-3 bg-emerald-500 text-white rounded-xl font-medium hover:bg-emerald-600 transition-colors">
                    <Check size={16} /> Valider le règlement
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {step === 3 && selectedStudent && payMode === "nouvelle" && (
          <div className="bg-card border border-border rounded-2xl p-6" style={{ boxShadow: "var(--shadow-sm)" }}>
            {submitted ? (
              <div className="text-center py-8">
                <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-3">
                  <Check size={28} className="text-emerald-600" />
                </div>
                <h3 className="font-bold text-foreground text-lg" style={{ fontFamily: "Outfit, sans-serif" }}>Paiement enregistré</h3>
                <p className="text-sm text-muted-foreground mt-1">Reçu généré — redirection...</p>
              </div>
            ) : (
              <>
                <div className="text-center mb-6">
                  <div className="w-14 h-14 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-3">
                    <ClipboardCheck size={24} className="text-primary" />
                  </div>
                  <h3 className="font-bold text-foreground text-lg" style={{ fontFamily: "Outfit, sans-serif" }}>Confirmation — facture unique</h3>
                </div>
                <div className="bg-muted/30 rounded-xl border border-border p-4 space-y-3 mb-6">
                  <div className="flex justify-between text-sm border-b border-border pb-2">
                    <span className="text-muted-foreground">Étudiant</span>
                    <span className="font-medium">{selectedStudent.prenom} {selectedStudent.nom}</span>
                  </div>
                  <div className="space-y-1.5 border-b border-border pb-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Détail</p>
                    {lignes.map((l) => (
                      <div key={l.label} className="flex justify-between text-sm">
                        <span className="text-muted-foreground">{l.label}</span>
                        <span>{formatCFA(l.montant)}</span>
                      </div>
                    ))}
                  </div>
                  {[
                    { label: "Montant versé", value: formatCFA(parseInt(montantVerse || "0", 10)), primary: true },
                    { label: "Date", value: formatShortDate(dateOperation) },
                    ...(dateLimite ? [{ label: "Date limite", value: formatShortDate(dateLimite) }] : []),
                    { label: "Statut", value: STATUTS_PAIEMENT.find((s) => s.value === statutPaiement)?.label },
                    { label: "Moyen", value: selectedMoyen },
                    ...(classeId
                      ? [{ label: "Classe", value: classes.find((c) => c.id === classeId)?.nom }]
                      : []),
                    ...(reference ? [{ label: "Référence", value: reference, mono: true }] : []),
                  ].map((row) => (
                    <div key={row.label} className="flex items-center justify-between text-sm border-b border-border last:border-0 pb-2 last:pb-0">
                      <span className="text-muted-foreground">{row.label}</span>
                      <span className={cn("font-medium text-foreground", "mono" in row && row.mono && "font-mono text-xs", row.primary && "text-primary font-bold text-base")}>
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex gap-3">
                  <button onClick={() => setStep(2)} className="flex items-center gap-2 flex-1 justify-center py-3 border border-border rounded-xl font-medium hover:bg-muted transition-colors">
                    <ArrowLeft size={16} /> Retour
                  </button>
                  <button onClick={handleSubmit} className="flex items-center gap-2 flex-1 justify-center py-3 bg-emerald-500 text-white rounded-xl font-medium hover:bg-emerald-600 transition-colors">
                    <Check size={16} /> Valider et Générer Reçu
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
