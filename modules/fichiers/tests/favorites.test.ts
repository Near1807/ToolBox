// v0.53.5: Favoris and « Discret » through the routes — the order of the row,
// a favorite that follows its element (renamed by ToolBox, moved outside
// ToolBox and found again by the labels' anchor), « Introuvable » never taken
// off without a click, never both favorite and « Discret », the map (a tiny
// favorite out of « +N autres », « Discret » without arc but in the totals,
// shown again with « afficher les dossiers cachés »), the search still finding
// a « Discret » file. Thomas's folders are identical before and after.
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestHost } from '@hub/sdk/testing';
import type { RingsDto } from '../shared/rings';
import type {
  FavoriteDto,
  FolderDto,
  FolderNodeDto,
  LabelPendingDto,
  QuietDto,
} from '../shared/scan-types';
import type { NameSearchDto } from '../shared/search';
import { API, fichiersHub, idle, ok, snapshot, type FichiersHub } from './helpers';

const open: FichiersHub[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
});

async function world() {
  const w = await fichiersHub({ host: createTestHost({ knownFolder: () => null }) });
  open.push(w);
  return w;
}
const write = (file: string, text: string, mtime = new Date('2026-03-04T10:00:00Z')) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  utimesSync(file, mtime, mtime);
};
async function scanAll(w: FichiersHub) {
  await ok(w, 'POST', `${API}/scan`, {});
  await idle(w);
  await new Promise((r) => setTimeout(r, 30));
}
async function entryId(w: FichiersHub, root: string, rel: string): Promise<string> {
  const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const f = await ok<FolderDto>(
    w,
    'GET',
    `${API}/folder?root=${root}&rel=${encodeURIComponent(parent)}`,
  );
  const e = f.entries.find((x) => x.name === rel.split('/').pop());
  if (!e) throw new Error(`${rel} absent : ${f.entries.map((x) => x.name).join(', ')}`);
  return e.id;
}
const star = (w: FichiersHub, entryId: string, on = true) =>
  ok<{ changed: boolean; other: boolean; favorites: FavoriteDto[] }>(
    w,
    'POST',
    `${API}/favorites`,
    {
      entryId,
      on,
    },
  );
const quiet = (w: FichiersHub, entryId: string, on = true) =>
  ok<{ changed: boolean; other: boolean }>(w, 'POST', `${API}/marks/quiet`, { entryId, on });
const favorites = (w: FichiersHub) => ok<FavoriteDto[]>(w, 'GET', `${API}/favorites`);

describe('favoris : la rangée, l’ordre, Retirer', () => {
  it('dossier et fichier, ordre de la liste, Monter, Retirer puis Annuler à la même place', async () => {
    const a = mkdtempSync(path.join(tmpdir(), 'fav-'));
    write(path.join(a, 'Cours', 'Synthèses', 'thermo.pdf'), 'synthèse');
    write(path.join(a, 'Programmation', 'main.py'), 'print(1)');
    write(path.join(a, 'todo.txt'), 'à faire');
    const w = await world();
    const r = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: a })).id;
    await scanAll(w);
    const before = snapshot(a);
    const syn = await entryId(w, r, 'Cours/Synthèses');
    const prog = await entryId(w, r, 'Programmation');
    const todo = await entryId(w, r, 'todo.txt');
    expect((await star(w, syn)).changed).toBe(true);
    await star(w, prog);
    await star(w, todo);
    expect((await star(w, todo)).changed).toBe(false); // already: nothing twice
    let list = await favorites(w);
    expect(list.map((f) => [f.name, f.dir, f.missing])).toEqual([
      ['Synthèses', true, false],
      ['Programmation', true, false],
      ['todo.txt', false, false],
    ]);
    expect(list[0]!.rel).toBe('Cours/Synthèses');
    expect(list[0]!.path).toBe(path.join(a, 'Cours', 'Synthèses'));

    // The star in the list and in the tree.
    const top = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${r}&rel=`);
    expect(top.entries.find((e) => e.name === 'todo.txt')?.favorite).toBe(true);
    expect(top.entries.find((e) => e.name === 'Cours')?.favorite).toBe(false);
    const tree = await ok<FolderNodeDto[]>(w, 'GET', `${API}/tree?reveal=${r}/Cours`);
    expect(tree.find((n) => n.rel === 'Cours/Synthèses')?.favorite).toBe(true);

    // Monter: the new order is the row's.
    const ids = list.map((f) => f.id);
    await ok(w, 'POST', `${API}/favorites/order`, { ids: [ids[2], ids[0], ids[1]] });
    expect((await favorites(w)).map((f) => f.name)).toEqual([
      'todo.txt',
      'Synthèses',
      'Programmation',
    ]);
    // An order that misses one: refused.
    expect((await w.hub.request('POST', `${API}/favorites/order`, { ids: [ids[0]] })).status).toBe(
      400,
    );

    // Retirer (Réglages), then Annuler: back at its place.
    list = await favorites(w);
    const syno = list.find((f) => f.name === 'Synthèses')!;
    await ok(w, 'DELETE', `${API}/favorites/${syno.id}`);
    expect((await favorites(w)).map((f) => f.name)).toEqual(['todo.txt', 'Programmation']);
    await ok(w, 'POST', `${API}/favorites/${syno.id}/restore`);
    expect((await favorites(w)).map((f) => f.name)).toEqual([
      'todo.txt',
      'Synthèses',
      'Programmation',
    ]);
    // The star off (the list's click), then on again (« Annuler »): its place too.
    await star(w, prog, false);
    await star(w, prog, true);
    expect((await favorites(w)).map((f) => f.name)).toEqual([
      'todo.txt',
      'Synthèses',
      'Programmation',
    ]);
    // Not behind the switch « Autoriser les actions sur les fichiers » (off here).
    expect(await ok(w, 'GET', `${API}/actions/state`)).toEqual({ enabled: false });
    expect(snapshot(a)).toEqual(before);
  });
});

describe('favoris : ils suivent l’élément', () => {
  it('renommé par ToolBox, déplacé hors de ToolBox (retrouvé), disparu : « Introuvable », jamais retiré sans clic', async () => {
    const a = mkdtempSync(path.join(tmpdir(), 'fav-a-'));
    const b = mkdtempSync(path.join(tmpdir(), 'fav-b-'));
    write(path.join(a, 'Cours', 'synthese.pdf'), 'la synthèse de thermo');
    write(path.join(a, 'perdu.txt'), 'bientôt perdu');
    const w = await world();
    const ra = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: a })).id;
    const rb = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: b })).id;
    await scanAll(w);
    const syn = await entryId(w, ra, 'Cours/synthese.pdf');
    const lost = await entryId(w, ra, 'perdu.txt');
    await star(w, syn);
    await star(w, lost);

    // 1. Renamed by ToolBox (the switch on for this step): the same row, the same favorite.
    await ok(w, 'POST', `${API}/actions/enabled`, { on: true });
    await ok(w, 'POST', `${API}/actions/rename`, { entryId: syn, name: 'synthese-thermo.pdf' });
    await idle(w);
    expect((await favorites(w))[0]).toMatchObject({
      entryId: syn,
      name: 'synthese-thermo.pdf',
      missing: false,
    });

    // 2. Moved outside ToolBox to another scanned folder (copy, then delete: a new identity).
    const from = path.join(a, 'Cours', 'synthese-thermo.pdf');
    mkdirSync(path.join(b, 'Archives'), { recursive: true });
    const to = path.join(b, 'Archives', 'synthese-thermo.pdf');
    copyFileSync(from, to);
    const s = statSync(from);
    utimesSync(to, s.atime, s.mtime);
    rmSync(from);
    // 3. Gone for good (no candidate).
    rmSync(path.join(a, 'perdu.txt'));
    await scanAll(w);
    await ok(w, 'GET', `${API}/labels/pending`); // anchors settled

    const list = await favorites(w);
    const moved = await entryId(w, rb, 'Archives/synthese-thermo.pdf');
    expect(list[0]).toMatchObject({ entryId: moved, rootId: rb, missing: false });
    expect(list[1]).toMatchObject({ name: 'perdu.txt', missing: true });
    // Still there after another scan, and waiting in « Étiquettes en attente » (Rattacher à…).
    await scanAll(w);
    expect((await favorites(w))[1]!.missing).toBe(true);
    const pending = await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`);
    expect(pending.map((p) => p.name)).toEqual(['perdu.txt']);
    // « Retirer » (a click): gone from the row, and nothing waits any more.
    await ok(w, 'DELETE', `${API}/favorites/${list[1]!.id}`);
    expect((await favorites(w)).map((f) => f.name)).toEqual(['synthese-thermo.pdf']);
    expect(await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`)).toEqual([]);
  });
});

describe('favori ou discret, pas les deux', () => {
  it('mettre l’un retire l’autre, et le dit', async () => {
    const a = mkdtempSync(path.join(tmpdir(), 'fav-'));
    write(path.join(a, 'FL Studio', 'setup.exe'), 'x');
    const w = await world();
    const r = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: a })).id;
    await scanAll(w);
    const fl = await entryId(w, r, 'FL Studio');
    await star(w, fl);
    expect(await quiet(w, fl)).toEqual({ changed: true, other: true });
    expect(await favorites(w)).toEqual([]);
    expect((await ok<QuietDto[]>(w, 'GET', `${API}/quiet`)).map((q) => q.name)).toEqual([
      'FL Studio',
    ]);
    const back = await star(w, fl);
    expect(back.other).toBe(true);
    expect(await ok<QuietDto[]>(w, 'GET', `${API}/quiet`)).toEqual([]);
    // A scanned folder itself is never « Discret ».
    const top = (await ok<FolderNodeDto[]>(w, 'GET', `${API}/tree`)).find((n) => n.rel === '')!;
    expect(
      (await w.hub.request('POST', `${API}/marks/quiet`, { entryId: top.id, on: true })).status,
    ).toBe(400);
  });
});

describe('la carte, la recherche, les totaux', () => {
  it('un favori minuscule sort de « +N autres » ; « Discret » : pas d’arc, compté, retrouvé, revu avec les cachés', async () => {
    const a = mkdtempSync(path.join(tmpdir(), 'fav-map-'));
    for (let i = 0; i < 10; i++)
      for (let k = 0; k < 30; k++) write(path.join(a, `Gros${i}`, `f${k}.txt`), `${i}-${k}`);
    write(path.join(a, 'Synthèses', 'thermo.pdf'), 'synthèse');
    write(path.join(a, 'Petit', 'p.txt'), 'p');
    for (let k = 0; k < 40; k++) write(path.join(a, 'FL Studio', `plugin${k}.dll`), `${k}`);
    const w = await world();
    const r = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: a })).id;
    await scanAll(w);
    const before = snapshot(a);
    const rings = (hidden = false) =>
      ok<RingsDto>(
        w,
        'GET',
        `${API}/rings?root=${r}&rel=&depth=3&by=count${hidden ? '&hidden=1' : ''}`,
      );

    const plain = await rings();
    expect(plain.arcs.find((x) => x.rel === 'Synthèses')).toBeUndefined();
    expect(plain.arcs.find((x) => x.kind === 'others')?.grouped).toBe(2);

    await star(w, await entryId(w, r, 'Synthèses'));
    await quiet(w, await entryId(w, r, 'FL Studio'));
    const map = await rings();
    expect(map.arcs.find((x) => x.rel === 'Synthèses')?.favorite).toBe(true);
    expect(map.arcs.find((x) => x.rel === 'FL Studio')).toBeUndefined();
    expect(map.arcs.some((x) => x.kind === 'others')).toBe(false);
    // The totals stay true: FL Studio's 40 files are counted.
    expect(map.files).toBe(300 + 1 + 1 + 40);
    // « Équilibré » as well.
    const bal = await ok<RingsDto>(w, 'GET', `${API}/rings?root=${r}&rel=&depth=3`);
    expect(bal.arcs.find((x) => x.rel === 'FL Studio')).toBeUndefined();
    expect(bal.arcs.find((x) => x.rel === 'Synthèses')?.favorite).toBe(true);
    // « Afficher les dossiers cachés »: back on the map.
    expect((await rings(true)).arcs.find((x) => x.rel === 'FL Studio')).toBeDefined();

    // The list and the tree: shown, marked « Discret » (greyed, last on the screen).
    const top = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${r}&rel=`);
    expect(top.entries.find((e) => e.name === 'FL Studio')?.quiet).toBe(true);
    const tree = await ok<FolderNodeDto[]>(w, 'GET', `${API}/tree`);
    expect(tree.find((n) => n.rel === 'FL Studio')?.quiet).toBe(true);
    // The search still finds what is inside.
    const found = await ok<NameSearchDto>(w, 'GET', `${API}/search/names?q=plugin12`);
    expect(found.results.map((x) => x.name)).toContain('plugin12.dll');
    expect(snapshot(a)).toEqual(before);
  });
});
