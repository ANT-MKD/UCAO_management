import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Link2, Unlink, Users } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { useEcs, useUes } from "@/hooks/useCurriculumStore";
import { useFilieres } from "@/hooks/useFiliereStore";
import { useOptionsNiveau } from "@/hooks/useOptionNiveauStore";
import { useClasses } from "@/hooks/useStructureStore";
import { useAnneeActuelle, useSeances } from "@/hooks/useStudentStore";
import { usePointages } from "@/hooks/usePointageStore";
import type { EcRecord } from "@/data/curriculumStore";
import { associerEcsCommuns, heuresDesClasses, retirerEcDuCoursCommun } from "@/data/coursCommunsActions";
import { coursCommunsDeclares, suggestionsCoursCommuns, TYPES_HEURES } from "@/lib/coursCommuns";
import { cn } from "@/lib/utils";

const selectClass = "px-3 py-2 text-sm border border-border rounded-xl bg-background";

function heures(n: number): string {
  return `${String(Math.round(n * 100) / 100).replace(".", ",")} h`;
}

/** Cours communs (/admin/ecs/cours-communs) : l'administration déclare une fois quels EC
 * d'options différentes (MO, RH…) sont enseignés ensemble ; l'emploi du temps propose ensuite de
 * réunir leurs classes sur une même séance. La maquette ne change pas : chaque option garde ses
 * heures et ses crédits, et leur suivi reste classe par classe. */
export default function CoursCommunsPage() {
  const [, setLocation] = useLocation();
  const ecs = useEcs();
  const ues = useUes();
  const filieres = useFilieres();
  const options = useOptionsNiveau();
  useClasses();
  useSeances();
  usePointages();
  const annee = useAnneeActuelle();
  const [filiereId, setFiliereId] = useState("");
  const [ecA, setEcA] = useState("");
  const [ecB, setEcB] = useState("");

  const uesFiltrees = useMemo(() => ues.filter((u) => !filiereId || u.filiereId === filiereId), [ues, filiereId]);
  const ecsFiltres = useMemo(() => {
    const ids = new Set(uesFiltrees.map((u) => u.id));
    return ecs.filter((e) => ids.has(e.ueId));
  }, [ecs, uesFiltrees]);
  const suggestions = useMemo(() => suggestionsCoursCommuns(uesFiltrees, ecsFiltres), [uesFiltrees, ecsFiltres]);
  const declares = useMemo(() => coursCommunsDeclares(ecsFiltres), [ecsFiltres]);
  const ecsAOption = ecsFiltres.filter((e) => ues.find((u) => u.id === e.ueId)?.optionId);

  const ueDe = (ec: EcRecord) => ues.find((u) => u.id === ec.ueId);
  const optionDe = (ec: EcRecord) => options.find((o) => o.id === ueDe(ec)?.optionId);
  const libelleEc = (ec: EcRecord) => `${ec.code} — ${ec.libelle} (${optionDe(ec)?.code ?? "?"}, ${ueDe(ec)?.niveau ?? ""} ${ueDe(ec)?.semestre ?? ""})`;
  const volumes = (ec: EcRecord) => `CM ${ec.volCm} · TD ${ec.volTd} · TP ${ec.volTp}`;

  const associer = (ids: string[]) => {
    const r = associerEcsCommuns(ids);
    if (!r.ok) { toast.error(r.motif); return; }
    toast.success("Cours commun déclaré — l'emploi du temps proposera de réunir les classes");
    setEcA("");
    setEcB("");
  };
  const retirer = (ec: EcRecord) => {
    const r = retirerEcDuCoursCommun(ec.id);
    if (!r.ok) { toast.error(r.motif); return; }
    toast.success(`${ec.libelle} (${optionDe(ec)?.code ?? ""}) n'est plus un cours commun`);
  };

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Académiques" }, { label: "Éléments Constitutifs", href: "/admin/ecs" }, { label: "Cours communs" }]}
        title="Cours communs"
        subtitle="EC d'options différentes enseignés ensemble : une séance, un professeur, une salle pour leurs classes. Heures et crédits de chaque option inchangés."
        actions={
          <button onClick={() => setLocation("/admin/ecs")} className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm hover:bg-muted">
            <ArrowLeft size={15} /> Retour aux EC
          </button>
        }
      />

      <div className="flex flex-wrap gap-3 mb-5">
        <select aria-label="Filière" className={selectClass} value={filiereId} onChange={(e) => setFiliereId(e.target.value)}>
          <option value="">Toutes les filières</option>
          {filieres.map((f) => <option key={f.id} value={f.id}>{f.code}</option>)}
        </select>
      </div>

      <section className="bg-card border border-border rounded-2xl p-5 mb-5" style={{ boxShadow: "var(--shadow-sm)" }}>
        <h3 className="font-bold text-foreground mb-1 flex items-center gap-2"><Link2 size={17} className="text-primary" /> Suggestions</h3>
        <p className="text-xs text-muted-foreground mb-3">EC de même intitulé, dans des options différentes du même niveau et du même semestre. Déclarez ceux qui sont réellement enseignés ensemble.</p>
        {suggestions.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun EC de même intitulé entre options.</p>
        ) : (
          <div className="divide-y divide-border">
            {suggestions.map((s, i) => (
              <div key={`${s.semestre}-${s.libelle}`} className="py-3 flex flex-wrap items-center gap-3" data-testid={`cc-suggestion-${i}`}>
                <div className="flex-1 min-w-[240px]">
                  <p className="text-sm font-semibold text-foreground">{s.libelle} <span className="text-xs font-normal text-muted-foreground">— {s.semestre}</span></p>
                  <ul className="mt-1 space-y-0.5">
                    {s.ecs.map((ec) => (
                      <li key={ec.id} className="text-xs text-muted-foreground">
                        <span className="font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 mr-1.5">{optionDe(ec)?.code ?? "?"}</span>
                        {ec.code} · {volumes(ec)}
                      </li>
                    ))}
                  </ul>
                </div>
                {s.declare ? (
                  <span className="text-xs font-medium px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">Déclaré commun</span>
                ) : (
                  <button onClick={() => associer(s.ecs.map((e) => e.id))} className="px-3 py-1.5 bg-primary text-white rounded-xl text-xs font-medium hover:bg-primary/90" data-testid={`cc-declarer-${i}`}>
                    Déclarer commun
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="bg-card border border-border rounded-2xl p-5 mb-5" style={{ boxShadow: "var(--shadow-sm)" }}>
        <h3 className="font-bold text-foreground mb-1">Autres EC communs</h3>
        <p className="text-xs text-muted-foreground mb-3">Deux EC d&apos;intitulés différents peuvent aussi être communs, s&apos;ils sont du même semestre et d&apos;options différentes.</p>
        <div className="flex flex-wrap gap-3 items-center">
          <select aria-label="Premier EC" className={cn(selectClass, "min-w-[260px]")} value={ecA} onChange={(e) => setEcA(e.target.value)} data-testid="cc-ec-a">
            <option value="">Premier EC…</option>
            {ecsAOption.map((e) => <option key={e.id} value={e.id}>{libelleEc(e)}</option>)}
          </select>
          <select aria-label="Second EC" className={cn(selectClass, "min-w-[260px]")} value={ecB} onChange={(e) => setEcB(e.target.value)} data-testid="cc-ec-b">
            <option value="">Second EC…</option>
            {ecsAOption.filter((e) => e.id !== ecA).map((e) => <option key={e.id} value={e.id}>{libelleEc(e)}</option>)}
          </select>
          <button disabled={!ecA || !ecB} onClick={() => associer([ecA, ecB])} className="px-3 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 disabled:opacity-50" data-testid="cc-declarer-paire">
            Déclarer communs
          </button>
        </div>
      </section>

      <section className="bg-card border border-border rounded-2xl p-5" style={{ boxShadow: "var(--shadow-sm)" }}>
        <h3 className="font-bold text-foreground mb-1 flex items-center gap-2"><Users size={17} className="text-primary" /> Cours communs déclarés — suivi des heures {annee && <span className="text-xs font-normal text-muted-foreground">({annee})</span>}</h3>
        <p className="text-xs text-muted-foreground mb-3">Par classe et par type : heures prévues par la maquette de l&apos;option, planifiées à l&apos;emploi du temps, effectuées (pointées). Une séance commune compte pour chaque classe.</p>
        {declares.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun cours commun déclaré.</p>
        ) : (
          <div className="space-y-5">
            {declares.map((g) => {
              const lignes = heuresDesClasses(g.ecs, annee);
              return (
                <div key={g.cle} className="border border-border rounded-xl p-4" data-testid="cc-groupe">
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    {g.ecs.map((ec) => (
                      <span key={ec.id} className="inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-lg bg-muted">
                        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">{optionDe(ec)?.code ?? "?"}</span>
                        {ec.code} — {ec.libelle}
                        <button aria-label={`Retirer ${ec.code} du cours commun`} title="Retirer du cours commun" onClick={() => retirer(ec)} className="ml-1 text-muted-foreground hover:text-red-600" data-testid={`cc-retirer-${ec.id}`}>
                          <Unlink size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                  {lignes.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Aucune classe de l&apos;année ne suit encore ces EC.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs" data-testid="cc-heures">
                        <thead>
                          <tr className="text-muted-foreground text-left">
                            <th className="py-1.5 pr-3 font-medium">Classe</th>
                            {TYPES_HEURES.map((t) => <th key={t} className="py-1.5 pr-3 font-medium">{t} prévu / planifié / effectué</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {lignes.map(({ ec, classe, heures: h }) => (
                            <tr key={`${ec.id}-${classe.id}`} className="border-t border-border">
                              <td className="py-1.5 pr-3 font-medium text-foreground">{classe.nom}</td>
                              {TYPES_HEURES.map((t) => {
                                const depasse = h[t].planifie > h[t].prevu;
                                return (
                                  <td key={t} className={cn("py-1.5 pr-3", depasse && "text-red-600 font-semibold")} title={depasse ? `Planifié au-delà des ${heures(h[t].prevu)} prévues` : undefined}>
                                    {heures(h[t].prevu)} / {heures(h[t].planifie)} / {heures(h[t].effectue)}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
