export interface SeanceSlot {
  id: string;
  jour: number;
  semaineDu: string;
  heureDebut: string;
  heureFin: string;
  classeId: string;
  salleId: string;
  prof: string;
  profId?: string;
  classe?: string;
  salle?: string;
  ec?: string;
  /** Clé du cours commun : les séances d'un même cours commun partagent la salle et le
   * professeur sans conflit. */
  seanceCommune?: string;
}

export type ConflictType = "salle" | "prof" | "classe" | "cahier" | "commun";

export interface ScheduleConflict {
  type: ConflictType;
  seanceId: string;
  label: string;
}

function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function timesOverlap(start1: string, end1: string, start2: string, end2: string): boolean {
  const s1 = toMinutes(start1);
  const e1 = toMinutes(end1);
  const s2 = toMinutes(start2);
  const e2 = toMinutes(end2);
  return s1 < e2 && s2 < e1;
}

export function sameDayOverlap(
  a: Pick<SeanceSlot, "jour" | "semaineDu" | "heureDebut" | "heureFin">,
  b: Pick<SeanceSlot, "jour" | "semaineDu" | "heureDebut" | "heureFin">,
): boolean {
  return (
    a.jour === b.jour &&
    a.semaineDu === b.semaineDu &&
    timesOverlap(a.heureDebut, a.heureFin, b.heureDebut, b.heureFin)
  );
}

export function detectScheduleConflicts(
  seances: SeanceSlot[],
  candidate: SeanceSlot,
  /** Séance(s) ignorées : celle qu'on déplace, ou toutes celles de son cours commun. */
  excludeId?: string | ReadonlySet<string>,
): ScheduleConflict[] {
  const conflicts: ScheduleConflict[] = [];
  const exclues = typeof excludeId === "string" ? new Set([excludeId]) : excludeId ?? new Set<string>();
  const others = seances.filter((s) => !exclues.has(s.id) && s.id !== candidate.id);

  for (const s of others) {
    if (!sameDayOverlap(candidate, s)) continue;
    // Même cours commun : une seule salle et un seul professeur pour ses classes.
    const memeCours = !!candidate.seanceCommune && s.seanceCommune === candidate.seanceCommune;

    if (!memeCours && s.salleId === candidate.salleId) {
      conflicts.push({
        type: "salle",
        seanceId: s.id,
        label: `Salle occupée : ${s.ec ?? s.classe ?? s.salleId} (${s.heureDebut}–${s.heureFin})`,
      });
    }
    // Même enseignant : par identifiant quand les deux séances l'ont (deux homonymes ne se
    // bloquent pas l'un l'autre), sinon par nom complet comme avant.
    const memeProf = s.profId && candidate.profId ? s.profId === candidate.profId : s.prof === candidate.prof;
    if (!memeCours && memeProf) {
      conflicts.push({
        type: "prof",
        seanceId: s.id,
        label: `Professeur indisponible : ${s.ec ?? "cours"} (${s.heureDebut}–${s.heureFin})`,
      });
    }
    if (s.classeId === candidate.classeId) {
      conflicts.push({
        type: "classe",
        seanceId: s.id,
        label: `Classe déjà planifiée : ${s.ec ?? "cours"} (${s.heureDebut}–${s.heureFin})`,
      });
    }
  }

  const seen = new Set<string>();
  return conflicts.filter((c) => {
    const key = `${c.type}-${c.seanceId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface EvenementSlot {
  id: string;
  date: string;
  heureDebut: string;
  heureFin: string;
  salleId?: string;
}

/** Conflit de salle pour un évènement ponctuel (pas de prof/classe associés à vérifier — un
 * évènement n'occupe une salle que si on lui en a choisi une). Compare aux séances récurrentes
 * de cette semaine/ce jour, et aux autres évènements de cette même date. */
export function detectEvenementConflicts(
  seances: SeanceSlot[],
  evenements: EvenementSlot[],
  candidate: EvenementSlot,
  candidateJour: number,
  candidateSemaineDu: string,
): ScheduleConflict[] {
  const conflicts: ScheduleConflict[] = [];
  if (!candidate.salleId) return conflicts;

  for (const s of seances) {
    if (s.salleId !== candidate.salleId) continue;
    if (s.jour !== candidateJour || s.semaineDu !== candidateSemaineDu) continue;
    if (!timesOverlap(candidate.heureDebut, candidate.heureFin, s.heureDebut, s.heureFin)) continue;
    conflicts.push({
      type: "salle",
      seanceId: s.id,
      label: `Salle occupée par une séance : ${s.ec ?? s.classe ?? s.salleId} (${s.heureDebut}–${s.heureFin})`,
    });
  }

  for (const e of evenements) {
    if (e.id === candidate.id) continue;
    if (e.salleId !== candidate.salleId || e.date !== candidate.date) continue;
    if (!timesOverlap(candidate.heureDebut, candidate.heureFin, e.heureDebut, e.heureFin)) continue;
    conflicts.push({
      type: "salle",
      seanceId: e.id,
      label: `Salle occupée par un autre évènement (${e.heureDebut}–${e.heureFin})`,
    });
  }

  return conflicts;
}

/** Libellé d'une semaine d'emploi du temps : « 6 – 11 octobre 2026 », mais « 28 septembre – 3 octobre 2026 »
 * quand la semaine change de mois (et « 29 décembre 2025 – 3 janvier 2026 » quand elle change d'année). */
export function libelleSemaine(debut: Date, fin: Date): string {
  const memeAnnee = debut.getFullYear() === fin.getFullYear();
  const memeMois = memeAnnee && debut.getMonth() === fin.getMonth();
  const libelleFin = fin.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  if (memeMois) return `${debut.getDate()} – ${libelleFin}`;
  return `${debut.toLocaleDateString("fr-FR", memeAnnee ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" })} – ${libelleFin}`;
}
