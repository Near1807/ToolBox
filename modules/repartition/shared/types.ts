// Types of a « Répartition »: the input format (docs/formats/repartition.md,
// version 1) and the tracking part written by ToolBox. The French field
// names ARE the file format: keep them as they are (ADR 0079).

/** Catch-up mode: « recalcul » (time constant, budgets change) or « expansion » (budgets constant, time changes). */
export type CatchUpMode = 'recalcul' | 'expansion';

/** A « poste »: something time is given to. Exactly one of `poids` and `dureeMinutes`. */
export interface Post {
  /** Stable identifier (given in the file, or created by ToolBox). */
  id: string;
  nom: string;
  /** Free number > 0: only the ratios between weights count. */
  poids?: number;
  /** Time set by hand, in minutes (a multiple of the unit once imported). */
  dureeMinutes?: number;
  note?: string;
}

/** A day whose available time differs from the default. */
export interface DayOverride {
  date: string;
  minutes: number;
}

/** The definition: what the input format holds (version 1), normalised. */
export interface Definition {
  nom: string;
  /** First and last day, « YYYY-MM-DD », both included. */
  debut: string;
  fin: string;
  uniteMinutes: number;
  minutesParJour: number;
  jours: DayOverride[];
  /** At most this many minutes a day may be proposed in « expansion »; null = no ceiling. */
  plafondMinutesParJour: number | null;
  rattrapage: CatchUpMode;
  postes: Post[];
}

/** Who checked a unit. */
export type CheckSource = 'clic' | 'timer' | 'assistant';

/** One unit checked (one unit = one entry, so that one can be undone). */
export interface Check {
  id: string;
  poste: string;
  /** The day it counts for. */
  date: string;
  /** When it was checked (ISO). */
  le: string;
  source: CheckSource;
  /** The Timer session that checked it (« timer » only). */
  seance?: string;
}

/** A post marked finished (« Marquer terminé »): its rest is released. */
export interface Finished {
  poste: string;
  le: string;
}

/** A closed day: what was proposed (frozen when it closed) and its capacity. */
export interface ClosedDay {
  date: string;
  capacite: number;
  /** Units proposed per post id. */
  propose: Record<string, number>;
}

/** One line of the history: a catch-up at a day change, an automatic check, a change. */
export type HistoryEntry =
  | {
      type: 'recalcul';
      le: string;
      /** The first day recalculated (the new « today »). */
      date: string;
      mode: CatchUpMode;
      /** Budgets per post before and after (units). */
      avant: Record<string, number>;
      apres: Record<string, number>;
      /** Capacity of the days to come, before and after (units, extras included). */
      capaciteAvant: number;
      capaciteApres: number;
    }
  | {
      type: 'timer';
      le: string;
      date: string;
      poste: string;
      unites: number;
      seance: string;
      coches: string[];
      annule?: string;
    }
  | {
      type: 'assistant';
      le: string;
      date: string;
      poste: string;
      unites: number;
      coches: string[];
      annule?: string;
    }
  | { type: 'correction'; le: string; date: string; poste: string; unites: number }
  | { type: 'termine'; le: string; poste: string; annule?: string }
  | { type: 'modification'; le: string; texte: string };

/** Switches of one répartition. */
export interface TrackingSettings {
  /** Check units when a timer started from here ends (on by default: it follows Thomas's own click). */
  cocherTimer: boolean;
  /** Show the posts of the day in the Agenda (« Optimisation »). Display only. */
  agenda: boolean;
}

/** The tracking part, written by ToolBox. */
export interface Tracking {
  coches: Check[];
  termines: Finished[];
  jours: ClosedDay[];
  historique: HistoryEntry[];
  /** The last day closed (its proposal frozen), or null. */
  cloture: string | null;
  reglages: TrackingSettings;
  archivee: boolean;
  cree: string;
  modifie: string;
}

/** A whole répartition, as ToolBox saves it (the input format plus `id` and `suivi`). */
export interface RepartitionFile extends Definition {
  format: 'toolbox-repartition';
  version: 1;
  id: string;
  suivi: Tracking;
}

export const DEFAULT_SETTINGS: TrackingSettings = { cocherTimer: true, agenda: true };

/** An empty tracking part. */
export function emptyTracking(now: string): Tracking {
  return {
    coches: [],
    termines: [],
    jours: [],
    historique: [],
    cloture: null,
    reglages: { ...DEFAULT_SETTINGS },
    archivee: false,
    cree: now,
    modifie: now,
  };
}
