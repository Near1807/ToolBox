// v0.52.1 (ADR 0070): the scan through ToolBox — a background task, the
// screen's routes (tree, folder, problems), previews only through
// contentReadable (never a OneDrive file « en ligne uniquement »), « Ouvrir »
// refused for it without « Ouvrir quand même », the hidden folders, the
// resume after a restart, the change tracking, and 50 000 files with the
// server answering. The folders are identical afterwards.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestHost } from '@hub/sdk/testing';
import type {
  EntryDto,
  FolderDto,
  FolderNodeDto,
  ProblemDto,
  ScanStateDto,
} from '../backend/scanning';
import { API, fichiersHub, idle, ok, snapshot, type FichiersHub } from './helpers';
import { testTree } from './scan-tree';

const ENV = [
  'OneDrive',
  'TOOLBOX_FICHIERS_FAKE_ONLINE',
  'TOOLBOX_FICHIERS_NO_AUTO',
  'TOOLBOX_FICHIERS_DEBOUNCE_MS',
];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const open: FichiersHub[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
  for (const k of ENV)
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
});

const opened: string[] = [];
const revealed: string[] = [];
async function world(dataDir?: string) {
  const w = await fichiersHub({
    dataDir,
    host: createTestHost({
      openPath: async (p: string) => void opened.push(p),
      showItemInFolder: (p: string) => void revealed.push(p),
      knownFolder: () => null,
    }),
  });
  open.push(w);
  return w;
}

async function addRoot(w: FichiersHub, dir: string): Promise<string> {
  return (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: dir })).id;
}

const entry = (f: FolderDto, name: string): EntryDto => {
  const e = f.entries.find((x) => x.name === name);
  if (!e) throw new Error(`${name} absent de ${f.rel}: ${f.entries.map((x) => x.name).join(', ')}`);
  return e;
};

describe('Fichiers : scanner et voir (serveur)', () => {
  it('scan en tâche de fond, arbre, dossier, problèmes, aperçus : rien d’écrit dans les dossiers', async () => {
    const tree = testTree();
    const before = snapshot(tree.root);
    const w = await world();
    const rootId = await addRoot(w, tree.root);
    await ok(w, 'POST', `${API}/scan`, {});
    await idle(w);

    const state = await ok<ScanStateDto>(w, 'GET', `${API}/scan`);
    const r = state.roots.find((x) => x.id === rootId)!;
    expect(r.lastScanAt).not.toBeNull();
    expect(r.lastFullAt).not.toBeNull();
    expect(r.files).toBeGreaterThanOrEqual(10);
    expect(r.problems).toBeGreaterThanOrEqual(2);
    expect(r.jobId).toBeNull();

    const tree1 = await ok<FolderNodeDto[]>(w, 'GET', `${API}/tree`);
    const names = tree1.map((n) => n.rel);
    expect(names).toEqual(expect.arrayContaining(['', 'Cours', 'Cours/Thermo', 'Projets/site']));
    // Hidden by default: the dot and recreatable folders; never inside a project.
    expect(names).not.toContain('Divers/.cache');
    expect(names).not.toContain('Projets/site/src');
    expect(tree1.find((n) => n.rel === 'Projets/site')?.project).toBe('.git');
    expect(tree1.find((n) => n.rel === '')?.total).toBeGreaterThanOrEqual(10);
    const withHidden = await ok<FolderNodeDto[]>(w, 'GET', `${API}/tree?hidden=1`);
    expect(withHidden.map((n) => n.rel)).toContain('Divers/.cache');

    const thermo = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${rootId}&rel=Cours/Thermo`);
    expect(thermo.crumbs.map((c) => c.name)).toEqual([path.basename(tree.root), 'Cours', 'Thermo']);
    const txt = entry(thermo, 'exercices.txt');
    const preview = await ok<{ ok: boolean; url?: string }>(
      w,
      'GET',
      `${API}/entries/${txt.id}/preview`,
    );
    expect(preview.ok).toBe(true);
    const served = await w.hub.app.inject({
      method: 'GET',
      url: preview.url!,
      headers: { host: '127.0.0.1:4321' },
    });
    expect(served.body).toBe('exercices de thermo');

    const problems = await ok<ProblemDto[]>(w, 'GET', `${API}/problems`);
    expect(problems.map((p) => p.kind)).toEqual(expect.arrayContaining(['link', 'long-path']));

    // Ouvrir: a file of code never goes to Windows' application (no VS Code here: refused).
    const site = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${rootId}&rel=Projets/site`);
    const js = entry(site, 'index.js');
    expect((await w.hub.request('POST', `${API}/entries/${js.id}/open`, {})).status).toBe(409);
    await ok(w, 'POST', `${API}/entries/${txt.id}/reveal`, {});
    expect(revealed.at(-1)).toBe(path.join(tree.root, 'Cours', 'Thermo', 'exercices.txt'));

    // A rescan and the previews: still nothing written.
    await ok(w, 'POST', `${API}/scan`, { rootId });
    await idle(w);
    expect(snapshot(tree.root)).toEqual(before);
  });

  it('OneDrive simulé : listé, jamais lu ; « Ouvrir » seulement après « Ouvrir quand même »', async () => {
    const tree = testTree();
    process.env.OneDrive = tree.root;
    process.env.TOOLBOX_FICHIERS_FAKE_ONLINE = '\\.pdf$';
    const before = snapshot(tree.root);
    const w = await world();
    const rootId = await addRoot(w, tree.root);
    await ok(w, 'POST', `${API}/scan`, {});
    await idle(w);
    const state = await ok<ScanStateDto>(w, 'GET', `${API}/scan`);
    expect(state.roots[0]!.oneDrive).toBe(tree.root);
    const thermo = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${rootId}&rel=Cours/Thermo`);
    const pdf = entry(thermo, 'cours.pdf');
    expect(pdf.onlineOnly).toBe(true);
    const preview = await ok<{ ok: boolean; reason?: string; url?: string; message?: string }>(
      w,
      'GET',
      `${API}/entries/${pdf.id}/preview`,
    );
    expect(preview).toMatchObject({ ok: false, reason: 'online-only' });
    expect(preview.url).toBeUndefined();
    expect(preview.message).toContain('seulement sur OneDrive');
    const before409 = opened.length;
    expect((await w.hub.request('POST', `${API}/entries/${pdf.id}/open`, {})).status).toBe(409);
    expect(opened.length).toBe(before409);
    // « Ouvrir quand même »: handed to Windows (which downloads it), never read by ToolBox.
    await ok(w, 'POST', `${API}/entries/${pdf.id}/open`, { download: true });
    expect(opened.at(-1)).toBe(path.join(tree.root, 'Cours', 'Thermo', 'cours.pdf'));
    // A local file of the same folder: a preview.
    const txt = entry(thermo, 'exercices.txt');
    expect((await ok<{ ok: boolean }>(w, 'GET', `${API}/entries/${txt.id}/preview`)).ok).toBe(true);
    expect(snapshot(tree.root)).toEqual(before);
  });

  it('« Ne pas afficher ni scanner » : masqué partout, plus scanné ; « Afficher les dossiers cachés »', async () => {
    const tree = testTree();
    const w = await world();
    const rootId = await addRoot(w, tree.root);
    await ok(w, 'POST', `${API}/scan`, {});
    await idle(w);
    const { id } = await ok<{ id: string }>(w, 'POST', `${API}/hidden`, { rootId, rel: 'Cours' });
    expect((await ok<FolderNodeDto[]>(w, 'GET', `${API}/tree`)).map((n) => n.rel)).not.toContain(
      'Cours',
    );
    const top = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${rootId}&rel=`);
    expect(top.entries.map((e) => e.name)).not.toContain('Cours');
    const all = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${rootId}&rel=&hidden=1`);
    expect(entry(all, 'Cours').userHidden).toBe(true);
    // Not scanned: a file added there is not seen.
    writeFileSync(path.join(tree.root, 'Cours', 'nouveau.txt'), 'n');
    await ok(w, 'POST', `${API}/scan`, {});
    await idle(w);
    const cours = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${rootId}&rel=Cours&hidden=1`);
    expect(cours.entries.map((e) => e.name)).not.toContain('nouveau.txt');
    // Shown again: scanned again.
    await ok(w, 'DELETE', `${API}/hidden/${id}`);
    await idle(w);
    const back = await ok<FolderDto>(w, 'GET', `${API}/folder?root=${rootId}&rel=Cours`);
    expect(back.entries.map((e) => e.name)).toContain('nouveau.txt');
  });

  it('reprise après un redémarrage : la tâche repart de son point de reprise, sans doublon', async () => {
    const big = mkdtempSync(path.join(tmpdir(), 'fichiers-resume-'));
    for (let d = 0; d < 300; d++) {
      mkdirSync(path.join(big, `d${d}`));
      for (let f = 0; f < 10; f++) writeFileSync(path.join(big, `d${d}`, `f${f}.txt`), 'x');
    }
    const w1 = await world();
    await addRoot(w1, big);
    await ok(w1, 'POST', `${API}/scan`, {});
    // Stop ToolBox in the middle of the scan.
    for (let i = 0; i < 400; i++) {
      const n = (await ok<ScanStateDto>(w1, 'GET', `${API}/scan`)).roots[0]!.files;
      if (n >= 500) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    open.splice(open.indexOf(w1), 1);
    await w1.close();
    const w2 = await world(w1.dataDir);
    await idle(w2);
    const jobs = (
      await w2.hub.request<{ status: string; details: { resumed: boolean } | null }[]>(
        'GET',
        '/api/core/jobs?module=fichiers',
      )
    ).body;
    const state = await ok<ScanStateDto>(w2, 'GET', `${API}/scan`);
    expect(state.roots[0]!.files).toBe(3000);
    expect(state.roots[0]!.dirs).toBe(300);
    expect(state.roots[0]!.lastScanAt).not.toBeNull();
    expect(jobs.some((j) => j.details?.resumed)).toBe(true);
  });

  it('suivi des changements : créer, renommer, supprimer dans le dossier — vu en quelques secondes', async () => {
    delete process.env.TOOLBOX_FICHIERS_NO_AUTO;
    process.env.TOOLBOX_FICHIERS_DEBOUNCE_MS = '150';
    const dir = mkdtempSync(path.join(tmpdir(), 'fichiers-watch-'));
    mkdirSync(path.join(dir, 'Notes'));
    writeFileSync(path.join(dir, 'Notes', 'a.txt'), 'a');
    const w = await world();
    const rootId = await addRoot(w, dir);
    await idle(w);
    const names = async () =>
      (await ok<FolderDto>(w, 'GET', `${API}/folder?root=${rootId}&rel=Notes`)).entries
        .map((e) => e.name)
        .sort();
    const until = async (want: string[]) => {
      for (let i = 0; i < 200; i++) {
        if (JSON.stringify(await names()) === JSON.stringify(want)) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(await names()).toEqual(want);
    };
    await until(['a.txt']);
    writeFileSync(path.join(dir, 'Notes', 'b.txt'), 'b');
    await until(['a.txt', 'b.txt']);
    const { renameSync, rmSync } = await import('node:fs');
    renameSync(path.join(dir, 'Notes', 'b.txt'), path.join(dir, 'Notes', 'c.txt'));
    await until(['a.txt', 'c.txt']);
    rmSync(path.join(dir, 'Notes', 'a.txt'));
    await until(['c.txt']);
    // « Mettre le suivi en pause »: no more following.
    await ok(w, 'PUT', '/api/core/settings/fichiers', { paused: true });
    expect((await ok<ScanStateDto>(w, 'GET', `${API}/scan`)).watching).toBe(0);
  });

  it(
    '50 000 fichiers : le serveur répond pendant le scan (< 200 ms)',
    { timeout: 180_000 },
    async () => {
      const big = mkdtempSync(path.join(tmpdir(), 'fichiers-50k-'));
      for (let d = 0; d < 500; d++) {
        const dir = path.join(big, `dossier-${Math.floor(d / 50)}`, `sous-${d}`);
        mkdirSync(dir, { recursive: true });
        for (let f = 0; f < 100; f++) writeFileSync(path.join(dir, `fichier-${f}.txt`), '');
      }
      const w = await world();
      await addRoot(w, big);
      const t0 = Date.now();
      await ok(w, 'POST', `${API}/scan`, {});
      let worst = 0;
      for (;;) {
        const s = Date.now();
        const res = await w.hub.request('GET', '/api/health');
        worst = Math.max(worst, Date.now() - s);
        expect(res.status).toBe(200);
        const jobs = (
          await w.hub.request<{ status: string }[]>('GET', '/api/core/jobs?module=fichiers')
        ).body;
        if (!jobs.some((j) => j.status === 'queued' || j.status === 'running')) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      const ms = Date.now() - t0;
      const state = await ok<ScanStateDto>(w, 'GET', `${API}/scan`);
      expect(state.roots[0]!.files).toBe(50_000);
      expect(worst).toBeLessThan(200);
      console.log(`scan de 50 000 fichiers : ${ms} ms, pire réponse du serveur ${worst} ms`);
      // A quick rescan (nothing changed).
      const t1 = Date.now();
      await ok(w, 'POST', `${API}/scan`, {});
      await idle(w, 120_000);
      console.log(`second scan complet (rien de changé) : ${Date.now() - t1} ms`);
      expect(readdirSync(big)).toHaveLength(10);
      expect(readFileSync(path.join(big, 'dossier-0', 'sous-0', 'fichier-0.txt'), 'utf8')).toBe('');
    },
  );
});
