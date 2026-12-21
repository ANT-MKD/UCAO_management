import { useState } from "react";
import { AlertTriangle, CheckCircle2, Upload } from "lucide-react";
import { toast } from "sonner";
import { FormModal } from "@/components/admin/FormModal";
import { importerEtudiants, type AnalyseImport, type BilanImport, type RefusImport } from "@/lib/studentImportExport";

function ListeRefus({ refus, testId }: { refus: RefusImport[]; testId: string }) {
  const plusieursFeuilles = new Set(refus.map((r) => r.feuille)).size > 1;
  return (
    <ul className="max-h-52 overflow-auto border border-border rounded-xl divide-y divide-border text-sm" data-testid={testId}>
      {refus.map((r) => (
        <li key={`${r.feuille}-${r.ligne}`} className="px-3 py-1.5">
          <span className="font-mono text-xs text-muted-foreground mr-2">{plusieursFeuilles ? `${r.feuille} · ` : ""}ligne {r.ligne}</span>
          <span className="font-medium">{r.etudiant}</span>
          <span className="text-muted-foreground"> — {r.motif}</span>
        </li>
      ))}
    </ul>
  );
}

/** Importation d'une liste : aperçu (classe, nombre d'étudiants, lignes refusées et pourquoi), puis
 * compte rendu. Rien n'est inscrit avant la confirmation. */
export function ImportEtudiantsModal({ analyse, nomFichier, acteurId, onClose }: {
  analyse: AnalyseImport;
  nomFichier: string;
  acteurId: string;
  onClose: () => void;
}) {
  const [enCours, setEnCours] = useState(false);
  const [bilan, setBilan] = useState<BilanImport | null>(null);
  const nb = analyse.lignes.length;
  const lots = analyse.lots.filter((l) => l.nombre > 0);

  const fermer = () => {
    if (!enCours) onClose();
  };

  const confirmer = async () => {
    if (nb === 0 || enCours) return;
    setEnCours(true);
    try {
      const resultat = await importerEtudiants(analyse.lignes, acteurId, nomFichier);
      setBilan(resultat);
      if (resultat.crees.length > 0) toast.success(`${resultat.crees.length} étudiant(s) inscrit(s).`);
      else toast.error("Aucun étudiant inscrit.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Importation impossible");
    } finally {
      setEnCours(false);
    }
  };

  return (
    <FormModal open onClose={fermer} title={bilan ? "Compte rendu de l'importation" : "Importer une liste d'étudiants"} subtitle={nomFichier} size="lg">
      {!bilan ? (
        <div className="space-y-4" data-testid="import-etudiants">
          {analyse.erreurs.map((e) => (
            <div key={e} className="flex items-start gap-2 p-3 rounded-xl border border-red-200 bg-red-50 text-red-800 dark:bg-red-950/40 dark:border-red-900 dark:text-red-200 text-sm" data-testid="import-etudiants-erreur">
              <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" /> <p>{e}</p>
            </div>
          ))}

          {nb > 0 && (
            <div>
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">À inscrire</p>
              <ul className="border border-border rounded-xl divide-y divide-border text-sm" data-testid="import-etudiants-lots">
                {lots.map((l) => (
                  <li key={l.feuille} className="px-3 py-2 flex justify-between gap-3">
                    <span>
                      {l.classe ? <>Classe <strong>{l.classe}</strong> <span className="text-muted-foreground">({l.annee})</span></> : <>Feuille « {l.feuille} » <span className="text-muted-foreground">(classe indiquée sur chaque ligne)</span></>}
                    </span>
                    <span className="font-semibold">{l.nombre} étudiant{l.nombre > 1 ? "s" : ""}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground mt-2">
                Matricule vide : attribué à l&apos;importation ; rempli : conservé. Chaque compte de connexion est ouvert sans mot de passe,
                en attente d&apos;un code PIN remis en main propre.
              </p>
            </div>
          )}

          {analyse.refus.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Lignes refusées ({analyse.refus.length})</p>
              <ListeRefus refus={analyse.refus} testId="import-etudiants-refus" />
              <p className="text-xs text-muted-foreground mt-2">Corrigez-les dans le fichier et importez-le de nouveau : les étudiants déjà inscrits seront écartés.</p>
            </div>
          )}

          {nb === 0 && analyse.erreurs.length === 0 && analyse.refus.length === 0 && (
            <p className="text-sm text-muted-foreground">Le tableau ne contient aucun étudiant.</p>
          )}

          <div className="flex justify-end gap-2">
            <button onClick={fermer} disabled={enCours} className="px-4 py-2 rounded-xl text-sm font-medium border border-border hover:bg-muted disabled:opacity-40">Annuler</button>
            <button onClick={() => void confirmer()} disabled={nb === 0 || enCours}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-40"
              data-testid="import-etudiants-confirmer">
              <Upload size={14} /> {enCours ? "Inscription…" : `Inscrire ${nb} étudiant${nb > 1 ? "s" : ""}`}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4" data-testid="import-etudiants-bilan">
          <p className="flex items-center gap-2 text-sm text-foreground">
            <CheckCircle2 size={16} className="text-emerald-600" />
            <span data-testid="import-etudiants-nb-crees">{bilan.crees.length} inscrit(s)</span>
            {bilan.echecs.length + analyse.refus.length > 0 && (
              <span className="text-muted-foreground">· {bilan.echecs.length + analyse.refus.length} ligne(s) non inscrite(s)</span>
            )}
          </p>
          {bilan.echecs.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Échecs à l&apos;inscription</p>
              <ListeRefus refus={bilan.echecs} testId="import-etudiants-echecs" />
            </div>
          )}
          {analyse.refus.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Lignes refusées</p>
              <ListeRefus refus={analyse.refus} testId="import-etudiants-refus-bilan" />
            </div>
          )}
          {bilan.comptesNonOuverts > 0 && (
            <p className="text-xs text-amber-700 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2">
              {bilan.comptesNonOuverts} compte(s) de connexion n&apos;ont pas pu être ouverts. Les dossiers sont bien enregistrés ;
              signalez-le à l&apos;administrateur principal.
            </p>
          )}
          <p className="text-xs text-muted-foreground">Complétez ensuite chaque fiche depuis la liste (crayon « Modifier ») : contacts, tuteur, CNI…</p>
          <div className="flex justify-end">
            <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-semibold border border-border hover:bg-muted" data-testid="import-etudiants-fermer">Fermer</button>
          </div>
        </div>
      )}
    </FormModal>
  );
}
