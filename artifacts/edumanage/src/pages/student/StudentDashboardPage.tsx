import { useMemo } from "react";
import { useLocation } from "wouter";
import {
  CalendarDays, FileText, AlertTriangle, ArrowRight, ChevronRight,
  Wallet, CalendarX, UserCheck, Clock, User,
} from "lucide-react";
import { KPICard } from "@/components/admin/KPICard";
import { useStudentStore, useSeances, useNotes, usePaiementsByEtudiant, useCahiers } from "@/hooks/useStudentStore";
import { useAuth } from "@/contexts/AuthContext";
import { PubliciteBanner } from "@/components/PubliciteBanner";
import { getAssiduiteRowsPourEtudiant, getTauxPresencePourEtudiant } from "@/data/assiduiteEngine";
import { formatCFA, formatDate, formatShortDate, moyenPaiementColor, cn } from "@/lib/utils";
import { mondayOf } from "@/lib/teacherUtils";
import { formatNote } from "@/lib/notes";
import { useUes, useEcs } from "@/hooks/useCurriculumStore";
import { computeBulletin } from "@/data/bulletinEngine";
import { usePortalFeatures } from "@/hooks/usePortalFeaturesStore";
import { semestresDeLEtudiant, libelleTypeNote, statutEtudiant, dateDeNote, valeurNote } from "@/lib/portailEtudiant";

const JOURS = ["", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];

const TYPE_COLORS: Record<string, { text: string; bg: string }> = {
  CM: { bg: "#eef2ff", text: "#4f46e5" },
  TD: { bg: "#ecfdf5", text: "#10b981" },
  TP: { bg: "#f5f3ff", text: "#8b5cf6" },
  EX: { bg: "#fef2f2", text: "#ef4444" },
};

export default function StudentDashboardPage() {
  const [, setLocation] = useLocation();
  const { currentUser } = useAuth();
  const students = useStudentStore();
  const notes = useNotes();
  const seances = useSeances();
  useCahiers(); // s'abonne pour refléter les cahiers de séance réellement soumis (assiduité)

  const student = students.find((s) => s.id === currentUser?.linkedId) ?? students[0];
  const paiements = usePaiementsByEtudiant(student?.id ?? "");

  const ues = useUes();
  const ecs = useEcs();
  // Un module désactivé par l'établissement disparaît aussi du tableau de bord, pas seulement du menu.
  const features = usePortalFeatures();
  const actif = (id: string) => features[id] !== false;
  const voitNotes = actif("student-notes");
  const voitAbsences = actif("student-absences");
  const voitEdt = actif("student-schedule");
  const voitPaiements = actif("student-frais-paye");
  const voitSolde = actif("student-frais-impaye") || actif("student-payer-factures");

  const studentNotes = useMemo(() => notes.filter((n) => n.etudiantId === student?.id && n.statut === "publie"), [notes, student?.id]);
  const recentNotes = useMemo(
    () => [...studentNotes].sort((a, b) => dateDeNote(b).localeCompare(dateDeNote(a))).slice(0, 10),
    [studentNotes],
  );
  // Moyenne officielle du semestre en cours (même calcul et même semestre que la page Notes et le
  // bulletin) — jamais une moyenne brute de toutes les notes, tous semestres confondus.
  const { semestreParDefaut } = useMemo(
    () => semestresDeLEtudiant(student, ues, ecs, notes, seances),
    [student, ues, ecs, notes, seances],
  );
  const bulletin = useMemo(
    () => (student && semestreParDefaut ? computeBulletin(student.id, student.classeId, student.filiereId, student.niveau, semestreParDefaut) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [student, semestreParDefaut, notes, ecs],
  );
  const moyenneSemestre = bulletin?.moyenneSession;
  const statut = statutEtudiant(student?.statut);

  const paiementsPayes = useMemo(() => paiements.filter((p) => p.statut !== "annule" && p.montant > 0), [paiements]);

  const assiduiteRows = student ? getAssiduiteRowsPourEtudiant(student.id) : [];
  const taux = student ? getTauxPresencePourEtudiant(student.id) : { present: 0, total: 0, pct: 100 };

  const todayIso = new Date().toISOString().slice(0, 10);
  const weekMonday = mondayOf(todayIso);
  const weekEnd = useMemo(() => {
    const d = new Date(`${weekMonday}T12:00:00`);
    d.setDate(d.getDate() + 5);
    return d.toISOString().slice(0, 10);
  }, [weekMonday]);

  const weekSeances = useMemo(
    () => seances
      .filter((s) => s.classeId === student?.classeId && s.semaineDu === weekMonday)
      .sort((a, b) => a.jour - b.jour || a.heureDebut.localeCompare(b.heureDebut)),
    [seances, student?.classeId, weekMonday],
  );

  const todayJourNum = new Date().getDay();
  const todaySeances = useMemo(() => weekSeances.filter((s) => s.jour === todayJourNum), [weekSeances, todayJourNum]);

  return (
    <div className="space-y-6">
      <PubliciteBanner profil="student" />
      <section className="rounded-2xl border border-border bg-card p-5 md:p-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Bienvenue</p>
          <h2 className="text-2xl font-bold text-foreground mt-1" style={{ fontFamily: "Outfit, sans-serif" }}>
            {student ? `${student.prenom} ${student.nom}` : "Étudiant"}
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            {student ? `${student.matricule} · ${student.classe} · ${student.filiere}` : "Aucun profil lié pour le moment"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setLocation("/student/profile")}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border text-sm font-medium text-foreground hover:bg-muted transition-colors flex-shrink-0"
        >
          <User size={14} /> Voir mon profil <ArrowRight size={12} />
        </button>
      </section>

      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        {voitEdt && <KPICard icon={CalendarDays} label="Séances cette semaine" value={weekSeances.length} accentColor="#2563eb" />}
        {voitNotes && <KPICard icon={FileText} label="Notes publiées" value={studentNotes.length} accentColor="#10b981" />}
        {voitAbsences && (
          <KPICard
            icon={UserCheck}
            label="Taux de présence"
            value={taux.total > 0 ? `${taux.pct}%` : "--"}
            subtitle={taux.total > 0 ? `${taux.present}/${taux.total} séances suivies` : undefined}
            accentColor={taux.total === 0 || taux.pct >= 80 ? "#10b981" : "#ef4444"}
          />
        )}
        {voitSolde && (
          <KPICard
            icon={AlertTriangle}
            label="Solde dû"
            value={student ? formatCFA(student.soldeDu) : "--"}
            accentColor={student && student.soldeDu > 0 ? "#ef4444" : "#10b981"}
          />
        )}
      </section>

      <section className="grid lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-border bg-card p-5 flex flex-col min-w-0">
          <h3 className="font-bold text-foreground mb-3" style={{ fontFamily: "Outfit, sans-serif" }}>Aperçu académique</h3>
          <div className="space-y-2 text-sm flex-1">
            {voitNotes && semestreParDefaut && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Moyenne {semestreParDefaut}</span>
                {moyenneSemestre !== undefined ? (
                  <span className="font-bold text-foreground tabular-nums" data-testid="dashboard-moyenne">{formatNote(moyenneSemestre)}/20</span>
                ) : (
                  <span className="text-xs text-muted-foreground text-right" data-testid="dashboard-moyenne">Notes du semestre incomplètes</span>
                )}
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Statut</span>
              <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full", statut.className)}>{statut.label}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Formation</span>
              <span className="font-medium text-foreground">{student?.filiere ?? "--"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Niveau</span>
              <span className="font-medium text-foreground">{student?.niveau ?? "--"}</span>
            </div>
          </div>
          {voitNotes && (
            <button onClick={() => setLocation("/student/notes")} className="text-xs text-primary hover:underline flex items-center gap-1 font-medium mt-3">
              Voir mes résultats <ArrowRight size={11} />
            </button>
          )}
        </div>

        {voitEdt && <div className="rounded-2xl border border-border bg-card p-5 flex flex-col min-w-0">
          <div className="flex items-start justify-between flex-wrap gap-2 mb-3">
            <div className="min-w-0">
              <h3 className="font-bold text-foreground" style={{ fontFamily: "Outfit, sans-serif" }}>Aujourd&apos;hui</h3>
              <p className="text-[10px] text-muted-foreground">{formatDate(todayIso)}</p>
            </div>
            <button onClick={() => setLocation("/student/schedule")} className="text-xs text-primary hover:underline flex items-center gap-1 font-medium flex-shrink-0">
              Voir le planning <ArrowRight size={11} />
            </button>
          </div>
          {todaySeances.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground text-center py-6">Aucun cours prévu aujourd&apos;hui.</div>
          ) : (
            <div className="space-y-2">
              {todaySeances.map((s) => (
                <div
                  key={s.id}
                  onClick={() => setLocation("/student/schedule")}
                  className="flex items-center gap-3 p-2.5 rounded-xl hover:bg-muted/60 transition-colors cursor-pointer"
                >
                  <span className="text-xs font-bold text-primary bg-primary/10 px-2 py-1 rounded-lg flex-shrink-0">{s.heureDebut}</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-foreground truncate">{s.ec}{s.seanceCommune && <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">Cours commun</span>}</div>
                    <div className="text-xs text-muted-foreground truncate">Salle {s.salle} · {s.prof}</div>
                  </div>
                  <ChevronRight size={14} className="text-muted-foreground flex-shrink-0" />
                </div>
              ))}
            </div>
          )}
        </div>}
      </section>

      <section className="grid lg:grid-cols-2 gap-5">
        {/* Dernières notes */}
        {voitNotes && <div className="bg-card border border-border rounded-2xl overflow-hidden min-w-0" style={{ boxShadow: "var(--shadow-sm)" }}>
          <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-muted/20">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center flex-shrink-0">
                <FileText size={16} className="text-blue-600" />
              </div>
              <h3 className="font-bold text-foreground truncate" style={{ fontFamily: "Outfit, sans-serif" }}>Dernières notes</h3>
            </div>
            <button onClick={() => setLocation("/student/notes")} className="text-xs text-primary hover:underline flex items-center gap-1 font-medium flex-shrink-0">
              Voir tout <ArrowRight size={11} />
            </button>
          </div>
          {recentNotes.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-muted-foreground">Aucune note publiée pour l&apos;instant.</div>
          ) : (
            <div className="p-2">
              {recentNotes.map((n) => (
                <div
                  key={n.id}
                  onClick={() => setLocation("/student/notes")}
                  className="flex items-center gap-3 mx-2 my-1 px-3 py-3 rounded-xl hover:bg-muted/60 transition-colors cursor-pointer group"
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-foreground truncate">{n.ec}</div>
                    <div className="text-xs text-muted-foreground truncate">{libelleTypeNote(n.type, n.session)}</div>
                  </div>
                  <span className={cn("text-sm font-bold tabular-nums", n.note >= 10 ? "text-emerald-600" : "text-red-500")}>{valeurNote(n)}</span>
                  <ChevronRight size={14} className="text-muted-foreground/0 group-hover:text-muted-foreground transition-colors flex-shrink-0" />
                </div>
              ))}
            </div>
          )}
        </div>}

        {/* Frais payés récents */}
        {voitPaiements && <div className="bg-card border border-border rounded-2xl overflow-hidden min-w-0" style={{ boxShadow: "var(--shadow-sm)" }}>
          <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-muted/20">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center flex-shrink-0">
                <Wallet size={16} className="text-emerald-600" />
              </div>
              <h3 className="font-bold text-foreground truncate" style={{ fontFamily: "Outfit, sans-serif" }}>Paiements récents</h3>
            </div>
            <button onClick={() => setLocation("/student/frais-paye")} className="text-xs text-primary hover:underline flex items-center gap-1 font-medium flex-shrink-0">
              Voir tout <ArrowRight size={11} />
            </button>
          </div>
          {paiementsPayes.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-muted-foreground">Aucun paiement enregistré.</div>
          ) : (
            <div className="p-2">
              {paiementsPayes.slice(0, 10).map((p) => {
                const c = moyenPaiementColor(p.moyen || "—");
                return (
                  <div
                    key={p.id}
                    onClick={() => setLocation("/student/frais-paye")}
                    className="flex items-center gap-3 mx-2 my-1 px-3 py-3 rounded-xl hover:bg-muted/60 transition-colors cursor-pointer group"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-foreground truncate">{p.rubrique}</div>
                      <div className="text-xs text-muted-foreground truncate">{formatDate(p.date)}</div>
                    </div>
                    <div className="text-right flex-shrink-0 flex flex-col items-end gap-1">
                      <div className="text-sm font-bold text-foreground tabular-nums">{formatCFA(p.montant)}</div>
                      {p.moyen && (
                        <span className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full" style={{ background: c.bg, color: c.color }}>{p.moyen}</span>
                      )}
                    </div>
                    <ChevronRight size={14} className="text-muted-foreground/0 group-hover:text-muted-foreground transition-colors flex-shrink-0" />
                  </div>
                );
              })}
            </div>
          )}
        </div>}

        {/* Absences / retards récents */}
        {voitAbsences && <div className="bg-card border border-border rounded-2xl overflow-hidden min-w-0" style={{ boxShadow: "var(--shadow-sm)" }}>
          <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-muted/20">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center flex-shrink-0">
                <CalendarX size={16} className="text-red-600" />
              </div>
              <h3 className="font-bold text-foreground truncate" style={{ fontFamily: "Outfit, sans-serif" }}>Absences & retards</h3>
            </div>
            <button onClick={() => setLocation("/student/absences")} className="text-xs text-primary hover:underline flex items-center gap-1 font-medium flex-shrink-0">
              Voir tout <ArrowRight size={11} />
            </button>
          </div>
          {assiduiteRows.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-muted-foreground">Aucune absence ni retard constaté.</div>
          ) : (
            <div className="p-2">
              {assiduiteRows.slice(0, 10).map((r) => (
                <div
                  key={r.id}
                  onClick={() => setLocation("/student/absences")}
                  className="flex items-center gap-3 mx-2 my-1 px-3 py-3 rounded-xl hover:bg-muted/60 transition-colors cursor-pointer group"
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-foreground truncate">{r.ec}</div>
                    <div className="text-xs text-muted-foreground truncate">{formatDate(r.date)}</div>
                  </div>
                  <span className={cn("text-[10px] font-semibold px-2.5 py-0.5 rounded-full flex-shrink-0", r.type === "absence" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700")}>
                    {r.type === "absence" ? "Absence" : "Retard"}
                  </span>
                  <ChevronRight size={14} className="text-muted-foreground/0 group-hover:text-muted-foreground transition-colors flex-shrink-0" />
                </div>
              ))}
            </div>
          )}
        </div>}

        {/* Planning de la semaine */}
        {voitEdt && <div className="bg-card border border-border rounded-2xl overflow-hidden min-w-0" style={{ boxShadow: "var(--shadow-sm)" }}>
          <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-muted/20">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center flex-shrink-0">
                <Clock size={16} className="text-indigo-600" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-foreground truncate" style={{ fontFamily: "Outfit, sans-serif" }}>Planning de la semaine</h3>
                <p className="text-[10px] text-muted-foreground truncate">du {formatShortDate(weekMonday)} au {formatShortDate(weekEnd)}</p>
              </div>
            </div>
            <button onClick={() => setLocation("/student/schedule")} className="text-xs text-primary hover:underline flex items-center gap-1 font-medium flex-shrink-0">
              Voir tout <ArrowRight size={11} />
            </button>
          </div>
          {weekSeances.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-muted-foreground">Aucune séance planifiée cette semaine.</div>
          ) : (
            <div className="p-2">
              {weekSeances.slice(0, 10).map((s) => {
                const tc = TYPE_COLORS[s.type] ?? TYPE_COLORS.CM;
                return (
                  <div key={s.id} className="flex items-center gap-3 mx-2 my-1 px-3 py-3 rounded-xl hover:bg-muted/60 transition-colors">
                    <div className="flex flex-col items-center flex-shrink-0 w-14">
                      <span className="text-[10px] font-bold text-primary bg-primary/10 px-2 py-1 rounded-lg flex items-center gap-1">
                        <Clock size={9} /> {s.heureDebut}
                      </span>
                      <span className="text-[10px] text-muted-foreground mt-1">{JOURS[s.jour] ?? s.jour}</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-foreground truncate">{s.ec}{s.seanceCommune && <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">Cours commun</span>}</div>
                      <div className="text-xs text-muted-foreground truncate">Salle {s.salle} · {s.prof}</div>
                    </div>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0" style={{ background: tc.bg, color: tc.text }}>{s.type}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>}
      </section>
    </div>
  );
}
