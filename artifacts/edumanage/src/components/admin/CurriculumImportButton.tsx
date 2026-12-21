import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import { FormModal } from "@/components/admin/FormModal";
import { useFilieres } from "@/hooks/useFiliereStore";
import { useEtablissement } from "@/hooks/useEtablissementStore";
import { useAuth } from "@/contexts/AuthContext";
import {
  analyserFichierMaquette, importerMaquette, structureFiliere, telechargerModeleMaquette,
  type AnalyseMaquette, type BilanMaquette, type EtatMaquette, type RefusMaquette,
} from "@/lib/maquetteImport";
import { intituleEc } from "@/lib/maquetteExcel";
import { cn } from "@/lib/utils";

const ETATS: Record<EtatMaquette, { texte: string; classe: string }> = {
  nouvelle: { texte: "nouvelle", classe: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" },
  modifiee: { texte: "mise à jour", classe: "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300" },
  inchangee: { texte: "inchangée", classe: "bg-muted text-muted-foreground" },
};

function Etat({ etat }: { etat: EtatMaquette }) {
  return <span className={cn("text-[10px] font-semibold px-1.5 py-0.5 rounded-md whitespace-nowrap", ETATS[etat].classe)}>{ETATS[etat].texte}</span>;
}

function ListeRefus({ refus, testId }: { refus: RefusMaquette[]; testId: string }) {
  return (
    <ul className="max-h-48 overflow-auto border border-border rounded-xl divide-y divide-border text-sm" data-testid={testId}>
      {refus.map((r) => (
        <li key={`${r.feuille}-${r.ligne}-${r.element}`} className="px-3 py-1.5">
          <span className="font-mono text-xs text-muted-foreground mr-2">{r.feuille} · ligne {r.ligne}</span>
          <span className="font-medium">{r.element}</span>
          <span className="text-muted-foreground"> — {r.motif}</span>
        </li>
      ))}
    </ul>
  );
}

function Apercu({ analyse }: { analyse: AnalyseMaquette }) {
  const semestres = [...new Set(analyse.ues.map((u) => u.semestre))].sort((a, b) => a - b);
  return (
    <div className="max-h-80 overflow-auto border border-border rounded-xl" data-testid="maquette-ues">
      {semestres.map((numero) => {
        const ues = analyse.ues.filter((u) => u.semestre === numero);
        // Niveau à options : crédits de chaque option (tronc commun compris).
        const credits = analyse.creditsParSemestre.filter((c) => c.semestre === numero)
          .map((c) => (c.option ? `${c.option} ${c.credits}` : String(c.credits))).join(" · ") || "0";
        return (
          <div key={numero}>
            <p className="sticky top-0 bg-muted/90 backdrop-blur px-3 py-1.5 text-xs font-semibold text-foreground flex justify-between">
              <span>Semestre {numero} · {ues[0]?.niveauAlias}</span>
              <span className="text-muted-foreground">{ues.length} UE · {credits} crédits</span>
            </p>
            <ul className="divide-y divide-border">
              {ues.map((u) => (
                <li key={u.code} className="px-3 py-2 text-sm" data-testid={`maquette-ue-${u.code}`}>
                  <div className="flex items-center justify-between gap-3">
                    <span>
                      <span className="font-mono text-xs font-bold text-primary mr-2">{u.code}</span>
                      {u.optionCode && <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 mr-2 rounded-md bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300" title="UE de cette option">{u.optionCode}</span>}
                      <span className="font-medium">{u.libelle}</span>
                      <span className="text-muted-foreground"> · {u.type} · {u.credits} crédit{u.credits > 1 ? "s" : ""}</span>
                    </span>
                    <Etat etat={u.etat} />
                  </div>
                  {u.ecs.length > 0 && (
                    <ul className="mt-1 pl-4 space-y-0.5">
                      {u.ecs.map((e) => (
                        <li key={e.code} className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                          <span><span className={cn("font-mono", e.codeAttribue && "text-amber-700 dark:text-amber-300")}>{intituleEc(e.code, e.libelle)}</span></span>
                          <span className="flex items-center gap-2 whitespace-nowrap">
                            <span className="font-mono">CM {e.cm} · TD {e.td} · TP {e.tp} · TPE {e.tpe} · VHT {e.vht}</span>
                            {e.etat !== u.etat && <Etat etat={e.etat} />}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** Maquette des UE et des EC : modèle à télécharger (présentation de la maquette officielle),
 * importation avec aperçu (UE et EC retenus, lignes refusées et pourquoi), puis compte rendu.
 * Rien n'est enregistré avant la confirmation. */
export function CurriculumImportButton({ className, filiereIdParDefaut = "" }: { className?: string; filiereIdParDefaut?: string }) {
  const { currentUser } = useAuth();
  const etablissement = useEtablissement();
  const filieres = useFilieres();
  const inputRef = useRef<HTMLInputElement>(null);
  const [ouvert, setOuvert] = useState(false);
  const [filiereId, setFiliereId] = useState("");
  const [semestreDefaut, setSemestreDefaut] = useState("");
  const [lecture, setLecture] = useState(false);
  const [analyse, setAnalyse] = useState<{ resultat: AnalyseMaquette; nomFichier: string } | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [bilan, setBilan] = useState<BilanMaquette | null>(null);

  const semestres = filiereId ? [...structureFiliere(filiereId)].sort(([a], [b]) => a - b) : [];
  const ouvrir = () => {
    setFiliereId(filiereIdParDefaut || (filieres.length === 1 ? filieres[0].id : ""));
    setSemestreDefaut("");
    setAnalyse(null);
    setBilan(null);
    setOuvert(true);
  };
  const fermer = () => { if (!enCours) setOuvert(false); };

  const modele = async () => {
    try {
      await telechargerModeleMaquette(filiereId, etablissement.nom);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Modèle indisponible");
    }
  };

  const lire = async (fichier: File) => {
    setLecture(true);
    try {
      const resultat = await analyserFichierMaquette(fichier, filiereId, semestreDefaut ? Number(semestreDefaut) : undefined);
      setAnalyse({ resultat, nomFichier: fichier.name });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Lecture du fichier impossible");
    } finally {
      setLecture(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const a = analyse?.resultat;
  const aEnregistrer = a ? a.ues.filter((u) => u.etat !== "inchangee").length + a.ues.reduce((s, u) => s + u.ecs.filter((e) => e.etat !== "inchangee").length, 0) : 0;
  const nbEcs = a ? a.ues.reduce((s, u) => s + u.ecs.length, 0) : 0;

  const confirmer = async () => {
    if (!a || aEnregistrer === 0 || enCours) return;
    setEnCours(true);
    try {
      const resultat = await importerMaquette(a, currentUser?.id ?? "admin", analyse?.nomFichier);
      setBilan(resultat);
      toast.success(`Maquette ${a.filiereCode} enregistrée.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Importation impossible");
    } finally {
      setEnCours(false);
    }
  };

  const filiere = filieres.find((f) => f.id === filiereId);
  const selectClass = "w-full px-2.5 py-2 text-sm border border-border rounded-xl bg-background";

  return (
    <>
      <button
        type="button"
        onClick={ouvrir}
        className={cn("flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm font-medium hover:bg-muted transition-colors", className)}
        data-testid="maquette-import"
      >
        <FileSpreadsheet size={15} /> Importer la maquette
      </button>

      {ouvert && (
        <FormModal
          open
          onClose={fermer}
          title={bilan ? "Compte rendu de l'importation" : analyse ? "Aperçu de la maquette" : "Maquette des UE et des EC"}
          subtitle={analyse ? `${analyse.nomFichier} → ${a?.filiereCode}` : "Modèle et importation au format de la maquette officielle"}
          size={analyse && !bilan ? "xl" : "lg"}
        >
          {!analyse && (
            <div className="space-y-4" data-testid="maquette-choix">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="maquette-filiere" className="block text-[11px] text-muted-foreground mb-1">Filière *</label>
                  <select id="maquette-filiere" data-testid="maquette-filiere" value={filiereId} onChange={(e) => { setFiliereId(e.target.value); setSemestreDefaut(""); }} className={selectClass}>
                    <option value="">Sélectionner</option>
                    {filieres.map((f) => <option key={f.id} value={f.id}>{f.code} — {f.nom}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="maquette-semestre" className="block text-[11px] text-muted-foreground mb-1">Semestre (si le fichier ne l&apos;indique pas)</label>
                  <select id="maquette-semestre" value={semestreDefaut} onChange={(e) => setSemestreDefaut(e.target.value)} className={selectClass} disabled={!filiereId}>
                    <option value="">Depuis le fichier</option>
                    {semestres.map(([numero, s]) => <option key={numero} value={numero}>{s.alias} ({s.niveauAlias})</option>)}
                  </select>
                </div>
              </div>
              {filiereId && semestres.length === 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  La filière {filiere?.code} n&apos;a pas encore de niveaux ni de semestres : créez-les dans Académiques avant d&apos;importer sa maquette.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void modele()} disabled={!filiereId} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-border text-sm hover:bg-muted disabled:opacity-50" data-testid="maquette-modele">
                  <Download size={14} /> Télécharger le modèle (Excel)
                </button>
                <button type="button" disabled={lecture || !filiereId} onClick={() => inputRef.current?.click()} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-primary text-white text-sm hover:bg-primary/90 disabled:opacity-50">
                  <Upload size={14} /> {lecture ? "Lecture…" : "Choisir un fichier"}
                </button>
                <input ref={inputRef} type="file" accept=".xlsx,.xls,.docx,.pdf" className="hidden" data-testid="maquette-fichier"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void lire(f); }} />
              </div>
              <div className="text-[11px] text-muted-foreground space-y-1">
                <p>Excel : la maquette officielle telle quelle (une feuille par niveau, un bloc « Semestre N » par semestre), le modèle ci-dessus ou l&apos;ancien modèle à plat.</p>
                <p>Word (.docx) et PDF : un tableau avec les colonnes Code UE, Unité d&apos;enseignement, Code EC, Élément constitutif, CM, TD, TP, TPE, Crédits, Semestre. Le PDF doit être un vrai texte, pas une image scannée.</p>
                <p>Un aperçu s&apos;affiche avant tout enregistrement. Une UE déjà présente (même code, même filière) est mise à jour ; rien n&apos;est supprimé.</p>
              </div>
              <div className="flex justify-end">
                <button type="button" onClick={fermer} className="px-4 py-2 rounded-xl border border-border text-sm hover:bg-muted">Fermer</button>
              </div>
            </div>
          )}

          {a && !bilan && (
            <div className="space-y-4" data-testid="maquette-apercu">
              {a.nonReconnu ? (
                <div className="flex items-start gap-2 p-3 rounded-xl border border-red-200 bg-red-50 text-red-800 dark:bg-red-950/40 dark:border-red-900 dark:text-red-200 text-sm" data-testid="maquette-erreur">
                  <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
                  <p>Aucun tableau de maquette reconnu : il faut une ligne de titres avec « Code UE », « Unités d&apos;enseignements » et « Éléments constitutifs ». Partez du modèle à télécharger.</p>
                </div>
              ) : (
                <>
                  {(a.entete.diplome || a.entete.specialite) && (
                    <p className="text-xs text-muted-foreground">
                      Fichier : {[a.entete.diplome, a.entete.specialite && `Spécialité ${a.entete.specialite}`].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  {a.ues.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">
                        Retenus : {a.ues.length} UE, {nbEcs} EC
                      </p>
                      <Apercu analyse={a} />
                    </div>
                  )}
                  {a.avertissements.length > 0 && (
                    <div className="text-xs text-amber-800 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-200 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2" data-testid="maquette-avertissements">
                      <p className="font-semibold mb-1">À vérifier (n&apos;empêche pas l&apos;enregistrement)</p>
                      <ul className="list-disc pl-4 space-y-0.5">{a.avertissements.map((t) => <li key={t}>{t}</li>)}</ul>
                    </div>
                  )}
                  {a.refus.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Lignes refusées ({a.refus.length})</p>
                      <ListeRefus refus={a.refus} testId="maquette-refus" />
                      <p className="text-xs text-muted-foreground mt-2">Corrigez-les dans le fichier et importez-le de nouveau : ce qui est déjà enregistré sera reconnu (inchangé).</p>
                    </div>
                  )}
                  {a.ues.length === 0 && a.refus.length === 0 && <p className="text-sm text-muted-foreground">Le tableau ne contient aucune UE.</p>}
                </>
              )}
              <div className="flex justify-end gap-2">
                <button onClick={() => setAnalyse(null)} disabled={enCours} className="px-4 py-2 rounded-xl text-sm font-medium border border-border hover:bg-muted disabled:opacity-40">Retour</button>
                <button onClick={() => void confirmer()} disabled={aEnregistrer === 0 || enCours}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-40"
                  data-testid="maquette-confirmer">
                  <Upload size={14} /> {enCours ? "Enregistrement…" : aEnregistrer === 0 && a.ues.length > 0 ? "Déjà à jour" : `Enregistrer ${a.ues.length} UE et ${nbEcs} EC`}
                </button>
              </div>
            </div>
          )}

          {a && bilan && (
            <div className="space-y-4" data-testid="maquette-bilan">
              <p className="flex items-center gap-2 text-sm text-foreground">
                <CheckCircle2 size={16} className="text-emerald-600" />
                <span data-testid="maquette-bilan-texte">
                  {bilan.uesCreees} UE créée{bilan.uesCreees > 1 ? "s" : ""}, {bilan.uesModifiees} mise{bilan.uesModifiees > 1 ? "s" : ""} à jour ·{" "}
                  {bilan.ecsCrees} EC créé{bilan.ecsCrees > 1 ? "s" : ""}, {bilan.ecsModifies} mis à jour
                  {bilan.inchanges > 0 && ` · ${bilan.inchanges} inchangé${bilan.inchanges > 1 ? "s" : ""}`}
                </span>
              </p>
              {a.refus.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Lignes non enregistrées ({a.refus.length})</p>
                  <ListeRefus refus={a.refus} testId="maquette-refus-bilan" />
                </div>
              )}
              <p className="text-xs text-muted-foreground">Désignez ensuite le responsable de chaque EC et, si besoin, le seuil de repêchage de chaque UE dans leurs fiches.</p>
              <div className="flex justify-end">
                <button onClick={() => setOuvert(false)} className="px-4 py-2 rounded-xl text-sm font-semibold border border-border hover:bg-muted" data-testid="maquette-fermer">Fermer</button>
              </div>
            </div>
          )}
        </FormModal>
      )}
    </>
  );
}
