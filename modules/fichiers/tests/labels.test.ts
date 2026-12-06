// v0.52.4 (ADR 0072): the labels of the real files — they follow the file
// renamed or moved (identity; name + size + date; fingerprint; size + date for
// a OneDrive file « en ligne uniquement », never read), wait in « Étiquettes en
// attente » when ToolBox cannot tell, are inherited from a folder, never
// replaced by a proposal; the pills, the « Étiquettes » page, the search by
// label; « Fin de route »; the tree counts = the map's; Git read only. The
// folders are identical before and after (read only).
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestHost } from '@hub/sdk/testing';
import { fingerprintReads } from '../backend/labels';
import { facetsOf, filterItems } from '../shared/facets';
import {
  addOps,
  countCarriers,
  effectiveLabels,
  openProposals,
  removeOps,
  type LabelOp,
} from '../shared/labels';
import type { RingsDto } from '../shared/rings';
import type {
  EntryLabelsDto,
  FolderDto,
  FolderNodeDto,
  InsideDto,
  LabelFilesDto,
  LabelPendingDto,
  LabelSummaryDto,
} from '../shared/scan-types';
import type { NameSearchDto } from '../shared/search';
import type { LabelDto } from '../shared/types';
import { API, fichiersHub, idle, ok, snapshot, type FichiersHub } from './helpers';

const ENV = ['OneDrive', 'TOOLBOX_FICHIERS_FAKE_ONLINE'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const open: FichiersHub[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
  for (const k of ENV)
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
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

/** A copy keeping the date (another disk, a copy then a delete). */
const copyKeep = (from: string, to: string) => {
  mkdirSync(path.dirname(to), { recursive: true });
  copyFileSync(from, to);
  const s = statSync(from);
  utimesSync(to, s.atime, s.mtime);
};

async function scanAll(w: FichiersHub) {
  await ok(w, 'POST', `${API}/scan`, {});
  await idle(w);
  // The anchors follow after the index changed (a moment after the task's end).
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

const labelsOf = async (w: FichiersHub, id: string) =>
  ok<EntryLabelsDto>(w, 'GET', `${API}/labels/entry/${id}`);
const apply = (w: FichiersHub, ops: LabelOp[]) =>
  ok<{ undo: LabelOp[] }>(w, 'POST', `${API}/labels/apply`, { ops });
const values = (l: readonly LabelDto[]) => l.map((x) => `${x.family}:${x.value}:${x.origin}`);

describe('étiquettes : règles pures', () => {
  it('héritage, retrait pour un seul fichier, aucune proposition sur une famille choisie', () => {
    const chain = [
      { where: 'Documents', labels: [] },
      {
        where: 'Cours › Thermo',
        labels: [{ family: 'course' as const, value: 'Thermo', mode: 'set' as const }],
      },
      { where: '', labels: [{ family: 'year' as const, value: '2026', mode: 'set' as const }] },
    ];
    const l = effectiveLabels(chain);
    expect(l.find((x) => x.family === 'course')).toMatchObject({
      origin: 'default',
      reason: 'héritée de Cours › Thermo',
    });
    expect(l.find((x) => x.family === 'year')?.origin).toBe('chosen');
    const without = effectiveLabels([
      ...chain.slice(0, 2),
      { where: '', labels: [{ family: 'course', value: 'thermo', mode: 'exclude' }] },
    ]);
    expect(without).toEqual([]);
    // A proposal never on a family chosen or inherited, never one refused.
    const guesses: LabelDto[] = [
      { family: 'year', value: '2025', origin: 'guessed', reason: 'date du fichier' },
      { family: 'nature', value: 'document', origin: 'guessed', reason: 'extension .pdf' },
      { family: 'language', value: 'Python', origin: 'guessed', reason: 'extension .py' },
    ];
    expect(
      openProposals(guesses, l, [{ family: 'language', value: 'python', mode: 'refuse' }]).map(
        (g) => g.value,
      ),
    ).toEqual(['document']);
    expect(
      removeOps(
        'x',
        l.find((x) => x.family === 'course')!,
      )[0]!.op,
    ).toBe('exclude');
    expect(addOps('x', { family: 'free', value: 'a' }).map((o) => o.op)).toEqual([
      'unexclude',
      'set',
    ]);
  });

  it('pastilles : ET entre familles, OU dans une famille, nombres justes', () => {
    const L = (family: LabelDto['family'], value: string): LabelDto => ({
      family,
      value,
      origin: 'chosen',
      reason: null,
    });
    const items = [
      { id: 'a', labels: [L('course', 'Thermo'), L('year', '2026')] },
      { id: 'b', labels: [L('course', 'Thermo'), L('year', '2025')] },
      { id: 'c', labels: [L('course', 'Réseaux'), L('year', '2026')] },
      { id: 'd', labels: [L('year', '2026')] },
    ];
    expect(filterItems(items, { course: ['Thermo'], year: ['2026'] }).map((i) => i.id)).toEqual([
      'a',
    ]);
    expect(filterItems(items, { course: ['Thermo', 'reseaux'] }).map((i) => i.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    const f = facetsOf(items, { course: ['Thermo'] });
    // Year pills counted WITH the course filter; course pills without their own.
    expect(f.find((x) => x.key === 'year')!.values).toEqual([
      { value: '2025', count: 1, on: false },
      { value: '2026', count: 1, on: false },
    ]);
    expect(f.find((x) => x.key === 'course')!.values).toEqual([
      { value: 'Thermo', count: 2, on: true },
      { value: 'Réseaux', count: 1, on: false },
    ]);
  });

  it('compte des fichiers portant une étiquette (dossiers imbriqués, retraits)', () => {
    // Cours (10 files) set; Cours/Vieux (4) excluded; Cours/Vieux/Garder (1) set again; a file set inside Cours.
    const nodes = [
      { rootId: 'r', rel: 'Cours', mode: 'set' as const },
      { rootId: 'r', rel: 'Cours/Vieux', mode: 'exclude' as const },
      { rootId: 'r', rel: 'Cours/Vieux/Garder', mode: 'set' as const },
      { rootId: 'r', rel: 'Cours/a.pdf', mode: 'set' as const },
    ];
    const sizes = [10, 4, 1, 1];
    expect(countCarriers(nodes, (i) => sizes[i]!)).toBe(10 - 4 + 1);
  });
});

describe('étiquettes : elles suivent le fichier (serveur)', () => {
  it('renommé, déplacé dans le même dossier scanné, dans un autre dossier scanné ; enregistrement « nouveau fichier puis renommage »', async () => {
    const a = mkdtempSync(path.join(tmpdir(), 'lab-a-'));
    const b = mkdtempSync(path.join(tmpdir(), 'lab-b-'));
    write(path.join(a, 'Cours', 'thermo.pdf'), 'pdf thermo');
    write(path.join(a, 'Cours', 'rapport.docx'), 'version 1');
    write(path.join(a, 'Autre', 'x.txt'), 'x');
    mkdirSync(path.join(b, 'Reçus'), { recursive: true });
    const w = await world();
    const ra = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: a })).id;
    const rb = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: b })).id;
    await scanAll(w);
    const pdf = await entryId(w, ra, 'Cours/thermo.pdf');
    const doc = await entryId(w, ra, 'Cours/rapport.docx');
    const u = await apply(w, [
      ...addOps(pdf, { family: 'course', value: 'Thermo' }),
      ...addOps(doc, { family: 'free', value: 'à rendre' }),
    ]);
    expect(u.undo).toHaveLength(2);

    // 1. Renamed in the same folder.
    renameSync(path.join(a, 'Cours', 'thermo.pdf'), path.join(a, 'Cours', 'thermo-chap3.pdf'));
    await scanAll(w);
    const renamed = await entryId(w, ra, 'Cours/thermo-chap3.pdf');
    expect(renamed).toBe(pdf);
    expect(values((await labelsOf(w, renamed)).labels)).toEqual(['course:Thermo:chosen']);
    // 2. Moved to another folder of the same scanned folder.
    renameSync(
      path.join(a, 'Cours', 'thermo-chap3.pdf'),
      path.join(a, 'Autre', 'thermo-chap3.pdf'),
    );
    await scanAll(w);
    expect(
      values((await labelsOf(w, await entryId(w, ra, 'Autre/thermo-chap3.pdf'))).labels),
    ).toEqual(['course:Thermo:chosen']);
    // 3. Moved to another scanned folder (same disk: its identity).
    renameSync(
      path.join(a, 'Autre', 'thermo-chap3.pdf'),
      path.join(b, 'Reçus', 'thermo-chap3.pdf'),
    );
    await scanAll(w);
    const moved = await labelsOf(w, await entryId(w, rb, 'Reçus/thermo-chap3.pdf'));
    expect(values(moved.labels)).toEqual(['course:Thermo:chosen']);
    expect(moved.attached?.how).toMatch(/même fichier pour Windows/);
    // 4. Word's save: a new file written, then renamed over the old one (same path).
    writeFileSync(path.join(a, 'Cours', '~WRL0001.tmp'), 'version 2, plus longue');
    rmSync(path.join(a, 'Cours', 'rapport.docx'));
    renameSync(path.join(a, 'Cours', '~WRL0001.tmp'), path.join(a, 'Cours', 'rapport.docx'));
    await scanAll(w);
    const saved2 = await entryId(w, ra, 'Cours/rapport.docx');
    expect(saved2).toBe(doc);
    expect(values((await labelsOf(w, saved2)).labels)).toEqual(['free:à rendre:chosen']);
    expect(await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`)).toEqual([]);
    // « Annuler » the first click (the document's part: the PDF's old row is gone).
    await apply(
      w,
      u.undo.filter((o) => o.entryId === doc),
    );
    expect((await labelsOf(w, saved2)).labels).toEqual([]);
  });

  it('autre disque simulé : nom + taille + date, puis empreinte quand le nom change ; deux candidats : en attente', async () => {
    const a = mkdtempSync(path.join(tmpdir(), 'lab-a-'));
    const b = mkdtempSync(path.join(tmpdir(), 'lab-b-'));
    write(path.join(a, 'cours.pdf'), 'contenu du cours');
    write(path.join(a, 'notes.txt'), 'des notes uniques');
    write(path.join(a, 'twin.txt'), 'jumeau');
    const w = await world();
    const ra = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: a })).id;
    const rb = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: b })).id;
    await scanAll(w);
    const ids = {
      cours: await entryId(w, ra, 'cours.pdf'),
      notes: await entryId(w, ra, 'notes.txt'),
      twin: await entryId(w, ra, 'twin.txt'),
    };
    await apply(
      w,
      Object.values(ids).flatMap((id) => addOps(id, { family: 'free', value: 'important' })),
    );
    await ok(w, 'GET', `${API}/labels/pending`); // fingerprints computed (settled)

    // A copy then a delete: a new identity (another disk).
    copyKeep(path.join(a, 'cours.pdf'), path.join(b, 'cours.pdf'));
    rmSync(path.join(a, 'cours.pdf'));
    // Renamed on the way: only its content tells.
    copyKeep(path.join(a, 'notes.txt'), path.join(b, 'notes-2026.txt'));
    rmSync(path.join(a, 'notes.txt'));
    // Two identical copies: ToolBox cannot tell.
    copyKeep(path.join(a, 'twin.txt'), path.join(b, 'un', 'twin.txt'));
    copyKeep(path.join(a, 'twin.txt'), path.join(b, 'deux', 'twin.txt'));
    rmSync(path.join(a, 'twin.txt'));
    await scanAll(w);

    const cours = await labelsOf(w, await entryId(w, rb, 'cours.pdf'));
    expect(values(cours.labels)).toEqual(['free:important:chosen']);
    expect(cours.attached?.how).toBe('même nom, même taille et même date');
    const notes = await labelsOf(w, await entryId(w, rb, 'notes-2026.txt'));
    expect(values(notes.labels)).toEqual(['free:important:chosen']);
    expect(notes.attached?.how).toBe('même contenu (empreinte)');

    const pending = await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.oldPath).toBe(path.join(a, 'twin.txt'));
    expect(pending[0]!.labels).toEqual([{ family: 'free', value: 'important' }]);
    expect(pending[0]!.candidates.map((c) => c.rel).sort()).toEqual([
      'deux/twin.txt',
      'un/twin.txt',
    ]);
    const un = await entryId(w, rb, 'un/twin.txt');
    expect((await labelsOf(w, un)).labels).toEqual([]);
    // Never lost: still pending after another scan.
    await scanAll(w);
    expect(await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`)).toHaveLength(1);
    // « Rattacher à… » (Thomas's click).
    await ok(w, 'POST', `${API}/labels/pending/${pending[0]!.id}/attach`, { entryId: un });
    expect(values((await labelsOf(w, un)).labels)).toEqual(['free:important:chosen']);
    expect((await labelsOf(w, un)).attached?.how).toBe('rattachée par toi');
    expect(await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`)).toEqual([]);
  });

  it('« Oublier » : seulement par le clic, l’étiquette part ensuite', async () => {
    const a = mkdtempSync(path.join(tmpdir(), 'lab-a-'));
    write(path.join(a, 'perdu.txt'), 'perdu');
    const w = await world();
    const ra = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: a })).id;
    await scanAll(w);
    await apply(w, addOps(await entryId(w, ra, 'perdu.txt'), { family: 'free', value: 'x' }));
    rmSync(path.join(a, 'perdu.txt'));
    await scanAll(w);
    const [p] = await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`);
    expect(p!.candidates).toEqual([]);
    expect((await ok<LabelSummaryDto>(w, 'GET', `${API}/labels/summary`)).pending).toBe(1);
    await ok(w, 'POST', `${API}/labels/pending/${p!.id}/forget`);
    expect(await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`)).toEqual([]);
  });

  it('OneDrive « en ligne uniquement » renommé : taille + date si unique, sinon en attente ; jamais lu', async () => {
    const a = mkdtempSync(path.join(tmpdir(), 'lab-od-'));
    process.env.OneDrive = a;
    process.env.TOOLBOX_FICHIERS_FAKE_ONLINE = '^(cloud|nuage|pair)';
    write(path.join(a, 'cloud.pdf'), 'dans le nuage');
    write(path.join(a, 'pair-a.txt'), 'même taille');
    write(path.join(a, 'pair-b.txt'), 'meme taille');
    const w = await world();
    const ra = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: a })).id;
    await scanAll(w);
    const cloud = await entryId(w, ra, 'cloud.pdf');
    const pa = await entryId(w, ra, 'pair-a.txt');
    await apply(w, [
      ...addOps(cloud, { family: 'free', value: 'nuage' }),
      ...addOps(pa, { family: 'free', value: 'paire' }),
    ]);
    await ok(w, 'GET', `${API}/labels/pending`);
    const reads = fingerprintReads.length;

    renameSync(path.join(a, 'cloud.pdf'), path.join(a, 'nuage-v2.pdf'));
    // Renamed, and the other file of the same size and date makes two candidates.
    renameSync(path.join(a, 'pair-a.txt'), path.join(a, 'pair-c.txt'));
    rmSync(path.join(a, 'pair-b.txt'));
    write(path.join(a, 'pair-b2.txt'), 'meme taille');
    await scanAll(w);
    const moved = await labelsOf(w, await entryId(w, ra, 'nuage-v2.pdf'));
    expect(values(moved.labels)).toEqual(['free:nuage:chosen']);
    expect(moved.attached?.how).toMatch(/même taille et même date/);
    const pending = await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`);
    expect(pending.map((p) => p.name)).toEqual(['pair-a.txt']);
    expect(pending[0]!.candidates.map((c) => c.name).sort()).toEqual(['pair-b2.txt', 'pair-c.txt']);
    // Never read: no fingerprint of a file « en ligne uniquement ».
    expect(fingerprintReads.slice(reads).filter((f) => f.startsWith(a))).toEqual([]);
    expect(fingerprintReads.filter((f) => /cloud|nuage|pair/.test(path.basename(f)))).toEqual([]);
  });
});

describe('étiquettes : voir, chercher, projets, fin de route (serveur)', () => {
  it('héritée d’un dossier, retirée pour un seul fichier ; propositions ; page Étiquettes ; recherche ; Ctrl+K', async () => {
    const a = mkdtempSync(path.join(tmpdir(), 'lab-v-'));
    write(path.join(a, 'Cours', 'Thermo', 'chap1.pdf'), '1');
    write(path.join(a, 'Cours', 'Thermo', 'chap2.pdf'), '22');
    write(path.join(a, 'Cours', 'Thermo', 'labo.py'), 'print(1)');
    write(path.join(a, 'Cours', 'Thermo', 'Vieux', 'old.pdf'), 'old');
    write(path.join(a, 'Divers', 'thermo-notes.txt'), 'n');
    const before = snapshot(a);
    const w = await world();
    const ra = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: a })).id;
    await scanAll(w);
    const thermo = await entryId(w, ra, 'Cours/Thermo');
    await apply(w, addOps(thermo, { family: 'course', value: 'Thermo' }));
    const folder = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${ra}&rel=Cours/Thermo`);
    const chap1 = folder.entries.find((e) => e.name === 'chap1.pdf')!;
    expect(chap1.labels).toEqual([
      { family: 'course', value: 'Thermo', origin: 'default', reason: 'héritée de Cours › Thermo' },
    ]);
    // Taken off for chap2 only.
    const chap2 = folder.entries.find((e) => e.name === 'chap2.pdf')!;
    await apply(w, removeOps(chap2.id, chap2.labels[0]!));
    const again = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${ra}&rel=Cours/Thermo`);
    expect(again.entries.find((e) => e.name === 'chap2.pdf')!.labels).toEqual([]);
    expect(again.entries.find((e) => e.name === 'chap1.pdf')!.labels).toHaveLength(1);
    expect(
      (await labelsOf(w, await entryId(w, ra, 'Cours/Thermo/Vieux/old.pdf'))).labels[0]?.reason,
    ).toBe('héritée de Cours › Thermo');

    // Proposals: shown, never over a choice, written only by a click.
    const py = again.entries.find((e) => e.name === 'labo.py')!;
    const p1 = await labelsOf(w, py.id);
    expect(p1.proposals.map((p) => `${p.family}:${p.value}`)).toEqual(
      expect.arrayContaining(['nature:code', 'language:Python', 'year:2026']),
    );
    expect(p1.proposals.every((p) => p.origin === 'guessed' && p.reason)).toBe(true);
    expect(p1.labels.map((l) => l.family)).toEqual(['course']);
    await apply(w, addOps(py.id, { family: 'language', value: 'Python 3' }));
    await apply(w, [{ entryId: py.id, family: 'year', value: '2026', op: 'refuse' }]);
    const p2 = await labelsOf(w, py.id);
    expect(p2.proposals.map((p) => p.family)).toEqual(['nature']);
    expect(p2.labels.find((l) => l.family === 'language')).toMatchObject({
      value: 'Python 3',
      origin: 'chosen',
    });

    // The « Étiquettes » page: chap1, labo.py, old.pdf (not chap2).
    const sum = await ok<LabelSummaryDto>(w, 'GET', `${API}/labels/summary`);
    expect(sum.families.find((f) => f.family === 'course')!.values).toEqual([
      { value: 'Thermo', count: 3, folders: 1 },
    ]);
    const files = await ok<LabelFilesDto>(w, 'GET', `${API}/labels/files?l=course:Thermo`);
    expect(files.total).toBe(3);
    expect(files.files.map((f) => f.name).sort()).toEqual(['chap1.pdf', 'labo.py', 'old.pdf']);
    // AND between families.
    const both = await ok<LabelFilesDto>(
      w,
      'GET',
      `${API}/labels/files?l=course:Thermo&l=language:python%203`,
    );
    expect(both.files.map((f) => f.name)).toEqual(['labo.py']);

    // The search: a label filter (with or without words), and Ctrl+K.
    // « thermo-notes.txt » (Divers) does not carry it; the folder itself does.
    const s1 = await ok<NameSearchDto>(w, 'GET', `${API}/search/names?q=thermo&l=course:Thermo`);
    expect(s1.results.map((r) => r.name)).toEqual(['Thermo']);
    const s2 = await ok<NameSearchDto>(w, 'GET', `${API}/search/names?q=chap&l=course:Thermo`);
    expect(s2.results.map((r) => r.name)).toEqual(['chap1.pdf']);
    const s3 = await ok<NameSearchDto>(w, 'GET', `${API}/search/names?q=&l=course:Thermo`);
    expect(s3.results.map((r) => r.name).sort()).toEqual([
      'Thermo',
      'Vieux',
      'chap1.pdf',
      'labo.py',
      'old.pdf',
    ]);
    const k = await ok<{
      groups: { moduleId: string; results: { title: string; hint?: string; open: string }[] }[];
    }>(w, 'GET', '/api/core/search?q=thermo');
    const first = k.groups.find((g) => g.moduleId === 'fichiers')!.results[0]!;
    expect(first).toMatchObject({
      title: 'Thermo',
      hint: 'Étiquette · Cours',
      open: '/m/fichiers/etiquettes?l=course%3AThermo',
    });
    expect(snapshot(a)).toEqual(before);
  });

  it('fin de route : sous-dossiers absents de l’arbre et de la carte ; arbre = carte (liens non comptés) ; Git en lecture seule', async () => {
    const a = mkdtempSync(path.join(tmpdir(), 'lab-p-'));
    write(path.join(a, 'Image-Line', 'Packs', 'Kick', 'k1.wav'), 'k');
    write(path.join(a, 'Image-Line', 'Packs', 'Snare', 's1.wav'), 's');
    write(path.join(a, 'Image-Line', 'readme.txt'), 'r');
    write(path.join(a, 'Code', 'app', 'README.md'), '# Mon app\n\nBonjour.');
    write(path.join(a, 'Code', 'app', 'src', 'main.ts'), 'x');
    write(path.join(a, 'Code', 'app', '.git', 'HEAD'), 'ref: refs/heads/main\n');
    write(
      path.join(a, 'Code', 'app', '.git', 'logs', 'HEAD'),
      '0000000000000000000000000000000000000000 1234567890abcdef1234567890abcdef12345678 T <t@x> 1767225600 +0100\tcommit (initial): premier commit\n',
    );
    write(path.join(a, 'Code', 'app', 'package.json'), '{}');
    // A link (Windows: only with the right to create one; the counts are compared anyway).
    try {
      symlinkSync(path.join(a, 'Image-Line', 'readme.txt'), path.join(a, 'Image-Line', 'lien.txt'));
    } catch {
      // EPERM on a Windows without developer mode
    }
    const before = snapshot(a);
    const w = await world();
    const ra = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: a })).id;
    await scanAll(w);

    // The map: links not counted (v0.53.4: the tree has no totals any more).
    const tree = await ok<FolderNodeDto[]>(w, 'GET', `${API}/tree`);
    const rings = await ok<RingsDto>(w, 'GET', `${API}/rings?root=${ra}&rel=&depth=4&by=count`);
    expect(tree.find((n) => n.rel === 'Image-Line')!.hasKids).toBe(true);
    const il0 = await ok<RingsDto>(w, 'GET', `${API}/rings?root=${ra}&rel=Image-Line&depth=2`);
    expect(il0.ownFiles).toBe(1);
    expect(rings.files).toBe(
      rings.arcs.filter((x) => x.depth === 1).reduce((n, x) => n + x.files, 0),
    );

    const il = await entryId(w, ra, 'Image-Line');
    await ok(w, 'POST', `${API}/marks/end-of-route`, { entryId: il, on: true });
    // Opened, a « Fin de route » lists nothing under it.
    const tree2 = await ok<FolderNodeDto[]>(
      w,
      'GET',
      `${API}/tree?open=${il}&reveal=${ra}/Image-Line/Packs`,
    );
    expect(tree2.find((n) => n.rel === 'Image-Line')).toMatchObject({
      endOfRoute: true,
      hasKids: false,
    });
    expect(tree2.map((n) => n.rel).filter((r) => r.startsWith('Image-Line/'))).toEqual([]);
    const rings2 = await ok<RingsDto>(w, 'GET', `${API}/rings?root=${ra}&rel=&depth=4`);
    expect(rings2.arcs.filter((x) => x.rel.startsWith('Image-Line/'))).toEqual([]);
    expect(rings2.arcs.find((x) => x.rel === 'Image-Line')!.endOfRoute).toBe(true);
    const inside = await ok<InsideDto>(w, 'GET', `${API}/inside/${il}`);
    expect(inside.tree.map((t) => t.rel)).toEqual([
      'Image-Line',
      'Image-Line/Packs',
      'Image-Line/Packs/Kick',
      'Image-Line/Packs/Snare',
    ]);
    expect(inside.readme).toMatchObject({ name: 'readme.txt', text: 'r' });
    expect(inside.git).toBeNull();
    // « Annuler »: shown split again.
    await ok(w, 'POST', `${API}/marks/end-of-route`, { entryId: il, on: false });
    expect(
      (await ok<FolderNodeDto[]>(w, 'GET', `${API}/tree?open=${il}`)).some(
        (n) => n.rel === 'Image-Line/Packs',
      ),
    ).toBe(true);

    // A project: badge, inner tree, README, Git read only.
    const app = await entryId(w, ra, 'Code/app');
    const project = await ok<InsideDto>(w, 'GET', `${API}/inside/${app}`);
    expect(project.readme).toMatchObject({ name: 'README.md' });
    expect(project.git).toMatchObject({
      branch: 'main',
      commit: { hash: '1234567890', message: 'premier commit' },
    });
    expect(project.tree.find((t) => t.rel === 'Code/app/.git')?.setAside).toBe(true);
    expect(snapshot(a)).toEqual(before);
  });

  it('Git en lecture seule : aucune commande, aucune écriture (code)', () => {
    for (const f of ['git.ts', 'inside.ts', 'labels.ts', 'labeling.ts']) {
      const code = readFileSync(path.join(import.meta.dirname, '../backend', f), 'utf8');
      expect(code, f).not.toMatch(
        /child_process|spawn\(|execFile|writeFile|appendFile|mkdir|rename\(|unlink|rmSync|\brm\(/,
      );
    }
  });
});
