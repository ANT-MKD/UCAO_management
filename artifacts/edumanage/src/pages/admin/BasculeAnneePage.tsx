import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, ArrowRight, Info } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { FILIERES, NIVEAUX, ANNEES_ACADEMIQUES } from "@/data/mockData";
import { useClasses } from "@/hooks/useStructureStore";
import { upsertClasse } from "@/data/structureStore";
import { useStudentStore } from "@/hooks/useStudentStore";
import {
  estDernierNiveau, inscriptionConfirmee, logAudit, marquerDiplome, nextNiveau, nomClasseStandard, registerBasculeAnnee, STATUT_DIPLOME,
  type DecisionPassageAnnee, type EtudiantRecord,
} from "@/data/studentStore";
import { decisionPassageAnnee, libellePassage } from "@/data/passageAnnee";
import { checkReinscriptionEligibility } from "@/data/reinscriptionEligibility";
import { useDeliberationsAnnuelles } from "@/hooks/useDeliberationAnnuelleStore";
import { useCreditDettes } from "@/hooks/useCreditDetteStore";
import type { NiveauRecord } from "@/data/niveauStore";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { getOptionById, optionsDuNiveau } from "@/data/optionNiveauStore";
import { useOptionsNiveau } from "@/hooks/useOptionNiveauStore";

const inputClass = "w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30";

function anneeSuivante(annee: string): string {
  const [d, f] = annee.split("-").map(Number);
  if (!d || !f) return "";
  return `${d + 1}-${f + 1}`;
}

/** Ce que la bascule fera d'un étudiant des classes cochées. */
interface LigneBascule {
  etudiant: EtudiantRecord;
  decision: DecisionPassageAnnee;
  /** basculer : inscrit l'an prochain ; diplomer : fin de cycle ; ecarter : rien n'est fait. */
  action: "basculer" | "diplomer" | "ecarter";
  niveauCible?: NiveauRecord;
  optionId?: string;
  motifs: string[];
}

export default function BasculeAnneePage() {
  const [, setLocation] = useLocation();
  const { currentUser } = useAuth();
  const classes = useClasses();
  const etudiants = useStudentStore();

  const [filiereId, setFiliereId] = useState("");
  const [niveauId, setNiveauId] = useState("");
  const [annee, setAnnee] = useState("");

  const niveauxFiliere = useMemo(() => NIVEAUX.filter((n) => n.filiereId === filiereId), [filiereId]);
  const niveau = NIVEAUX.find((n) => n.id === niveauId);

  const [anneeCible, setAnneeCible] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  // Niveau cible à options (L2 → L3 Sciences de Gestion) : option choisie pour chaque étudiant.
  const [optionParEtudiant, setOptionParEtudiant] = useState<Record<string, string>>({});
  useOptionsNiveau();
  useDeliberationsAnnuelles();
  useCreditDettes();

  const cohorteChoisie = !!filiereId && !!niveauId && !!annee;

  // Pas de useMemo ici : structureStore.ts mute les classes en place sans recréer la référence.
  const classesCloturees = cohorteChoisie
    ? classes.filter((c) => c.filiereId === filiereId && c.niveau === niveau?.alias && c.annee === annee && c.cloturee)
    : [];

  // Le jury décide : les admis montent (ou sont diplômés en dernière année), les redoublants restent
  // au même niveau, les exclus et ceux dont le jury n'a pas clôturé sont laissés de côté.
  const anneeVisee = anneeCible || anneeSuivante(annee);
  const dernierNiveau = estDernierNiveau(niveau?.alias ?? "");
  const aliasSuivant = nextNiveau(niveau?.alias ?? "");
  const niveauSuivant = NIVEAUX.find((n) => n.filiereId === filiereId && n.alias === aliasSuivant);

  /** Option proposée : celle que l'étudiant suit déjà (redoublant de L3), sinon aucune. */
  const optionProposee = (etudiantClasseId: string, niveauCibleId: string): string => {
    const actuelle = getOptionById(classes.find((c) => c.id === etudiantClasseId)?.optionId);
    return optionsDuNiveau(niveauCibleId).find((o) => o.id === actuelle?.id || o.code === actuelle?.code)?.id ?? "";
  };

  const lignes: LigneBascule[] = etudiants
    .filter((e) => selectedIds.has(e.classeId))
    .map((etudiant): LigneBascule => {
      if (etudiant.statut === "abandon" || etudiant.statut === "suspendu") {
        return { etudiant, decision: "attendre", action: "ecarter", motifs: [etudiant.statut === "abandon" ? "En abandon" : "Suspendu"] };
      }
      const decision = decisionPassageAnnee(etudiant);
      const libelle = libellePassage(decision, etudiant.niveau, aliasSuivant);
      if (decision === "monter" && dernierNiveau) {
        return etudiant.statut === STATUT_DIPLOME
          ? { etudiant, decision, action: "ecarter", motifs: ["Déjà diplômé"] }
          : { etudiant, decision, action: "diplomer", motifs: [libelle] };
      }
      if (decision !== "monter" && decision !== "meme_niveau") return { etudiant, decision, action: "ecarter", motifs: [libelle] };
      const niveauCible = decision === "monter" ? niveauSuivant : niveau;
      if (!niveauCible) return { etudiant, decision, action: "ecarter", motifs: [`Niveau ${aliasSuivant} absent de la filière`] };
      if (inscriptionConfirmee(etudiant.id, anneeVisee)) return { etudiant, decision, action: "ecarter", niveauCible, motifs: [`Déjà inscrit en ${anneeVisee}`] };
      const eligibilite = checkReinscriptionEligibility(etudiant.id, niveauCible);
      if (eligibilite.decision === "blocked") return { etudiant, decision, action: "ecarter", niveauCible, motifs: eligibilite.reasons };
      const options = optionsDuNiveau(niveauCible.id);
      const optionId = options.length > 0 ? optionParEtudiant[etudiant.id] ?? optionProposee(etudiant.classeId, niveauCible.id) : undefined;
      return {
        etudiant, decision, action: options.length > 0 && !optionId ? "ecarter" : "basculer", niveauCible, optionId,
        motifs: [libelle, ...(eligibilite.decision === "conditional" ? eligibilite.reasons.filter((r) => !r.startsWith("Délibération")) : [])],
      };
    })
    .sort((x, y) => x.etudiant.nom.localeCompare(y.etudiant.nom) || x.etudiant.prenom.localeCompare(y.etudiant.prenom));

  const aBasculer = lignes.filter((l) => l.action === "basculer");
  const aDiplomer = lignes.filter((l) => l.action === "diplomer");
  const optionsSuivantes = dernierNiveau ? [] : optionsDuNiveau(niveauSuivant?.id);
  const sansOption = lignes.filter((l) => l.niveauCible && l.optionId === "").length;
  const anneeExiste = ANNEES_ACADEMIQUES.some((a) => a.libelle === anneeVisee);
  const peutSoumettre = (anneeExiste || aBasculer.length === 0) && aBasculer.length + aDiplomer.length > 0;

  const resolveClasseCibleId = (niveauCible: NiveauRecord, optionId?: string): string | undefined => {
    const dispo = classes.filter((c) => c.filiereId === filiereId && c.niveau === niveauCible.alias && c.annee === anneeVisee && !c.cloturee
      && (c.optionId ?? "") === (optionId ?? ""));
    if (dispo.length === 0) return undefined;
    return [...dispo].sort((a, b) => (b.max - b.inscrits) - (a.max - a.inscrits))[0].id;
  };

  // Classes cibles à créer : celles où un étudiant doit entrer et qui n'existent pas encore.
  const classesManquantes = (() => {
    const map = new Map<string, { niveau: NiveauRecord; option?: ReturnType<typeof getOptionById>; nom: string }>();
    const code = FILIERES.find((f) => f.id === filiereId)?.code ?? "";
    for (const l of aBasculer) {
      if (!l.niveauCible || resolveClasseCibleId(l.niveauCible, l.optionId)) continue;
      const option = getOptionById(l.optionId);
      map.set(`${l.niveauCible.id}|${l.optionId ?? ""}`, { niveau: l.niveauCible, option, nom: nomClasseStandard(code, l.niveauCible.alias, anneeVisee, option?.code) });
    }
    return [...map.values()];
  })();

  const handleCreerClassesCibles = () => {
    for (const c of classesManquantes) {
      const created = upsertClasse({ nom: c.nom, filiereId, niveauId: c.niveau.id, optionId: c.option?.id, max: 40, annee: anneeVisee });
      toast.success(`Classe ${created.nom} créée pour ${anneeVisee}`);
    }
  };

  const toggle = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleSave = () => {
    if (!peutSoumettre) return;
    if (classesManquantes.length > 0) {
      toast.error(`Créez d'abord ${classesManquantes.map((c) => c.nom).join(", ")} pour ${anneeVisee}.`);
      return;
    }
    setSaving(true);
    try {
      const parClasse = new Map<string, number>();
      const refus: string[] = [];
      for (const l of aBasculer) {
        const classeCibleId = l.niveauCible && resolveClasseCibleId(l.niveauCible, l.optionId);
        if (!l.niveauCible || !classeCibleId) continue;
        try {
          registerBasculeAnnee({
            etudiantId: l.etudiant.id,
            annee: anneeVisee,
            filiereId,
            classeId: classeCibleId,
            niveau: l.niveauCible.alias,
            statut: "actif",
            effectuePar: currentUser?.name ?? "Administration",
          });
          const nom = classes.find((c) => c.id === classeCibleId)?.nom ?? "";
          parClasse.set(nom, (parClasse.get(nom) ?? 0) + 1);
        } catch (err) {
          refus.push(err instanceof Error ? err.message : `${l.etudiant.prenom} ${l.etudiant.nom} : bascule impossible`);
        }
      }
      for (const l of aDiplomer) {
        marquerDiplome(l.etudiant.id);
        if (currentUser) logAudit(currentUser.id, "diplomer_etudiant", "etudiant", l.etudiant.id, `${l.etudiant.prenom} ${l.etudiant.nom} (${l.etudiant.matricule}) — ${l.etudiant.classe}`);
      }
      const resume = [
        ...[...parClasse].map(([nom, n]) => `${n} dans ${nom}`),
        ...(aDiplomer.length > 0 ? [`${aDiplomer.length} diplômé(s)`] : []),
      ];
      const ecartes = lignes.filter((l) => l.action === "ecarter").length;
      if (resume.length > 0) toast.success(`Bascule ${anneeVisee} : ${resume.join(", ")}${ecartes > 0 ? ` — ${ecartes} non basculé(s)` : ""}`);
      for (const r of refus) toast.error(r);
      setOptionParEtudiant({});
      // Ceux qui restent dans la classe (jury non clôturé, option à choisir) sont encore affichés.
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Classe" }, { label: "Bascule année" }]}
        title="Bascule année"
        subtitle="Faire passer dans l'année suivante les étudiants des classes clôturées, selon la décision du jury"
        actions={
          <button onClick={() => setLocation("/admin/classes")} className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm hover:bg-muted transition-colors">
            <ArrowLeft size={15} /> Retour
          </button>
        }
      />

      <div className="bg-card border border-border rounded-xl p-6 mb-5 space-y-4" style={{ boxShadow: "var(--shadow-sm)" }}>
        <div>
          <label htmlFor="bascule-annee-champ-1" className="block text-xs font-medium text-muted-foreground mb-1.5">Programme *</label>
          <select id="bascule-annee-champ-1" value={filiereId} onChange={(e) => { setFiliereId(e.target.value); setNiveauId(""); setSelectedIds(new Set()); }} className={inputClass} data-testid="bascule-annee-programme">
            <option value="">Sélectionner</option>
            {FILIERES.filter((f) => f.statut === "actif").map((f) => <option key={f.id} value={f.id}>{f.code} — {f.nom}</option>)}
          </select>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="bascule-annee-champ-2" className="block text-xs font-medium text-muted-foreground mb-1.5">Choix année scolaire *</label>
            <select id="bascule-annee-champ-2" value={annee} onChange={(e) => { setAnnee(e.target.value); setAnneeCible(""); setSelectedIds(new Set()); }} className={inputClass} data-testid="bascule-annee-annee">
              <option value="">Sélectionner</option>
              {ANNEES_ACADEMIQUES.map((a) => <option key={a.id} value={a.libelle}>{a.libelle}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="bascule-annee-champ-3" className="block text-xs font-medium text-muted-foreground mb-1.5">Niveau *</label>
            <select id="bascule-annee-champ-3" value={niveauId} onChange={(e) => { setNiveauId(e.target.value); setSelectedIds(new Set()); }} disabled={!filiereId} className={cn(inputClass, "disabled:opacity-50")} data-testid="bascule-annee-niveau">
              <option value="">Sélectionner</option>
              {niveauxFiliere.map((n) => <option key={n.id} value={n.id}>{n.nom} ({n.alias})</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden" style={{ boxShadow: "var(--shadow-sm)" }}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-border flex-wrap gap-3">
          <h3 className="font-bold text-foreground" style={{ fontFamily: "Outfit, sans-serif" }}>
            {classesCloturees.length} Classe{classesCloturees.length > 1 ? "s" : ""} clôturée{classesCloturees.length > 1 ? "s" : ""}
          </h3>
        </div>

        {!cohorteChoisie ? (
          <div className="py-12 text-center text-sm text-muted-foreground flex flex-col items-center gap-2">
            <Info size={18} />
            Choisissez le programme, l&apos;année et le niveau.
          </div>
        ) : classesCloturees.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">Aucune classe clôturée à ce jour !</div>
        ) : (
          <>
            <div className="p-5 border-b border-border grid sm:grid-cols-2 gap-4 items-end bg-muted/20">
              <div>
                <label htmlFor="bascule-annee-champ-5" className="block text-xs font-medium text-muted-foreground mb-1.5">Année cible *</label>
                <select id="bascule-annee-champ-5" value={anneeVisee} onChange={(e) => setAnneeCible(e.target.value)} className={inputClass} data-testid="bascule-annee-annee-cible">
                  {[anneeSuivante(annee), ...ANNEES_ACADEMIQUES.map((a) => a.libelle).filter((lib) => lib > annee)]
                    .filter((v, i, arr) => v && arr.indexOf(v) === i)
                    .map((lib) => <option key={lib} value={lib}>{lib}</option>)}
                </select>
              </div>
              <p className="text-xs text-muted-foreground">
                {dernierNiveau
                  ? `Dernière année du cycle : les admis deviennent diplômés, les redoublants restent en ${niveau?.alias}.`
                  : `Les admis passent en ${aliasSuivant}, les redoublants restent en ${niveau?.alias}.`} La décision vient de la délibération annuelle clôturée de la classe.
              </p>
            </div>

            <table className="w-full text-sm">
              <thead>
                <tr className="bg-muted/50 border-b border-border">
                  <th className="w-10 px-4 py-3"></th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase">Classe</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase">Étudiants</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase">Clôturée le</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase">Observation</th>
                </tr>
              </thead>
              <tbody>
                {classesCloturees.map((c) => (
                  <tr key={c.id} className="border-b border-border last:border-0" data-testid={`bascule-annee-ligne-${c.id}`}>
                    <td className="px-4 py-3">
                      <input type="checkbox" checked={selectedIds.has(c.id)} onChange={() => toggle(c.id)} className="rounded" data-testid={`bascule-annee-check-${c.id}`} />
                    </td>
                    <td className="px-4 py-3 font-mono text-foreground" style={{ fontFamily: "JetBrains Mono, monospace" }}>{c.nom}</td>
                    <td className="px-4 py-3 text-muted-foreground">{c.inscrits}</td>
                    <td className="px-4 py-3 text-muted-foreground">{c.dateCloture ?? "—"}</td>
                    <td className="px-4 py-3 text-muted-foreground">{c.observationCloture ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {lignes.length > 0 && (
              <div className="m-5 border border-border rounded-xl overflow-hidden" data-testid="bascule-annee-etudiants">
                <div className="px-4 py-3 bg-muted/40 flex items-center justify-between gap-3 flex-wrap">
                  <p className="text-xs text-foreground" data-testid="bascule-annee-resume">
                    <span className="font-semibold">{aBasculer.length}</span> à inscrire en {anneeVisee}
                    {aDiplomer.length > 0 && <> · <span className="font-semibold">{aDiplomer.length}</span> diplômé(s)</>}
                    {" · "}<span className="font-semibold">{lignes.length - aBasculer.length - aDiplomer.length}</span> laissé(s) de côté
                    {sansOption > 0 && <> dont {sansOption} sans option</>}
                  </p>
                  {optionsSuivantes.length > 0 && (
                    <select
                      aria-label="Appliquer une option à tous les admis"
                      value=""
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v) setOptionParEtudiant((prev) => ({ ...prev, ...Object.fromEntries(lignes.filter((l) => l.decision === "monter" && l.niveauCible).map((l) => [l.etudiant.id, v])) }));
                      }}
                      className="px-2 py-1.5 text-xs border border-border rounded-lg bg-background"
                    >
                      <option value="">Appliquer une option à tous les admis…</option>
                      {optionsSuivantes.map((o) => <option key={o.id} value={o.id}>{o.code} — {o.intitule}</option>)}
                    </select>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <tbody>
                      {lignes.map((l) => (
                        <tr key={l.etudiant.id} className={cn("border-t border-border", l.action === "ecarter" && "bg-muted/20")} data-testid={`bascule-annee-etudiant-${l.etudiant.id}`}>
                          <td className="px-4 py-2 text-foreground">{l.etudiant.prenom} {l.etudiant.nom} <span className="text-xs text-muted-foreground">({l.etudiant.classe})</span></td>
                          <td className={cn("px-4 py-2 text-xs", l.action === "ecarter" ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-400")}>
                            {l.motifs.map((m) => <p key={m}>{m}</p>)}
                          </td>
                          <td className="px-4 py-2 w-72">
                            {l.niveauCible && l.optionId !== undefined && (
                              <select
                                aria-label={`Option de ${l.etudiant.prenom} ${l.etudiant.nom}`}
                                value={l.optionId}
                                onChange={(e) => setOptionParEtudiant((prev) => ({ ...prev, [l.etudiant.id]: e.target.value }))}
                                className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-background"
                                data-testid={`bascule-annee-option-${l.etudiant.id}`}
                              >
                                <option value="">Option à choisir</option>
                                {optionsDuNiveau(l.niveauCible.id).map((o) => <option key={o.id} value={o.id}>{o.code} — {o.intitule}</option>)}
                              </select>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {!anneeExiste && aBasculer.length > 0 && (
              <p className="mx-5 mb-5 p-3 text-xs bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-900 rounded-xl text-amber-700 dark:text-amber-300" data-testid="bascule-annee-annee-absente">
                L&apos;année {anneeVisee} n&apos;existe pas encore : créez-la dans <a href="/admin/annees" className="underline font-medium">Gestion des années académiques</a>.
              </p>
            )}

            {anneeExiste && classesManquantes.length > 0 && (
              <div className="mx-5 mb-5 p-3 bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-900 rounded-xl flex items-center justify-between gap-3 flex-wrap">
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  {classesManquantes.length > 1 ? "Classes à créer" : "Classe à créer"} pour {anneeVisee} : {classesManquantes.map((c) => c.nom).join(", ")}.
                </p>
                <button
                  onClick={handleCreerClassesCibles}
                  className="px-3 py-1.5 text-xs font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition-colors whitespace-nowrap"
                  data-testid="bascule-annee-creer-classe-cible"
                >
                  {classesManquantes.length > 1 ? "Créer les classes" : "Créer la classe"}
                </button>
              </div>
            )}

            <div className="p-5 border-t border-border flex justify-end">
              <button
                onClick={handleSave}
                disabled={!peutSoumettre || saving}
                className="flex items-center gap-2 px-5 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                data-testid="bascule-annee-sauvegarder"
              >
                <ArrowRight size={14} /> {saving ? "Enregistrement…" : "Sauvegarder"}
              </button>
            </div>
          </>
        )}
      </div>

      <p className="text-xs text-muted-foreground mt-4">
        Pour clôturer et faire basculer toutes les classes d&apos;une année scolaire en une seule fois, utilisez plutôt <a href="/admin/annees" className="text-primary hover:underline">Gestion des années académiques</a>.
      </p>
    </div>
  );
}
