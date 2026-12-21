import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Plus, Pencil, Trash2, BookOpen, ListPlus } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { KPICard } from "@/components/admin/KPICard";
import { DataTable, Column } from "@/components/admin/DataTable";
import { CurriculumImportButton } from "@/components/admin/CurriculumImportButton";
import { MaquetteExportButton } from "@/components/admin/MaquetteExportButton";
import { type UeRecord } from "@/data/curriculumStore";
import { useUes, useEcs } from "@/hooks/useCurriculumStore";
import { FILIERES, NIVEAUX } from "@/data/mockData";
import { useOptionsNiveau } from "@/hooks/useOptionNiveauStore";
import { verifierSuppressionUe, supprimerUe } from "@/data/suppressionReferentiel";
import { confirmerSuppression } from "@/lib/suppression";
import { useAuth } from "@/contexts/AuthContext";

const TYPE_COLORS: Record<string, { bg: string; color: string }> = {
  Obligatoire: { bg: "#eff6ff", color: "#2563eb" },
  Libre: { bg: "#faf5ff", color: "#a855f7" },
  Fondamentale: { bg: "#eff6ff", color: "#3b82f6" },
  "Spécialité": { bg: "#f0fdf4", color: "#22c55e" },
  Transversale: { bg: "#fefce8", color: "#eab308" },
  Optionnelle: { bg: "#faf5ff", color: "#a855f7" },
};

const TRONC_COMMUN = "__tronc_commun";

export default function UEsPage() {
  const { currentUser } = useAuth();
  const acteur = currentUser?.id ?? "admin";
  const [, setLocation] = useLocation();
  const ues = useUes();
  const ecs = useEcs();
  const [filiereId, setFiliereId] = useState("");
  const [niveau, setNiveau] = useState("");
  const [semestre, setSemestre] = useState("");
  // "" : toutes ; TRONC_COMMUN : UE sans option ; sinon identifiant d'option (MO, RH…).
  const [optionFiltre, setOptionFiltre] = useState("");
  const options = useOptionsNiveau();

  const filtered = useMemo(() => {
    return ues.filter((u) => {
      if (filiereId && u.filiereId !== filiereId) return false;
      if (niveau && u.niveau !== niveau) return false;
      if (semestre && u.semestre !== semestre) return false;
      if (optionFiltre === TRONC_COMMUN && u.optionId) return false;
      if (optionFiltre && optionFiltre !== TRONC_COMMUN && u.optionId !== optionFiltre) return false;
      return true;
    });
  }, [ues, filiereId, niveau, semestre, optionFiltre]);

  // Options des niveaux affichés par les filtres filière et niveau.
  const optionsDuFiltre = options.filter((o) => {
    const n = NIVEAUX.find((x) => x.id === o.niveauId);
    return (!filiereId || o.filiereId === filiereId) && (!niveau || n?.alias === niveau);
  });
  const niveauAOptions = (u: UeRecord) => {
    const n = NIVEAUX.find((x) => x.filiereId === u.filiereId && x.alias === u.niveau);
    return !!n && options.some((o) => o.niveauId === n.id);
  };

  const niveaux = useMemo(() => [...new Set(ues.filter((u) => !filiereId || u.filiereId === filiereId).map((u) => u.niveau))].sort(), [ues, filiereId]);
  const semestres = useMemo(
    () => [...new Set(ues.filter((u) => (!filiereId || u.filiereId === filiereId) && (!niveau || u.niveau === niveau)).map((u) => u.semestre))].sort(),
    [ues, filiereId, niveau],
  );

  const totalCredits = filtered.reduce((sum, u) => sum + u.credits, 0);
  const filieresCouvertes = [...new Set(filtered.map((u) => u.filiere))].length;

  const columns: Column<UeRecord>[] = [
    { key: "code", header: "Code UE", render: (r) => <span className="font-mono text-xs font-bold px-2.5 py-1 bg-primary/10 text-primary rounded-lg" style={{ fontFamily: "JetBrains Mono, monospace" }}>{r.code}</span> },
    { key: "libelle", header: "Unité d'enseignement", sortable: true, render: (r) => <span className="font-medium text-foreground">{r.libelle}</span> },
    { key: "credits", header: "Crédits", sortable: true, render: (r) => <span className="font-bold text-foreground">{r.credits} <span className="text-xs font-normal text-muted-foreground">ECTS</span></span> },
    { key: "nbEc", header: "EC", render: (r) => <span className="text-sm text-muted-foreground">{r.nbEc}</span> },
    { key: "filiere", header: "Filière", render: (r) => <span className="text-xs font-semibold px-2.5 py-1 bg-muted text-foreground rounded-lg">{r.filiere}</span> },
    { key: "niveau", header: "Niveau", render: (r) => <span className="text-sm text-foreground">{r.niveau}</span> },
    { key: "semestre", header: "Semestre", render: (r) => <span className="text-sm text-muted-foreground">{r.semestre}</span> },
    {
      key: "optionId",
      header: "Option",
      render: (r) => {
        const option = options.find((o) => o.id === r.optionId);
        if (option) return <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300" title={option.intitule}>{option.code}</span>;
        return <span className="text-xs text-muted-foreground">{niveauAOptions(r) ? "Tronc commun" : "—"}</span>;
      },
    },
    {
      key: "type",
      header: "Caractère",
      render: (r) => {
        const style = TYPE_COLORS[r.type] ?? { bg: "#f8fafc", color: "#64748b" };
        return <span className="text-xs font-medium px-2.5 py-1 rounded-full" style={{ background: style.bg, color: style.color }}>{r.type}</span>;
      },
    },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <div className="flex items-center gap-1">
          <button aria-label="Modifier" title="Modifier" onClick={(e) => { e.stopPropagation(); setLocation(`/admin/ues/${r.id}/edit`); }} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-primary transition-colors"><Pencil size={14} /></button>
          <button
            onClick={(e) => { e.stopPropagation(); setLocation(`/admin/ecs/new?ue=${r.id}`); }}
            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-primary transition-colors"
            title="Ajouter un EC à cette UE"
            aria-label="Ajouter un EC à cette UE"
            data-testid={`ue-ajouter-ec-${r.id}`}
          >
            <ListPlus size={14} />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              confirmerSuppression(verifierSuppressionUe(r.id), `Supprimer l'UE ${r.code} et ses EC ?`, () => supprimerUe(r.id, acteur), "UE supprimée");
            }}
            className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950 text-muted-foreground hover:text-red-500 transition-colors"
            aria-label={`Supprimer l'UE ${r.code}`}
            data-testid={`ue-supprimer-${r.id}`}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ),
    },
  ];

  const selectClass = "px-3 py-2 text-sm border border-border rounded-xl bg-background";

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Académiques" }, { label: "Unités d'Enseignement" }]}
        title="Unités d'Enseignement (UE)"
        subtitle={`${filtered.length} UE — ${totalCredits} crédits ECTS (filtre maquette)`}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <MaquetteExportButton ues={filtered} ecs={ecs} />
            <CurriculumImportButton filiereIdParDefaut={filiereId} />
            <button onClick={() => setLocation("/admin/ues/new")} className="flex items-center gap-2 px-4 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 transition-colors">
              <Plus size={15} /> Nouvelle UE
            </button>
          </div>
        }
      />
      <div className={`grid grid-cols-1 gap-3 mb-4 ${optionsDuFiltre.length > 0 ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
        <select aria-label="Toutes les filières" className={selectClass} value={filiereId} onChange={(e) => { setFiliereId(e.target.value); setNiveau(""); setSemestre(""); setOptionFiltre(""); }}>
          <option value="">Toutes les filières</option>
          {FILIERES.map((f) => <option key={f.id} value={f.id}>{f.code} — {f.nom}</option>)}
        </select>
        <select aria-label="Tous les niveaux" className={selectClass} value={niveau} onChange={(e) => { setNiveau(e.target.value); setSemestre(""); setOptionFiltre(""); }}>
          <option value="">Tous les niveaux</option>
          {niveaux.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <select aria-label="Tous les semestres" className={selectClass} value={semestre} onChange={(e) => setSemestre(e.target.value)}>
          <option value="">Tous les semestres</option>
          {semestres.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        {optionsDuFiltre.length > 0 && (
          <select aria-label="Toutes les options" className={selectClass} value={optionFiltre} onChange={(e) => setOptionFiltre(e.target.value)} data-testid="ues-filtre-option">
            <option value="">Toutes les options</option>
            <option value={TRONC_COMMUN}>Tronc commun</option>
            {optionsDuFiltre.map((o) => <option key={o.id} value={o.id}>{o.code} — {o.intitule}{filiereId && niveau ? "" : ` (${FILIERES.find((f) => f.id === o.filiereId)?.code ?? ""} ${NIVEAUX.find((n) => n.id === o.niveauId)?.alias ?? ""})`}</option>)}
          </select>
        )}
      </div>
      <div className="grid grid-cols-3 gap-4 mb-6">
        <KPICard icon={BookOpen} label="UE filtrées" value={filtered.length} accentColor="#4f46e5" />
        <KPICard icon={BookOpen} label="Crédits ECTS" value={totalCredits} accentColor="#10b981" />
        <KPICard icon={BookOpen} label="Filières" value={filieresCouvertes} accentColor="#f59e0b" />
      </div>
      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={filtered as unknown as Record<string, unknown>[]}
        searchable
        searchPlaceholder="Rechercher une UE..."
      />
    </div>
  );
}
