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

/**
 * v0.56.1: one click on « +1 » (unites 1) or « −1 » (unites -1): work added to
 * a post. A post's added units = the sum of its entries (never below 0).
 */
export interface Added {
  poste: string;
  unites: number;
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
  /** v0.56.1: « +1 » (unites > 0) or « −1 » (unites < 0) on a post. */
  | { type: 'ajout'; le: string; poste: string; unites: number }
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
  /** v0.56.1: units added with « +1 » / « −1 ». Absent in a v0.56.0 file: read as []. */
  ajouts: Added[];
  /**
   * v0.56.1: post id → colour index 0–7 (the theme's `--series-1…8`). A post
   * without one gets the next free index at display time; it is written only
   * by the next save Thomas triggers. Absent in a v0.56.0 file: read as {}.
   */
  couleurs: Record<string, number>;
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
    ajouts: [],
    couleurs: {},
    archivee: false,
    cree: now,
    modifie: now,
  };
}

/** Number of colours a post can take (the theme's `--series-1` … `--series-8`). */
export const COLOUR_COUNT = 8;

/**
 * v0.56.1: the colour index of every post: its own when it has one, else the
 * next index in list order that no post uses yet (cycling when all 8 are
 * taken). Pure: nothing is written.
 */
export function colourIndexes(
  posts: Pick<Post, 'id'>[],
  colours: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  const used = new Set<number>();
  for (const p of posts) {
    const c = colours[p.id];
    if (Number.isInteger(c) && c! >= 0 && c! < COLOUR_COUNT) {
      out[p.id] = c!;
      used.add(c!);
    }
  }
  let next = 0;
  for (const p of posts) {
    if (out[p.id] !== undefined) continue;
    let tries = 0;
    while (used.has(next % COLOUR_COUNT) && tries < COLOUR_COUNT) {
      next++;
      tries++;
    }
    out[p.id] = next % COLOUR_COUNT;
    used.add(next % COLOUR_COUNT);
    next++;
  }
  return out;
}
