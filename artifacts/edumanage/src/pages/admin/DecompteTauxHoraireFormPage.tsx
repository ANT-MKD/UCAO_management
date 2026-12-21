import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { Search, FileCheck2, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { ENSEIGNANTS } from "@/data/mockData";
import { useSeances, useAnneesAcademiques } from "@/hooks/useStudentStore";
import { useEcs, useUes } from "@/hooks/useCurriculumStore";
import { useClasses } from "@/hooks/useStructureStore";
import { useTeacherRates } from "@/hooks/useTeacherRateStore";
import { useTeacherCourseStatuses } from "@/hooks/useTeacherCourseStatusStore";
import { usePointages } from "@/hooks/usePointageStore";
import { useDecomptes } from "@/hooks/useDecompteStore";
import { useVacations } from "@/hooks/useVacationStore";
import { getPointageIdsDejaDecomptes, genererDecompte, type DecompteLigne } from "@/data/decompteStore";
import { findVacationChevauchantDecompte } from "@/lib/remunerationOverlap";
import { analyserDecompteTauxHoraire, type DiagnosticDecompte, type EligibleDecompteLine } from "@/lib/decompteEligibility";
import { filterTeachers, teacherDisplayLabel, type EnseignantRecord } from "@/lib/teacherUtils";
import { useAuth } from "@/contexts/AuthContext";
import { formatCFA, formatShortDate, cn } from "@/lib/utils";

const inputClass =
  "w-full px-2.5 py-2 text-sm border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-primary/30";

export default function DecompteTauxHoraireFormPage() {
  const [, setLocation] = useLocation();
  const { currentUser } = useAuth();
  const seances = useSeances();
  const ecs = useEcs();
  const ues = useUes();
  const classes = useClasses();
  const teacherRates = useTeacherRates();
  const teacherCourseStatuses = useTeacherCourseStatuses();
  const pointages = usePointages();
  const decomptes = useDecomptes();
  const vacations = useVacations();
  const teachers = ENSEIGNANTS as EnseignantRecord[];
  const anneesAcademiques = useAnneesAcademiques();
  const anneeOptions = useMemo(
    () => [...anneesAcademiques].sort((a, b) => b.libelle.localeCompare(a.libelle)).map((a) => a.libelle),
    [anneesAcademiques],
  );
  const defaultAnnee = anneesAcademiques.find((a) => a.actuelle)?.libelle ?? anneeOptions[0] ?? "";

  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [anneeScolaire, setAnneeScolaire] = useState(defaultAnnee);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const selected = teachers.find((t) => t.id === selectedId) ?? null;
  const suggestions = useMemo(() => filterTeachers(teachers, query).slice(0, 8), [teachers, query]);

  const pointageIdsDejaDecomptes = useMemo(() => getPointageIdsDejaDecomptes(), [decomptes]);

  const analyse = useMemo(() => {
    if (!selected) return null;
    return analyserDecompteTauxHoraire(selected, seances, ecs, ues, classes, anneeScolaire, teacherRates, teacherCourseStatuses, pointages, pointageIdsDejaDecomptes);
  }, [selected, seances, ecs, ues, classes, anneeScolaire, teacherRates, teacherCourseStatuses, pointages, pointageIdsDejaDecomptes]);
  const eligibleLines: EligibleDecompteLine[] = analyse?.lines ?? [];
  const tauxFicheUtilise = eligibleLines.some((l) => l.sourceTaux === "fiche");

  const pickTeacher = (t: EnseignantRecord) => {
    setSelectedId(t.id);
    setQuery(teacherDisplayLabel(t));
    setShowSuggestions(false);
    setChecked(new Set());
  };

  const toggleLine = (pointageId: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(pointageId)) next.delete(pointageId);
      else next.add(pointageId);
      return next;
    });
  };

  const toggleAll = () => {
    if (checked.size === eligibleLines.length) setChecked(new Set());
    else setChecked(new Set(eligibleLines.map((l) => l.pointageId)));
  };

  const vacationChevauchante = useMemo(
    () => (selected ? findVacationChevauchantDecompte(selected.id, eligibleLines.map((l) => l.date), vacations) : undefined),
    [selected, eligibleLines, vacations],
  );

  const selectedLines = eligibleLines.filter((l) => checked.has(l.pointageId));
  const totalBrut = selectedLines.reduce((s, l) => s + l.montantBrut, 0);
  const totalAbattement = selectedLines.reduce((s, l) => s + l.abattementMontant, 0);
  const totalNet = selectedLines.reduce((s, l) => s + l.montantNet, 0);

  const handleGenerer = () => {
    if (!selected || selectedLines.length === 0) return;
    const lignes: DecompteLigne[] = selectedLines.map((l) => ({
      pointageId: l.pointageId,
      ecId: l.ecId,
      classeId: l.classeId,
      coursLabel: l.coursLabel,
      duree: l.duree,
      date: l.date,
      niveauLabel: l.niveauLabel,
      classeLabel: l.classeLabel,
      anneeLabel: l.anneeLabel,
      semestreLabel: l.semestreLabel,
      montantBrut: l.montantBrut,
      abattementPct: l.abattementPct,
      abattementMontant: l.abattementMontant,
      montantNet: l.montantNet,
    }));
    const record = genererDecompte({
      teacherId: selected.id,
      professeur: `${selected.prenom} ${selected.nom}`,
      type: "taux_horaire",
      annee: anneeScolaire,
      date: new Date().toISOString().slice(0, 10),
      ajouteePar: currentUser?.name ?? "Administration",
      lignes,
    });
    toast.success(`Décompte ${record.reference} généré — net à payer : ${formatCFA(record.netAPayer)}`);
    setLocation(`/admin/decomptes/${record.id}`);
  };

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Finances" }, { label: "Les décomptes", href: "/admin/decomptes" }, { label: "Taux horaire" }]}
        title="Nouveau décompte — Taux horaire"
        subtitle="Génère un décompte à partir des pointages validés du professeur payés au taux horaire"
      />

      <div className="bg-card border border-border rounded-xl p-5 mb-5" style={{ boxShadow: "var(--shadow-sm)" }}>
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="decompte-taux-horaire-form-champ-1" className="text-sm font-medium text-foreground whitespace-nowrap">
            Professeur <span className="text-red-500">*</span>
          </label>
          <div className="relative flex-1 min-w-[280px] max-w-2xl">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground z-10" />
            <input id="decompte-taux-horaire-form-champ-1"
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setShowSuggestions(true);
                if (!e.target.value.trim()) setSelectedId("");
              }}
              onFocus={() => setShowSuggestions(true)}
              placeholder="Matricule, prénom, nom ou téléphone du professeur…"
              className={`${inputClass} pl-10`}
              data-testid="decompte-taux-search"
            />
            {showSuggestions && suggestions.length > 0 && query.trim().length > 0 && (
              <div className="absolute z-30 left-0 right-0 mt-1 bg-popover border border-border rounded-xl shadow-lg overflow-hidden max-h-64 overflow-y-auto">
                {suggestions.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => pickTeacher(t)}
                    className={cn(
                      "w-full px-3 py-2.5 text-left text-sm hover:bg-muted transition-colors",
                      t.id === selectedId && "bg-primary/5",
                    )}
                    data-testid={`decompte-taux-option-${t.id}`}
                  >
                    {teacherDisplayLabel(t)}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="decompte-annee" className="text-xs font-medium text-muted-foreground whitespace-nowrap">
              Année scolaire
            </label>
            <select
              id="decompte-annee"
              value={anneeScolaire}
              onChange={(e) => { setAnneeScolaire(e.target.value); setChecked(new Set()); }}
              className={`${inputClass} min-w-[140px]`}
              data-testid="decompte-taux-annee"
            >
              {anneeOptions.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {selected && vacationChevauchante && (
        <div className="flex items-start gap-2 p-3 mb-5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl">
          <AlertTriangle size={15} className="text-amber-600 mt-0.5 flex-shrink-0" />
          <p className="text-xs text-amber-800 dark:text-amber-400">
            {selected.prenom} {selected.nom} a déjà une vacation enregistrée pour {vacationChevauchante.mois}, qui chevauche des séances proposées ici — vérifiez qu&apos;il ne s&apos;agit pas d&apos;un double paiement avant de générer ce décompte.
          </p>
        </div>
      )}

      {!selected ? (
        <div className="bg-card border border-dashed border-border rounded-xl py-20 text-center text-sm text-muted-foreground">
          Sélectionnez un professeur pour afficher ses pointages validés éligibles au décompte
        </div>
      ) : eligibleLines.length === 0 ? (
        <div className="bg-card border border-dashed border-border rounded-xl py-12 px-6 text-center text-sm text-muted-foreground" data-testid="decompte-aucune-ligne">
          <p>Aucun pointage à payer au taux horaire pour {selected.prenom} {selected.nom} sur {anneeScolaire}.</p>
          {analyse && <RaisonsExclusion diagnostic={analyse.diagnostic} className="mt-4 max-w-xl mx-auto text-left" />}
        </div>
      ) : (
        <>
          {analyse && <RaisonsExclusion diagnostic={analyse.diagnostic} className="mb-4" />}
          {tauxFicheUtilise && (
            <p className="text-xs text-muted-foreground mb-3" data-testid="decompte-taux-fiche">
              Pour les cours sans taux propre, le taux horaire de la fiche du professeur ({formatCFA(Number(selected.tauxHoraire) || 0)} / h) et l&apos;abattement par défaut s&apos;appliquent. Pour un autre montant : <Link href="/admin/teachers/rates" className="text-primary hover:underline">Professeurs › Taux horaire / Forfait</Link>.
            </p>
          )}
          <div className="bg-muted/60 border border-border rounded-t-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm font-semibold text-foreground">
              {selected.matricule} — {selected.prenom} {selected.nom}
            </span>
            <button
              type="button"
              onClick={toggleAll}
              className="text-xs font-medium text-primary hover:underline"
              data-testid="decompte-taux-tout-cocher"
            >
              {checked.size === eligibleLines.length ? "Tout décocher" : "Tout cocher"}
            </button>
          </div>

          <div className="bg-card border border-border border-t-0 overflow-x-auto" style={{ boxShadow: "var(--shadow-sm)" }}>
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="bg-muted/40 border-b border-border text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  <th className="px-4 py-3 w-10" />
                  <th className="text-left px-3 py-3">Cours</th>
                  <th className="text-left px-3 py-3">Fait le</th>
                  <th className="text-center px-3 py-3">Durée (h)</th>
                  <th className="text-right px-3 py-3">Montant brut</th>
                  <th className="text-center px-3 py-3">Abatt.</th>
                  <th className="text-right px-3 py-3">Montant net</th>
                </tr>
              </thead>
              <tbody>
                {eligibleLines.map((l) => (
                  <tr key={l.pointageId} className="border-b border-border last:border-0 align-top">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={checked.has(l.pointageId)}
                        onChange={() => toggleLine(l.pointageId)}
                        className="rounded"
                        data-testid={`decompte-taux-check-${l.pointageId}`}
                      />
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-medium text-foreground">{l.coursLabel}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {l.niveauLabel} — {l.classeLabel} — {l.anneeLabel}
                        {l.semestreLabel ? ` — ${l.semestreLabel}` : ""}
                      </p>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-muted-foreground">{formatShortDate(l.date)}</td>
                    <td className="px-3 py-3 text-center">{l.duree}</td>
                    <td className="px-3 py-3 text-right">{formatCFA(l.montantBrut)}</td>
                    <td className="px-3 py-3 text-center text-muted-foreground">
                      {l.abattementPct}% (-{formatCFA(l.abattementMontant)})
                    </td>
                    <td className="px-3 py-3 text-right font-semibold">{formatCFA(l.montantNet)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-card border border-border border-t-0 rounded-b-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4" style={{ boxShadow: "var(--shadow-sm)" }}>
            <div className="flex flex-wrap gap-6 text-sm">
              <div>
                <p className="text-xs text-muted-foreground">Total brut sélectionné</p>
                <p className="font-semibold">{formatCFA(totalBrut)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Abattement</p>
                <p className="font-semibold text-red-600">-{formatCFA(totalAbattement)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Net à payer</p>
                <p className="font-bold text-primary">{formatCFA(totalNet)}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleGenerer}
              disabled={selectedLines.length === 0}
              className="flex items-center gap-2 px-5 py-2.5 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-40 transition-colors"
              data-testid="decompte-taux-generer"
            >
              <FileCheck2 size={15} /> Générer le décompte ({selectedLines.length})
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const pluriel = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

/** Pointages validés mais absents de ce décompte, avec la raison et l'endroit où agir. */
function RaisonsExclusion({ diagnostic, className }: { diagnostic: DiagnosticDecompte; className?: string }) {
  const raisons: { texte: string; lien?: { href: string; libelle: string } }[] = [];
  if (diagnostic.sansTaux) raisons.push({
    texte: `${pluriel(diagnostic.sansTaux, "pointage validé attend", "pointages validés attendent")} un taux : aucun taux horaire n'est défini pour ces cours, ni sur la fiche du professeur.`,
    lien: { href: "/admin/teachers/rates", libelle: "Définir le taux (Professeurs › Taux horaire / Forfait)" },
  });
  if (diagnostic.forfait) raisons.push({
    texte: `${pluriel(diagnostic.forfait, "pointage concerne un cours payé", "pointages concernent des cours payés")} au forfait.`,
    lien: { href: "/admin/decomptes/forfait/new", libelle: "Décompte au forfait" },
  });
  if (diagnostic.aTerme) raisons.push({
    texte: `${pluriel(diagnostic.aTerme, "pointage concerne un cours comptabilisé", "pointages concernent des cours comptabilisés")} à terme.`,
    lien: { href: "/admin/decomptes/a-terme/new", libelle: "Décompte à terme" },
  });
  if (diagnostic.enAttente) raisons.push({
    texte: `${pluriel(diagnostic.enAttente, "pointage attend", "pointages attendent")} encore ${diagnostic.enAttente > 1 ? "leur" : "sa"} validation.`,
    lien: { href: "/admin/teachers/pointage", libelle: "Valider les pointages" },
  });
  if (diagnostic.coursCommun) raisons.push({
    texte: `${pluriel(diagnostic.coursCommun, "pointage validé est celui d'une autre classe", "pointages validés sont ceux d'autres classes")} d'un cours commun : les heures comptent pour la classe, l'enseignant est payé une seule fois.`,
  });
  if (diagnostic.horsCours) raisons.push({
    texte: `${pluriel(diagnostic.horsCours, "pointage validé porte", "pointages validés portent")} sur un cours qui n'existe plus cette année (EC ou classe supprimée, ou séances retirées de l'emploi du temps).`,
  });
  if (raisons.length === 0) return null;
  return (
    <div className={cn("rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-900 p-4 space-y-2", className)} data-testid="decompte-raisons">
      {raisons.map((r) => (
        <div key={r.texte} className="flex gap-2 text-sm text-amber-900 dark:text-amber-200">
          <AlertTriangle size={15} className="mt-0.5 flex-shrink-0" />
          <p>
            {r.texte}
            {r.lien && <> <Link href={r.lien.href} className="font-medium underline">{r.lien.libelle}</Link></>}
          </p>
        </div>
      ))}
    </div>
  );
}
