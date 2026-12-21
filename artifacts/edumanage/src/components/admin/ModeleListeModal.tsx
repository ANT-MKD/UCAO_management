import { useMemo, useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { toast } from "sonner";
import { FormModal } from "@/components/admin/FormModal";
import type { ClassePedagogiqueRecord } from "@/data/structureStore";
import { telechargerModeleListe } from "@/lib/studentImportExport";

/** Modèle d'importation : la classe choisie remplit l'en-tête (année, programme, niveau, classe). */
export function ModeleListeModal({ classes, anneeActuelle, classeParDefaut, institut, onClose }: {
  classes: ClassePedagogiqueRecord[];
  anneeActuelle: string;
  classeParDefaut?: string;
  institut: string;
  onClose: () => void;
}) {
  const ouvertes = useMemo(
    () => classes.filter((c) => !c.cloturee).sort((a, b) => (b.annee === anneeActuelle ? 1 : 0) - (a.annee === anneeActuelle ? 1 : 0) || b.annee.localeCompare(a.annee) || a.nom.localeCompare(b.nom, "fr")),
    [classes, anneeActuelle],
  );
  const [classeId, setClasseId] = useState(() => ouvertes.find((c) => c.id === classeParDefaut)?.id ?? ouvertes[0]?.id ?? "");
  const [enCours, setEnCours] = useState(false);
  const classe = ouvertes.find((c) => c.id === classeId);

  const telecharger = async () => {
    if (!classe) return;
    setEnCours(true);
    try {
      await telechargerModeleListe(classe, institut);
      onClose();
    } catch {
      toast.error("Le modèle n'a pas pu être préparé. Réessayez.");
    } finally {
      setEnCours(false);
    }
  };

  return (
    <FormModal open onClose={onClose} title="Modèle de liste d'étudiants" subtitle="Le même fichier sert à importer et à exporter" size="md">
      <div className="space-y-4" data-testid="modele-liste">
        {ouvertes.length === 0 ? (
          <p className="text-sm text-muted-foreground">Créez d&apos;abord les classes de l&apos;année (Structure → Classes).</p>
        ) : (
          <label className="block">
            <span className="block text-xs font-semibold text-foreground uppercase tracking-wide mb-1.5">Classe</span>
            <select value={classeId} onChange={(e) => setClasseId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
              data-testid="modele-liste-classe">
              {ouvertes.map((c) => <option key={c.id} value={c.id}>{c.nom} — {c.annee}</option>)}
            </select>
            <span className="block text-xs text-muted-foreground mt-1.5">
              L&apos;en-tête du fichier portera cette classe : les étudiants importés y seront inscrits. Matricule : vide = attribué à l&apos;importation.
            </span>
          </label>
        )}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-medium border border-border hover:bg-muted">Annuler</button>
          <button onClick={() => void telecharger()} disabled={!classe || enCours}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-40"
            data-testid="modele-liste-telecharger">
            <FileSpreadsheet size={14} /> {enCours ? "Préparation…" : "Télécharger le modèle"}
          </button>
        </div>
      </div>
    </FormModal>
  );
}
