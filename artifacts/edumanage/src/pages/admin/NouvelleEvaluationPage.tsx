import { useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, ClipboardList } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { FILIERES, NIVEAUX, ANNEES_ACADEMIQUES, SEMESTRES, ENSEIGNANTS } from "@/data/mockData";
import { useClasses } from "@/hooks/useStructureStore";
import { useEcs, useUes } from "@/hooks/useCurriculumStore";
import { createEvaluation, findEvaluationsDoublon, getPoidsAutreType, type EvaluationRecord } from "@/data/evaluationStore";
import { useTypesEvaluation } from "@/hooks/useTypeEvaluationStore";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { ueDansLaClasse } from "@/data/optionNiveauStore";
import { partenairesPossibles } from "@/lib/coursCommuns";

const inputClass = "w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30";

const POIDS_DEFAUT: Record<EvaluationRecord["type"], number> = { devoir: 30, examen: 70 };

export default function NouvelleEvaluationPage() {
  const [, setLocation] = useLocation();
  const { currentUser } = useAuth();
  const classes = useClasses();
  const ecs = useEcs();
  const ues = useUes();
  const typesEvaluation = useTypesEvaluation();

  const [filiereId, setFiliereId] = useState("");
  const [annee, setAnnee] = useState("");
  const [niveauId, setNiveauId] = useState("");
  const [classeId, setClasseId] = useState("");
  const [semestreId, setSemestreId] = useState("");
  const [ecId, setEcId] = useState("");
  const [professeurId, setProfesseurId] = useState("");
  const [professeur, setProfesseur] = useState("");
  const [type, setType] = useState<"" | EvaluationRecord["type"]>("");
  const [typeEvaluationId, setTypeEvaluationId] = useState("");
  const [poids, setPoids] = useState<number | "">("");
  const [saving, setSaving] = useState(false);
  /** Cours commun : classes de l'autre option pour lesquelles la même évaluation est créée. */
  const [aussiPour, setAussiPour] = useState<string[]>([]);

  const filiere = FILIERES.find((f) => f.id === filiereId);
  const niveau = NIVEAUX.find((n) => n.id === niveauId);
  const semestre = SEMESTRES.find((s) => s.id === semestreId);
  const coursChoisi = ecs.find((e) => e.id === ecId);

  const niveauxFiliere = NIVEAUX.filter((n) => n.filiereId === filiereId);
  // Pas de useMemo : classes/ecs/ues viennent de stores qui clonent leur tableau à chaque
  // persist(), un calcul en ligne à chaque rendu reste la façon la plus sûre de rester à jour.
  const classesDisponibles = classes.filter(
    (c) => c.filiereId === filiereId && c.niveau === niveau?.alias && c.annee === annee && !c.cloturee,
  );
  const semestresDisponibles = SEMESTRES.filter((s) => s.filiere === filiere?.code && s.niveau === niveau?.alias);
  // Cours commun (EC déclaré commun entre options) : la même évaluation peut être créée pour les
  // autres classes ; chaque classe garde ses notes.
  const partenaires = coursChoisi?.coursCommun ? partenairesPossibles(coursChoisi, classeId, ues, ecs, classesDisponibles) : [];
  const coursDisponibles = ecs.filter((ec) => {
    const ue = ues.find((u) => u.id === ec.ueId);
    return !!ue && ue.filiereId === filiereId && ue.niveau === niveau?.alias && ue.semestre === semestre?.alias && ueDansLaClasse(ue, classeId);
  });

  const handleFiliereChange = (value: string) => {
    setFiliereId(value);
    setAnnee(""); setNiveauId(""); setClasseId(""); setSemestreId(""); setEcId("");
    setProfesseurId(""); setProfesseur(""); setType(""); setTypeEvaluationId(""); setPoids("");
  };
  const handleAnneeChange = (value: string) => {
    setAnnee(value);
    setNiveauId(""); setClasseId(""); setSemestreId(""); setEcId("");
    setProfesseurId(""); setProfesseur(""); setType(""); setTypeEvaluationId(""); setPoids("");
  };
  const handleNiveauChange = (value: string) => {
    setNiveauId(value);
    setClasseId(""); setSemestreId(""); setEcId("");
    setProfesseurId(""); setProfesseur(""); setType(""); setTypeEvaluationId(""); setPoids("");
  };
  const handleClasseChange = (value: string) => {
    setClasseId(value);
    setAussiPour([]);
    setSemestreId(""); setEcId("");
    setProfesseurId(""); setProfesseur(""); setType(""); setTypeEvaluationId(""); setPoids("");
  };
  const handleSemestreChange = (value: string) => {
    setSemestreId(value);
    setEcId("");
    setProfesseurId(""); setProfesseur(""); setType(""); setTypeEvaluationId(""); setPoids("");
  };
  const handleCoursChange = (value: string) => {
    setEcId(value);
    setAussiPour([]);
    const ec = ecs.find((e) => e.id === value);
    // ec.responsableId n'est renseigné que si un admin l'a défini via ECFormPage ; à défaut,
    // le nom en clair du responsable (issu des mêmes données de seed) permet de retrouver le
    // même enseignant réel dans ENSEIGNANTS plutôt que de laisser le champ vide sans raison.
    const normalize = (s: string) => s.replace(/^(Pr\.|Dr\.|M\.|Me\.)\s*/i, "").trim().toLowerCase();
    const enseignant =
      (ec?.responsableId ? ENSEIGNANTS.find((en) => en.id === ec.responsableId) : undefined) ??
      ENSEIGNANTS.find((en) => normalize(`${en.prenom} ${en.nom}`) === normalize(ec?.responsable ?? ""));
    setProfesseurId(enseignant?.id ?? "");
    setProfesseur(enseignant ? `${enseignant.prenom} ${enseignant.nom}` : "");
    setType(""); setTypeEvaluationId(""); setPoids("");
  };
  const handleProfesseurChange = (value: string) => {
    setProfesseurId(value);
    const enseignant = ENSEIGNANTS.find((en) => en.id === value);
    setProfesseur(enseignant ? `${enseignant.prenom} ${enseignant.nom}` : "");
  };
  const handleTypeChange = (value: "" | EvaluationRecord["type"]) => {
    setType(value);
    if (!value) { setPoids(""); return; }
    // Si l'autre type (Devoir/Examen) est déjà posé pour ce cours/classe/session, on propose
    // le complément à 100 plutôt que le poids par défaut fixe, pour partir d'un total cohérent.
    const poidsAutre = classeId && ecId && semestreId ? getPoidsAutreType(classeId, ecId, semestreId, value) : undefined;
    setPoids(poidsAutre !== undefined ? Math.max(1, 100 - poidsAutre) : POIDS_DEFAUT[value]);
  };

  const doublons = classeId && ecId && semestreId && type ? findEvaluationsDoublon(classeId, ecId, semestreId, type) : [];
  const poidsAutreType = classeId && ecId && semestreId && type ? getPoidsAutreType(classeId, ecId, semestreId, type) : undefined;
  const totalPoids = poidsAutreType !== undefined && poids !== "" ? poidsAutreType + Number(poids) : undefined;

  const peutSoumettre =
    !!filiereId && !!annee && !!niveauId && !!classeId && !!semestreId && !!ecId &&
    !!professeur.trim() && !!type && poids !== "" && Number(poids) > 0;

  const handleSave = () => {
    if (!peutSoumettre || !niveau || !semestre || !type) return;
    setSaving(true);
    try {
      const pour = [{ classeId, ecId }, ...partenaires.filter((p) => aussiPour.includes(p.classe.id)).map((p) => ({ classeId: p.classe.id, ecId: p.ec.id }))];
      for (const cible of pour) {
        createEvaluation({
          filiereId,
          annee,
          niveauId,
          niveau: niveau.alias,
          classeId: cible.classeId,
          semestreId,
          semestre: `${semestre.nom} (${semestre.alias})`,
          ecId: cible.ecId,
          professeurId: professeurId || undefined,
          professeur: professeur.trim(),
          type,
          typeEvaluationId: typeEvaluationId || undefined,
          poids: Number(poids),
          creePar: currentUser?.name ?? "Administration",
        });
      }
      toast.success(`Évaluation "${type === "devoir" ? "Devoir" : "Examen"}" créée pour ${coursChoisi?.libelle ?? "le cours"}${pour.length > 1 ? ` (${pour.length} classes)` : ""}`);
      handleFiliereChange("");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Évaluation" }, { label: "Nouvelle évaluation" }]}
        title="Nouvelle évaluation"
        subtitle="Planifier une évaluation (Devoir ou Examen) pour une classe et un cours"
        actions={
          <button onClick={() => setLocation("/admin/notes")} className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm hover:bg-muted transition-colors">
            <ArrowLeft size={15} /> Retour
          </button>
        }
      />

      <div className="bg-card border border-border rounded-xl p-6 space-y-4 max-w-3xl" style={{ boxShadow: "var(--shadow-sm)" }}>
        <div>
          <label htmlFor="nouvelle-evaluation-champ-1" className="block text-xs font-medium text-muted-foreground mb-1.5">Filière *</label>
          <select id="nouvelle-evaluation-champ-1" value={filiereId} onChange={(e) => handleFiliereChange(e.target.value)} className={inputClass} data-testid="eval-filiere">
            <option value="">Sélectionner</option>
            {FILIERES.filter((f) => f.statut === "actif").map((f) => <option key={f.id} value={f.id}>{f.code} — {f.nom}</option>)}
          </select>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="nouvelle-evaluation-champ-2" className="block text-xs font-medium text-muted-foreground mb-1.5">Année *</label>
            <select id="nouvelle-evaluation-champ-2" value={annee} onChange={(e) => handleAnneeChange(e.target.value)} disabled={!filiereId} className={cn(inputClass, "disabled:opacity-50")} data-testid="eval-annee">
              <option value="">Sélectionner</option>
              {ANNEES_ACADEMIQUES.map((a) => <option key={a.id} value={a.libelle}>{a.libelle}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="nouvelle-evaluation-champ-3" className="block text-xs font-medium text-muted-foreground mb-1.5">Niveau *</label>
            <select id="nouvelle-evaluation-champ-3" value={niveauId} onChange={(e) => handleNiveauChange(e.target.value)} disabled={!annee} className={cn(inputClass, "disabled:opacity-50")} data-testid="eval-niveau">
              <option value="">Sélectionner</option>
              {niveauxFiliere.map((n) => <option key={n.id} value={n.id}>{n.nom} ({n.alias})</option>)}
            </select>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="nouvelle-evaluation-champ-4" className="block text-xs font-medium text-muted-foreground mb-1.5">Classe *</label>
            <select id="nouvelle-evaluation-champ-4" value={classeId} onChange={(e) => handleClasseChange(e.target.value)} disabled={!niveauId} className={cn(inputClass, "disabled:opacity-50")} data-testid="eval-classe">
              <option value="">Sélectionner</option>
              {classesDisponibles.map((c) => <option key={c.id} value={c.id}>{c.nom} ({c.inscrits} étudiants)</option>)}
            </select>
            {niveauId && classesDisponibles.length === 0 && (
              <p className="text-[11px] text-amber-600 mt-1">Aucune classe ouverte pour ce niveau en {annee}.</p>
            )}
          </div>
          <div>
            <label htmlFor="nouvelle-evaluation-champ-5" className="block text-xs font-medium text-muted-foreground mb-1.5">Session *</label>
            <select id="nouvelle-evaluation-champ-5" value={semestreId} onChange={(e) => handleSemestreChange(e.target.value)} disabled={!classeId} className={cn(inputClass, "disabled:opacity-50")} data-testid="eval-semestre">
              <option value="">Sélectionner</option>
              {semestresDisponibles.map((s) => <option key={s.id} value={s.id}>{s.nom} ({s.alias})</option>)}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="nouvelle-evaluation-champ-6" className="block text-xs font-medium text-muted-foreground mb-1.5">Cours *</label>
          <select id="nouvelle-evaluation-champ-6" value={ecId} onChange={(e) => handleCoursChange(e.target.value)} disabled={!semestreId} className={cn(inputClass, "disabled:opacity-50")} data-testid="eval-cours">
            <option value="">Sélectionner</option>
            {coursDisponibles.map((ec) => <option key={ec.id} value={ec.id}>{ec.code} — {ec.libelle}</option>)}
          </select>
          {semestreId && coursDisponibles.length === 0 && (
            <p className="text-[11px] text-amber-600 mt-1">Aucun cours programmé pour cette filière, ce niveau et cette session.</p>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="nouvelle-evaluation-champ-7" className="block text-xs font-medium text-muted-foreground mb-1.5">Professeur *</label>
            <select id="nouvelle-evaluation-champ-7" value={professeurId} onChange={(e) => handleProfesseurChange(e.target.value)} disabled={!ecId} className={cn(inputClass, "disabled:opacity-50")} data-testid="eval-professeur">
              <option value="">Sélectionner</option>
              {ENSEIGNANTS.map((en) => <option key={en.id} value={en.id}>{en.prenom} {en.nom} — {en.specialite}</option>)}
            </select>
            {ecId && !professeurId && (
              <p className="text-[11px] text-muted-foreground mt-1">Aucun enseignant responsable défini pour ce cours — sélectionnez-en un.</p>
            )}
          </div>
          <div>
            <label htmlFor="nouvelle-evaluation-champ-8" className="block text-xs font-medium text-muted-foreground mb-1.5">Type évaluation *</label>
            <select id="nouvelle-evaluation-champ-8" value={type} onChange={(e) => handleTypeChange(e.target.value as "" | EvaluationRecord["type"])} disabled={!professeurId} className={cn(inputClass, "disabled:opacity-50")} data-testid="eval-type">
              <option value="">Sélectionner</option>
              <option value="devoir">Devoir</option>
              <option value="examen">Examen</option>
            </select>
          </div>
        </div>

        {type && (
          <div>
            <label htmlFor="nouvelle-evaluation-champ-9" className="block text-xs font-medium text-muted-foreground mb-1.5">Type devoir (optionnel)</label>
            <select id="nouvelle-evaluation-champ-9" value={typeEvaluationId} onChange={(e) => setTypeEvaluationId(e.target.value)} className={inputClass} data-testid="eval-type-devoir">
              <option value="">Non précisé (compte simplement comme {type === "devoir" ? "Devoir" : "Examen"})</option>
              {typesEvaluation.filter((t) => t.actif).map((t) => <option key={t.id} value={t.id}>{t.intitule}</option>)}
            </select>
            <p className="text-[11px] text-muted-foreground mt-1">
              Permet de créer plusieurs {type === "devoir" ? "devoirs" : "examens"} distincts pour ce cours (ex. Contrôle continu + Partiel) — ils se
              combinent selon le Regroupement type de devoir configuré dans Paramétrage bulletins.
            </p>
          </div>
        )}

        {type && (
          <div>
            <label htmlFor="nouvelle-evaluation-champ-10" className="block text-xs font-medium text-muted-foreground mb-1.5">Poids (%) *</label>
            <input id="nouvelle-evaluation-champ-10"
              type="number"
              min={1}
              max={100}
              value={poids}
              onChange={(e) => setPoids(e.target.value === "" ? "" : Number(e.target.value))}
              className={cn(inputClass, "sm:w-40")}
              data-testid="eval-poids"
            />
            <p className="text-[11px] text-muted-foreground mt-1">Modifiable ensuite via Mise à jour poids évaluation.</p>
          </div>
        )}

        {type && partenaires.length > 0 && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 dark:border-indigo-900 dark:bg-indigo-950/30" data-testid="eval-cours-commun">
            <p className="text-xs font-semibold text-indigo-800 dark:text-indigo-200 mb-2">Cours commun : créer la même évaluation pour</p>
            {partenaires.map((p) => (
              <label key={p.classe.id} className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={aussiPour.includes(p.classe.id)}
                  onChange={(e) => setAussiPour((prev) => (e.target.checked ? [...prev, p.classe.id] : prev.filter((x) => x !== p.classe.id)))}
                  data-testid={`eval-aussi-${p.classe.id}`}
                />
                Créer aussi pour {p.classe.nom} <span className="text-xs text-muted-foreground">({p.ec.code})</span>
              </label>
            ))}
            <p className="text-[11px] text-muted-foreground mt-1">Les notes restent saisies et calculées classe par classe.</p>
          </div>
        )}

        {totalPoids !== undefined && totalPoids !== 100 && (
          <div className="p-3 bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-900 rounded-xl text-xs text-amber-700 dark:text-amber-300" data-testid="eval-poids-total-warning">
            Devoir ({type === "devoir" ? poids : poidsAutreType}%) + Examen ({type === "examen" ? poids : poidsAutreType}%) = {totalPoids}%, pas 100%. La moyenne de Saisie des Notes utilisera quand même ces poids tels quels.
          </div>
        )}

        {doublons.length > 0 && (
          <div className="p-3 bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-900 rounded-xl text-xs text-amber-700 dark:text-amber-300" data-testid="eval-doublon-warning">
            Une évaluation « {type === "devoir" ? "Devoir" : "Examen"} » existe déjà pour ce cours, dans cette classe et cette session
            (créée le {doublons[0].dateCreation}{doublons[0].creePar ? ` par ${doublons[0].creePar}` : ""}). Créer celle-ci en plus est normal si
            vous voulez plusieurs {type === "devoir" ? "devoirs" : "examens"} distincts (ex. via Type devoir ci-dessus) — sinon, pensez plutôt à
            modifier l&apos;existante via Mise à jour poids évaluation.
          </div>
        )}

        <div className="flex justify-end pt-2">
          <button
            onClick={handleSave}
            disabled={!peutSoumettre || saving}
            className="flex items-center gap-2 px-5 py-2.5 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            data-testid="eval-sauvegarder"
          >
            <ClipboardList size={14} /> {saving ? "Enregistrement…" : "Sauvegarder"}
          </button>
        </div>
      </div>
    </div>
  );
}
