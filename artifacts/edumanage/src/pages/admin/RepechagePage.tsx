import { useMemo, useState } from "react";
import { Crosshair, Lock, Info, Gavel } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { MotifModal } from "@/components/admin/MotifModal";
import { FILIERES, NIVEAUX, SEMESTRES } from "@/data/mockData";
import { useStudentStore, useAnneesAcademiques, useNotes, useCahiers, useCahiersAnnee, useNotesAnnees } from "@/hooks/useStudentStore";
import { useClasses } from "@/hooks/useStructureStore";
import { useUes } from "@/hooks/useCurriculumStore";
import { useRepechages } from "@/hooks/useRepechageStore";
import { useDeliberations } from "@/hooks/useDeliberationStore";
import { useAccesUnePage } from "@/hooks/useComptesAdmin";
import { useAuth } from "@/contexts/AuthContext";
import { annulerRepechage } from "@/data/repechageStore";
import { recalculerLigneDeliberation } from "@/data/deliberationStore";
import { candidatsRepechage, juryDeLaSession, repecherEtudiants, seuilRepechageEffectif, type CandidatRepechage, type PointsModule } from "@/data/repechageEngine";
import { formatNote, lireNoteSaisie } from "@/lib/notes";
import { cn } from "@/lib/utils";
import { ueConcerneClasse } from "@/data/optionNiveauStore";

const inputClass = "w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-50";
const labelClass = "block text-xs font-medium text-muted-foreground mb-1.5";

interface Recherche {
  classeId: string;
  semestreId: string;
  semestreAlias: string;
  ueId: string;
  seuil?: number;
}

/** Ce qui manque à l'examen d'un module, en clair. */
function PointsDuModule({ m, meilleur }: { m: PointsModule; meilleur: boolean }) {
  const nom = <span className="text-foreground">{m.libelle}</span>;
  if (m.examen === undefined) return <li className="text-muted-foreground">{nom} : pas de note d&apos;examen</li>;
  if (m.impossible) return <li className="text-muted-foreground">{nom} : même la note maximale ne suffirait pas</li>;
  return (
    <li className={cn(meilleur && "font-semibold")}>
      {nom} : <span className={cn(meilleur ? "text-primary" : "text-foreground")}>+{formatNote(m.points)}</span>
      <span className="text-muted-foreground"> (examen {formatNote(m.examen)} → {formatNote(m.examen + (m.points ?? 0))})</span>
    </li>
  );
}

export default function RepechagePage() {
  const { currentUser } = useAuth();
  const acteur = currentUser?.id ?? "admin";
  const etudiants = useStudentStore();
  const annees = useAnneesAcademiques();
  const classes = useClasses();
  const ues = useUes();
  const repechages = useRepechages();
  const deliberations = useDeliberations();
  const notes = useNotes();
  const cahiers = useCahiers();
  // Le repêchage recalcule la ligne de délibération seulement pour qui a aussi la Délibération.
  const majDeliberation = useAccesUnePage(currentUser?.roleId, ["bul-deliberation"]);

  const [filiereId, setFiliereId] = useState("");
  const [annee, setAnnee] = useState("");
  const [niveauId, setNiveauId] = useState("");
  const [classeId, setClasseId] = useState("");
  const [semestreId, setSemestreId] = useState("");
  const [ueId, setUeId] = useState("");
  const [seuilSaisi, setSeuilSaisi] = useState("");
  const [recherche, setRecherche] = useState<Recherche | null>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [motifOuvert, setMotifOuvert] = useState(false);

  const filiere = FILIERES.find((f) => f.id === filiereId);
  const niveau = NIVEAUX.find((n) => n.id === niveauId);
  const semestre = SEMESTRES.find((s) => s.id === semestreId);
  const classe = classes.find((c) => c.id === (recherche?.classeId ?? classeId));
  // Classe d'une année passée : ses notes et ses cahiers d'appel viennent de la base.
  useNotesAnnees(classe?.annee);
  useCahiersAnnee(classe?.annee);

  const niveauxDisponibles = useMemo(() => NIVEAUX.filter((n) => n.filiereId === filiereId), [filiereId]);
  const classesDisponibles = useMemo(
    () => classes.filter((c) => c.filiereId === filiereId && c.niveau === niveau?.alias && c.annee === annee),
    [classes, filiereId, niveau, annee],
  );
  const semestresDisponibles = useMemo(
    () => SEMESTRES.filter((s) => s.filiere === filiere?.code && s.niveau === niveau?.alias),
    [filiere, niveau],
  );
  const uesDisponibles = useMemo(
    () => ues.filter((u) => u.filiereId === filiereId && u.niveau === niveau?.alias && u.semestre === semestre?.alias && ueConcerneClasse(u, classe)),
    [ues, filiereId, niveau, semestre, classe],
  );
  const ueChoisie = ues.find((u) => u.id === ueId);
  const seuilLu = lireNoteSaisie(seuilSaisi);
  const seuilInvalide = seuilSaisi.trim() !== "" && (seuilLu === undefined || seuilLu < 0 || seuilLu > 20);
  const peutAfficher = !!filiereId && !!annee && !!niveauId && !!classeId && !!semestre && !!ueId && !seuilInvalide;

  /** Tout changement de sélection efface la liste affichée : elle ne correspondrait plus. */
  const changer = (f: () => void) => { f(); setRecherche(null); setSelection(new Set()); };

  const afficher = () => {
    if (!peutAfficher || !semestre) return;
    setRecherche({ classeId, semestreId, semestreAlias: semestre.alias, ueId, seuil: seuilRepechageEffectif(ueId, seuilLu) });
    setSelection(new Set());
  };

  const ueRecherche = recherche ? ues.find((u) => u.id === recherche.ueId) : undefined;
  const jury = recherche ? juryDeLaSession(recherche.classeId, recherche.semestreId) : undefined;
  const candidats: CandidatRepechage[] = useMemo(() => {
    if (!recherche) return [];
    const roster = etudiants
      .filter((e) => e.classeId === recherche.classeId)
      .map((e) => ({ id: e.id, matricule: e.matricule, prenom: e.prenom, nom: e.nom }));
    return candidatsRepechage({ ...recherche, etudiants: roster });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recalcul quand notes, cahiers, repêchages ou jury changent
  }, [recherche, etudiants, notes, cahiers, repechages, deliberations, ues]);

  const aRepecher = candidats.filter((c) => !c.repechage);
  const selectionnes = aRepecher.filter((c) => selection.has(c.etudiantId));
  const bloque = !!jury?.cloture;
  const toutCoche = aRepecher.length > 0 && selectionnes.length === aRepecher.length;

  const basculer = (id: string) => setSelection((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const confirmer = (motif: string) => {
    if (!recherche || !ueRecherche) return;
    const res = repecherEtudiants({
      classeId: recherche.classeId, semestreId: recherche.semestreId, semestreAlias: recherche.semestreAlias,
      ueId: recherche.ueId, ueLibelle: ueRecherche.libelle, candidats: selectionnes, motif, decidePar: acteur, majDeliberation,
    });
    setMotifOuvert(false);
    setSelection(new Set());
    if (res.repeches > 0) {
      toast.success(`${res.repeches} étudiant(s) : UE « ${ueRecherche.libelle} » acquise par décision du jury`);
    }
    res.refus.forEach((r) => toast.error(r));
  };

  const annuler = (c: CandidatRepechage) => {
    if (!c.repechage || !recherche || bloque) return;
    annulerRepechage(c.repechage.id, acteur);
    if (jury?.deliberation && majDeliberation) recalculerLigneDeliberation(jury.deliberation.id, c.etudiantId);
    toast.success(`Repêchage annulé pour ${c.prenom} ${c.nom}`);
  };

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Bulletins" }, { label: "Repêchage d'UE" }]}
        title="Repêchage d'UE"
        subtitle="Pour chaque étudiant, les points qui manquent à l'examen d'un module pour valider l'UE. Le repêchage déclare l'UE acquise par décision du jury : aucune note n'est modifiée."
      />

      <div className="bg-card border border-border rounded-2xl p-6 mb-5" style={{ boxShadow: "var(--shadow-sm)" }}>
        <div className="flex items-center justify-between gap-3 pb-4 mb-5 border-b border-border">
          <h3 className="text-sm font-bold text-primary uppercase tracking-wide flex items-center gap-2">
            <Crosshair size={15} /> Sélection de l&apos;UE
          </h3>
          <button onClick={afficher} disabled={!peutAfficher} className="px-4 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed" data-testid="repechage-afficher">
            Afficher les étudiants
          </button>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="repechage-filiere" className={labelClass}>Programme *</label>
            <select id="repechage-filiere" value={filiereId} onChange={(e) => changer(() => { setFiliereId(e.target.value); setNiveauId(""); setClasseId(""); setSemestreId(""); setUeId(""); })} className={inputClass} data-testid="repechage-filiere">
              <option value="">Sélectionner</option>
              {FILIERES.filter((f) => f.statut === "actif").map((f) => <option key={f.id} value={f.id}>{f.nom} — {f.code}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="repechage-annee" className={labelClass}>Année *</label>
            <select id="repechage-annee" value={annee} onChange={(e) => changer(() => { setAnnee(e.target.value); setClasseId(""); })} disabled={!filiereId} className={inputClass} data-testid="repechage-annee">
              <option value="">Sélectionner</option>
              {annees.map((a) => <option key={a.id} value={a.libelle}>{a.libelle}{a.actuelle ? " (courante)" : ""}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="repechage-niveau" className={labelClass}>Niveau *</label>
            <select id="repechage-niveau" value={niveauId} onChange={(e) => changer(() => { setNiveauId(e.target.value); setClasseId(""); setSemestreId(""); setUeId(""); })} disabled={!filiereId} className={inputClass} data-testid="repechage-niveau">
              <option value="">Sélectionner</option>
              {niveauxDisponibles.map((n) => <option key={n.id} value={n.id}>{n.nom} ({n.alias})</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="repechage-classe" className={labelClass}>Classe *</label>
            <select id="repechage-classe" value={classeId} onChange={(e) => changer(() => setClasseId(e.target.value))} disabled={!niveauId || !annee} className={inputClass} data-testid="repechage-classe">
              <option value="">Sélectionner</option>
              {classesDisponibles.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="repechage-session" className={labelClass}>Session *</label>
            <select id="repechage-session" value={semestreId} onChange={(e) => changer(() => { setSemestreId(e.target.value); setUeId(""); })} disabled={!niveauId} className={inputClass} data-testid="repechage-session">
              <option value="">Sélectionner</option>
              {semestresDisponibles.map((s) => <option key={s.id} value={s.id}>{s.nom} ({s.alias})</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="repechage-ue" className={labelClass}>Unité d&apos;enseignement *</label>
            <select id="repechage-ue" value={ueId} onChange={(e) => changer(() => setUeId(e.target.value))} disabled={!semestreId} className={inputClass} data-testid="repechage-ue">
              <option value="">Sélectionner</option>
              {uesDisponibles.map((u) => <option key={u.id} value={u.id}>{u.code} — {u.libelle}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="repechage-seuil" className={labelClass}>Repêcher à partir de</label>
            <input id="repechage-seuil" value={seuilSaisi} onChange={(e) => changer(() => setSeuilSaisi(e.target.value))} inputMode="decimal" placeholder={ueChoisie?.seuilRepechage !== undefined ? formatNote(ueChoisie.seuilRepechage) : "ex. 8,50"} className={inputClass} data-testid="repechage-seuil" />
            <p className={cn("text-[11px] mt-1", seuilInvalide ? "text-red-600" : "text-muted-foreground")}>
              {seuilInvalide
                ? "Une moyenne entre 0 et 20 (ex. 8,50)."
                : <>Moyenne d&apos;UE minimale (ex. 8,50 liste les étudiants de 8,50 à 9,99). Vide : {ueChoisie?.seuilRepechage !== undefined ? <>seuil de l&apos;UE ({formatNote(ueChoisie.seuilRepechage)})</> : "toutes les UE non acquises"}.</>}
            </p>
          </div>
        </div>
      </div>

      {recherche && ueRecherche && (
        <div className="bg-card border border-border rounded-2xl overflow-hidden" style={{ boxShadow: "var(--shadow-sm)" }} data-testid="repechage-resultats">
          <div className="px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-foreground">{ueRecherche.code} — {ueRecherche.libelle} · {classe?.nom}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {candidats.length} étudiant(s) à examiner{recherche.seuil !== undefined ? ` à partir de ${formatNote(recherche.seuil)}` : ""} · {ueRecherche.credits} crédits
              </p>
            </div>
            {!bloque && aRepecher.length > 0 && (
              <button onClick={() => setMotifOuvert(true)} disabled={selectionnes.length === 0} className="flex items-center gap-2 px-4 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed" data-testid="repechage-repecher">
                <Gavel size={14} /> Repêcher la sélection ({selectionnes.length})
              </button>
            )}
          </div>

          {bloque && (
            <p className="mx-5 mt-4 p-3 rounded-xl bg-muted text-xs text-foreground flex items-center gap-2" data-testid="repechage-jury-cloture">
              <Lock size={13} /> Le jury de cette session est clôturé : rouvrez la délibération pour repêcher ou annuler un repêchage.
            </p>
          )}
          {!bloque && jury?.deliberation && !majDeliberation && (
            <p className="mx-5 mt-4 p-3 rounded-xl bg-muted text-xs text-muted-foreground flex items-center gap-2">
              <Info size={13} /> La délibération de cette classe prendra en compte les repêchages à son prochain « Recharger ».
            </p>
          )}

          {candidats.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted-foreground" data-testid="repechage-aucun">
              Aucun étudiant à examiner : les moyennes de cette UE sont acquises, pas encore calculées, ou sous le seuil.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead>
                  <tr className="bg-muted/40 border-b border-border text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    <th className="px-4 py-3 w-10">
                      {!bloque && aRepecher.length > 0 && (
                        <input type="checkbox" aria-label="Tout sélectionner" checked={toutCoche} onChange={() => setSelection(toutCoche ? new Set() : new Set(aRepecher.map((c) => c.etudiantId)))} data-testid="repechage-tout" />
                      )}
                    </th>
                    <th className="text-left px-3 py-3">Matricule</th>
                    <th className="text-left px-3 py-3">Étudiant</th>
                    <th className="text-center px-3 py-3">Moyenne UE</th>
                    <th className="text-center px-3 py-3">Absences</th>
                    <th className="text-left px-3 py-3">Points à ajouter à l&apos;examen</th>
                    <th className="text-left px-3 py-3">Décision</th>
                  </tr>
                </thead>
                <tbody>
                  {candidats.map((c) => (
                    <tr key={c.etudiantId} className="border-b border-border last:border-0 align-top" data-testid={`repechage-ligne-${c.etudiantId}`}>
                      <td className="px-4 py-3">
                        {!c.repechage && !bloque && (
                          <input type="checkbox" aria-label={`Sélectionner ${c.prenom} ${c.nom}`} checked={selection.has(c.etudiantId)} onChange={() => basculer(c.etudiantId)} data-testid={`repechage-choisir-${c.etudiantId}`} />
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs whitespace-nowrap">{c.matricule}</td>
                      <td className="px-3 py-3 font-medium">{c.nom} {c.prenom}</td>
                      <td className="px-3 py-3 text-center font-semibold" data-testid={`repechage-moyenne-${c.etudiantId}`}>{formatNote(c.moyenne)}</td>
                      <td className={cn("px-3 py-3 text-center", c.absences > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400")}>{c.absences} h</td>
                      <td className="px-3 py-3 text-xs">
                        <ul className="space-y-0.5" data-testid={`repechage-points-${c.etudiantId}`}>
                          {c.modules.map((m) => <PointsDuModule key={m.ecId} m={m} meilleur={m.ecId === c.meilleur?.ecId} />)}
                        </ul>
                      </td>
                      <td className="px-3 py-3 text-xs">
                        {c.repechage ? (
                          <div data-testid={`repechage-decision-${c.etudiantId}`}>
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">UE acquise par décision du jury</span>
                            <p className="text-muted-foreground mt-0.5">{c.repechage.motif}</p>
                            {!bloque && (
                              <button onClick={() => annuler(c)} className="mt-1 text-[11px] text-muted-foreground hover:text-foreground underline" data-testid={`repechage-annuler-${c.etudiantId}`}>
                                Annuler le repêchage
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="font-semibold text-red-600" data-testid={`repechage-decision-${c.etudiantId}`}>Non acquise</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <MotifModal
        open={motifOuvert}
        title={`Repêcher l'UE « ${ueRecherche?.libelle ?? ""} »`}
        description={
          <>
            {selectionnes.length} étudiant(s) : {selectionnes.map((c) => `${c.prenom} ${c.nom}`).join(", ")}. L&apos;UE sera acquise avec ses {ueRecherche?.credits} crédits ;
            leur vraie moyenne reste sur le relevé, avec la mention « UE acquise par décision du jury ».
          </>
        }
        obligatoire
        libelleConfirmer="Repêcher"
        placeholder="Motif de la décision du jury (ex. étudiants assidus, aucune absence)"
        onCancel={() => setMotifOuvert(false)}
        onConfirm={confirmer}
        testId="repechage-motif"
      />
    </div>
  );
}
