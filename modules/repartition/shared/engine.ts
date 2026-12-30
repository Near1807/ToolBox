// The calculation of a répartition: pure functions, no storage, no screen
// (tested apart, ../tests/engine.test.ts). Everything is counted in UNITS
// (the smallest part of time that is checked). ADR 0079 describes the rules.
//
// The plan of the days to come is always recomputed from the definition and
// the units really checked: a past day keeps what was done (its checks) and
// what was proposed (frozen when it closed, `Tracking.jours`).
import { addDays, daysBetween } from '@hub/sdk/dates';
import type { CatchUpMode, Definition, Post, Tracking } from './types';

const EPSILON = 1e-9;

/** Every day of the period, in order. */
export function periodDays(def: Pick<Definition, 'debut' | 'fin'>): string[] {
  const days: string[] = [];
  const count = daysBetween(def.debut, def.fin);
  for (let i = 0; i <= count; i++) days.push(addDays(def.debut, i));
  return days;
}

/** Minutes → units (to the nearest unit). */
export const toUnits = (minutes: number, unit: number) => Math.round(minutes / unit);

/** The base capacity of each day (its time, in units), without any catch-up. */
export function baseCapacities(def: Definition): Map<string, number> {
  const overrides = new Map(def.jours.map((j) => [j.date, j.minutes]));
  return new Map(
    periodDays(def).map((d) => [
      d,
      toUnits(overrides.get(d) ?? def.minutesParJour, def.uniteMinutes),
    ]),
  );
}

/** At most this many units a day (expansion only), or null. */
export const ceilingUnits = (def: Definition) =>
  def.plafondMinutesParJour === null
    ? null
    : Math.floor(def.plafondMinutesParJour / def.uniteMinutes);

export const isWeighted = (p: Post) => p.poids !== undefined;

/** A share to round: its real value, and its place when two remainders are equal. */
interface Share {
  key: string;
  value: number;
  /** Bigger weight first (durations and « libre » have none: -1). */
  weight: number;
  /** Then the order of the list. */
  index: number;
}

/**
 * Largest remainder: whole numbers that add up to `total` exactly. Each
 * share gets its integer part; the units left go to the biggest
 * remainders. Equal remainders: the bigger weight first, then the order of
 * the list (ADR 0079).
 */
export function largestRemainder(shares: Share[], total: number): Map<string, number> {
  const result = new Map<string, number>();
  let given = 0;
  for (const s of shares) {
    const whole = Math.max(0, Math.floor(s.value + EPSILON));
    result.set(s.key, whole);
    given += whole;
  }
  const order = [...shares].sort((a, b) => {
    const ra = a.value - Math.floor(a.value + EPSILON);
    const rb = b.value - Math.floor(b.value + EPSILON);
    if (Math.abs(ra - rb) > EPSILON) return rb - ra;
    if (a.weight !== b.weight) return b.weight - a.weight;
    return a.index - b.index;
  });
  let left = total - given;
  for (let i = 0; left > 0 && order.length > 0; i = (i + 1) % order.length) {
    const s = order[i]!;
    result.set(s.key, result.get(s.key)! + 1);
    left--;
  }
  return result;
}

/** The starting calculation (before any day): budgets, free time, or why it cannot be done. */
export interface StartPlan {
  /** Budget of each post (units). */
  budgets: Record<string, number>;
  /** Total time (units). */
  total: number;
  /** Units no post receives (only durations, and less than the total). */
  libre: number;
  /** The durations given exceed the total time: the rest is not calculated. */
  erreur: string | null;
}

/** C. The starting calculation: durations first, then the rest shared by weight. */
export function startPlan(def: Definition): StartPlan {
  const capacities = baseCapacities(def);
  const total = [...capacities.values()].reduce((a, b) => a + b, 0);
  const budgets: Record<string, number> = {};
  let fixed = 0;
  for (const p of def.postes)
    if (!isWeighted(p)) {
      budgets[p.id] = toUnits(p.dureeMinutes!, def.uniteMinutes);
      fixed += budgets[p.id]!;
    }
  const weighted = def.postes.filter(isWeighted);
  if (fixed > total) {
    for (const p of weighted) budgets[p.id] = 0;
    return {
      budgets,
      total,
      libre: 0,
      erreur: `Les durées données (${fixed} unités) dépassent le temps total (${total} unités) : le reste n’est pas calculé.`,
    };
  }
  const rest = total - fixed;
  if (weighted.length === 0) return { budgets, total, libre: rest, erreur: null };
  const sum = weighted.reduce((a, p) => a + p.poids!, 0);
  const rounded = largestRemainder(
    weighted.map((p) => ({
      key: p.id,
      value: (rest * p.poids!) / sum,
      weight: p.poids!,
      index: def.postes.indexOf(p),
    })),
    rest,
  );
  for (const p of weighted) budgets[p.id] = rounded.get(p.id)!;
  return { budgets, total, libre: 0, erreur: null };
}

/** Units checked per post, on the days before `before` (or all of them). */
export function doneByPost(tracking: Pick<Tracking, 'coches'>, before?: string, on?: string) {
  const done: Record<string, number> = {};
  for (const c of tracking.coches) {
    if (before !== undefined && c.date >= before) continue;
    if (on !== undefined && c.date !== on) continue;
    done[c.poste] = (done[c.poste] ?? 0) + 1;
  }
  return done;
}

/**
 * v0.56.1: units added with « +1 » / « −1 » per post (the sum of its
 * entries, never below 0). A tracking part without `ajouts` (v0.56.0) adds
 * nothing.
 */
export function addedByPost(tracking: Pick<Tracking, 'ajouts'>): Record<string, number> {
  const sum: Record<string, number> = {};
  for (const a of tracking.ajouts ?? []) sum[a.poste] = (sum[a.poste] ?? 0) + a.unites;
  for (const k of Object.keys(sum)) sum[k] = Math.max(0, sum[k]!);
  return sum;
}

/** The budgets and the time of the days to come, as of a day. */
export interface Outlook {
  /** The day the outlook starts at (« today »). */
  asOf: string;
  mode: CatchUpMode;
  budgets: Record<string, number>;
  /** Units done per post before `asOf`. */
  done: Record<string, number>;
  /** Capacity of each day from `asOf` to the end (extras of « expansion » included). */
  capacities: Map<string, number>;
  /** Units added to a day by « expansion ». */
  extras: Map<string, number>;
  /** Units missing: what remains does not fit (durations owed, or the ceiling). */
  manque: number;
  /** Units of the days to come that no post needs. */
  libre: number;
  /** The start could not be calculated (durations > total). */
  erreur: string | null;
}

/**
 * E. The budgets and the time from `asOf` on, in the répartition's mode.
 *
 * - « recalcul »: the time stays (the base capacity of the days to come);
 *   the durations not done stay owed and are taken first; the rest goes to
 *   the weighted posts given what each has done already: target = weight /
 *   sum × (done by the weighted posts + time left for them). A post that has
 *   reached or passed its target is set aside (it gets nothing more) and
 *   the others are shared again, until none passes. Time not worked is lost.
 * - « expansion »: the budgets stay (the starting calculation); what remains
 *   to do beyond the capacity is added to the days to come, one unit at a
 *   time on the day that has received least so far (the nearest first),
 *   never past the ceiling; what fits nowhere is « missing ».
 *
 * A post marked finished keeps only what it has done.
 *
 * v0.56.1, units added with « +1 » (the same rule as a duration given by
 * hand): in « expansion » they raise the post's budget, and the time
 * missing is added to the days to come as above; in « recalcul » they are
 * owed first (before the weights share the rest), so the other weighted
 * posts receive less. On a weighted post, the units it has done count
 * first towards its added units, then towards its weighted share.
 */
export function outlook(def: Definition, tracking: Tracking, asOf: string): Outlook {
  const base = baseCapacities(def);
  const start = startPlan(def);
  const done = doneByPost(tracking, asOf);
  const finished = new Set(tracking.termines.map((t) => t.poste));
  const days = periodDays(def).filter((d) => d >= asOf);
  const capacities = new Map(days.map((d) => [d, base.get(d)!]));
  const extras = new Map<string, number>();
  const capRem = days.reduce((a, d) => a + base.get(d)!, 0);
  const budgets: Record<string, number> = {};
  const doneOf = (id: string) => done[id] ?? 0;
  const added = addedByPost(tracking);
  const addedOf = (id: string) => (finished.has(id) ? 0 : (added[id] ?? 0));
  const result = (manque: number, libre: number): Outlook => ({
    asOf,
    mode: def.rattrapage,
    budgets,
    done,
    capacities,
    extras,
    manque,
    libre,
    erreur: start.erreur,
  });

  if (start.erreur) {
    for (const p of def.postes)
      budgets[p.id] = finished.has(p.id) ? doneOf(p.id) : start.budgets[p.id]! + addedOf(p.id);
    return result(0, 0);
  }

  if (def.rattrapage === 'expansion') {
    let remaining = 0;
    for (const p of def.postes) {
      budgets[p.id] = finished.has(p.id) ? doneOf(p.id) : start.budgets[p.id]! + addedOf(p.id);
      remaining += Math.max(0, budgets[p.id]! - doneOf(p.id));
    }
    const surplus = remaining - capRem;
    if (surplus <= 0) return result(0, -surplus);
    const ceiling = ceilingUnits(def);
    // Water filling: each unit goes to the open day that received least, the nearest first.
    const open = days.filter((d) => base.get(d)! > 0);
    let left = surplus;
    while (left > 0) {
      let best: string | null = null;
      for (const d of open) {
        const added = extras.get(d) ?? 0;
        if (ceiling !== null && base.get(d)! + added + 1 > ceiling) continue;
        if (best === null || added < (extras.get(best) ?? 0)) best = d;
      }
      if (best === null) break;
      extras.set(best, (extras.get(best) ?? 0) + 1);
      capacities.set(best, capacities.get(best)! + 1);
      left--;
    }
    return result(left, 0);
  }

  // « recalcul »
  let owed = 0;
  for (const p of def.postes)
    if (!isWeighted(p)) {
      budgets[p.id] = finished.has(p.id) ? doneOf(p.id) : start.budgets[p.id]! + addedOf(p.id);
      owed += Math.max(0, budgets[p.id]! - doneOf(p.id));
    }
  // Added units of a weighted post: owed first; what it has done fills them first.
  const wDone = (id: string) => Math.max(0, doneOf(id) - addedOf(id));
  for (const p of def.postes)
    if (isWeighted(p) && !finished.has(p.id)) owed += Math.max(0, addedOf(p.id) - doneOf(p.id));
  const forWeights = Math.max(0, capRem - owed);
  const manque = Math.max(0, owed - capRem);
  let active = def.postes.filter((p) => isWeighted(p) && !finished.has(p.id));
  for (const p of def.postes) if (isWeighted(p) && finished.has(p.id)) budgets[p.id] = doneOf(p.id);
  /** Budget of a weighted post given what its share brings: its added units, then the rest. */
  const weightedBudget = (id: string, share: number) => addedOf(id) + wDone(id) + share;
  // Set aside every post that already has its target, then share again.
  for (;;) {
    const sum = active.reduce((a, p) => a + p.poids!, 0);
    const pool = active.reduce((a, p) => a + wDone(p.id), 0) + forWeights;
    const over = active.filter((p) => (p.poids! / sum) * pool <= wDone(p.id) + EPSILON);
    if (over.length === 0 || over.length === active.length) {
      if (over.length === active.length) {
        for (const p of active) budgets[p.id] = weightedBudget(p.id, 0);
        active = [];
      }
      break;
    }
    for (const p of over) budgets[p.id] = weightedBudget(p.id, 0);
    active = active.filter((p) => !over.includes(p));
  }
  if (active.length === 0) return result(manque, forWeights);
  const sum = active.reduce((a, p) => a + p.poids!, 0);
  const pool = active.reduce((a, p) => a + wDone(p.id), 0) + forWeights;
  const receive = largestRemainder(
    active.map((p) => ({
      key: p.id,
      value: (p.poids! / sum) * pool - wDone(p.id),
      weight: p.poids!,
      index: def.postes.indexOf(p),
    })),
    forWeights,
  );
  for (const p of active) budgets[p.id] = weightedBudget(p.id, receive.get(p.id)!);
  return result(manque, 0);
}

/**
 * D.2 The indicative proposal of each day to come: what each post still
 * needs (budget − done), spread over the days left in proportion to their
 * capacity; each day rounded by largest remainder so that it adds up to its
 * capacity (the unneeded part is « libre »). Not a timetable.
 */
export function proposals(def: Definition, view: Outlook): Map<string, Record<string, number>> {
  const remaining = new Map(
    def.postes.map((p) => [p.id, Math.max(0, (view.budgets[p.id] ?? 0) - (view.done[p.id] ?? 0))]),
  );
  let capLeft = [...view.capacities.values()].reduce((a, b) => a + b, 0);
  const out = new Map<string, Record<string, number>>();
  for (const [day, cap] of view.capacities) {
    const need = [...remaining.values()].reduce((a, b) => a + b, 0);
    const denominator = Math.max(capLeft, need);
    const day_: Record<string, number> = {};
    if (cap > 0 && denominator > 0) {
      const shares: Share[] = def.postes.map((p, index) => ({
        key: p.id,
        value: (remaining.get(p.id)! * cap) / denominator,
        weight: p.poids ?? -1,
        index,
      }));
      shares.push({
        key: '',
        value: ((denominator - need) * cap) / denominator,
        weight: -2,
        index: 1e9,
      });
      const rounded = largestRemainder(shares, cap);
      for (const p of def.postes) {
        const n = Math.min(rounded.get(p.id)!, remaining.get(p.id)!);
        if (n > 0) day_[p.id] = n;
        remaining.set(p.id, remaining.get(p.id)! - n);
      }
    }
    out.set(day, day_);
    capLeft -= cap;
  }
  return out;
}

/** A banner on the répartition (never a blocking window). */
export interface Alert {
  kind: 'manque' | 'plafond' | 'avance' | 'erreur';
  texte: string;
  /** « plafond »: what Thomas may choose (nothing is applied by itself). */
  choix?: ('recalcul' | 'retirer')[];
}

/** One post as the page shows it today. */
export interface PostView {
  id: string;
  nom: string;
  poids?: number;
  dureeMinutes?: number;
  termine: boolean;
  /** Total to do, added units included. */
  budget: number;
  /** v0.56.1: units added with « +1 » (0 for a finished post). */
  ajoute: number;
  /** All units checked. */
  fait: number;
  reste: number;
  /** Proposed today, and checked today. */
  proposeAujourdhui: number;
  faitAujourdhui: number;
}

/** The whole state of a répartition on a day. */
export interface PlanView {
  aujourdhui: string;
  /** Before the start: a preview (nothing to check). After the end: closed. */
  phase: 'avant' | 'en-cours' | 'fini';
  mode: CatchUpMode;
  postes: PostView[];
  /** Days from today to the end: capacity (extras included) and proposal. */
  jours: { date: string; capacite: number; ajout: number; propose: Record<string, number> }[];
  total: { fait: number; reste: number; budget: number; libre: number };
  /** Units a day needed to finish, against the time a day on average. */
  rythme: { necessaire: number; disponible: number; joursRestants: number };
  alertes: Alert[];
}

/** The state of a répartition on `today` (D, E, F). */
export function planView(def: Definition, tracking: Tracking, today: string): PlanView {
  const asOf = today < def.debut ? def.debut : today > def.fin ? addDays(def.fin, 1) : today;
  const view = outlook(def, tracking, asOf);
  const props = proposals(def, view);
  const all = doneByPost(tracking);
  const onToday = doneByPost(tracking, undefined, today);
  const finished = new Set(tracking.termines.map((t) => t.poste));
  const todayProps = props.get(today) ?? {};
  const added = addedByPost(tracking);
  const postes: PostView[] = def.postes.map((p) => {
    const fait = all[p.id] ?? 0;
    const budget = finished.has(p.id) ? fait : (view.budgets[p.id] ?? 0);
    return {
      id: p.id,
      nom: p.nom,
      ...(p.poids !== undefined ? { poids: p.poids } : {}),
      ...(p.dureeMinutes !== undefined ? { dureeMinutes: p.dureeMinutes } : {}),
      termine: finished.has(p.id),
      budget,
      ajoute: finished.has(p.id) ? 0 : (added[p.id] ?? 0),
      fait,
      reste: Math.max(0, budget - fait),
      proposeAujourdhui: todayProps[p.id] ?? 0,
      faitAujourdhui: onToday[p.id] ?? 0,
    };
  });
  const jours = [...view.capacities].map(([date, capacite]) => ({
    date,
    capacite,
    ajout: view.extras.get(date) ?? 0,
    propose: props.get(date) ?? {},
  }));
  const reste = postes.reduce((a, p) => a + p.reste, 0);
  const capLeft = jours.reduce((a, j) => a + j.capacite, 0);
  const daysLeft = jours.filter((j) => j.capacite > 0).length;
  const alertes: Alert[] = [];
  if (view.erreur) alertes.push({ kind: 'erreur', texte: view.erreur });
  else if (view.manque > 0 && def.rattrapage === 'expansion' && ceilingUnits(def) !== null)
    alertes.push({
      kind: 'plafond',
      texte: `Ça ne rentre plus : il manque ${view.manque} unité${view.manque > 1 ? 's' : ''} (plafond de ${ceilingUnits(def)} par jour).`,
      choix: ['recalcul', 'retirer'],
    });
  else if (view.manque > 0)
    alertes.push({
      kind: 'manque',
      texte: `Il manque ${view.manque} unité${view.manque > 1 ? 's' : ''} : le temps des jours à venir ne suffit pas.`,
    });
  // F. Ahead: more done on the closed days than they proposed.
  const proposedClosed = tracking.jours.reduce(
    (a, j) => a + Object.values(j.propose).reduce((x, y) => x + y, 0),
    0,
  );
  const closed = new Set(tracking.jours.map((j) => j.date));
  const doneClosed = tracking.coches.filter((c) => closed.has(c.date)).length;
  if (!view.erreur && doneClosed > proposedClosed) {
    const ahead = doneClosed - proposedClosed;
    alertes.push({
      kind: 'avance',
      texte:
        def.rattrapage === 'recalcul'
          ? `En avance : ${ahead} unité${ahead > 1 ? 's' : ''} de plus que proposé ; le temps libéré est redistribué.`
          : `En avance : ${ahead} unité${ahead > 1 ? 's' : ''} de plus que proposé ; le temps des jours à venir diminue (jamais sous le temps de base).`,
    });
  }
  return {
    aujourdhui: today,
    phase: today < def.debut ? 'avant' : today > def.fin ? 'fini' : 'en-cours',
    mode: def.rattrapage,
    postes,
    jours,
    total: {
      fait: postes.reduce((a, p) => a + p.fait, 0),
      reste,
      budget: postes.reduce((a, p) => a + p.budget, 0),
      libre: view.libre,
    },
    rythme: {
      // Units a day, to one decimal (« 11,9 unités par jour, pour 12 disponibles »).
      necessaire: Math.round((daysLeft ? reste / daysLeft : reste) * 10) / 10,
      disponible: Math.round((daysLeft ? capLeft / daysLeft : 0) * 10) / 10,
      joursRestants: daysLeft,
    },
    alertes,
  };
}

/**
 * D.3 The day change: closes, in order, every day before `today` not closed
 * yet (its proposal frozen) and notes each catch-up in the history. Several
 * days without ToolBox: each one closed in turn. Returns the new tracking
 * (unchanged when there is nothing to close) and how many days were closed.
 */
export function closeDays(
  def: Definition,
  tracking: Tracking,
  today: string,
  now: string,
): { tracking: Tracking; closed: number } {
  const last = today > def.fin ? def.fin : addDays(today, -1);
  let day = tracking.cloture ? addDays(tracking.cloture, 1) : def.debut;
  if (day < def.debut) day = def.debut;
  if (day > last) return { tracking, closed: 0 };
  const next: Tracking = {
    ...tracking,
    jours: [...tracking.jours],
    historique: [...tracking.historique],
  };
  let closed = 0;
  for (; day <= last; day = addDays(day, 1)) {
    const before = outlook(def, next, day);
    const proposal = proposals(def, before).get(day) ?? {};
    next.jours = next.jours.filter((j) => j.date !== day);
    next.jours.push({ date: day, capacite: before.capacities.get(day) ?? 0, propose: proposal });
    next.cloture = day;
    closed++;
    const following = addDays(day, 1);
    if (following <= def.fin) {
      const after = outlook(def, next, following);
      const capOf = (o: Outlook) =>
        [...o.capacities.values()].reduce((a, b) => a + b, 0) - (o.capacities.get(day) ?? 0);
      next.historique.push({
        type: 'recalcul',
        le: now,
        date: following,
        mode: def.rattrapage,
        avant: before.budgets,
        apres: after.budgets,
        capaciteAvant: capOf(before),
        capaciteApres: capOf(after),
      });
    }
  }
  return { tracking: next, closed };
}

/** « 1 h 30 », « 2 h », « 30 min ». */
export function timeLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}` : `${m} min`;
}

/** « 3 unités (1 h 30) ». */
export function unitsLabel(units: number, unitMinutes: number): string {
  return `${units} unité${units > 1 ? 's' : ''} (${timeLabel(units * unitMinutes)})`;
}

/**
 * v0.56.1: why « −1 » cannot be done on a post right now, or null when it
 * can: the post has no added unit left, or its budget would fall below what
 * it has done already.
 */
export function removeAddedProblem(
  def: Definition,
  tracking: Tracking,
  poste: string,
  today: string,
): string | null {
  const post = def.postes.find((p) => p.id === poste);
  if (!post) return 'Poste introuvable.';
  if ((addedByPost(tracking)[poste] ?? 0) <= 0)
    return `« ${post.nom} » n’a plus d’unité ajoutée à retirer.`;
  const next: Tracking = {
    ...tracking,
    ajouts: [...(tracking.ajouts ?? []), { poste, unites: -1, le: '' }],
  };
  const after = planView(def, next, today).postes.find((p) => p.id === poste)!;
  if (after.budget < after.fait)
    return `« ${post.nom} » : ${after.fait} unités sont déjà faites, le total ne peut pas descendre en dessous.`;
  return null;
}
