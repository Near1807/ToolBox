// v0.52.1 (ADR 0070): the scan on its own — READ ONLY (the tree identical
// after scans and rescans), never a link followed, recreatable folders set
// aside, difficult files listed as problems without stopping, OneDrive files
// « en ligne uniquement » never touched, resumed without redoing everything
// nor duplicates, incremental (add, modify, delete, rename: the row and its
// Windows identity follow).
import { appendFileSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeOnlineReader, isOnlineOnly, parseListing, dotNetPath } from '../backend/attributes';
import { ContentGuard } from '../backend/content';
import { nameProblem, Scanner, type ScanFs, type ScanRoot } from '../backend/scan';
import { scanContext, snapshot } from './helpers';
import { testTree } from './scan-tree';

interface Row {
  id: string;
  rel: string;
  is_dir: number;
  size: number;
  deleted_at: string | null;
  online_only: number;
  set_aside: number;
  link: number;
  project: string | null;
  file_id: string | null;
  listed_scan: string | null;
}

/** An fs that records every path it is asked about (the spy). */
function spyFs(
  base: ScanFs = { lstat: (p) => lstat(p, { bigint: true }), readdir: (p) => readdir(p) },
) {
  const lstats: string[] = [];
  const readdirs: string[] = [];
  const fs: ScanFs = {
    lstat: (p) => {
      lstats.push(p);
      return base.lstat(p);
    },
    readdir: (p) => {
      readdirs.push(p);
      return base.readdir(p);
    },
  };
  return { fs, lstats, readdirs };
}

function setup(
  options: { fs?: ScanFs; oneDrive?: RegExp; dirTimeoutMs?: number; compat?: RegExp } = {},
) {
  const tree = testTree();
  const { ctx, db } = scanContext();
  const reader =
    options.oneDrive || options.compat
      ? new FakeOnlineReader(
          options.oneDrive ?? /^$^/,
          { readdir: (d) => readdir(d, { withFileTypes: true }) },
          options.compat,
        )
      : null;
  const scanner = new Scanner(ctx.db, {
    fs: options.fs,
    attributes: () => reader,
    dirTimeoutMs: options.dirTimeoutMs,
  });
  const root: ScanRoot = { id: 'r1', path: tree.root, oneDrive: Boolean(options.oneDrive) };
  const rows = (where = '1') =>
    db.prepare(`SELECT * FROM fichiers__entries WHERE ${where} ORDER BY rel`).all() as Row[];
  const live = () => rows('deleted_at IS NULL');
  const byRel = (rel: string) => rows().find((r) => r.rel === rel);
  const problems = () =>
    db.prepare('SELECT rel, kind FROM fichiers__problems ORDER BY rel, kind').all() as {
      rel: string;
      kind: string;
    }[];
  return { tree, ctx, db, scanner, root, rows, live, byRel, problems, reader };
}

describe('scan (lecture seule)', () => {
  it('arborescence de test : fichiers, projets, dossiers écartés, liens jamais suivis, problèmes ; rien de changé sur le disque', async () => {
    const s = setup({ dirTimeoutMs: 5000 });
    const before = snapshot(s.tree.root);
    const result = await s.scanner.scan(s.root, { mode: 'full', scanId: 'a' });
    expect(result.missing).toBe(false);
    expect(result.cancelled).toBe(false);

    const rels = s.live().map((r) => r.rel);
    expect(rels).toEqual(
      expect.arrayContaining([
        '',
        'Cours/Thermo/cours.pdf',
        'Cours/notes été.txt',
        'Photos 🎉/plage 🌊.jpg',
        'Projets/site/package.json',
        'Projets/site/src/app.js',
        'Divers/build/plan.txt',
        s.tree.longRel,
      ]),
    );
    // System and temporary files are not kept.
    expect(rels).not.toContain('Photos 🎉/Thumbs.db');
    expect(rels).not.toContain('Photos 🎉/~$brouillon.docx');
    // Recreatable and dot folders: recorded, never entered.
    for (const d of [
      'Projets/site/node_modules',
      'Projets/site/.git',
      'Projets/site/dist',
      'Divers/.cache',
    ])
      expect(s.byRel(d)).toMatchObject({ set_aside: 1, is_dir: 1 });
    expect(
      rels.filter(
        (r) =>
          r.includes('node_modules/') ||
          r.includes('.git/') ||
          r.includes('dist/') ||
          r.includes('.cache/'),
      ),
    ).toEqual([]);
    expect(s.byRel('Projets/site')?.project).toBe('.git');
    expect(s.byRel('Cours/Thermo/cours.pdf')?.size).toBe(14);
    expect(s.byRel('Cours/Thermo/cours.pdf')?.file_id).toMatch(/^\d+$/);

    // The junction: recorded as a link, listed as a problem, never followed (no loop).
    expect(s.byRel('Liens/boucle')).toMatchObject({ link: 1 });
    expect(rels.filter((r) => r.startsWith('Liens/boucle/'))).toEqual([]);
    const probs = s.problems();
    expect(probs).toContainEqual({ rel: 'Liens/boucle', kind: 'link' });
    expect(probs).toContainEqual({ rel: s.tree.longRel, kind: 'long-path' });
    if (process.platform !== 'win32') {
      expect(probs).toContainEqual({ rel: 'Divers/fin.', kind: 'name' });
      expect(probs).toContainEqual({ rel: 'Divers/a:b.txt', kind: 'name' });
    }

    // A rescan (quick, then full): same rows, no duplicate, nothing written.
    const ids = s.live().map((r) => `${r.rel}:${r.id}`);
    await s.scanner.scan(s.root, { mode: 'quick', scanId: 'b' });
    await s.scanner.scan(s.root, { mode: 'full', scanId: 'c' });
    expect(s.live().map((r) => `${r.rel}:${r.id}`)).toEqual(ids);
    const distinct = s.db
      .prepare('SELECT COUNT(DISTINCT rel) AS d, COUNT(*) AS n FROM fichiers__entries')
      .get() as { d: number; n: number };
    expect(distinct.d).toBe(distinct.n);
    expect(snapshot(s.tree.root)).toEqual(before);
  });

  it('jonctions de compatibilité de Windows (cachées + système) : enregistrées, jamais listées en problème ; une jonction ordinaire l’est toujours (attributs simulés)', async () => {
    const s = setup({ compat: /^Ma musique$/ });
    mkdirSync(path.join(s.tree.root, 'Compat'));
    symlinkSync(s.tree.root, path.join(s.tree.root, 'Compat', 'Ma musique'), 'junction');
    const before = snapshot(s.tree.root);
    await s.scanner.scan(s.root, { mode: 'full', scanId: 'a' });
    expect(s.byRel('Compat/Ma musique')).toMatchObject({ link: 1 });
    const probs = s.problems();
    expect(probs).not.toContainEqual({ rel: 'Compat/Ma musique', kind: 'link' });
    expect(probs).toContainEqual({ rel: 'Liens/boucle', kind: 'link' });
    expect(snapshot(s.tree.root)).toEqual(before);
  });

  it('noms refusés par Windows', () => {
    expect(nameProblem('rapport.pdf')).toBeNull();
    expect(nameProblem('fin.')).not.toBeNull();
    expect(nameProblem('fin ')).not.toBeNull();
    expect(nameProblem('a:b')).not.toBeNull();
    expect(nameProblem('CON.txt')).not.toBeNull();
    expect(nameProblem('console.txt')).toBeNull();
  });

  it('dossier sans droit de lecture et dossier qui ne répond pas : listés en problèmes, le scan continue, rien n’est oublié', async () => {
    const { fs } = spyFs();
    let blocked = true;
    const s = setup({
      dirTimeoutMs: 300,
      fs: {
        lstat: fs.lstat,
        readdir: (p) => {
          if (blocked && p.endsWith(`${path.sep}Thermo`)) {
            const e = new Error('EACCES: permission denied') as NodeJS.ErrnoException;
            e.code = 'EACCES';
            return Promise.reject(e);
          }
          if (blocked && p.endsWith(`${path.sep}Divers`))
            return new Promise<string[]>(() => undefined);
          return fs.readdir(p);
        },
      },
    });
    // First a normal scan (blocked = false), then the same folders refuse / hang.
    blocked = false;
    await s.scanner.scan(s.root, { mode: 'full', scanId: 'a' });
    expect(s.byRel('Cours/Thermo/cours.pdf')?.deleted_at).toBeNull();
    blocked = true;
    const t0 = Date.now();
    const result = await s.scanner.scan(s.root, { mode: 'full', scanId: 'b' });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(s.problems()).toEqual(
      expect.arrayContaining([
        { rel: 'Cours/Thermo', kind: 'access' },
        { rel: 'Divers', kind: 'timeout' },
      ]),
    );
    // A folder that cannot be read keeps its entries (never marked gone).
    expect(s.byRel('Cours/Thermo/cours.pdf')?.deleted_at).toBeNull();
    expect(s.byRel('Divers/build/plan.txt')?.deleted_at).toBeNull();
    // The rest was scanned.
    expect(s.byRel('Photos 🎉/plage 🌊.jpg')?.deleted_at).toBeNull();
    expect(result.problems).toBeGreaterThanOrEqual(2);
  });

  it('v0.53.2 : des fichiers qui ne répondent jamais n’occupent jamais plus de 3 threads du pool, et le scan se termine', async () => {
    const { fs } = spyFs();
    let running = 0;
    let most = 0;
    const s = setup({
      dirTimeoutMs: 200,
      fs: {
        readdir: fs.readdir,
        // Every entry (the root itself answers) hangs forever, as a folder that never answers.
        lstat: (p) => {
          if (p === s.tree.root) return fs.lstat(p);
          running++;
          most = Math.max(most, running);
          return new Promise(() => undefined);
        },
      },
    });
    const t0 = Date.now();
    const result = await s.scanner.scan(s.root, { mode: 'full', scanId: 'z' });
    expect(Date.now() - t0).toBeLessThan(10_000);
    // Before v0.53.2: one stuck call per entry (up to 16 at once, the whole pool), and the scan never ended.
    expect(most).toBe(3);
    expect(result.problems).toBeGreaterThan(0);
  });

  it('OneDrive simulé : les fichiers « en ligne uniquement » sont listés, jamais touchés ; contentReadable les refuse', async () => {
    const spy = spyFs();
    const s = setup({ fs: spy.fs, oneDrive: /\.pdf$/ });
    const before = snapshot(s.tree.root);
    await s.scanner.scan(s.root, { mode: 'full', scanId: 'a' });
    const pdf = s.byRel('Cours/Thermo/cours.pdf')!;
    expect(pdf).toMatchObject({ online_only: 1, size: 4242, file_id: null });
    expect(s.byRel('Cours/Thermo/exercices.txt')).toMatchObject({ online_only: 0 });
    // The spy: the scan never asked anything about the pdf itself.
    expect(spy.lstats.filter((p) => p.endsWith('.pdf'))).toEqual([]);

    const guardSpy = spyFs();
    const guard = new ContentGuard({
      roots: () => [s.root],
      hidden: () => [],
      attributes: () => s.reader,
      fs: guardSpy.fs,
    });
    const pdfPath = path.join(s.tree.root, 'Cours', 'Thermo', 'cours.pdf');
    expect(await guard.contentReadable(pdfPath)).toMatchObject({
      ok: false,
      reason: 'online-only',
    });
    expect(guardSpy.lstats).toEqual([]);
    expect(
      await guard.contentReadable(path.join(s.tree.root, 'Cours', 'Thermo', 'exercices.txt')),
    ).toEqual({ ok: true });
    expect(await guard.contentReadable(path.join(s.tree.root, '..', 'ailleurs.txt'))).toMatchObject(
      { ok: false, reason: 'outside' },
    );
    expect(await guard.contentReadable(path.join(s.tree.root, 'Liens', 'boucle'))).toMatchObject({
      ok: false,
    });
    expect(snapshot(s.tree.root)).toEqual(before);
  });

  it('reprise : un scan interrompu au milieu reprend sans tout refaire et sans doublon', async () => {
    const s = setup();
    const controller = new AbortController();
    const first = await s.scanner.scan(s.root, {
      mode: 'full',
      scanId: 'scan-1',
      signal: controller.signal,
      onDir: (done) => done >= 6 && controller.abort(),
    });
    expect(first.cancelled).toBe(true);
    const listedBefore = s.rows().filter((r) => r.listed_scan === 'scan-1').length;
    expect(listedBefore).toBeGreaterThanOrEqual(5);
    const second = await s.scanner.scan(s.root, { mode: 'full', scanId: 'scan-1' });
    expect(second.cancelled).toBe(false);
    expect(second.skipped).toBe(listedBefore);
    expect(second.listed).toBeGreaterThan(0);
    // Everything there, once.
    const counts = s.db
      .prepare('SELECT COUNT(DISTINCT rel) AS d, COUNT(*) AS n FROM fichiers__entries')
      .get() as { d: number; n: number };
    expect(counts.d).toBe(counts.n);
    const fresh = setup();
    await fresh.scanner.scan(fresh.root, { mode: 'full', scanId: 'x' });
    expect(s.live().length).toBe(fresh.live().length);
  });

  it('incrémental : ajout, modification, suppression, renommage (la ligne et l’identité suivent), dossier renommé', async () => {
    const s = setup();
    await s.scanner.scan(s.root, { mode: 'full', scanId: '1' });
    const thermo = path.join(s.tree.root, 'Cours', 'Thermo');
    const exo = s.byRel('Cours/Thermo/exercices.txt')!;
    const app = s.byRel('Projets/site/src/app.js')!;

    // Rename a file, rename a folder (its files follow), add one: a quick scan sees it (folder dates).
    renameSync(path.join(thermo, 'exercices.txt'), path.join(thermo, 'exos.txt'));
    renameSync(
      path.join(s.tree.root, 'Projets', 'site', 'src'),
      path.join(s.tree.root, 'Projets', 'site', 'source'),
    );
    writeFileSync(path.join(thermo, 'nouveau.txt'), 'nouveau');
    await s.scanner.scan(s.root, { mode: 'quick', scanId: '2' });
    const renamed = s.byRel('Cours/Thermo/exos.txt')!;
    expect(renamed.id).toBe(exo.id);
    expect(renamed.file_id).toBe(exo.file_id);
    expect(s.byRel('Cours/Thermo/exercices.txt')).toBeUndefined();
    expect(s.byRel('Projets/site/source/app.js')?.id).toBe(app.id);
    expect(s.byRel('Cours/Thermo/nouveau.txt')?.deleted_at).toBeNull();

    // Modify (the content: the folder's date does not change) — the full scan sees it.
    appendFileSync(path.join(thermo, 'exos.txt'), ' et plus');
    await s.scanner.scan(s.root, { mode: 'full', scanId: '3' });
    expect(s.byRel('Cours/Thermo/exos.txt')?.size).toBe('exercices de thermo et plus'.length);

    // Delete: kept with deleted_at (never forgotten at once), a folder with its files.
    rmSync(path.join(thermo, 'nouveau.txt'));
    rmSync(path.join(s.tree.root, 'Photos 🎉'), { recursive: true });
    await s.scanner.scan(s.root, { mode: 'quick', scanId: '4' });
    expect(s.byRel('Cours/Thermo/nouveau.txt')?.deleted_at).not.toBeNull();
    expect(s.byRel('Photos 🎉')?.deleted_at).not.toBeNull();
    expect(s.byRel('Photos 🎉/plage 🌊.jpg')?.deleted_at).not.toBeNull();

    // It comes back: the same row again.
    mkdirSync(path.join(s.tree.root, 'Photos 🎉'));
    writeFileSync(path.join(s.tree.root, 'Photos 🎉', 'plage 🌊.jpg'), 'jpg');
    const photo = s.byRel('Photos 🎉/plage 🌊.jpg')!;
    await s.scanner.scan(s.root, { mode: 'quick', scanId: '5' });
    expect(s.byRel('Photos 🎉/plage 🌊.jpg')).toMatchObject({ id: photo.id, deleted_at: null });
  });

  it('dossier scanné introuvable (renommé, disque débranché) : signalé, ses données gardées', async () => {
    const s = setup();
    await s.scanner.scan(s.root, { mode: 'full', scanId: '1' });
    const n = s.live().length;
    const moved = `${s.tree.root}-ailleurs`;
    renameSync(s.tree.root, moved);
    const result = await s.scanner.scan(s.root, { mode: 'full', scanId: '2' });
    expect(result.missing).toBe(true);
    expect(s.live().length).toBe(n);
    renameSync(moved, s.tree.root);
  });

  it('suivi des changements : un seul dossier relu, ses nouveaux sous-dossiers signalés', async () => {
    const s = setup();
    await s.scanner.scan(s.root, { mode: 'full', scanId: '1' });
    mkdirSync(path.join(s.tree.root, 'Cours', 'Maths', 'Algèbre'), { recursive: true });
    writeFileSync(path.join(s.tree.root, 'Cours', 'Maths', 'Algèbre', 'td.txt'), 'td');
    writeFileSync(path.join(s.tree.root, 'Cours', 'plan.txt'), 'plan');
    const spy = spyFs();
    const tracked = new Scanner(s.ctx.db, { fs: spy.fs });
    const r = await tracked.scan(s.root, {
      mode: 'full',
      start: 'Cours',
      recursive: false,
      scanId: '2',
    });
    expect(spy.readdirs).toEqual([path.join(s.tree.root, 'Cours')]);
    expect(r.newDirs).toEqual(['Cours/Maths']);
    expect(s.byRel('Cours/plan.txt')?.deleted_at).toBeNull();
  });
});

describe('attributs OneDrive (énumération du dossier)', () => {
  it('lecture de la réponse de PowerShell, chemins longs, bits « en ligne uniquement »', () => {
    const entries = parseListing([
      'E\tcours.pdf\t5248032\t1024\t133800000000000000',
      'E\tPhotos 🎉\t16\t0\t133800000000000000',
      'E\tlocal.txt\t32\t12\t133800000000000000',
    ]);
    expect(entries.map((e) => [e.name, e.dir, isOnlineOnly(e.attrs)])).toEqual([
      ['cours.pdf', false, true],
      ['Photos 🎉', true, false],
      ['local.txt', false, false],
    ]);
    expect(entries[0]!.mtimeMs).toBe(1_735_526_400_000);
    expect(() => parseListing(['X\tAccès refusé'])).toThrow('Accès refusé');
    expect(dotNetPath(`C:\\${'a'.repeat(300)}`)).toMatch(/^\\\\\?\\C:\\/);
    expect(dotNetPath('C:\\Users\\Thomas')).toBe('C:\\Users\\Thomas');
  });
});
