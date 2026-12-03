// v0.52.2 (correctif CI): Fichiers' time measures, apart from the normal suite.
// Their result depends on the machine's load: `npm test` and `npm run
// test:full` skip them (vitest.config.ts); `npm run test:perf` runs them
// alone, one file at a time, and the Windows CI after the full suite (its
// own step, no render running meanwhile). The limits are those of the
// request (ADR 0070, 0071); every measured time is printed.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestHost } from '@hub/sdk/testing';
import { ringsOf } from '../backend/rings-data';
import { searchNames } from '../backend/search-names';
import type { ScanStateDto } from '../shared/scan-types';
import { nameKey, type ContentStateDto } from '../shared/search';
import { API, fichiersHub, idle, ok, scanContext, type FichiersHub } from './helpers';
import { makeDocx, makePdf } from './text-fixtures';

const ENV = ['TOOLBOX_FICHIERS_READ_PAUSE_MS'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const open: FichiersHub[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
  for (const k of ENV)
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
});

async function world(): Promise<FichiersHub> {
  const w = await fichiersHub({ host: createTestHost({ knownFolder: () => null }) });
  open.push(w);
  return w;
}

const put = (root: string, rel: string, content: string | Buffer) => {
  const full = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
};

/** The worst answer of /api/health while a task of Fichiers runs, polled every 20 ms. */
async function healthWhileBusy(w: FichiersHub): Promise<{ worst: number; polls: number }> {
  let worst = 0;
  let polls = 0;
  for (;;) {
    const t0 = performance.now();
    const res = await w.hub.request('GET', '/api/health');
    worst = Math.max(worst, performance.now() - t0);
    polls++;
    expect(res.status).toBe(200);
    const jobs = (
      await w.hub.request<{ status: string }[]>('GET', '/api/core/jobs?module=fichiers')
    ).body;
    if (!jobs.some((j) => j.status === 'queued' || j.status === 'running')) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  return { worst, polls };
}

describe('Fichiers : mesures de temps (npm run test:perf)', () => {
  it('recherche par nom, 50 000 entrées : médiane de 5 recherches < 100 ms', () => {
    const { ctx, db } = scanContext();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO fichiers__roots (id, created_at, updated_at, path, position, source) VALUES ('r1', ?, ?, ?, 0, 'chosen')`,
    ).run(now, now, tmpdir());
    const insert = db.prepare(
      `INSERT INTO fichiers__entries (id, created_at, updated_at, root_id, rel, parent_rel, name, name_key, ext, is_dir, size, mtime_ms)
       VALUES (?, ?, ?, 'r1', ?, ?, ?, ?, 'pdf', 0, 1000, ?)`,
    );
    const words = ['cours', 'rapport', 'Synthèse', 'TP', 'examen', 'photo', 'facture', 'notes'];
    db.transaction(() => {
      for (let i = 0; i < 50_000; i++) {
        const name = `${words[i % words.length]} ${i} ${i % 97 === 0 ? 'thermodynamique' : 'divers'}.pdf`;
        const parent = `Dossier ${i % 300}`;
        insert.run(`id-${i}`, now, now, `${parent}/${name}`, parent, name, nameKey(name), i);
      }
    })();
    const root = { id: 'r1', path: tmpdir() };
    // A warm-up search (statements prepared, pages in memory), then 5 searches.
    searchNames(ctx, [root], () => [], 'echauffement');
    const times: number[] = [];
    for (const q of ['thermo', 'synthese 12', 'rapport', 'zzz introuvable', 'e']) {
      const t0 = performance.now();
      const r = searchNames(ctx, [root], () => [], q);
      times.push(performance.now() - t0);
      if (q === 'thermo') expect(r.results.length).toBeGreaterThan(100);
    }
    const median = [...times].sort((a, b) => a - b)[2]!;
    console.log(
      `[mesure] recherche par nom, 50 000 entrées : ${times.map((t) => t.toFixed(1)).join(' / ')} ms, médiane ${median.toFixed(1)} ms (limite 100 ms)`,
    );
    expect(median).toBeLessThan(100);
  });

  it('carte en anneaux, dossier de 50 000 entrées : médiane de 5 réponses < 100 ms', () => {
    const { ctx, db } = scanContext();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO fichiers__roots (id, created_at, updated_at, path, position, source) VALUES ('r1', ?, ?, ?, 0, 'chosen')`,
    ).run(now, now, tmpdir());
    const insert = db.prepare(
      `INSERT INTO fichiers__entries (id, created_at, updated_at, root_id, rel, parent_rel, name, name_key, ext, is_dir, size, mtime_ms)
       VALUES (?, ?, ?, 'r1', ?, ?, ?, ?, ?, ?, ?, 0)`,
    );
    // 1 + 20 + 200 + 1 000 folders, 48 779 files: 50 000 entries under the center.
    let n = 0;
    const add = (rel: string, isDir: boolean) => {
      const name = rel.split('/').pop()!;
      const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
      insert.run(
        `id-${n++}`,
        now,
        now,
        rel,
        rel === '' ? null : parent,
        name,
        nameKey(name),
        isDir ? '' : 'txt',
        isDir ? 1 : 0,
        isDir ? 0 : 1000 + (n % 5000),
      );
    };
    db.transaction(() => {
      add('', true);
      const leaves: string[] = [];
      for (let a = 0; a < 20; a++) {
        add(`Dossier ${a}`, true);
        for (let b = 0; b < 10; b++) {
          add(`Dossier ${a}/Sous ${b}`, true);
          for (let c = 0; c < 5; c++) {
            const leaf = `Dossier ${a}/Sous ${b}/Pack ${c}`;
            add(leaf, true);
            leaves.push(leaf);
          }
        }
      }
      for (let i = 0; n < 50_000; i++) add(`${leaves[i % leaves.length]}/fichier ${i}.txt`, false);
    })();
    const root = { id: 'r1', path: tmpdir() };
    const query = (rel: string, depth: number, by: 'count' | 'size') =>
      ringsOf(ctx.db, { root, rel, depth, by, showHidden: false, userHidden: [] });
    query('', 3, 'count');
    const times: number[] = [];
    for (const [rel, depth, by] of [
      ['', 3, 'count'],
      ['', 4, 'size'],
      ['', 2, 'count'],
      ['Dossier 3', 4, 'count'],
      ['', 3, 'size'],
    ] as const) {
      const t0 = performance.now();
      const r = query(rel, depth, by);
      times.push(performance.now() - t0);
      if (rel === '') expect(r.files).toBe(50_000 - 1 - 20 - 200 - 1000);
    }
    const median = [...times].sort((a, b) => a - b)[2]!;
    console.log(
      `[mesure] carte en anneaux, 50 000 entrées : ${times.map((t) => t.toFixed(1)).join(' / ')} ms, médiane ${median.toFixed(1)} ms (limite 100 ms)`,
    );
    expect(median).toBeLessThan(100);
  });

  it('scan de 50 000 fichiers : le serveur répond (< 200 ms)', { timeout: 180_000 }, async () => {
    const big = mkdtempSync(path.join(tmpdir(), 'fichiers-50k-'));
    for (let d = 0; d < 500; d++) {
      const dir = path.join(big, `dossier-${Math.floor(d / 50)}`, `sous-${d}`);
      mkdirSync(dir, { recursive: true });
      for (let f = 0; f < 100; f++) writeFileSync(path.join(dir, `fichier-${f}.txt`), '');
    }
    const w = await world();
    await ok(w, 'POST', `${API}/roots`, { path: big });
    const t0 = Date.now();
    await ok(w, 'POST', `${API}/scan`, {});
    const { worst, polls } = await healthWhileBusy(w);
    const ms = Date.now() - t0;
    const state = await ok<ScanStateDto>(w, 'GET', `${API}/scan`);
    expect(state.roots[0]!.files).toBe(50_000);
    console.log(
      `[mesure] scan de 50 000 fichiers : ${ms} ms, pire réponse de santé ${worst.toFixed(1)} ms (${polls} requêtes, limite 200 ms)`,
    );
    expect(worst).toBeLessThan(200);
    // A second scan (nothing changed).
    const t1 = Date.now();
    await ok(w, 'POST', `${API}/scan`, {});
    await idle(w, 120_000);
    console.log(`[mesure] second scan complet (rien de changé) : ${Date.now() - t1} ms`);
    expect(readdirSync(big)).toHaveLength(10);
    expect(readFileSync(path.join(big, 'dossier-0', 'sous-0', 'fichier-0.txt'), 'utf8')).toBe('');
  });

  it(
    'lecture du contenu (304 fichiers) : le serveur répond (< 200 ms)',
    { timeout: 120_000 },
    async () => {
      process.env.TOOLBOX_FICHIERS_READ_PAUSE_MS = '0';
      const dir = mkdtempSync(path.join(tmpdir(), 'fichiers-read-perf-'));
      const pages = Array.from(
        { length: 120 },
        (_, i) => `Page ${i + 1} : bilan d’énergie et chaleur`,
      );
      put(dir, 'Cours/Synthèse_Thermodynamique.pdf', makePdf(pages));
      put(dir, 'Cours/Rapport électronique.docx', makeDocx(['Le transistor bipolaire']));
      put(dir, 'Notes/idées.md', '# Idées\n\nUn moteur Stirling.');
      put(dir, 'Projets/calcul.py', 'def capacite(m, c):\n    return m * c\n');
      for (let i = 0; i < 300; i++) put(dir, `Vrac/note ${i}.txt`, `note numéro ${i} sans intérêt`);
      const w = await world();
      const rootId = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: dir })).id;
      await ok(w, 'POST', `${API}/scan`, {});
      await idle(w);
      const t0 = performance.now();
      await ok(w, 'PUT', `${API}/roots/${rootId}/content`, { on: true });
      const { worst, polls } = await healthWhileBusy(w);
      const st = (await ok<ContentStateDto>(w, 'GET', `${API}/content`)).roots[0]!;
      expect(st.done).toBe(304);
      console.log(
        `[mesure] lecture du contenu : 304 fichiers en ${Math.round(performance.now() - t0)} ms, pire réponse de santé ${worst.toFixed(1)} ms (${polls} requêtes, limite 200 ms)`,
      );
      expect(worst).toBeLessThan(200);
    },
  );
});
