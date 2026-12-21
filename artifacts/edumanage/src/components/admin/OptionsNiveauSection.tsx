import { useState } from "react";
import { Pencil, Plus, Trash2, X, Check } from "lucide-react";
import { toast } from "sonner";
import { ajouterOption, modifierOption, optionsDuNiveau, supprimerOption, type OptionNiveauRecord } from "@/data/optionNiveauStore";
import { useOptionsNiveau } from "@/hooks/useOptionNiveauStore";
import { useClasses } from "@/hooks/useStructureStore";
import { useUes } from "@/hooks/useCurriculumStore";

const inputClass = "w-full px-3 py-2 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary";

interface Props {
  filiereId: string;
  niveauId: string;
}

/** Options (spécialités) d'un niveau : en Licence 3 Sciences de Gestion, MO « Management des
 * Organisations » et RH « Gestion des Ressources Humaines ». Chaque option a sa classe ; les UE
 * d'une option ne concernent que sa classe, les UE sans option sont le tronc commun. */
export function OptionsNiveauSection({ filiereId, niveauId }: Props) {
  useOptionsNiveau();
  const classes = useClasses();
  const ues = useUes();
  const options = optionsDuNiveau(niveauId);
  const [code, setCode] = useState("");
  const [intitule, setIntitule] = useState("");
  const [enEdition, setEnEdition] = useState<{ id: string; code: string; intitule: string } | null>(null);

  const usages = (o: OptionNiveauRecord) => ({
    classes: classes.filter((c) => c.optionId === o.id).length,
    ues: ues.filter((u) => u.optionId === o.id).length,
  });

  const ajouter = () => {
    try {
      const option = ajouterOption(filiereId, niveauId, { code, intitule });
      toast.success(`Option ${option.code} ajoutée`);
      setCode("");
      setIntitule("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Option non enregistrée.");
    }
  };

  const enregistrer = () => {
    if (!enEdition) return;
    try {
      modifierOption(enEdition.id, enEdition);
      toast.success("Option modifiée");
      setEnEdition(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Option non enregistrée.");
    }
  };

  const supprimer = (o: OptionNiveauRecord) => {
    const u = usages(o);
    if (u.classes > 0 || u.ues > 0) {
      toast.error(`L'option ${o.code} est encore utilisée (${u.classes} classe(s), ${u.ues} UE) : retirez-la d'abord de ces classes et UE.`);
      return;
    }
    if (!confirm(`Supprimer l'option ${o.code} — ${o.intitule} ?`)) return;
    supprimerOption(o.id);
    toast.success(`Option ${o.code} supprimée`);
  };

  return (
    <section className="bg-card border border-border rounded-xl p-6 mt-5 space-y-4" style={{ boxShadow: "var(--shadow-sm)" }} data-testid="options-niveau">
      <div>
        <h3 className="text-xs font-bold text-foreground uppercase tracking-wide">Options (spécialités) du niveau</h3>
        <p className="text-[11px] text-muted-foreground mt-1">
          Exemple : en Licence 3 Sciences de Gestion, MO « Management des Organisations » et RH « Gestion des Ressources Humaines ».
          Chaque option a sa classe (LSG3-MO-25/26, LSG3-RH-25/26) ; une UE sans option est du tronc commun. Sans option, rien ne change.
        </p>
      </div>

      {options.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground uppercase">
              <th className="py-2 pr-3 w-24">Code</th>
              <th className="py-2 pr-3">Intitulé</th>
              <th className="py-2 pr-3 w-32">Utilisée par</th>
              <th className="py-2 w-24"></th>
            </tr>
          </thead>
          <tbody>
            {options.map((o) => {
              const u = usages(o);
              const edition = enEdition?.id === o.id ? enEdition : null;
              return (
                <tr key={o.id} className="border-b border-border last:border-0" data-testid={`option-niveau-${o.code}`}>
                  <td className="py-2 pr-3">
                    {edition
                      ? <input aria-label="Code de l'option" value={edition.code} onChange={(e) => setEnEdition({ ...edition, code: e.target.value })} className={`${inputClass} uppercase font-mono`} maxLength={12} />
                      : <span className="font-mono font-semibold">{o.code}</span>}
                  </td>
                  <td className="py-2 pr-3">
                    {edition
                      ? <input aria-label="Intitulé de l'option" value={edition.intitule} onChange={(e) => setEnEdition({ ...edition, intitule: e.target.value })} className={inputClass} />
                      : o.intitule}
                  </td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{u.classes} classe(s), {u.ues} UE</td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {edition ? (
                      <>
                        <button type="button" onClick={enregistrer} className="p-1.5 rounded-lg hover:bg-muted text-emerald-600" title="Enregistrer" aria-label="Enregistrer l'option"><Check size={15} /></button>
                        <button type="button" onClick={() => setEnEdition(null)} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" title="Annuler" aria-label="Annuler"><X size={15} /></button>
                      </>
                    ) : (
                      <>
                        <button type="button" onClick={() => setEnEdition({ id: o.id, code: o.code, intitule: o.intitule })} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" title="Modifier" aria-label={`Modifier l'option ${o.code}`}><Pencil size={15} /></button>
                        <button type="button" onClick={() => supprimer(o)} className="p-1.5 rounded-lg hover:bg-muted text-red-600" title="Supprimer" aria-label={`Supprimer l'option ${o.code}`}><Trash2 size={15} /></button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <div className="grid grid-cols-[8rem_1fr_auto] gap-3 items-end">
        <div>
          <label htmlFor="option-niveau-code" className="block text-xs font-medium text-muted-foreground mb-1.5">Code</label>
          <input id="option-niveau-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ex: MO" maxLength={12} className={`${inputClass} uppercase font-mono`} />
        </div>
        <div>
          <label htmlFor="option-niveau-intitule" className="block text-xs font-medium text-muted-foreground mb-1.5">Intitulé</label>
          <input id="option-niveau-intitule" value={intitule} onChange={(e) => setIntitule(e.target.value)} placeholder="ex: Management des Organisations" className={inputClass} />
        </div>
        <button type="button" onClick={ajouter} className="flex items-center gap-1.5 px-4 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90" data-testid="option-niveau-ajouter">
          <Plus size={14} /> Ajouter l&apos;option
        </button>
      </div>
    </section>
  );
}
