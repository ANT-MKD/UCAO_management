import { useState } from "react";
import { AlertTriangle, CheckCircle2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FormModal } from "@/components/admin/FormModal";
import { MOTIF_MAX, MOTIF_MIN, supprimerFiches, type BilanSuppression, type TypeFiche } from "@/data/suppressionFiches";

export const PHRASE_SUPPRESSION = "SUPPRIMER";

export interface FicheASupprimer {
  id: string;
  nom: string;
  /** Matricule, affiché à côté du nom. */
  detail: string;
}

const LIBELLES: Record<TypeFiche, { un: string; plusieurs: string; conseil: string }> = {
  etudiant: {
    un: "étudiant",
    plusieurs: "étudiants",
    conseil: "Pour un étudiant qui a déjà un historique, faites plutôt « Nouvel abandon » depuis son dossier, ou suspendez son accès.",
  },
  enseignant: {
    un: "professeur",
    plusieurs: "professeurs",
    conseil: "Pour un professeur qui a déjà un historique, désactivez plutôt son compte (Sécurité → Utilisateurs).",
  },
};

/** Suppression de fiches créées par erreur (doublon, importation ratée), choisies dans une liste :
 * motif et confirmation, puis compte rendu de ce qui a été supprimé et de ce qui a été conservé. */
export function SuppressionFichesModal({ type, fiches, acteurId, onClose, onTermine }: {
  type: TypeFiche;
  fiches: FicheASupprimer[];
  acteurId: string;
  onClose: () => void;
  /** Après la suppression (ids supprimés), pour vider la sélection. */
  onTermine: (supprimes: string[]) => void;
}) {
  const [motif, setMotif] = useState("");
  const [phrase, setPhrase] = useState("");
  const [enCours, setEnCours] = useState(false);
  const [bilan, setBilan] = useState<BilanSuppression | null>(null);
  const l = LIBELLES[type];
  const nb = fiches.length;
  const motifValide = motif.trim().length >= MOTIF_MIN && motif.trim().length <= MOTIF_MAX;
  const peutConfirmer = motifValide && phrase.trim().toUpperCase() === PHRASE_SUPPRESSION && !enCours;
  const nomDe = (id: string) => fiches.find((f) => f.id === id);

  const fermer = () => {
    if (!enCours) onClose();
  };

  const confirmer = async () => {
    if (!peutConfirmer) return;
    setEnCours(true);
    try {
      const resultat = await supprimerFiches(type, fiches.map((f) => f.id), motif, acteurId);
      setBilan(resultat);
      const supprimes = resultat.resultats.filter((r) => r.supprime).map((r) => r.id);
      onTermine(supprimes);
      const conserves = resultat.resultats.length - supprimes.length;
      if (supprimes.length > 0) toast.success(`${supprimes.length} ${supprimes.length > 1 ? l.plusieurs : l.un} supprimé(s)${conserves ? `, ${conserves} conservé(s)` : ""}.`);
      else toast.error(`Aucune fiche supprimée : ${conserves} conservée(s).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Suppression impossible");
    } finally {
      setEnCours(false);
    }
  };

  const supprimes = bilan?.resultats.filter((r) => r.supprime) ?? [];
  const conserves = bilan?.resultats.filter((r) => !r.supprime) ?? [];

  return (
    <FormModal open onClose={fermer} title={bilan ? "Compte rendu de la suppression" : `Supprimer ${nb} ${nb > 1 ? l.plusieurs : l.un}`}
      subtitle={bilan ? undefined : "Fiches créées par erreur : doublon, importation ratée"} size="md">
      {!bilan ? (
        <div className="space-y-4" data-testid="suppression-fiches">
          <div className="flex items-start gap-2 p-3 rounded-xl border border-red-200 bg-red-50 text-red-800 dark:bg-red-950/40 dark:border-red-900 dark:text-red-200 text-sm">
            <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
            <div className="space-y-1">
              <p>
                La suppression est <strong>définitive</strong>. Elle retire la fiche
                {type === "etudiant" ? ", son inscription, son dossier, ses pièces" : ", son dossier"} et son compte de connexion.
              </p>
              <p>Une fiche qui a déjà un historique (notes, présences, paiements, séances, contrats…) est conservée : c&apos;est vérifié pour chacune.</p>
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Fiches choisies ({nb})</p>
            <ul className="max-h-40 overflow-auto border border-border rounded-xl divide-y divide-border text-sm" data-testid="suppression-fiches-liste">
              {fiches.map((f) => (
                <li key={f.id} className="px-3 py-1.5 flex gap-3"><span className="font-mono text-xs text-muted-foreground w-36 shrink-0">{f.detail}</span>{f.nom}</li>
              ))}
            </ul>
          </div>

          <label className="block">
            <span className="block text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Motif</span>
            <textarea value={motif} onChange={(e) => setMotif(e.target.value)} rows={2} maxLength={MOTIF_MAX} disabled={enCours}
              placeholder="Ex. : importation en double du 15 décembre"
              className="w-full px-3 py-2 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
              data-testid="suppression-fiches-motif" />
          </label>

          <label className="block">
            <span className="block text-xs text-muted-foreground mb-1.5">Pour confirmer, saisissez <strong className="text-foreground">{PHRASE_SUPPRESSION}</strong></span>
            <input value={phrase} onChange={(e) => setPhrase(e.target.value)} disabled={enCours} autoComplete="off"
              className="w-full px-3 py-2 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
              data-testid="suppression-fiches-phrase" />
          </label>

          <div className="flex justify-end gap-2">
            <button onClick={fermer} disabled={enCours} className="px-4 py-2 rounded-xl text-sm font-medium border border-border hover:bg-muted disabled:opacity-40">Annuler</button>
            <button onClick={() => void confirmer()} disabled={!peutConfirmer}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-40"
              data-testid="suppression-fiches-confirmer">
              <Trash2 size={14} /> {enCours ? "Suppression…" : "Supprimer définitivement"}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4" data-testid="suppression-fiches-bilan">
          <p className="flex items-center gap-2 text-sm text-foreground">
            <CheckCircle2 size={16} className="text-emerald-600" />
            <span data-testid="suppression-fiches-nb-supprimes">{supprimes.length} supprimé(s)</span>
            {conserves.length > 0 && <span className="text-muted-foreground">· {conserves.length} conservé(s)</span>}
          </p>
          {conserves.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Conservés</p>
              <ul className="max-h-48 overflow-auto border border-border rounded-xl divide-y divide-border text-sm" data-testid="suppression-fiches-conserves">
                {conserves.map((r) => (
                  <li key={r.id} className="px-3 py-1.5" data-testid={`suppression-fiches-conserve-${r.id}`}>
                    <span className="font-medium">{nomDe(r.id)?.nom ?? r.id}</span>
                    <span className="text-muted-foreground"> — {r.motif ?? "conservé"}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground mt-2">{l.conseil}</p>
            </div>
          )}
          {bilan.identitesRestantes > 0 && (
            <p className="text-xs text-amber-700 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2">
              {bilan.identitesRestantes} compte(s) de connexion n&apos;ont pas pu être retirés du serveur. Ils ne permettent plus de se connecter ;
              signalez-le si vous devez réutiliser le même identifiant.
            </p>
          )}
          <div className="flex justify-end">
            <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-semibold border border-border hover:bg-muted" data-testid="suppression-fiches-fermer">Fermer</button>
          </div>
        </div>
      )}
    </FormModal>
  );
}
