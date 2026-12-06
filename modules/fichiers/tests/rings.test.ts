// v0.52.3: the rings map — the pure arc function (360°, the files' gray arc,
// « +N autres », depth 2 to 4, projects never split) and the route (totals
// equal to a direct count, masked folders left out, nothing written).
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestHost } from '@hub/sdk/testing';
import type { RingsDto } from '../backend/rings-data';
import { buildRings, clampDepth, type RingArc, type RingNode } from '../shared/rings';
import { API, fichiersHub, idle, ok, snapshot, type FichiersHub } from './helpers';
import { testTree } from './scan-tree';

/** A folder node: `own` files of 10 bytes each, its children summed. */
function dir(rel: string, own: number, children: RingNode[] = [], project: string | null = null) {
  const name = rel.split('/').pop() || 'racine';
  const totalFiles = own + children.reduce((n, c) => n + c.totalFiles, 0);
  return {
    id: `id:${rel}`,
    rel,
    name,
    files: own,
    bytes: own * 10,
    totalFiles,
    totalBytes: totalFiles * 10,
    project,
    children,
  } satisfies RingNode;
}

const ring = (arcs: RingArc[], depth: number) => arcs.filter((a) => a.depth === depth);
const sum = (arcs: RingArc[]) => arcs.reduce((n, a) => n + (a.end - a.start), 0);

describe('anneaux : la fonction des arcs', () => {
  const center = dir('', 5, [
    dir('A', 10, [dir('A/a1', 30, [dir('A/a1/x', 5, [dir('A/a1/x/y', 5)])]), dir('A/a2', 10)]),
    dir('B', 200),
    dir('P', 1, [dir('P/src', 9)], '.git'),
    // Five tiny folders (under 2° each) and an empty one: grouped.
    ...[1, 2, 3, 4, 5].map((i) => dir(`t${i}`, 0, [dir(`t${i}/z`, 0)])),
    dir('vide', 0),
  ]);
  // The tiny ones: one file each (1.3° of 360 for 280 files).
  center.children.slice(3, 8).forEach((c) => {
    c.files = 1;
    c.totalFiles = 1;
    c.bytes = c.totalBytes = 10;
  });
  center.totalFiles = 5 + 60 + 200 + 10 + 5;
  center.totalBytes = center.totalFiles * 10;

  it('360° au premier anneau, l’arc gris des fichiers directs, « +N autres », projets non découpés', () => {
    const arcs = buildRings(center, { depth: 3, by: 'count' });
    const first = ring(arcs, 1);
    expect(sum(first)).toBeCloseTo(360, 9);
    expect(first.at(-1)!.end).toBe(360);
    // Angles follow the files: B (200 of 280).
    const b = first.find((a) => a.rel === 'B')!;
    expect(b.end - b.start).toBeCloseTo((200 / 280) * 360, 9);
    // The center's own files: one neutral arc, last.
    const files = first.find((a) => a.kind === 'files')!;
    expect(files).toMatchObject({ hue: null, files: 5, rel: '' });
    expect(first.at(-1)).toBe(files);
    // The small folders and the empty one: one « +6 autres » arc.
    const others = first.find((a) => a.kind === 'others')!;
    expect(others).toMatchObject({ grouped: 6, name: '+6 autres', files: 5 });
    expect(arcs.some((a) => a.rel.startsWith('t1/'))).toBe(false);
    // A project: one arc, never split.
    expect(first.find((a) => a.rel === 'P')).toMatchObject({ project: '.git' });
    expect(arcs.some((a) => a.rel.startsWith('P/'))).toBe(false);
    // Each ring's children cover exactly their parent's angle.
    const a = first.find((x) => x.rel === 'A')!;
    const under = arcs.filter((x) => x.parent === 'A');
    expect(sum(under)).toBeCloseTo(a.end - a.start, 9);
    expect(under[0]!.start).toBe(a.start);
    // Hues: one per direct child of the center, inherited deeper.
    expect(new Set(first.filter((x) => x.kind === 'dir').map((x) => x.hue)).size).toBe(3);
    expect(under.filter((x) => x.kind === 'dir').every((x) => x.hue === a.hue)).toBe(true);
    // Keys unique.
    expect(new Set(arcs.map((x) => x.key)).size).toBe(arcs.length);
  });

  it('profondeur 2 à 4 (bornée), taille au lieu du nombre', () => {
    for (const d of [2, 3, 4]) {
      const arcs = buildRings(center, { depth: d, by: 'count' });
      expect(Math.max(...arcs.map((a) => a.depth))).toBe(d);
    }
    expect(clampDepth(9)).toBe(4);
    expect(clampDepth(1)).toBe(2);
    expect(Math.max(...buildRings(center, { depth: 7, by: 'count' }).map((a) => a.depth))).toBe(4);

    const heavy = dir('', 0, [dir('lourd', 1), dir('leger', 9)]);
    heavy.children[0]!.bytes = heavy.children[0]!.totalBytes = 9000;
    heavy.totalBytes = 9090;
    const bySize = ring(buildRings(heavy, { depth: 2, by: 'size' }), 1);
    const byCount = ring(buildRings(heavy, { depth: 2, by: 'count' }), 1);
    const span = (arcs: RingArc[], rel: string) => {
      const x = arcs.find((a) => a.rel === rel)!;
      return x.end - x.start;
    };
    expect(span(bySize, 'lourd')).toBeGreaterThan(300);
    expect(span(byCount, 'lourd')).toBeLessThan(40);
    expect(sum(bySize)).toBeCloseTo(360, 9);
  });

  it('un dossier vide : aucun arc', () => {
    expect(buildRings(dir('', 0), { depth: 3, by: 'count' })).toEqual([]);
  });
});

const ENV = ['OneDrive', 'OneDriveCommercial', 'OneDriveConsumer'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const open: FichiersHub[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
  for (const k of ENV)
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
});

/** A direct count on the disk: files under `dir` (dot names and links left out, as the scan does). */
function countOnDisk(dir: string): { n: number; b: number } {
  let n = 0;
  let b = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const c = countOnDisk(p);
      n += c.n;
      b += c.b;
    } else {
      n++;
      b += statSync(p).size;
    }
  }
  return { n, b };
}

describe('anneaux : la route', () => {
  it('totaux = un comptage direct sur le disque ; dossiers masqués et recréables absents ; rien d’écrit', async () => {
    for (const k of ENV) delete process.env[k];
    const tree = testTree();
    mkdirSync(path.join(tree.root, 'Cours', 'Masqué'), { recursive: true });
    writeFileSync(path.join(tree.root, 'Cours', 'Masqué', 'secret.txt'), 'secret');
    const w = await fichiersHub({ host: createTestHost({ knownFolder: () => null }) });
    open.push(w);
    const rootId = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: tree.root })).id;
    await ok(w, 'POST', `${API}/scan`, {});
    await idle(w);
    const before = snapshot(tree.root);

    const rings = await ok<RingsDto>(
      w,
      'GET',
      `${API}/rings?root=${rootId}&rel=Cours&depth=3&by=count`,
    );
    const disk = countOnDisk(path.join(tree.root, 'Cours'));
    expect(disk.n).toBeGreaterThanOrEqual(3);
    expect(rings.files).toBe(disk.n);
    expect(rings.bytes).toBe(disk.b);
    // The first ring adds up to the center, in files and in degrees.
    const first = rings.arcs.filter((a) => a.depth === 1);
    expect(first.reduce((n, a) => n + a.files, 0)).toBe(rings.files);
    expect(first.reduce((n, a) => n + a.end - a.start, 0)).toBeCloseTo(360, 9);
    const thermo = rings.arcs.find((a) => a.rel === 'Cours/Thermo')!;
    expect(thermo.files).toBe(countOnDisk(path.join(tree.root, 'Cours', 'Thermo')).n);
    expect(rings.crumbs.map((c) => c.rel)).toEqual(['', 'Cours']);
    expect(rings.parentRel).toBe('');

    // « Ne pas afficher ni scanner »: the folder and its files leave the rings.
    await ok(w, 'POST', `${API}/hidden`, { rootId, rel: 'Cours/Masqué' });
    const after = await ok<RingsDto>(w, 'GET', `${API}/rings?root=${rootId}&rel=Cours&depth=3`);
    expect(after.arcs.some((a) => a.rel === 'Cours/Masqué')).toBe(false);
    expect(after.files).toBe(disk.n - 1);
    // The recreatable folders (node_modules, .git…) are absent; a project is one arc.
    const top = await ok<RingsDto>(w, 'GET', `${API}/rings?root=${rootId}&depth=4`);
    expect(top.arcs.some((a) => /node_modules|\.git|\.cache/.test(a.rel))).toBe(false);
    expect(top.arcs.find((a) => a.rel === 'Projets/site')?.project).toBeTruthy();
    expect(top.arcs.some((a) => a.rel.startsWith('Projets/site/'))).toBe(false);
    expect(top.parentRel).toBeNull();
    // Size instead of count: the same arcs' files, other angles.
    const bySize = await ok<RingsDto>(w, 'GET', `${API}/rings?root=${rootId}&by=size&depth=2`);
    expect(bySize.by).toBe('size');
    expect(bySize.bytes).toBe(top.bytes);
    // v0.53.3: « Équilibré » by default — no files' arc, the tree for the page, the files here in the center.
    expect(top.by).toBe('balanced');
    expect(top.tree?.rel).toBe('');
    expect(top.arcs.some((a) => a.kind === 'files')).toBe(false);
    const cours = await ok<RingsDto>(w, 'GET', `${API}/rings?root=${rootId}&rel=Cours&depth=3`);
    expect(cours.ownFiles).toBe(
      readdirSync(path.join(tree.root, 'Cours'), { withFileTypes: true }).filter(
        (e) => e.isFile() && !e.name.startsWith('.'),
      ).length,
    );
    expect(rings.by).toBe('count');
    expect(snapshot(tree.root)).toEqual(before);
  });
});
