import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Info } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { UserAvatar } from "@/components/admin/UserAvatar";
import { FILIERES, NIVEAUX, ANNEES_ACADEMIQUES } from "@/data/mockData";
import { useStudentStore, useAllInscriptions, useAnneeActuelle } from "@/hooks/useStudentStore";
import { useClasses } from "@/hooks/useStructureStore";
import { inscriptionConfirmee, registerReinscription, type EtudiantRecord, type InscriptionRecord } from "@/data/studentStore";
import { checkReinscriptionEligibility, getDerniereDecisionAnnuelle, type ReinscriptionEligibility } from "@/data/reinscriptionEligibility";
import { DECISION_ANNUELLE_LABELS } from "@/data/deliberationAnnuelleStore";
import { useDeliberationsAnnuelles } from "@/hooks/useDeliberationAnnuelleStore";
import { useDerogationsPaiement } from "@/hooks/useDerogationPaiementStore";
import { useAuth } from "@/contexts/AuthContext";
import { formatDate, formatCFA, cn } from "@/lib/utils";
import { optionsDuNiveau } from "@/data/optionNiveauStore";
import { getFilieres } from "@/data/filiereStore";
import { useOptionsNiveau } from "@/hooks/useOptionNiveauStore";

const inputClass = "w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30";

const STATUTS_EN_ATTENTE = new Set(["preinscrit", "en_attente"]);

/** Étudiant à confirmer dans la cohorte choisie : un nouvel étudiant préinscrit, ou un étudiant de
 * l'année passée préinscrit par « Ouvrir l'année suivante ». */
interface Candidat {
  etudiant: EtudiantRecord;
  inscription?: InscriptionRecord;
  /** Vient d'une autre année (sa fiche y est encore). */
  passage: boolean;
  /** Classe où il est déjà préinscrit, dans l'année visée. */
  classeId?: string;
  eligibilite: ReinscriptionEligibility;
}

export default function InscriptionDefinitivePage() {
  const [, setLocation] = useLocation();
  const { currentUser } = useAuth();
  const etudiants = useStudentStore();
  const inscriptions = useAllInscriptions();
  const classes = useClasses();

  const [filiereId, setFiliereId] = useState("");
  const [niveauId, setNiveauId] = useState("");
  const [annee, setAnnee] = useState("");
  const [specialite, setSpecialite] = useState("");
  // Niveau à options (L3 Sciences de Gestion) : l'option désigne la classe et la spécialité.
  const [optionId, setOptionId] = useState("");
  useOptionsNiveau();
  useDeliberationsAnnuelles();
  useDerogationsPaiement();
  const anneeActuelle = useAnneeActuelle();

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  const niveauxFiliere = useMemo(() => NIVEAUX.filter((n) => n.filiereId === filiereId), [filiereId]);
  const niveau = NIVEAUX.find((n) => n.id === niveauId);
  const optionsNiveau = optionsDuNiveau(niveauId);
  const optionChoisie = optionsNiveau.find((o) => o.id === optionId);

  const cohorteChoisie = !!filiereId && !!niveauId && !!annee;

  // Pas de useMemo ici : studentStore.ts mute son tableau `inscriptions` en place (push) sans
  // en recréer la référence, donc une dépendance [inscriptions] resterait périmée après un ajout.
  const candidats: Candidat[] = (() => {
    if (!cohorteChoisie || !niveau) return [];
    const aConfirmer = new Map(inscriptions.filter((i) => i.annee === annee && STATUTS_EN_ATTENTE.has(i.statut)).map((i) => [i.etudiantId, i]));
    return etudiants.flatMap((etudiant): Candidat[] => {
      if (inscriptionConfirmee(etudiant.id, annee)) return [];
      const inscription = aConfirmer.get(etudiant.id);
      const parInscription = inscription?.filiereId === filiereId && inscription.niveau === niveau.alias;
      const parFiche = etudiant.annee === annee && etudiant.filiereId === filiereId && etudiant.niveau === niveau.alias && STATUTS_EN_ATTENTE.has(etudiant.statut);
      if (!parInscription && !parFiche) return [];
      const classe = classes.find((c) => c.id === (parInscription ? inscription?.classeId : etudiant.classeId));
      // Une option choisie : ses préinscrits, et ceux qui n'ont pas encore de classe d'option.
      if (optionChoisie && classe?.optionId && classe.optionId !== optionChoisie.id) return [];
      return [{
        etudiant,
        inscription,
        passage: etudiant.annee !== annee,
        classeId: classe && classe.annee === annee && !classe.cloturee ? classe.id : undefined,
        eligibilite: checkReinscriptionEligibility(etudiant.id, niveau),
      }];
    }).sort((x, y) => x.etudiant.nom.localeCompare(y.etudiant.nom) || x.etudiant.prenom.localeCompare(y.etudiant.prenom));
  })();
  const confirmables = candidats.filter((c) => c.eligibilite.decision !== "blocked");

  const toggle = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelectedIds((prev) => (prev.size === confirmables.length ? new Set() : new Set(confirmables.map((c) => c.etudiant.id))));
  };

  const specialiteRetenue = optionChoisie ? optionChoisie.intitule : specialite.trim();
  const peutSoumettre = cohorteChoisie && specialiteRetenue.length > 0 && selectedIds.size > 0
    && (optionsNiveau.length === 0 || !!optionChoisie);

  const resolveClasseId = (): string | undefined => {
    const dispo = classes.filter((c) => c.filiereId === filiereId && c.niveau === niveau?.alias && c.annee === annee && !c.cloturee
      && (c.optionId ?? "") === (optionChoisie?.id ?? ""));
    if (dispo.length === 0) return undefined;
    return [...dispo].sort((a, b) => (b.max - b.inscrits) - (a.max - a.inscrits))[0].id;
  };

  const handleSave = () => {
    if (!peutSoumettre || !niveau) return;
    const retenus = confirmables.filter((c) => selectedIds.has(c.etudiant.id));
    const classeParDefaut = resolveClasseId();
    // Un préinscrit garde sa classe si elle convient à l'option choisie.
    const classeDe = (c: Candidat) => {
      const sienne = classes.find((x) => x.id === c.classeId);
      return sienne && (sienne.optionId ?? "") === (optionChoisie?.id ?? "") ? sienne.id : classeParDefaut;
    };
    if (retenus.some((c) => !classeDe(c))) {
      toast.error(`Aucune classe pédagogique disponible pour ${niveau.alias}${optionChoisie ? ` option ${optionChoisie.code}` : ""} en ${annee} dans cette filière.`);
      return;
    }
    setSaving(true);
    const noms = new Set<string>();
    const refus: string[] = [];
    let count = 0;
    for (const c of retenus) {
      const classeId = classeDe(c) as string;
      try {
        registerReinscription({
          etudiantId: c.etudiant.id,
          annee,
          filiereId,
          classeId,
          niveau: niveau.alias,
          statut: "actif",
          specialite: specialiteRetenue,
          effectuePar: currentUser?.name ?? "Administration",
        });
        noms.add(classes.find((x) => x.id === classeId)?.nom ?? "");
        count += 1;
      } catch (err) {
        refus.push(err instanceof Error ? err.message : `${c.etudiant.prenom} ${c.etudiant.nom} : inscription impossible`);
      }
    }
    if (count > 0) toast.success(`${count} étudiant(s) définitivement inscrit(s) dans ${[...noms].join(", ")} (${annee})`);
    for (const r of refus) toast.error(r);
    setSelectedIds(new Set());
    setSaving(false);
  };

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Scolarité" }, { label: "Inscription" }, { label: "Inscription définitive" }]}
        title="Inscription définitive"
        subtitle="Confirmer, classe par classe, les nouveaux étudiants et ceux préinscrits par le passage d'année"
        actions={
          <button onClick={() => setLocation("/admin/students")} className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm hover:bg-muted transition-colors">
            <ArrowLeft size={15} /> Retour
          </button>
        }
      />

      <div className="bg-card border border-border rounded-xl p-6 mb-5 space-y-4" style={{ boxShadow: "var(--shadow-sm)" }}>
        <div>
          <label htmlFor="inscription-definitive-champ-1" className="block text-xs font-medium text-muted-foreground mb-1.5">Filière *</label>
          <select id="inscription-definitive-champ-1" value={filiereId} onChange={(e) => {
            setFiliereId(e.target.value); setNiveauId(""); setOptionId(""); setSelectedIds(new Set());
            setSpecialite(getFilieres().find((f) => f.id === e.target.value)?.specialite ?? "");
          }} className={inputClass} data-testid="inscription-definitive-filiere">
            <option value="">Sélectionner</option>
            {FILIERES.filter((f) => f.statut === "actif").map((f) => <option key={f.id} value={f.id}>{f.code} — {f.nom}</option>)}
          </select>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="inscription-definitive-champ-2" className="block text-xs font-medium text-muted-foreground mb-1.5">Année scolaire *</label>
            <select id="inscription-definitive-champ-2" value={annee} onChange={(e) => { setAnnee(e.target.value); setSelectedIds(new Set()); }} className={inputClass} data-testid="inscription-definitive-annee">
              <option value="">Sélectionner</option>
              {ANNEES_ACADEMIQUES.map((a) => <option key={a.id} value={a.libelle}>{a.libelle}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="inscription-definitive-champ-3" className="block text-xs font-medium text-muted-foreground mb-1.5">Niveau *</label>
            <select id="inscription-definitive-champ-3" value={niveauId} onChange={(e) => { setNiveauId(e.target.value); setOptionId(""); setSelectedIds(new Set()); }} disabled={!filiereId} className={cn(inputClass, "disabled:opacity-50")} data-testid="inscription-definitive-niveau">
              <option value="">Sélectionner</option>
              {niveauxFiliere.map((n) => <option key={n.id} value={n.id}>{n.nom} ({n.alias})</option>)}
            </select>
          </div>
        </div>
        {optionsNiveau.length > 0 ? (
          <div>
            <label htmlFor="inscription-definitive-option" className="block text-xs font-medium text-muted-foreground mb-1.5">Option (spécialité) *</label>
            <select id="inscription-definitive-option" value={optionId} onChange={(e) => { setOptionId(e.target.value); setSelectedIds(new Set()); }} className={inputClass} data-testid="inscription-definitive-option">
              <option value="">Sélectionner</option>
              {optionsNiveau.map((o) => <option key={o.id} value={o.id}>{o.code} — {o.intitule}</option>)}
            </select>
            <p className="text-[11px] text-muted-foreground mt-1">Les étudiants sélectionnés rejoignent la classe de cette option ; la spécialité imprimée est son intitulé.</p>
          </div>
        ) : (
          <div>
            <label htmlFor="inscription-definitive-champ-4" className="block text-xs font-medium text-muted-foreground mb-1.5">Spécialité *</label>
            <input id="inscription-definitive-champ-4" value={specialite} onChange={(e) => setSpecialite(e.target.value)} placeholder="Obligatoire pour la confirmation définitive" className={inputClass} data-testid="inscription-definitive-specialite" />
          </div>
        )}
        {annee && anneeActuelle && annee > anneeActuelle && (
          <p className="text-xs text-amber-700 dark:text-amber-300 flex items-start gap-1.5" data-testid="inscription-definitive-annee-a-venir">
            <Info size={14} className="mt-0.5 flex-shrink-0" />
            {annee} n&apos;est pas encore l&apos;année courante ({anneeActuelle}). Une fois confirmés, ces étudiants quittent leur classe de {anneeActuelle} : confirmez-les quand l&apos;année est terminée (notes, rattrapage, relevés).
          </p>
        )}
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden" style={{ boxShadow: "var(--shadow-sm)" }}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-border flex-wrap gap-3">
          <h3 className="font-bold text-foreground" style={{ fontFamily: "Outfit, sans-serif" }}>
            Étudiants à confirmer {selectedIds.size > 0 && <span className="text-primary font-normal text-sm">({selectedIds.size} sélectionné{selectedIds.size > 1 ? "s" : ""})</span>}
          </h3>
          <div className="flex gap-2">
            <button
              onClick={handleSave}
              disabled={!peutSoumettre || saving}
              className="px-5 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="inscription-definitive-sauvegarder"
            >
              {saving ? "Enregistrement…" : "Sauvegarder"}
            </button>
            <button onClick={() => setLocation("/admin/students")} className="px-5 py-2 border border-border rounded-xl text-sm hover:bg-muted transition-colors">Annuler</button>
          </div>
        </div>

        {!cohorteChoisie ? (
          <div className="py-12 text-center text-sm text-muted-foreground flex flex-col items-center gap-2">
            <Info size={18} />
            Choisissez la filière, l&apos;année et le niveau pour lister les étudiants préinscrits ou en attente.
          </div>
        ) : candidats.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">Aucun étudiant préinscrit ou en attente dans cette cohorte.</div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/50 border-b border-border">
                <th className="w-10 px-4 py-3">
                  <input type="checkbox" aria-label="Tout sélectionner" checked={confirmables.length > 0 && selectedIds.size === confirmables.length} disabled={confirmables.length === 0} onChange={toggleAll} className="rounded" data-testid="inscription-definitive-tout-selectionner" />
                </th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase">Étudiant</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase">Vient de</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase">Jury de l&apos;année</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase">Reste dû</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase">Inscription</th>
              </tr>
            </thead>
            <tbody>
              {candidats.map(({ etudiant: stu, inscription, passage, eligibilite }) => {
                const bloque = eligibilite.decision === "blocked";
                const jury = passage ? getDerniereDecisionAnnuelle(stu.id) : undefined;
                return (
                  <tr
                    key={stu.id}
                    onClick={() => { if (!bloque) toggle(stu.id); }}
                    className={cn("border-b border-border last:border-0 transition-colors", bloque ? "opacity-70" : "cursor-pointer hover:bg-muted/40")}
                    data-testid={`inscription-definitive-ligne-${stu.id}`}
                  >
                    <td className="px-4 py-3">
                      <input type="checkbox" aria-label={`Sélectionner ${stu.prenom} ${stu.nom}`} checked={selectedIds.has(stu.id)} disabled={bloque} onChange={() => toggle(stu.id)} onClick={(e) => e.stopPropagation()} className="rounded" data-testid={`inscription-definitive-check-${stu.id}`} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <UserAvatar name={`${stu.prenom} ${stu.nom}`} size="sm" />
                        <div>
                          <div className="font-medium text-foreground">{stu.prenom} {stu.nom}</div>
                          <div className="text-xs text-muted-foreground font-mono">{stu.matricule}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {passage ? `${stu.classe} (${stu.annee})` : `Nouvel étudiant${inscription ? `, préinscrit le ${formatDate(inscription.dateInscription)}` : ""}`}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {jury ? `${DECISION_ANNUELLE_LABELS[jury.ligne.decisionFinale]} · ${jury.ligne.creditsObtenus}/${jury.ligne.creditsTotal} crédits` : "—"}
                    </td>
                    <td className={cn("px-4 py-3", stu.soldeDu > 0 ? "text-amber-700 dark:text-amber-300 font-medium" : "text-muted-foreground")}>
                      {stu.soldeDu > 0 ? formatCFA(stu.soldeDu) : "—"}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {eligibilite.decision === "allowed" ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">Possible</span>
                      ) : (
                        <div className={bloque ? "text-red-700 dark:text-red-400" : "text-amber-700 dark:text-amber-300"}>
                          <p className="font-medium">{bloque ? "Bloquée" : "Sous conditions"}</p>
                          <ul className="list-disc ml-4">{eligibilite.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
      </div>

      <p className="text-xs text-muted-foreground mt-4">
        L&apos;impayé d&apos;un étudiant le suit dans sa nouvelle année. Les frais de {annee || "l'année"} ne sont pas facturés ici : utilisez ensuite Finances &gt; Quittance &gt; Émission en masse, classe par classe.
      </p>
    </div>
  );
}
