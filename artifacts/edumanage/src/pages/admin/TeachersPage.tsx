import { useState, useMemo, useRef } from "react";
import { useLocation } from "wouter";
import { Plus, Eye, Pencil, Users, X, Download, Upload, FileSpreadsheet, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { KPICard } from "@/components/admin/KPICard";
import { DataTable, Column, filtrerParRecherche } from "@/components/admin/DataTable";
import { UserAvatar } from "@/components/admin/UserAvatar";
import { useTeachers } from "@/hooks/useTeacherStore";
import type { TeacherRecord } from "@/data/teacherStore";
import {
  analyserFichierEnseignants, exporterListeEnseignants, telechargerModeleEnseignants, type AnalyseImportEnseignants,
} from "@/lib/teacherImportExport";
import { ImportEnseignantsModal } from "@/components/admin/ImportEnseignantsModal";
import { useEtablissement } from "@/hooks/useEtablissementStore";
import { useAuth } from "@/contexts/AuthContext";
import { formatCFA } from "@/lib/utils";
import { SuppressionFichesModal, type FicheASupprimer } from "@/components/admin/SuppressionFichesModal";

type Enseignant = TeacherRecord;

const GRADE_COLORS: Record<string, { bg: string; text: string }> = {
  Permanent: { bg: "#ecfdf5", text: "#10b981" },
  Vacataire: { bg: "#fffbeb", text: "#f59e0b" },
  Contractuel: { bg: "#eff6ff", text: "#3b82f6" },
};

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="flex items-center gap-1 text-xs bg-primary/10 text-primary px-2.5 py-1 rounded-full font-medium">
      {label}
      <button aria-label="Fermer" title="Fermer" onClick={onRemove} className="hover:text-red-500 transition-colors ml-0.5"><X size={10} /></button>
    </span>
  );
}

export default function TeachersPage() {
  const [, setLocation] = useLocation();
  const { currentUser } = useAuth();
  const [gradeFilter, setGradeFilter] = useState("");
  const [specialiteFilter, setSpecialiteFilter] = useState("");
  const [tauxMin, setTauxMin] = useState("");
  const [tauxMax, setTauxMax] = useState("");
  const [sexeFilter, setSexeFilter] = useState("");
  const [heuresMin, setHeuresMin] = useState("");
  const [heuresMax, setHeuresMax] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Suppression des fiches créées par erreur : comptes à accès complet seulement.
  const accesComplet = currentUser?.role === "admin" && !currentUser.roleId;
  const [aSupprimer, setASupprimer] = useState<FicheASupprimer[] | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const enseignants = useTeachers();
  const specialites = useMemo(() => [...new Set(enseignants.map((e) => e.specialite))], [enseignants]);

  const etablissement = useEtablissement();
  const [importation, setImportation] = useState<{ analyse: AnalyseImportEnseignants; nomFichier: string } | null>(null);

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setImportation({ analyse: await analyserFichierEnseignants(file), nomFichier: file.name });
    } catch {
      toast.error("Fichier illisible : enregistrez-le au format Excel (.xlsx) à partir du modèle.");
    } finally {
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  const exporter = async (liste: TeacherRecord[]) => {
    if (liste.length === 0) {
      toast.error("Aucun enseignant à exporter.");
      return;
    }
    try {
      await exporterListeEnseignants(liste, etablissement.nom);
    } catch {
      toast.error("L'export n'a pas pu être préparé. Réessayez.");
    }
  };

  const telechargerModele = async () => {
    try {
      await telechargerModeleEnseignants(etablissement.nom);
    } catch {
      toast.error("Le modèle n'a pas pu être préparé. Réessayez.");
    }
  };

  const filteredData = useMemo(() => {
    return enseignants.filter((e) => {
      if (gradeFilter && e.grade !== gradeFilter) return false;
      if (specialiteFilter && e.specialite !== specialiteFilter) return false;
      if (tauxMin && e.tauxHoraire < parseInt(tauxMin)) return false;
      if (tauxMax && e.tauxHoraire > parseInt(tauxMax)) return false;
      if (sexeFilter && e.sexe !== sexeFilter) return false;
      if (heuresMin && e.heuresMois < parseInt(heuresMin)) return false;
      if (heuresMax && e.heuresMois > parseInt(heuresMax)) return false;
      return true;
    });
  }, [enseignants, gradeFilter, specialiteFilter, tauxMin, tauxMax, sexeFilter, heuresMin, heuresMax]);
  // Recherche du tableau, tenue ici pour que l'export retienne les mêmes lignes que l'écran.
  const [recherche, setRecherche] = useState("");
  const listeAffichee = useMemo(() => filtrerParRecherche(filteredData, recherche), [filteredData, recherche]);

  const permanents = enseignants.filter((e) => e.grade === "Permanent").length;
  const vacataires = enseignants.filter((e) => e.grade === "Vacataire").length;
  const activeFiltersCount = [gradeFilter, specialiteFilter, tauxMin, tauxMax, sexeFilter, heuresMin, heuresMax].filter(Boolean).length;

  const columns: Column<Enseignant>[] = [
    {
      key: "nom",
      header: "Enseignant",
      sortable: true,
      render: (r) => (
        <div className="flex items-center gap-2.5">
          <UserAvatar name={`${r.prenom} ${r.nom}`} size="sm" src={r.photoDataUrl} />
          <div>
            <div className="font-medium text-foreground text-sm">{r.prenom} {r.nom}</div>
            <div className="text-[10px] text-muted-foreground">{r.specialite}</div>
          </div>
        </div>
      ),
    },
    { key: "matricule", header: "Matricule", render: (r) => <span className="font-mono text-xs text-muted-foreground" style={{ fontFamily: "JetBrains Mono, monospace" }}>{r.matricule}</span> },
    {
      key: "grade",
      header: "Statut",
      render: (r) => {
        const style = GRADE_COLORS[r.grade] ?? { bg: "#f8fafc", text: "#64748b" };
        return <span className="text-xs font-medium px-2.5 py-1 rounded-full" style={{ background: style.bg, color: style.text }}>{r.grade}</span>;
      },
    },
    { key: "niveauEtude", header: "Niveau", render: (r) => <span className="text-sm text-muted-foreground">{r.niveauEtude ?? "—"}</span> },
    {
      key: "diplomes",
      header: "Dernier diplôme",
      render: (r) => <span className="text-sm text-muted-foreground">{r.diplomes?.length ? r.diplomes[r.diplomes.length - 1] : "—"}</span>,
    },
    { key: "heuresMois", header: "H/mois", sortable: true, render: (r) => <span className="text-sm text-muted-foreground">{r.heuresMois}h</span> },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <div className="flex items-center gap-1">
          <button aria-label="Voir le détail" title="Voir le détail" onClick={(e) => { e.stopPropagation(); setLocation(`/admin/teachers/${r.id}`); }} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-primary transition-colors"><Eye size={14} /></button>
          <button aria-label="Modifier" title="Modifier" onClick={(e) => { e.stopPropagation(); setLocation(`/admin/teachers/${r.id}/edit`); }} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-primary transition-colors"><Pencil size={14} /></button>
        </div>
      ),
    },
  ];

  const inputClass = "w-full px-3 py-2 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30";

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Utilisateurs" }, { label: "Enseignants" }]}
        title="Enseignants"
        subtitle={`${listeAffichee.length} enseignant(s) affiché(s)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => void telechargerModele()} className="flex items-center gap-1.5 px-3 py-2 border border-border rounded-xl text-xs hover:bg-muted transition-colors text-muted-foreground" title="Télécharger le modèle « Liste des enseignants » à remplir" data-testid="teacher-modele">
              <FileSpreadsheet size={13} /> Modèle
            </button>
            <label className="flex items-center gap-1.5 px-3 py-2 border border-border rounded-xl text-xs hover:bg-muted transition-colors text-muted-foreground cursor-pointer" title="Importer via Excel">
              <Upload size={13} /> Importer
              <input ref={importInputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => handleImportFile(e.target.files?.[0])} data-testid="teacher-import-input" />
            </label>
            <button onClick={() => void exporter(listeAffichee)} className="flex items-center gap-1.5 px-3 py-2 border border-border rounded-xl text-xs hover:bg-muted transition-colors text-muted-foreground" title="Exporter la liste affichée (même présentation que le modèle)" data-testid="teacher-export">
              <Download size={13} /> Exporter
            </button>
            <button onClick={() => setLocation("/admin/teachers/new")} className="flex items-center gap-2 px-4 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 transition-colors">
              <Plus size={15} /> Ajouter un Enseignant
            </button>
          </div>
        }
      />
      <div className="grid grid-cols-3 gap-4 mb-6">
        <KPICard icon={Users} label="Total Enseignants" value={enseignants.length} accentColor="#4f46e5" />
        <KPICard icon={Users} label="Permanents" value={permanents} accentColor="#10b981" />
        <KPICard icon={Users} label="Vacataires" value={vacataires} accentColor="#f59e0b" />
      </div>
      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={filteredData as unknown as Record<string, unknown>[]}
        searchable
        search={recherche}
        onSearchChange={setRecherche}
        searchPlaceholder="Rechercher un enseignant..."
        activeFiltersCount={activeFiltersCount}
        onClearFilters={() => { setGradeFilter(""); setSpecialiteFilter(""); setTauxMin(""); setTauxMax(""); setSexeFilter(""); setHeuresMin(""); setHeuresMax(""); }}
        filterPanel={
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 p-4">
            <div>
              <label htmlFor="teachers-champ-1" className="block text-xs font-medium text-muted-foreground mb-1.5">Statut</label>
              <select id="teachers-champ-1" value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)} className={inputClass}>
                <option value="">Tous</option>
                <option value="Permanent">Permanent</option>
                <option value="Vacataire">Vacataire</option>
                <option value="Contractuel">Contractuel</option>
              </select>
            </div>
            <div>
              <label htmlFor="teachers-champ-2" className="block text-xs font-medium text-muted-foreground mb-1.5">Spécialité</label>
              <select id="teachers-champ-2" value={specialiteFilter} onChange={(e) => setSpecialiteFilter(e.target.value)} className={inputClass}>
                <option value="">Toutes</option>
                {specialites.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="teachers-champ-3" className="block text-xs font-medium text-muted-foreground mb-1.5">Sexe</label>
              <select id="teachers-champ-3" value={sexeFilter} onChange={(e) => setSexeFilter(e.target.value)} className={inputClass} data-testid="filter-sexe-teacher">
                <option value="">Tous</option>
                <option value="M">Masculin</option>
                <option value="F">Féminin</option>
              </select>
            </div>
            <div>
              <label htmlFor="teachers-champ-4" className="block text-xs font-medium text-muted-foreground mb-1.5">Taux min (FCFA)</label>
              <input id="teachers-champ-4" type="number" value={tauxMin} onChange={(e) => setTauxMin(e.target.value)} className={inputClass} placeholder="8000" />
            </div>
            <div>
              <label htmlFor="teachers-champ-5" className="block text-xs font-medium text-muted-foreground mb-1.5">Taux max (FCFA)</label>
              <input id="teachers-champ-5" type="number" value={tauxMax} onChange={(e) => setTauxMax(e.target.value)} className={inputClass} placeholder="20000" />
            </div>
            <div>
              <label htmlFor="teachers-champ-6" className="block text-xs font-medium text-muted-foreground mb-1.5">H/mois min</label>
              <input id="teachers-champ-6" type="number" value={heuresMin} onChange={(e) => setHeuresMin(e.target.value)} className={inputClass} placeholder="10" />
            </div>
            <div>
              <label htmlFor="teachers-champ-7" className="block text-xs font-medium text-muted-foreground mb-1.5">H/mois max</label>
              <input id="teachers-champ-7" type="number" value={heuresMax} onChange={(e) => setHeuresMax(e.target.value)} className={inputClass} placeholder="60" />
            </div>
            {activeFiltersCount > 0 && (
              <div className="col-span-full flex flex-wrap gap-2">
                {gradeFilter && <FilterChip label={`Statut: ${gradeFilter}`} onRemove={() => setGradeFilter("")} />}
                {specialiteFilter && <FilterChip label={`Spécialité: ${specialiteFilter}`} onRemove={() => setSpecialiteFilter("")} />}
                {sexeFilter && <FilterChip label={`Sexe: ${sexeFilter === "M" ? "Masculin" : "Féminin"}`} onRemove={() => setSexeFilter("")} />}
                {tauxMin && <FilterChip label={`Taux min: ${formatCFA(parseInt(tauxMin))}`} onRemove={() => setTauxMin("")} />}
                {tauxMax && <FilterChip label={`Taux max: ${formatCFA(parseInt(tauxMax))}`} onRemove={() => setTauxMax("")} />}
                {heuresMin && <FilterChip label={`H/mois min: ${heuresMin}h`} onRemove={() => setHeuresMin("")} />}
                {heuresMax && <FilterChip label={`H/mois max: ${heuresMax}h`} onRemove={() => setHeuresMax("")} />}
              </div>
            )}
          </div>
        }
        selectable
        getRowId={(r) => (r as unknown as Enseignant).id}
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
        renderBulkActions={(ids) => (
          <>
            <button
              onClick={() => void exporter(enseignants.filter((e) => ids.includes(e.id)))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs font-medium hover:bg-muted transition-colors"
              data-testid="bulk-export-teachers"
            >
              <Download size={12} /> Exporter la sélection
            </button>
            {accesComplet && (
              <button
                onClick={() => setASupprimer(enseignants.filter((e) => ids.includes(e.id)).map((e) => ({ id: e.id, nom: `${e.prenom} ${e.nom}`, detail: e.matricule })))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 transition-colors dark:bg-red-950/40"
                data-testid="bulk-delete-teachers"
              >
                <Trash2 size={12} /> Supprimer la sélection
              </button>
            )}
          </>
        )}
      />

      {importation && currentUser && (
        <ImportEnseignantsModal
          analyse={importation.analyse}
          nomFichier={importation.nomFichier}
          acteurId={currentUser.id}
          onClose={() => setImportation(null)}
        />
      )}

      {aSupprimer && currentUser && (
        <SuppressionFichesModal
          type="enseignant"
          fiches={aSupprimer}
          acteurId={currentUser.id}
          onClose={() => setASupprimer(null)}
          onTermine={(supprimes) => setSelectedIds((avant) => new Set([...avant].filter((id) => !supprimes.includes(id))))}
        />
      )}
    </div>
  );
}
