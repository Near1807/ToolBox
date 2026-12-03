// v0.52.2 (ADR 0071): the search on its own — by name (accents, capitals, a
// piece of a word, several words; hidden folders and gone entries left out;
// 50 000 entries in less than 100 ms) and in the content (a PDF's page, a
// .docx, a .md, a file of code; modified = read again; deleted = gone; OFF =
// nothing read; OneDrive « en ligne uniquement » never read, even when it
// becomes so after being listed; a file too long skipped, the rest read).
// READ ONLY: the test folder is identical before and after.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeOnlineReader } from '../backend/attributes';
import { ContentGuard } from '../backend/content';
import { extractFile } from '../backend/extract';
import { Scanner, type ScanRoot } from '../backend/scan';
import { searchNames } from '../backend/search-names';
import { ContentIndex, type Extractor } from '../backend/text-index';
import { nameKey, queryWords } from '../shared/search';
import { scanContext, snapshot } from './helpers';
import { makeDocx, makePdf } from './text-fixtures';

const put = (root: string, rel: string, content: string | Buffer) => {
  const full = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
};

function tree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'fichiers-search-'));
  put(
    root,
    'Cours/Synthèse_Thermodynamique.pdf',
    makePdf(['Introduction', 'Rien ici', 'Le cycle de Carnot et l’entropie']),
  );
  put(root, 'Cours/Rapport électronique.docx', makeDocx(['Le transistor bipolaire', 'Conclusion']));
  put(root, 'Notes/idées.md', '# Idées\n\nUn moteur Stirling en carton.');
  put(
    root,
    'Projets/calcul.py',
    'def capacite_thermique(m, c):\n    return m * c  # chaleur massique\n',
  );
  put(root, 'Projets/.env', 'SECRET=thermo');
  put(root, 'Privé/thermo-perso.txt', 'thermos et café');
  put(root, 'OneDrive/relevé thermique.txt', 'relevé du chauffage');
  put(root, 'Lent/lent.pdf', makePdf(['contenu jamais atteint']));
  return root;
}

async function setup(
  options: {
    online?: RegExp;
    enabled?: boolean;
    scanning?: () => boolean;
    paused?: () => boolean;
  } = {},
) {
  const dir = tree();
  const { ctx, db } = scanContext();
  let online = options.online ?? /^$^/;
  const reader = new FakeOnlineReader(
    { test: (s: string) => online.test(s) } as unknown as RegExp,
    { readdir: (d) => readdir(d, { withFileTypes: true }) },
  );
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO fichiers__roots (id, created_at, updated_at, path, position, source, read_content) VALUES ('r1', ?, ?, ?, 0, 'chosen', ?)`,
  ).run(now, now, dir, options.enabled === false ? 0 : 1);
  const root: ScanRoot = { id: 'r1', path: dir, oneDrive: true };
  const scanner = new Scanner(ctx.db, { attributes: () => reader });
  const scan = () => scanner.scan(root, { mode: 'full', scanId: String(Math.random()) });
  await scan();
  const hiddenOf = (id: string) => scanner.hiddenOf(id);
  const guard = new ContentGuard({
    roots: () => [root],
    hidden: hiddenOf,
    attributes: () => reader,
  });
  const extracted: string[] = [];
  let extract: Extractor = (file, ext) => {
    extracted.push(file);
    if (file.endsWith('lent.pdf'))
      return Promise.resolve({
        status: 'toolong',
        parts: [],
        error: 'illisible : trop long (plus de 60 s)',
      });
    return extractFile(file, ext);
  };
  const index = new ContentIndex({
    ctx,
    guard,
    roots: () => [root],
    hiddenOf,
    extract: (f, e) => extract(f, e),
    scanning: options.scanning ?? (() => false),
    paused: options.paused ?? (() => false),
  });
  index.pauseMs = 0;
  const run = () =>
    index.run({
      signal: new AbortController().signal,
      step: () => undefined,
      problem: () => undefined,
    });
  const names = (q: string, hidden = false) =>
    searchNames(ctx, [root], hiddenOf, q, { hidden }).results.map((r) => r.rel);
  const content = (q: string) => index.search(q).results;
  return {
    dir,
    db,
    ctx,
    root,
    scan,
    index,
    run,
    names,
    content,
    extracted,
    setOnline: (re: RegExp) => (online = re),
    setExtract: (e: Extractor) => (extract = e),
  };
}

describe('chercher par nom', () => {
  it('nom normalisé : sans accents, sans majuscules, ligatures', () => {
    expect(nameKey('Synthèse_Thermodynamique.PDF')).toBe('synthese_thermodynamique.pdf');
    expect(nameKey('Œuvre ÉTÉ')).toBe('oeuvre ete');
    expect(queryWords('  Électro   RAPPORT ')).toEqual(['electro', 'rapport']);
  });

  it('morceau de mot, accents, majuscules, plusieurs mots (tous présents)', async () => {
    const s = await setup();
    expect(s.names('thermo')).toEqual(
      expect.arrayContaining(['Cours/Synthèse_Thermodynamique.pdf', 'Privé/thermo-perso.txt']),
    );
    expect(s.names('SYNTHESE')).toEqual(['Cours/Synthèse_Thermodynamique.pdf']);
    expect(s.names('électro rapport')).toEqual(['Cours/Rapport électronique.docx']);
    expect(s.names('rapport thermo')).toEqual([]);
    expect(s.names('prive')).toEqual(['Privé']);
  });

  it('dossiers masqués, entrées disparues et fichiers cachés exclus', async () => {
    const s = await setup();
    // A dot file: only with « Afficher les dossiers cachés ».
    expect(s.names('.env')).toEqual([]);
    expect(s.names('.env', true)).toEqual(['Projets/.env']);
    // « Ne pas afficher ni scanner » on Privé.
    const now = new Date().toISOString();
    s.db
      .prepare(
        `INSERT INTO fichiers__hidden (id, created_at, updated_at, root_id, rel) VALUES ('h1', ?, ?, 'r1', 'Privé')`,
      )
      .run(now, now);
    expect(s.names('thermo')).not.toContain('Privé/thermo-perso.txt');
    expect(s.names('thermo', true)).not.toContain('Privé/thermo-perso.txt');
    // Gone from the disk: gone from the results.
    rmSync(path.join(s.dir, 'Cours', 'Synthèse_Thermodynamique.pdf'));
    await s.scan();
    expect(s.names('synthese')).toEqual([]);
  });

  it('filtres : type, date, taille', async () => {
    const s = await setup();
    const f = (filters: Parameters<typeof searchNames>[4]) =>
      searchNames(s.ctx, [s.root], () => [], '.', filters).results.map((r) => r.name);
    expect(f({ kind: 'code' })).toEqual(['calcul.py']);
    expect(f({ kind: 'note' })).toEqual(['idées.md']);
    expect(f({ from: '2000-01-01', kind: 'document' })).toContain('Rapport électronique.docx');
    expect(f({ to: '2000-01-01' })).toEqual([]);
    expect(f({ minSize: 10_000_000 })).toEqual([]);
  });

  it('mesure : 50 000 entrées, moins de 100 ms par recherche', async () => {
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
    let worst = 0;
    for (const q of ['thermo', 'synthese 12', 'rapport', 'zzz introuvable', 'e']) {
      const t0 = performance.now();
      const r = searchNames(ctx, [root], () => [], q);
      worst = Math.max(worst, performance.now() - t0);
      if (q === 'thermo') expect(r.results.length).toBeGreaterThan(100);
    }
    console.log(`[mesure] recherche par nom, 50 000 entrées : pire ${worst.toFixed(1)} ms`);
    expect(worst).toBeLessThan(100);
  });
});

describe('chercher dans le contenu', () => {
  it('PDF à la bonne page, .docx, .md, code ; lecture seule', async () => {
    const s = await setup();
    const before = snapshot(s.dir);
    const r = await s.run();
    expect(r.stopped).toBeNull();
    expect(snapshot(s.dir)).toEqual(before);
    const pdf = s.content('entropie');
    expect(pdf.map((h) => h.name)).toEqual(['Synthèse_Thermodynamique.pdf']);
    expect(pdf[0]!.hits[0]!.part).toBe('3');
    expect(pdf[0]!.hits[0]!.snippet).toContain('\u0001entropie\u0002');
    expect(s.content('transistor').map((h) => h.name)).toEqual(['Rapport électronique.docx']);
    expect(s.content('stirling').map((h) => h.name)).toEqual(['idées.md']);
    expect(s.content('chaleur massique').map((h) => h.name)).toEqual(['calcul.py']);
    // Accents and the beginning of a word.
    expect(s.content('electro').length).toBe(0);
    expect(s.content('entrop').length).toBe(1);
    // A dot file is not read.
    expect(s.extracted.some((f) => f.endsWith('.env'))).toBe(false);
  });

  it('fichier modifié : relu ; fichier supprimé : absent des résultats', async () => {
    const s = await setup();
    await s.run();
    appendFileSync(path.join(s.dir, 'Notes', 'idées.md'), '\nAjout : Peltier.\n');
    await s.scan();
    expect(s.content('peltier')).toEqual([]);
    const before = s.extracted.length;
    await s.run();
    expect(s.extracted.length).toBe(before + 1);
    expect(s.content('peltier').map((h) => h.name)).toEqual(['idées.md']);
    // The text of a file read again replaces its old text (no duplicate).
    expect(s.content('stirling')).toHaveLength(1);
    rmSync(path.join(s.dir, 'Cours', 'Rapport électronique.docx'));
    await s.scan();
    expect(s.content('transistor')).toEqual([]);
    // Nothing else read again: same sizes and dates.
    const again = s.extracted.length;
    await s.run();
    expect(s.extracted.length).toBe(again);
  });

  it('interrupteur éteint : aucune lecture (espion)', async () => {
    const s = await setup({ enabled: false });
    const r = await s.run();
    expect(r.read).toBe(0);
    expect(s.extracted).toEqual([]);
    expect(s.index.reads).toEqual([]);
    expect(s.content('entropie')).toEqual([]);
    // Turned on: read; turned off again: its results leave the search.
    s.index.setEnabled('r1', true);
    await s.run();
    expect(s.content('entropie')).toHaveLength(1);
    s.index.setEnabled('r1', false);
    expect(s.content('entropie')).toEqual([]);
  });

  it('OneDrive « en ligne uniquement » : jamais lu, listé avec sa raison, y compris s’il le devient après sa mise en file ; lu quand il revient sur le PC', async () => {
    const s = await setup({ online: /relevé/ });
    // calcul.py becomes « en ligne uniquement » AFTER being listed, just before its reading.
    const listed = s.index.pending(100).map((e) => e.name);
    expect(listed).toContain('calcul.py');
    s.setExtract((file, ext) => {
      s.extracted.push(file);
      return extractFile(file, ext);
    });
    s.setOnline(/relevé|calcul/);
    await s.run();
    const reads = s.index.reads.map((f) => path.basename(f));
    expect(reads).not.toContain('relevé thermique.txt');
    expect(reads).not.toContain('calcul.py');
    const unread = s.index.unread();
    expect(unread.map((u) => [path.basename(u.path), u.status])).toEqual(
      expect.arrayContaining([
        ['relevé thermique.txt', 'online-only'],
        ['calcul.py', 'online-only'],
      ]),
    );
    expect(unread.find((u) => u.path.endsWith('calcul.py'))!.label).toMatch(
      /seulement sur OneDrive/i,
    );
    // Back on the PC (the scan sees it): read at the next pass.
    s.setOnline(/relevé/);
    await s.scan();
    await s.run();
    expect(s.index.reads.map((f) => path.basename(f))).toContain('calcul.py');
    expect(s.content('massique').map((h) => h.name)).toEqual(['calcul.py']);
    expect(s.index.reads.map((f) => path.basename(f))).not.toContain('relevé thermique.txt');
  });

  it('un fichier qui dépasse le délai est sauté, la lecture continue', async () => {
    const s = await setup();
    const problems: string[] = [];
    await s.index.run({
      signal: new AbortController().signal,
      step: () => undefined,
      problem: (item, reason) => problems.push(`${path.basename(item)}: ${reason}`),
    });
    expect(problems).toEqual(['lent.pdf: Délai dépassé']);
    expect(s.index.unread().map((u) => u.status)).toEqual(['toolong']);
    expect(s.content('transistor')).toHaveLength(1);
    // Not read again in this session (only at the next start).
    const n = s.extracted.length;
    await s.run();
    expect(s.extracted.length).toBe(n);
  });

  it('état par dossier : X fichiers lus sur Y', async () => {
    const s = await setup();
    expect(s.index.status({ jobId: null, waitingForScan: false }).roots[0]).toMatchObject({
      enabled: true,
      done: 0,
    });
    await s.run();
    const st = s.index.status({ jobId: null, waitingForScan: false }).roots[0]!;
    expect(st.total).toBe(st.done);
    expect(st.total).toBeGreaterThanOrEqual(6);
    expect(st.unread).toBe(1);
  });

  it('attend la fin d’un scan, s’arrête quand le suivi est en pause', async () => {
    let scanning = true;
    let paused = false;
    const s = await setup({ scanning: () => scanning, paused: () => paused });
    const steps: (string | undefined)[] = [];
    const running = s.index.run({
      signal: new AbortController().signal,
      step: (_d, _t, o) => steps.push(o?.current),
      problem: () => undefined,
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(s.extracted).toEqual([]);
    expect(steps).toContain('En attente de la fin du scan');
    scanning = false;
    const r = await running;
    expect(r.stopped).toBeNull();
    expect(s.extracted.length).toBeGreaterThan(0);
    // Paused: nothing read.
    paused = true;
    const s2 = await setup({ paused: () => paused });
    expect(await s2.run()).toEqual({ read: 0, stopped: 'paused' });
    expect(s2.extracted).toEqual([]);
  });
});
