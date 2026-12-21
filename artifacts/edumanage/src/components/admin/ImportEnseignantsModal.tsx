import { useState } from "react";
import { AlertTriangle, CheckCircle2, Upload } from "lucide-react";
import { toast } from "sonner";
import { FormModal } from "@/components/admin/FormModal";
import {
  importerEnseignants, type AnalyseImportEnseignants, type BilanImportEnseignants, type RefusImportEnseignant,
} from "@/lib/teacherImportExport";

function ListeRefus({ refus, testId }: { refus: RefusImportEnseignant[]; testId: string }) {
  const plusieursFeuilles = new Set(refus.map((r) => r.feuille)).size > 1;
  return (
    <ul className="max-h-52 overflow-auto border border-border rounded-xl divide-y divide-border text-sm" data-testid={testId}>
      {refus.map((r) => (
        <li key={`${r.feuille}-${r.ligne}`} className="px-3 py-1.5">
          <span className="font-mono text-xs text-muted-foreground mr-2">{plusieursFeuilles ? `${r.feuille} · ` : ""}ligne {r.ligne}</span>
          <span className="font-medium">{r.enseignant}</span>
          <span className="text-muted-foreground"> — {r.motif}</span>
        </li>
      ))}
    </ul>
  );
}

/** Importation d'une liste d'enseignants : aperçu (enseignants retenus, lignes refusées et
 * pourquoi), puis compte rendu. Rien n'est enregistré avant la confirmation. */
export function ImportEnseignantsModal({ analyse, nomFichier, acteurId, onClose }: {
  analyse: AnalyseImportEnseignants;
  nomFichier: string;
  acteurId: string;
  onClose: () => void;
}) {
  const [enCours, setEnCours] = useState(false);
  const [bilan, setBilan] = useState<BilanImportEnseignants | null>(null);
  const nb = analyse.lignes.length;

  const fermer = () => {
    if (!enCours) onClose();
  };

  const confirmer = async () => {
    if (nb === 0 || enCours) return;
    setEnCours(true);
    try {
      const resultat = await importerEnseignants(analyse.lignes, acteurId, nomFichier);
      setBilan(resultat);
      if (resultat.crees.length > 0) toast.success(`${resultat.crees.length} enseignant(s) enregistré(s).`);
      else toast.error("Aucun enseignant enregistré.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Importation impossible");
    } finally {
      setEnCours(false);
    }
  };

  return (
    <FormModal open onClose={fermer} title={bilan ? "Compte rendu de l'importation" : "Importer une liste d'enseignants"} subtitle={nomFichier} size="lg">
      {!bilan ? (
        <div className="space-y-4" data-testid="import-enseignants">
          {analyse.erreurs.map((e) => (
            <div key={e} className="flex items-start gap-2 p-3 rounded-xl border border-red-200 bg-red-50 text-red-800 dark:bg-red-950/40 dark:border-red-900 dark:text-red-200 text-sm" data-testid="import-enseignants-erreur">
              <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" /> <p>{e}</p>
            </div>
          ))}

          {nb > 0 && (
            <div>
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">À enregistrer ({nb})</p>
              <ul className="max-h-52 overflow-auto border border-border rounded-xl divide-y divide-border text-sm" data-testid="import-enseignants-lignes">
                {analyse.lignes.map((l) => (
                  <li key={`${l.feuille}-${l.ligne}`} className="px-3 py-1.5 flex justify-between gap-3">
                    <span>
                      <span className="font-medium">{l.enseignant}</span>
                      <span className="text-muted-foreground"> · {l.payload.specialites?.join(", ") ?? l.payload.specialite}</span>
                    </span>
                    <span className="text-xs text-muted-foreground whitespace-nowrap">
                      {l.payload.grade} · <span className="font-mono">{l.matricule ?? "matricule attribué"}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground mt-2">
                Matricule vide : attribué à l&apos;importation ; rempli : conservé. Chaque compte de connexion est ouvert sans mot de passe,
                en attente d&apos;un code PIN remis en main propre. Le taux horaire se règle ensuite dans la fiche.
              </p>
            </div>
          )}

          {analyse.refus.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Lignes refusées ({analyse.refus.length})</p>
              <ListeRefus refus={analyse.refus} testId="import-enseignants-refus" />
              <p className="text-xs text-muted-foreground mt-2">Corrigez-les dans le fichier et importez-le de nouveau : les enseignants déjà enregistrés seront écartés.</p>
            </div>
          )}

          {nb === 0 && analyse.erreurs.length === 0 && analyse.refus.length === 0 && (
            <p className="text-sm text-muted-foreground">Le tableau ne contient aucun enseignant.</p>
          )}

          <div className="flex justify-end gap-2">
            <button onClick={fermer} disabled={enCours} className="px-4 py-2 rounded-xl text-sm font-medium border border-border hover:bg-muted disabled:opacity-40">Annuler</button>
            <button onClick={() => void confirmer()} disabled={nb === 0 || enCours}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-40"
              data-testid="import-enseignants-confirmer">
              <Upload size={14} /> {enCours ? "Enregistrement…" : `Enregistrer ${nb} enseignant${nb > 1 ? "s" : ""}`}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4" data-testid="import-enseignants-bilan">
          <p className="flex items-center gap-2 text-sm text-foreground">
            <CheckCircle2 size={16} className="text-emerald-600" />
            <span data-testid="import-enseignants-nb-crees">{bilan.crees.length} enregistré(s)</span>
            {bilan.echecs.length + analyse.refus.length > 0 && (
              <span className="text-muted-foreground">· {bilan.echecs.length + analyse.refus.length} ligne(s) non enregistrée(s)</span>
            )}
          </p>
          {bilan.echecs.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Échecs à l&apos;enregistrement</p>
              <ListeRefus refus={bilan.echecs} testId="import-enseignants-echecs" />
            </div>
          )}
          {analyse.refus.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Lignes refusées</p>
              <ListeRefus refus={analyse.refus} testId="import-enseignants-refus-bilan" />
            </div>
          )}
          {bilan.comptesNonOuverts.length > 0 && (
            <div className="text-xs text-amber-800 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-200 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2" data-testid="import-enseignants-comptes">
              <p className="font-semibold mb-1">
                {bilan.comptesNonOuverts.length} compte(s) de connexion n&apos;ont pas pu être ouverts (les fiches sont bien enregistrées) :
              </p>
              <ul className="list-disc pl-4 space-y-0.5">
                {bilan.comptesNonOuverts.map((c) => <li key={c.enseignant}>{c.enseignant} — {c.motif}</li>)}
              </ul>
              <p className="mt-1">Vous pourrez les créer depuis Sécurité &gt; Utilisateurs.</p>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Réglez ensuite le taux horaire de chaque enseignant dans sa fiche (onglet Taux), puis remettez-lui son code PIN en main propre.
          </p>
          <div className="flex justify-end">
            <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-semibold border border-border hover:bg-muted" data-testid="import-enseignants-fermer">Fermer</button>
          </div>
        </div>
      )}
    </FormModal>
  );
}
