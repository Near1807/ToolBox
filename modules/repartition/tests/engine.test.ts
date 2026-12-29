import { describe, expect, it } from 'vitest';
import {
  closeDays,
  largestRemainder,
  outlook,
  planView,
  proposals,
  startPlan,
} from '../shared/engine';
import { emptyTracking, type Check, type Definition, type Tracking } from '../shared/types';

/** The reference example: 10 days × 240 min, unit 30 → 80 units. */
function reference(over: Partial<Definition> = {}): Definition {
  return {
    nom: 'Référence',
    debut: '2027-01-04',
    fin: '2027-01-13',
    uniteMinutes: 30,
    minutesParJour: 240,
    jours: [],
    plafondMinutesParJour: null,
    rattrapage: 'recalcul',
    postes: [
      { id: 'A', nom: 'A', poids: 2 },
      { id: 'B', nom: 'B', poids: 1 },
      { id: 'C', nom: 'C', poids: 1 },
      { id: 'S', nom: 'Sport', dureeMinutes: 600 },
    ],
    ...over,
  };
}

let n = 0;
function checks(date: string, poste: string, count: number): Check[] {
  return Array.from({ length: count }, () => ({
    id: `c${++n}`,
    poste,
    date,
    le: `${date}T10:00:00.000Z`,
    source: 'clic' as const,
  }));
}
function tracking(...lists: Check[][]): Tracking {
  return { ...emptyTracking('2027-01-01T00:00:00.000Z'), coches: lists.flat() };
}
const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

describe('starting calculation (C)', () => {
  it('reference: Sport 20, A 30, B 15, C 15', () => {
    const start = startPlan(reference());
    expect(start.total).toBe(80);
    expect(start.budgets).toEqual({ S: 20, A: 30, B: 15, C: 15 });
    expect(start.erreur).toBeNull();
  });

  it('durations only: the rest is free', () => {
    const start = startPlan(reference({ postes: [{ id: 'S', nom: 'Sport', dureeMinutes: 600 }] }));
    expect(start).toMatchObject({ budgets: { S: 20 }, libre: 60, erreur: null });
  });

  it('durations above the total time: said, and the rest is not calculated', () => {
    const start = startPlan(
      reference({
        postes: [
          { id: 'A', nom: 'A', poids: 1 },
          { id: 'S', nom: 'Sport', dureeMinutes: 3000 },
        ],
      }),
    );
    expect(start.erreur).toBe(
      'Les durées données (100 unités) dépassent le temps total (80 unités) : le reste n’est pas calculé.',
    );
    expect(start.budgets.A).toBe(0);
  });

  it('largest remainder: always the exact total; ties → bigger weight, then list order', () => {
    const r = largestRemainder(
      [
        { key: 'x', value: 1.5, weight: 1, index: 0 },
        { key: 'y', value: 1.5, weight: 3, index: 1 },
        { key: 'z', value: 1.5, weight: 1, index: 2 },
        { key: 'w', value: 1.5, weight: 1, index: 3 },
      ],
      6,
    );
    expect(Object.fromEntries(r)).toEqual({ x: 2, y: 2, z: 1, w: 1 });
    // Many random cases: the sum is always exact.
    for (let k = 0; k < 200; k++) {
      const weights = Array.from({ length: 1 + (k % 7) }, (_, i) => 0.1 + ((k * 7 + i * 13) % 17));
      const def = reference({
        minutesParJour: 30 * (1 + (k % 11)),
        postes: weights.map((w, i) => ({ id: `p${i}`, nom: `p${i}`, poids: w })),
      });
      const start = startPlan(def);
      expect(sum(start.budgets)).toBe(start.total);
    }
  });
});

describe('recalcul (E)', () => {
  it('reference, day 2 after A 2 on day 1: A 27, B 14, C 13, Sport 20', () => {
    const def = reference();
    const view = outlook(def, tracking(checks('2027-01-04', 'A', 2)), '2027-01-05');
    // 9 days × 8 = 72 units; Sport owes 20 → 52 for the weights; targets on 54: A 27, B 13.5, C 13.5.
    expect([...view.capacities.values()].reduce((a, b) => a + b, 0)).toBe(72);
    // B and C have the same remainder and weight: B first (order of the list).
    expect(view.budgets).toEqual({ S: 20, A: 27, B: 14, C: 13 });
    expect(view.manque).toBe(0);
  });

  it('a post past its target gets nothing more; its share goes to the others by weight', () => {
    const def = reference();
    // Day 1: B did 20 (target would be ~13.5 after day 1).
    const view = outlook(def, tracking(checks('2027-01-04', 'B', 20)), '2027-01-05');
    // 72 left, Sport 20 owed → 52; pool on A,B,C = 72: B target 18 < 20 → set aside (budget 20).
    // Then A, C share 52 by 2:1 → 34.67 / 17.33 → 35 / 17.
    expect(view.budgets).toEqual({ S: 20, A: 35, B: 20, C: 17 });
    expect(sum(view.budgets)).toBe(20 + 72);
  });

  it('marked finished: its rest is released to the others', () => {
    const def = reference();
    const t = tracking(checks('2027-01-04', 'A', 2));
    t.termines = [{ poste: 'A', le: '2027-01-04T20:00:00.000Z' }];
    const view = outlook(def, t, '2027-01-05');
    expect(view.budgets).toEqual({ S: 20, A: 2, B: 26, C: 26 });
  });

  it('weight changed on the way: past days unchanged, the rest recalculated', () => {
    const def = reference();
    const t = tracking(checks('2027-01-04', 'A', 8));
    const changed = reference({
      postes: [
        { id: 'A', nom: 'A', poids: 1 },
        { id: 'B', nom: 'B', poids: 1 },
        { id: 'C', nom: 'C', poids: 1 },
        { id: 'S', nom: 'Sport', dureeMinutes: 600 },
      ],
    });
    // pool 8 + 52 = 60 → A 2/4 × 60 = 30.
    expect(outlook(def, t, '2027-01-05').budgets.A).toBe(30);
    const after = outlook(changed, t, '2027-01-05');
    // pool 8 + 52 = 60 → 20 each: A gets 12 more, B and C 20.
    expect(after.budgets).toEqual({ S: 20, A: 20, B: 20, C: 20 });
    expect(after.done).toEqual({ A: 8 });
  });

  it('durations owed above the time left: missing units, no time for the weights', () => {
    const def = reference({
      postes: [
        { id: 'A', nom: 'A', poids: 1 },
        { id: 'S', nom: 'S', dureeMinutes: 2400 },
      ],
    });
    // 80 units of sport over 80: on day 2 nothing done → 80 owed for 72.
    const view = outlook(def, tracking(), '2027-01-05');
    expect(view.manque).toBe(8);
    expect(view.budgets.A).toBe(0);
  });
});

describe('expansion (E)', () => {
  it('reference: 78 to do for 72 → one unit on each of the next 6 days', () => {
    const def = reference({ rattrapage: 'expansion' });
    const view = outlook(def, tracking(checks('2027-01-04', 'A', 2)), '2027-01-05');
    expect(view.budgets).toEqual({ S: 20, A: 30, B: 15, C: 15 });
    expect([...view.extras]).toEqual([
      ['2027-01-05', 1],
      ['2027-01-06', 1],
      ['2027-01-07', 1],
      ['2027-01-08', 1],
      ['2027-01-09', 1],
      ['2027-01-10', 1],
    ]);
    expect(view.manque).toBe(0);
  });

  it('ceiling of 9 a day: a full day is skipped and the units move on', () => {
    // Day 2 already at 9 (its own time): it cannot take one more.
    const def = reference({
      rattrapage: 'expansion',
      plafondMinutesParJour: 270,
      jours: [{ date: '2027-01-05', minutes: 270 }],
    });
    const view = outlook(def, tracking(checks('2027-01-04', 'A', 2)), '2027-01-05');
    // 81 units in all (day 2 has 9); 79 to do for 73 → 6 added, from day 3 on.
    expect(view.extras.get('2027-01-05')).toBeUndefined();
    expect([...view.extras.keys()]).toEqual([
      '2027-01-06',
      '2027-01-07',
      '2027-01-08',
      '2027-01-09',
      '2027-01-10',
      '2027-01-11',
    ]);
  });

  it('ceiling too low: stops and says how many units are missing, with the two choices', () => {
    const def = reference({ rattrapage: 'expansion', plafondMinutesParJour: 270 });
    // Nothing done on 2 days → 80 to do for 64 (8 days × 8); ceiling 9 → at most +8.
    const t = tracking();
    const view = outlook(def, t, '2027-01-06');
    expect(view.manque).toBe(8);
    const page = planView(def, t, '2027-01-06');
    expect(page.alertes).toContainEqual({
      kind: 'plafond',
      texte: 'Ça ne rentre plus : il manque 8 unités (plafond de 9 par jour).',
      choix: ['recalcul', 'retirer'],
    });
  });

  it('ahead: the time of the days to come goes back to the base, never below', () => {
    const def = reference({ rattrapage: 'expansion' });
    const view = outlook(def, tracking(checks('2027-01-04', 'A', 12)), '2027-01-05');
    expect(view.extras.size).toBe(0);
    expect([...view.capacities.values()].every((c) => c === 8)).toBe(true);
    expect(view.libre).toBe(4);
  });
});

describe('proposal of the day (D.2)', () => {
  it('each day adds up to its capacity; each post gets all it needs', () => {
    const def = reference();
    const view = outlook(def, tracking(checks('2027-01-04', 'A', 2)), '2027-01-05');
    const days = proposals(def, view);
    for (const [day, p] of days) expect(sum(p)).toBe(view.capacities.get(day));
    const total: Record<string, number> = {};
    for (const p of days.values())
      for (const [k, v] of Object.entries(p)) total[k] = (total[k] ?? 0) + v;
    expect(total).toEqual({ S: 20, A: 25, B: 14, C: 13 });
  });

  it('a répartition in the future is calculated now (preview), nothing to check', () => {
    const page = planView(reference(), tracking(), '2026-12-29');
    expect(page.phase).toBe('avant');
    expect(page.jours).toHaveLength(10);
    expect(page.postes.map((p) => p.budget)).toEqual([30, 15, 15, 20]);
    expect(page.postes.every((p) => p.proposeAujourdhui === 0)).toBe(true);
  });

  it('only durations: the free time shows', () => {
    const def = reference({ postes: [{ id: 'S', nom: 'Sport', dureeMinutes: 600 }] });
    const page = planView(def, tracking(), '2027-01-04');
    expect(page.total.libre).toBe(60);
    expect(page.jours[0]!.propose).toEqual({ S: 2 });
  });
});

describe('day change (D.3, D.4)', () => {
  it('several days without ToolBox: each missed day is closed in order', () => {
    const def = reference();
    const t = tracking(checks('2027-01-04', 'A', 2));
    const { tracking: next, closed } = closeDays(def, t, '2027-01-07', '2027-01-07T08:00:00.000Z');
    expect(closed).toBe(3);
    expect(next.cloture).toBe('2027-01-06');
    expect(next.jours.map((j) => j.date)).toEqual(['2027-01-04', '2027-01-05', '2027-01-06']);
    expect(next.historique.map((h) => h.type === 'recalcul' && h.date)).toEqual([
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
    ]);
    const first = next.historique[0]!;
    expect(first).toMatchObject({
      avant: { A: 30, B: 15, C: 15, S: 20 },
      apres: { A: 27, B: 14, C: 13, S: 20 },
    });
    // Closing again changes nothing.
    expect(closeDays(def, next, '2027-01-07', 'x').closed).toBe(0);
  });

  it('correcting a past day: the days to come are recalculated, past days keep what they had', () => {
    const def = reference();
    const t = closeDays(def, tracking(), '2027-01-05', 'x').tracking;
    const frozen = structuredClone(t.jours);
    const before = planView(def, t, '2027-01-05');
    const corrected = { ...t, coches: [...t.coches, ...checks('2027-01-04', 'B', 3)] };
    const after = planView(def, corrected, '2027-01-05');
    expect(after.postes.find((p) => p.id === 'B')!.fait).toBe(3);
    expect(after.jours).not.toEqual(before.jours);
    expect(corrected.jours).toEqual(frozen);
  });

  it('a check today does not change today’s proposal (the day stays open until midnight)', () => {
    const def = reference();
    const t = tracking();
    const before = planView(def, t, '2027-01-04');
    const after = planView(def, { ...t, coches: checks('2027-01-04', 'A', 3) }, '2027-01-04');
    expect(after.postes.map((p) => p.proposeAujourdhui)).toEqual(
      before.postes.map((p) => p.proposeAujourdhui),
    );
    expect(after.postes[0]!.faitAujourdhui).toBe(3);
  });
});
