// v0.53.5: the map and the favorites — a favorite is never in « +N autres »
// and keeps a readable arc; the way to a favorite is kept too; a « Discret »
// folder has no arc and is in no « +N autres », its files still in the totals.
// Both layouts: « Nombre de fichiers » / « Taille » (rings.ts) and « Équilibré ».
import { describe, expect, it } from 'vitest';
import {
  buildRings,
  FAVORITE_MIN_DEG,
  shareAngles,
  type RingArc,
  type RingNode,
} from '../shared/rings';
import {
  buildBalancedRings,
  favoriteDegOf,
  minDegOf,
  NOMINAL_SIZE,
  ringGeometry,
} from '../shared/rings-balanced';

function dir(
  rel: string,
  own: number,
  children: RingNode[] = [],
  more: Partial<RingNode> = {},
): RingNode {
  const totalFiles = own + children.reduce((n, c) => n + c.totalFiles, 0);
  return {
    id: `id:${rel}`,
    rel,
    name: rel.split('/').pop() || 'racine',
    files: own,
    bytes: own * 10,
    totalFiles,
    totalBytes: totalFiles * 10,
    project: null,
    children,
    ...more,
  };
}
const span = (a: RingArc) => a.end - a.start;
const ring = (arcs: RingArc[], d: number) => arcs.filter((a) => a.depth === d);
const sum = (arcs: RingArc[]) => arcs.reduce((n, a) => n + span(a), 0);
const g = ringGeometry(NOMINAL_SIZE, 3);

/** Ten big folders and a tiny « Synthèses » (3 files among 100 000). */
const bigAndTiny = (favorite: boolean) =>
  dir('', 0, [
    ...Array.from({ length: 10 }, (_, i) => dir(`Gros${i}`, 10_000)),
    dir('Synthèses', 3, [], favorite ? { favorite: true } : {}),
    dir('Petit', 2),
  ]);

describe('favoris : « Nombre de fichiers » et « Taille »', () => {
  it('un favori minuscule parmi de gros dossiers : son arc, jamais dans « +N autres »', () => {
    const before = buildRings(bigAndTiny(false), { depth: 3, by: 'count' });
    expect(before.find((a) => a.rel === 'Synthèses')).toBeUndefined();
    expect(before.find((a) => a.kind === 'others')?.grouped).toBe(2);

    const arcs = buildRings(bigAndTiny(true), { depth: 3, by: 'count' });
    const fav = arcs.find((a) => a.rel === 'Synthèses')!;
    expect(fav.kind).toBe('dir');
    expect(fav.favorite).toBe(true);
    expect(span(fav)).toBeGreaterThanOrEqual(FAVORITE_MIN_DEG - 1e-9);
    // « Petit » alone is small: it keeps its own arc (one small folder is never grouped).
    expect(arcs.some((a) => a.kind === 'others')).toBe(false);
    // The others share what is left: the ring still makes 360°.
    expect(sum(ring(arcs, 1))).toBeCloseTo(360, 9);
    for (const a of ring(arcs, 1)) expect(span(a)).toBeGreaterThan(0);
  });

  it('plusieurs favoris : chacun son arc minimal, les autres se partagent le reste', () => {
    const center = dir('', 0, [
      ...Array.from({ length: 6 }, (_, i) => dir(`Gros${i}`, 10_000)),
      ...['A', 'B', 'C'].map((n) => dir(`Fav${n}`, 1, [], { favorite: true })),
      dir('x', 1),
      dir('y', 1),
    ]);
    for (const by of ['count', 'size'] as const) {
      const arcs = buildRings(center, { depth: 3, by });
      const favs = arcs.filter((a) => a.favorite);
      expect(favs.map((a) => a.rel).sort()).toEqual(['FavA', 'FavB', 'FavC']);
      for (const f of favs) expect(span(f)).toBeCloseTo(FAVORITE_MIN_DEG, 6);
      expect(arcs.find((a) => a.kind === 'others')?.grouped).toBe(2);
      expect(sum(ring(arcs, 1))).toBeCloseTo(360, 9);
    }
  });

  it('un favori vide (0 fichier) a quand même son arc', () => {
    const center = dir('', 0, [dir('Gros', 1000), dir('Vide', 0, [], { favorite: true })]);
    const arcs = buildRings(center, { depth: 3, by: 'count' });
    expect(span(arcs.find((a) => a.rel === 'Vide')!)).toBeCloseTo(FAVORITE_MIN_DEG, 6);
  });

  it('le chemin vers un favori plus profond n’est pas regroupé non plus', () => {
    const center = dir('', 0, [
      ...Array.from({ length: 10 }, (_, i) => dir(`Gros${i}`, 10_000)),
      dir('Cours', 0, [dir('Cours/Thermo', 2, [], { favorite: true })], { holdsFavorite: true }),
      dir('Petit', 1),
      dir('Petit2', 1),
    ]);
    const arcs = buildRings(center, { depth: 3, by: 'count' });
    expect(arcs.find((a) => a.rel === 'Cours')).toBeDefined();
    expect(arcs.find((a) => a.rel === 'Cours/Thermo')?.favorite).toBe(true);
  });

  it('favori dans un projet non découpé : le projet garde son arc, rien n’est découpé', () => {
    const center = dir('', 0, [
      ...Array.from({ length: 10 }, (_, i) => dir(`Gros${i}`, 10_000)),
      dir('site', 4, [], { project: '.git', holdsFavorite: true }),
      dir('Petit', 1),
      dir('Petit2', 1),
    ]);
    const arcs = buildRings(center, { depth: 3, by: 'count' });
    const project = arcs.find((a) => a.rel === 'site')!;
    expect(project.project).toBe('.git');
    expect(span(project)).toBeGreaterThanOrEqual(FAVORITE_MIN_DEG - 1e-9);
    expect(arcs.some((a) => a.parent === 'site')).toBe(false);
    // Balanced too: the project stays out of « +N ».
    const many = dir('', 0, [
      ...Array.from({ length: 120 }, (_, i) => dir(`d${String(i).padStart(3, '0')}`, 1)),
      dir('zz-site', 4, [], { project: '.git', holdsFavorite: true }),
    ]);
    const bal = buildBalancedRings(many, g);
    expect(bal.find((a) => a.rel === 'zz-site')).toBeDefined();
    expect(bal.find((a) => a.kind === 'others')?.members?.some((m) => m.rel === 'zz-site')).toBe(
      false,
    );
  });

  it('« Discret » : pas d’arc, pas dans « +N », ses fichiers restent dans le total', () => {
    const center = dir('', 0, [
      dir('Cours', 100),
      dir('FL Studio', 5000, [], { quiet: true }),
      dir('a', 1),
      dir('b', 1),
    ]);
    expect(center.totalFiles).toBe(5102);
    const arcs = buildRings(center, { depth: 3, by: 'count' });
    expect(arcs.find((a) => a.rel === 'FL Studio')).toBeUndefined();
    expect(arcs.filter((a) => a.kind === 'others').every((a) => a.grouped === 2)).toBe(true);
    // Its place goes to the others: the ring still makes 360°.
    expect(sum(ring(arcs, 1))).toBeCloseTo(360, 9);
    const bal = buildBalancedRings(center, g);
    expect(bal.find((a) => a.rel === 'FL Studio')).toBeUndefined();
    expect(sum(ring(bal, 1))).toBeCloseTo(360, 9);
  });
});

describe('favoris : « Équilibré »', () => {
  it('un favori a un arc plus large que le minimum (son étoile), jamais dans « +N »', () => {
    // 120 folders at the top: the last resort groups them; « zz-Synthèses » would be.
    const names = Array.from({ length: 120 }, (_, i) => `d${String(i).padStart(3, '0')}`);
    const plain = dir('', 0, [...names.map((n) => dir(n, 1)), dir('zz-Synthèses', 1)]);
    const before = buildBalancedRings(plain, g);
    const others = before.find((a) => a.kind === 'others')!;
    expect(others.members?.some((m) => m.rel === 'zz-Synthèses')).toBe(true);

    const fav = dir('', 0, [
      ...names.map((n) => dir(n, 1)),
      dir('zz-Synthèses', 1, [], { favorite: true }),
    ]);
    const arcs = buildBalancedRings(fav, g);
    const star = arcs.find((a) => a.rel === 'zz-Synthèses')!;
    expect(star.favorite).toBe(true);
    expect(span(star)).toBeGreaterThanOrEqual(favoriteDegOf(1, g) - 1e-6);
    expect(favoriteDegOf(1, g)).toBeGreaterThan(minDegOf(1, g));
    const group = arcs.find((a) => a.kind === 'others')!;
    expect(group.members?.some((m) => m.rel === 'zz-Synthèses')).toBe(false);
    // Everyone still has a place: kept arcs + the grouped ones = all the folders.
    const kept = ring(arcs, 1).filter((a) => a.kind === 'dir').length;
    expect(kept + group.grouped).toBe(121);
    expect(sum(ring(arcs, 1))).toBeCloseTo(360, 6);
  });

  it('plus de favoris que de place : tous gardés, partagés, l’anneau fait 360°', () => {
    const center = dir(
      '',
      0,
      Array.from({ length: 80 }, (_, i) =>
        dir(`f${String(i).padStart(2, '0')}`, 1, [], { favorite: true }),
      ),
    );
    const arcs = buildBalancedRings(center, g);
    expect(arcs.filter((a) => a.favorite)).toHaveLength(80);
    expect(arcs.some((a) => a.kind === 'others')).toBe(false);
    expect(sum(ring(arcs, 1))).toBeCloseTo(360, 6);
  });

  it('les anneaux sont retirés d’abord dans les branches sans favori', () => {
    const deep = (base: string, n: number) =>
      Array.from({ length: n }, (_, i) => dir(`${base}/s${i}`, 1, [dir(`${base}/s${i}/t`, 1)]));
    const center = dir('', 0, [
      dir('A', 0, deep('A', 40)),
      dir('B', 0, [dir('B/Synthèses', 1, [dir('B/Synthèses/x', 1)], { favorite: true })], {
        holdsFavorite: true,
      }),
    ]);
    const arcs = buildBalancedRings(center, g);
    // The favorite's branch is whole; A was cut.
    expect(arcs.find((a) => a.rel === 'B/Synthèses/x')).toBeDefined();
    expect(
      arcs.find((a) => a.rel === 'A')?.cut || arcs.some((a) => a.rel.startsWith('A/') && a.cut),
    ).toBe(true);
  });
});

describe('shareAngles', () => {
  it('relève les gardés au plancher et répartit le reste en proportion', () => {
    const a = shareAngles(
      [
        { value: 90, kept: false },
        { value: 9, kept: false },
        { value: 1, kept: true },
      ],
      360,
      12,
    );
    expect(a[2]).toBeCloseTo(12, 9);
    expect(a[0]! + a[1]! + a[2]!).toBeCloseTo(360, 9);
    expect(a[0]! / a[1]!).toBeCloseTo(10, 9);
  });
});
