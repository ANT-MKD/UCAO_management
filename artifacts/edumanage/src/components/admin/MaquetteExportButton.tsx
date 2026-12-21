import { useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { toast } from "sonner";
import { exporterMaquette } from "@/lib/maquetteImport";
import { useEtablissement } from "@/hooks/useEtablissementStore";
import type { UeRecord, EcRecord } from "@/data/curriculumStore";
import { cn } from "@/lib/utils";

interface Props {
  ues: UeRecord[];
  ecs: EcRecord[];
  className?: string;
}

/** Export Excel de la maquette (UE et EC actuellement filtrés), présentée comme la maquette
 * officielle : une feuille par niveau, un bloc par semestre. Le fichier se réimporte tel quel
 * (« Importer la maquette »). Réutilisé identique sur les écrans UE et EC. */
export function MaquetteExportButton({ ues, ecs, className }: Props) {
  const etablissement = useEtablissement();
  const [enCours, setEnCours] = useState(false);
  const disabled = ues.length === 0 || enCours;
  const title = ues.length === 0
    ? "Aucune UE à exporter avec ces filtres — créez une UE (« + Nouvelle UE ») ou importez la maquette d'abord"
    : "Exporter la maquette en Excel (une feuille par niveau)";

  const exporter = async () => {
    setEnCours(true);
    try {
      await exporterMaquette(ues, ecs, etablissement.nom);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export impossible");
    } finally {
      setEnCours(false);
    }
  };

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => void exporter()}
      title={title}
      className={cn(
        "flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm font-medium hover:bg-muted transition-colors disabled:opacity-40 disabled:cursor-not-allowed",
        className,
      )}
      data-testid="maquette-export-excel"
    >
      <FileSpreadsheet size={15} /> {enCours ? "Export…" : "Exporter la maquette"}
    </button>
  );
}
