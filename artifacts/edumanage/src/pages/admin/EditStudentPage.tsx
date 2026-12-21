import { useMemo, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Lock, Save } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { useEtudiant } from "@/hooks/useStudentStore";
import { useClasses } from "@/hooks/useStructureStore";
import { useAuth } from "@/contexts/AuthContext";
import { enregistrerFicheEtudiant } from "@/data/modificationEtudiant";
import type { EtudiantRecord, FicheEtudiantPayload } from "@/data/studentStore";
import { TELEPHONE_EXEMPLE } from "@/lib/telephone";

const inputClass = "w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60";

function Champ({ label, htmlFor, children, aide }: { label: string; htmlFor: string; children: ReactNode; aide?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-xs font-medium text-muted-foreground mb-1.5">{label}</label>
      {children}
      {aide && <p className="text-[11px] text-muted-foreground mt-1">{aide}</p>}
    </div>
  );
}

function Section({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <section className="bg-card border border-border rounded-2xl p-5">
      <h2 className="text-sm font-semibold text-foreground mb-4">{titre}</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">{children}</div>
    </section>
  );
}

function ficheDe(e: EtudiantRecord): FicheEtudiantPayload {
  return {
    prenom: e.prenom, nom: e.nom, sexe: e.sexe ?? "", dateNaissance: e.dateNaissance ?? "", lieuNaissance: e.lieuNaissance ?? "",
    pays: e.pays ?? "", nationalite: e.nationalite ?? "", cni: e.cni ?? "", email: e.email ?? "", telephone: e.telephone ?? "",
    adresse: e.adresse ?? "", nomTuteur: e.nomTuteur ?? "", telTuteur: e.telTuteur ?? "", classeId: e.classeId ?? "",
  };
}

/** Modification d'une fiche étudiant par l'administration (après une importation, une erreur de
 * saisie…) : identité, naissance, contacts, tuteur et classe de l'année. Le matricule, identifiant
 * de connexion, ne se modifie pas. */
function FormulaireEtudiant({ etudiant }: { etudiant: EtudiantRecord }) {
  const [, setLocation] = useLocation();
  const { currentUser } = useAuth();
  const classes = useClasses();
  const [fiche, setFiche] = useState<FicheEtudiantPayload>(() => ficheDe(etudiant));
  const [enCours, setEnCours] = useState(false);
  const champ = <K extends keyof FicheEtudiantPayload>(cle: K) => ({
    id: `fiche-${cle}`,
    value: fiche[cle],
    disabled: enCours,
    onChange: (ev: { target: { value: string } }) => setFiche((f) => ({ ...f, [cle]: ev.target.value })),
    "data-testid": `fiche-${cle}`,
  });
  const classesAnnee = useMemo(
    () => classes.filter((c) => c.annee === etudiant.annee && (!c.cloturee || c.id === etudiant.classeId)).sort((a, b) => a.nom.localeCompare(b.nom, "fr")),
    [classes, etudiant.annee, etudiant.classeId],
  );
  const retour = `/admin/students/${etudiant.id}`;

  const enregistrer = async () => {
    if (!currentUser || enCours) return;
    setEnCours(true);
    try {
      const { modifies, compteNonMisAJour } = await enregistrerFicheEtudiant(etudiant.id, fiche, currentUser.id);
      if (modifies.length === 0) {
        toast.message("Aucune modification à enregistrer.");
        return;
      }
      toast.success(`Fiche de ${fiche.prenom.trim()} ${fiche.nom.trim()} enregistrée.`);
      if (compteNonMisAJour) {
        toast.warning("Le compte de connexion garde son ancien nom : seul un administrateur qui gère les comptes peut le mettre à jour (Sécurité → Utilisateurs).");
      }
      setLocation(retour);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Enregistrement impossible.");
    } finally {
      setEnCours(false);
    }
  };

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: "Admin" }, { label: "Étudiants", href: "/admin/students" }, { label: `${etudiant.prenom} ${etudiant.nom}`, href: retour }, { label: "Modifier" }]}
        title="Modifier la fiche étudiant"
        subtitle={`${etudiant.prenom} ${etudiant.nom} — ${etudiant.matricule}`}
        actions={
          <button onClick={() => setLocation(retour)} className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm hover:bg-muted transition-colors">
            <ArrowLeft size={15} /> Retour au dossier
          </button>
        }
      />

      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void enregistrer(); }} data-testid="fiche-etudiant">
        <Section titre="Identité">
          <Champ label="Matricule" htmlFor="fiche-matricule" aide="Identifiant de connexion de l'étudiant : il ne se modifie pas.">
            <div className="relative">
              <input id="fiche-matricule" value={etudiant.matricule} disabled className={`${inputClass} font-mono pr-9`} />
              <Lock size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            </div>
          </Champ>
          <Champ label="Prénom *" htmlFor="fiche-prenom"><input {...champ("prenom")} className={inputClass} required /></Champ>
          <Champ label="Nom *" htmlFor="fiche-nom"><input {...champ("nom")} className={inputClass} required /></Champ>
          <Champ label="Sexe" htmlFor="fiche-sexe">
            <select {...champ("sexe")} className={inputClass}>
              <option value="">Non renseigné</option>
              <option value="M">Masculin</option>
              <option value="F">Féminin</option>
            </select>
          </Champ>
        </Section>

        <Section titre="Naissance et identité">
          <Champ label="Date de naissance" htmlFor="fiche-dateNaissance"><input type="date" {...champ("dateNaissance")} className={inputClass} /></Champ>
          <Champ label="Lieu de naissance" htmlFor="fiche-lieuNaissance"><input {...champ("lieuNaissance")} className={inputClass} /></Champ>
          <Champ label="Pays de naissance" htmlFor="fiche-pays"><input {...champ("pays")} className={inputClass} /></Champ>
          <Champ label="Nationalité" htmlFor="fiche-nationalite"><input {...champ("nationalite")} className={inputClass} /></Champ>
          <Champ label="N° CNI / passeport" htmlFor="fiche-cni"><input {...champ("cni")} className={inputClass} /></Champ>
        </Section>

        <Section titre="Contacts">
          <Champ label="Email" htmlFor="fiche-email"><input type="email" {...champ("email")} className={inputClass} /></Champ>
          <Champ label="Téléphone" htmlFor="fiche-telephone" aide={`Ex. ${TELEPHONE_EXEMPLE}`}><input {...champ("telephone")} className={inputClass} /></Champ>
          <Champ label="Adresse" htmlFor="fiche-adresse"><input {...champ("adresse")} className={inputClass} /></Champ>
          <Champ label="Nom du tuteur" htmlFor="fiche-nomTuteur"><input {...champ("nomTuteur")} className={inputClass} /></Champ>
          <Champ label="Téléphone du tuteur" htmlFor="fiche-telTuteur"><input {...champ("telTuteur")} className={inputClass} /></Champ>
        </Section>

        <Section titre={`Scolarité ${etudiant.annee}`}>
          <Champ label="Classe" htmlFor="fiche-classeId"
            aide="Changement possible tant qu'aucune note ni présence n'est enregistrée dans la classe actuelle.">
            <select {...champ("classeId")} className={inputClass}>
              {!etudiant.classeId && <option value="">En attente d&apos;affectation</option>}
              {classesAnnee.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
            </select>
          </Champ>
        </Section>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setLocation(retour)} disabled={enCours} className="px-4 py-2 rounded-xl text-sm font-medium border border-border hover:bg-muted disabled:opacity-40">Annuler</button>
          <button type="submit" disabled={enCours}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-40"
            data-testid="fiche-enregistrer">
            <Save size={14} /> {enCours ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function EditStudentPage({ id }: { id: string }) {
  const etudiant = useEtudiant(id);
  const [, setLocation] = useLocation();
  if (!etudiant) {
    return (
      <div className="text-center py-16">
        <p className="text-sm text-muted-foreground mb-4">Étudiant introuvable.</p>
        <button onClick={() => setLocation("/admin/students")} className="px-4 py-2 border border-border rounded-xl text-sm hover:bg-muted">Retour à la liste</button>
      </div>
    );
  }
  // Clé : un autre étudiant ouvert dans la même page repart de sa propre fiche.
  return <FormulaireEtudiant key={etudiant.id} etudiant={etudiant} />;
}
