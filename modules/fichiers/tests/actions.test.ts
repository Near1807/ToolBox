// v0.53.0 (ADR 0073): the actions on Thomas's files — off by default (403),
// rename / move / create / Recycle Bin each undone back to the very same
// folder, only what must change changes, never an overwrite, the refused
// places, another volume, OneDrive never read, the labels kept, the echo of
// the change tracking without duplicate, the Office files that open.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestHost } from '@hub/sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { actionStats } from '../backend/actions';
import { officeText } from '../backend/extract';
import type { ActionDto, ActionResult, DescribedDto, UndoResult } from '../shared/actions';
import { addOps } from '../shared/labels';
import { nameRefusal } from '../shared/names';
import type { EntryLabelsDto, FolderDto, LabelPendingDto } from '../shared/scan-types';
import { API, fichiersHub, idle, ok, type FichiersHub } from './helpers';

const ENV = [
  'OneDrive',
  'TOOLBOX_FICHIERS_FAKE_ONLINE',
  'TOOLBOX_FICHIERS_FAKE_BIN',
  'TOOLBOX_FICHIERS_OTHER_VOLUME',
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

/** The test host's « Recycle Bin »: the element moved into `bin`, with its record (recycle.ts reads it back). */
function binHost(bin: string) {
  mkdirSync(bin, { recursive: true });
  let n = 0;
  return createTestHost({
    knownFolder: () => null,
    recycleBin: true,
    trashItem: async (target) => {
      n++;
      renameSync(target, path.join(bin, String(n)));
      writeFileSync(path.join(bin, `${n}.json`), JSON.stringify({ orig: target, at: Date.now() }));
    },
  });
}

async function world(options: { bin?: string } = {}) {
  const bin = options.bin ?? mkdtempSync(path.join(tmpdir(), 'act-bin-'));
  process.env.TOOLBOX_FICHIERS_FAKE_BIN = bin;
  const w = await fichiersHub({ host: binHost(bin) });
  open.push(w);
  return { w, bin };
}

const write = (file: string, text: string, mtime = new Date('2026-03-04T10:00:00Z')) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  utimesSync(file, mtime, mtime);
};

/** Every file and folder under `dir` — a folder without its date (it changes with what it holds). */
function state(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      const s = lstatSync(full);
      const rel = path.relative(dir, full).split(path.sep).join('/');
      if (s.isSymbolicLink()) out.push(`${rel}|lien`);
      else if (s.isDirectory()) {
        out.push(`${rel}/|${s.ino}`);
        walk(full);
      } else out.push(`${rel}|${s.size}|${s.mtimeMs}|${s.ino}`);
    }
  };
  walk(dir);
  return out.sort();
}

/** What changed between two states: [gone, new]. */
function diff(before: string[], after: string[]): [string[], string[]] {
  return [before.filter((x) => !after.includes(x)), after.filter((x) => !before.includes(x))];
}

async function addRoot(w: FichiersHub, dir: string): Promise<string> {
  return (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: dir })).id;
}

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
    `${API}/folder?root=${root}&rel=${encodeURIComponent(parent)}&hidden=1`,
  );
  const e = f.entries.find((x) => x.name === rel.split('/').pop());
  if (!e) throw new Error(`${rel} absent : ${f.entries.map((x) => x.name).join(', ')}`);
  return e.id;
}

const names = async (w: FichiersHub, root: string, rel = '') =>
  (
    await ok<FolderDto>(w, 'GET', `${API}/folder?root=${root}&rel=${encodeURIComponent(rel)}`)
  ).entries
    .map((e) => e.name)
    .sort();

const act = (w: FichiersHub, what: string, body: unknown) =>
  ok<ActionResult>(w, 'POST', `${API}/actions/${what}`, body);
const done = (r: ActionResult) => {
  if (!r.ok) throw new Error(r.message);
  return r;
};
const undo = (w: FichiersHub, groupId: string) =>
  ok<UndoResult>(w, 'POST', `${API}/actions/${groupId}/undo`, {});
const refusal = async (w: FichiersHub, what: string, body: unknown) => {
  const r = await w.hub.request<{ error?: string; message?: string }>(
    'POST',
    `${API}/actions/${what}`,
    body,
  );
  return { status: r.status, text: JSON.stringify(r.body) };
};
const enable = (w: FichiersHub) => ok(w, 'POST', `${API}/actions/enabled`, { on: true });

function tree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'act-'));
  write(path.join(root, 'Cours/Thermo/cours.pdf'), '%PDF-1.4 cours');
  write(path.join(root, 'Cours/Thermo/td.txt'), 'td');
  write(path.join(root, 'Cours/notes.txt'), 'notes');
  write(path.join(root, 'Divers/plan.txt'), 'plan');
  write(path.join(root, 'Divers/notes.txt'), 'autres notes');
  write(path.join(root, 'Projets/site/package.json'), '{}');
  write(path.join(root, 'Projets/site/index.js'), 'x');
  write(path.join(root, 'Projets/site/.git/HEAD'), 'ref: refs/heads/main');
  write(path.join(root, 'Projets/site/node_modules/a/index.js'), 'x');
  mkdirSync(path.join(root, 'Liens'));
  symlinkSync(path.join(root, 'Cours'), path.join(root, 'Liens', 'raccourci'), 'junction');
  return root;
}

describe('actions sur les fichiers : interrupteur et noms', () => {
  it('éteint par défaut : chaque route d’action répond 403, rien ne change', async () => {
    const root = tree();
    const { w } = await world();
    const r = await addRoot(w, root);
    await scanAll(w);
    const before = state(root);
    const id = await entryId(w, r, 'Cours/notes.txt');
    expect(await ok(w, 'GET', `${API}/actions/state`)).toEqual({ enabled: false });
    for (const [what, body] of [
      ['rename', { entryId: id, name: 'b.txt' }],
      ['move', { entryIds: [id], target: { rootId: r } }],
      ['create', { target: { rootId: r }, kind: 'folder' }],
      ['trash', { entryIds: [id] }],
      ['describe', { entryIds: [id] }],
      [`${'00000000-0000-4000-8000-000000000000'}/undo`, {}],
      ['open-bin', {}],
    ] as const)
      expect((await refusal(w, what, body)).status, what).toBe(403);
    expect((await w.hub.request('GET', `${API}/actions/history`)).status).toBe(403);
    expect(state(root)).toEqual(before);
  });

  it('noms refusés par Windows : CON, nul.txt, « a: b », point ou espace final, « .. »', () => {
    for (const bad of [
      'CON',
      'nul.txt',
      'a: b',
      'fin.',
      'fin ',
      '..',
      'a/b',
      'a\\b',
      'com1.log',
      '',
    ])
      expect(nameRefusal(bad), bad).not.toBeNull();
    for (const good of ['rapport final.pdf', 'Été 2026', '.gitignore', 'console.txt'])
      expect(nameRefusal(good), good).toBeNull();
  });
});

describe('actions sur les fichiers : faire, puis Annuler', () => {
  it('renommer, créer, déplacer, Corbeille, puis Annuler chacun : le dossier revient identique', async () => {
    const root = tree();
    const { w } = await world();
    const r = await addRoot(w, root);
    await scanAll(w);
    await enable(w);
    const start = state(root);

    // Rename: only that name changes (same file: same size, date, identity).
    const notes = await entryId(w, r, 'Cours/notes.txt');
    const ren = done(await act(w, 'rename', { entryId: notes, name: 'notes-thermo.txt' }));
    const [gone1, new1] = diff(start, state(root));
    expect(gone1).toHaveLength(1);
    expect(new1).toEqual([gone1[0]!.replace('Cours/notes.txt', 'Cours/notes-thermo.txt')]);
    expect(await entryId(w, r, 'Cours/notes-thermo.txt')).toBe(notes); // same row

    // Create a folder and a .txt: selected for a rename (its id), nothing else changes.
    const beforeCreate = state(root);
    const mk = done(
      await act(w, 'create', {
        target: { entryId: await entryId(w, r, 'Divers') },
        kind: 'folder',
      }),
    );
    const txt = done(await act(w, 'create', { target: { rootId: r }, kind: 'file', ext: 'txt' }));
    const [goneC, newC] = diff(beforeCreate, state(root));
    expect(goneC).toEqual([]);
    expect(newC.map((x) => x.split('|')[0])).toEqual([
      'Divers/Nouveau dossier/',
      'Nouveau document.txt',
    ]);
    expect(await names(w, r, 'Divers')).toContain('Nouveau dossier');
    expect(readFileSync(path.join(root, 'Nouveau document.txt'), 'utf8')).toBe('');
    expect(txt.entryIds).toHaveLength(1);

    // Move two elements in one action.
    const plan = await entryId(w, r, 'Divers/plan.txt');
    const thermo = await entryId(w, r, 'Cours/Thermo');
    const mv = done(
      await act(w, 'move', {
        entryIds: [plan, thermo],
        target: { entryId: await entryId(w, r, 'Projets') },
      }),
    );
    expect(mv.summary).toMatch(/2 éléments déplacés/);
    expect(existsSync(path.join(root, 'Projets/Thermo/cours.pdf'))).toBe(true);
    expect(await entryId(w, r, 'Projets/Thermo')).toBe(thermo);

    // Recycle Bin: a folder with its files.
    const divers = await entryId(w, r, 'Divers');
    const described = await ok<DescribedDto[]>(w, 'POST', `${API}/actions/describe`, {
      entryIds: [divers],
    });
    expect(described[0]).toMatchObject({ name: 'Divers', isDir: true, files: 1 });
    const tr = done(await act(w, 'trash', { entryIds: [divers] }));
    expect(existsSync(path.join(root, 'Divers'))).toBe(false);
    expect(await names(w, r)).not.toContain('Divers');

    const history = await ok<ActionDto[]>(w, 'GET', `${API}/actions/history`);
    expect(history.map((h) => h.kind)).toEqual(['trash', 'move', 'create', 'create', 'rename']);

    // « Annuler », the newest first.
    expect(await undo(w, tr.groupId)).toMatchObject({ ok: true });
    expect(await entryId(w, r, 'Divers')).toBe(divers); // same row, back
    expect(await undo(w, mv.groupId)).toMatchObject({ ok: true });
    expect(await entryId(w, r, 'Cours/Thermo')).toBe(thermo);
    expect(await undo(w, txt.groupId)).toMatchObject({ ok: true });
    expect(await undo(w, mk.groupId)).toMatchObject({ ok: true });
    expect(await undo(w, ren.groupId)).toMatchObject({ ok: true });
    expect(state(root)).toEqual(start);
    expect(await undo(w, ren.groupId)).toMatchObject({ ok: false, message: 'Déjà annulée.' });
    const after = await ok<ActionDto[]>(w, 'GET', `${API}/actions/history`);
    // Undoing the two creations sent them to the Recycle Bin: 2 more actions, never a deletion.
    expect(after.filter((h) => h.state === 'undone')).toHaveLength(5);
    expect(after.filter((h) => h.kind === 'trash' && h.state === 'done')).toHaveLength(2);
  });

  it('jamais d’écrasement : le nom pris propose « nom (2) » ; un déplacement en conflit ne fait rien', async () => {
    const root = tree();
    const { w } = await world();
    const r = await addRoot(w, root);
    await scanAll(w);
    await enable(w);
    const before = state(root);
    const notes = await entryId(w, r, 'Cours/notes.txt');
    const ren = await act(w, 'rename', {
      entryId: await entryId(w, r, 'Divers/notes.txt'),
      name: 'plan.txt',
    });
    expect(ren).toMatchObject({
      ok: false,
      conflict: [{ name: 'plan.txt', suggestion: 'plan (2).txt' }],
    });
    const other = await entryId(w, r, 'Divers/notes.txt');
    const mv = await act(w, 'move', {
      entryIds: [other],
      target: { entryId: await entryId(w, r, 'Cours') },
    });
    expect(mv).toMatchObject({
      ok: false,
      conflict: [{ name: 'notes.txt', suggestion: 'notes (2).txt' }],
    });
    expect(state(root)).toEqual(before);
    expect(readFileSync(path.join(root, 'Cours/notes.txt'), 'utf8')).toBe('notes');
    // With « nom (2) » accepted.
    done(
      await act(w, 'move', {
        entryIds: [other],
        target: { entryId: await entryId(w, r, 'Cours') },
        numbered: true,
      }),
    );
    expect(readFileSync(path.join(root, 'Cours/notes (2).txt'), 'utf8')).toBe('autres notes');
    expect(readFileSync(path.join(root, 'Cours/notes.txt'), 'utf8')).toBe('notes');
    // The extension changes only when confirmed.
    const ext = await act(w, 'rename', { entryId: notes, name: 'notes.md' });
    expect(ext).toMatchObject({ ok: false, extensionChange: { from: 'txt', to: 'md' } });
    expect(existsSync(path.join(root, 'Cours/notes.txt'))).toBe(true);
    done(await act(w, 'rename', { entryId: notes, name: 'notes.md', confirmExtension: true }));
    // A forbidden name: refused (400), nothing done.
    for (const bad of ['CON', 'nul.txt', 'a: b', 'fin.'])
      expect((await refusal(w, 'rename', { entryId: notes, name: bad })).status, bad).toBe(400);
    expect(existsSync(path.join(root, 'Cours/notes.md'))).toBe(true);
  });

  it('refusé : racine, lien ou jonction, dossier masqué, .git, node_modules, dans lui-même, hors des racines', async () => {
    const root = tree();
    const { w } = await world();
    const r = await addRoot(w, root);
    await scanAll(w);
    await enable(w);
    const before = state(root);
    const rootRow = (await ok<FolderDto>(w, 'GET', `${API}/folder?root=${r}&rel=`)).self!.id;
    const cases: [string, unknown, RegExp][] = [
      ['rename', { entryId: rootRow, name: 'X' }, /dossier scanné lui-même/],
      [
        'rename',
        { entryId: await entryId(w, r, 'Liens/raccourci'), name: 'x' },
        /Lien ou jonction/,
      ],
      [
        'rename',
        { entryId: await entryId(w, r, 'Projets/site/.git'), name: 'git2' },
        /\.git|recréable/,
      ],
      ['trash', { entryIds: [await entryId(w, r, 'Projets/site/node_modules')] }, /recréable/],
      [
        'move',
        {
          entryIds: [await entryId(w, r, 'Cours')],
          target: { entryId: await entryId(w, r, 'Cours/Thermo') },
        },
        /dans lui-même/,
      ],
      [
        'move',
        {
          entryIds: [await entryId(w, r, 'Divers/plan.txt')],
          target: { entryId: await entryId(w, r, 'Liens/raccourci') },
        },
        /Lien ou jonction|dossier/,
      ],
      [
        'move',
        {
          entryIds: [await entryId(w, r, 'Divers/plan.txt')],
          target: { entryId: await entryId(w, r, 'Projets/site/node_modules') },
        },
        /recréable/,
      ],
    ];
    for (const [what, body, re] of cases) {
      const got = await refusal(w, what, body);
      expect(got.status, `${what} ${JSON.stringify(body)}`).toBe(409);
      expect(got.text).toMatch(re);
    }
    // « .. » in a name, a path from elsewhere: never a path, only an id and a valid name.
    expect(
      (
        await refusal(w, 'rename', {
          entryId: await entryId(w, r, 'Divers/plan.txt'),
          name: '../plan.txt',
        })
      ).status,
    ).toBe(400);
    expect(
      (await refusal(w, 'move', { entryIds: ['/etc/passwd'], target: { rootId: r } })).status,
    ).toBe(409);
    // A hidden folder (« Ne pas afficher ni scanner »).
    await ok(w, 'POST', `${API}/hidden`, { rootId: r, rel: 'Divers' });
    const hidden = await refusal(w, 'trash', {
      entryIds: [await entryId(w, r, 'Divers/plan.txt')],
    });
    expect(hidden.status).toBe(409);
    expect(hidden.text).toMatch(/masqué/);
    expect(state(root)).toEqual(before);
  });
});

describe('actions sur les fichiers : volumes, OneDrive, étiquettes, suivi', () => {
  it('autre volume simulé : déplacement refusé, rien ne bouge', async () => {
    const a = tree();
    const b = mkdtempSync(path.join(tmpdir(), 'act-b-'));
    write(path.join(b, 'Bureau.txt'), 'b');
    process.env.TOOLBOX_FICHIERS_OTHER_VOLUME = b;
    const { w } = await world();
    const ra = await addRoot(w, a);
    const rb = await addRoot(w, b);
    await scanAll(w);
    await enable(w);
    const before = [state(a), state(b)];
    const got = await refusal(w, 'move', {
      entryIds: [await entryId(w, ra, 'Divers/plan.txt')],
      target: { rootId: rb },
    });
    expect(got.status).toBe(409);
    expect(got.text).toMatch(/autre disque/);
    expect([state(a), state(b)]).toEqual(before);
    // Same volume (no simulation): from a scanned folder to another, the same row.
    delete process.env.TOOLBOX_FICHIERS_OTHER_VOLUME;
    const plan = await entryId(w, ra, 'Divers/plan.txt');
    done(await act(w, 'move', { entryIds: [plan], target: { rootId: rb } }));
    expect(await entryId(w, rb, 'plan.txt')).toBe(plan);
  });

  it('OneDrive simulé : renommer et déplacer sans rien lire ; sortir un « en ligne uniquement » : refusé', async () => {
    const od = mkdtempSync(path.join(tmpdir(), 'act-od-'));
    const other = mkdtempSync(path.join(tmpdir(), 'act-local-'));
    process.env.OneDrive = od;
    process.env.TOOLBOX_FICHIERS_FAKE_ONLINE = '^nuage';
    write(path.join(od, 'nuage.pdf'), 'seulement en ligne');
    write(path.join(od, 'local.txt'), 'sur le PC');
    mkdirSync(path.join(od, 'Classeur'));
    const { w } = await world();
    const ro = await addRoot(w, od);
    const rl = await addRoot(w, other);
    await scanAll(w);
    await enable(w);
    const from = actionStats.length;
    const nuage = await entryId(w, ro, 'nuage.pdf');
    done(await act(w, 'rename', { entryId: nuage, name: 'nuage-2026.pdf' }));
    done(
      await act(w, 'move', {
        entryIds: [nuage],
        target: { entryId: await entryId(w, ro, 'Classeur') },
      }),
    );
    expect(existsSync(path.join(od, 'Classeur/nuage-2026.pdf'))).toBe(true);
    const out = await refusal(w, 'move', { entryIds: [nuage], target: { rootId: rl } });
    expect(out.status).toBe(409);
    expect(out.text).toMatch(/en ligne uniquement/);
    // The folder holding it: refused too.
    expect(
      (
        await refusal(w, 'move', {
          entryIds: [await entryId(w, ro, 'Classeur')],
          target: { rootId: rl },
        })
      ).text,
    ).toMatch(/en ligne uniquement/);
    // Never asked to the system (lstat) about the online-only file itself.
    const touched = actionStats.slice(from).map((p) => path.basename(p));
    expect(touched.filter((n) => n.startsWith('nuage'))).toEqual([]);
    // A file on the PC may leave OneDrive (no download).
    done(
      await act(w, 'move', {
        entryIds: [await entryId(w, ro, 'local.txt')],
        target: { rootId: rl },
      }),
    );
  });

  it('étiquettes : renommé puis déplacé par ToolBox, gardées ; aucune en attente, aucun rattachement ; Corbeille puis Annuler', async () => {
    const root = tree();
    const { w } = await world();
    const r = await addRoot(w, root);
    await scanAll(w);
    await enable(w);
    const pdf = await entryId(w, r, 'Cours/Thermo/cours.pdf');
    await ok(w, 'POST', `${API}/labels/apply`, {
      ops: addOps(pdf, { family: 'course', value: 'Thermo' }),
    });
    const thermo = await entryId(w, r, 'Cours/Thermo');
    await ok(w, 'POST', `${API}/labels/apply`, {
      ops: addOps(thermo, { family: 'free', value: 'à revoir' }),
    });
    done(await act(w, 'rename', { entryId: pdf, name: 'chapitre-1.pdf' }));
    done(
      await act(w, 'move', {
        entryIds: [thermo],
        target: { entryId: await entryId(w, r, 'Divers') },
      }),
    );
    await scanAll(w);
    expect(await entryId(w, r, 'Divers/Thermo/chapitre-1.pdf')).toBe(pdf);
    const labels = await ok<EntryLabelsDto>(w, 'GET', `${API}/labels/entry/${pdf}`);
    expect(labels.labels.map((l) => `${l.family}:${l.value}`).sort()).toEqual([
      'course:Thermo',
      'free:à revoir',
    ]);
    expect(labels.attached ?? null).toBeNull();
    expect(await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`)).toEqual([]);
    // To the Recycle Bin: kept, not « en attente »; back with « Annuler ».
    const tr = done(await act(w, 'trash', { entryIds: [thermo] }));
    await scanAll(w);
    expect(await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`)).toEqual([]);
    expect(await undo(w, tr.groupId)).toMatchObject({ ok: true });
    await scanAll(w);
    expect((await ok<EntryLabelsDto>(w, 'GET', `${API}/labels/entry/${pdf}`)).labels).toHaveLength(
      2,
    );
    expect(await ok<LabelPendingDto[]>(w, 'GET', `${API}/labels/pending`)).toEqual([]);
  });

  it('écho du suivi des changements : aucun doublon, aucune ligne de plus', async () => {
    process.env.TOOLBOX_FICHIERS_NO_AUTO = '0';
    process.env.TOOLBOX_FICHIERS_DEBOUNCE_MS = '50';
    const root = tree();
    const { w } = await world();
    const r = await addRoot(w, root);
    await idle(w);
    await enable(w);
    const count = async () =>
      (await names(w, r, 'Cours')).length +
      (await names(w, r, 'Divers')).length +
      (await names(w, r)).length;
    const n0 = await count();
    done(
      await act(w, 'rename', { entryId: await entryId(w, r, 'Cours/notes.txt'), name: 'n2.txt' }),
    );
    done(
      await act(w, 'move', {
        entryIds: [await entryId(w, r, 'Divers/plan.txt')],
        target: { entryId: await entryId(w, r, 'Cours') },
      }),
    );
    done(
      await act(w, 'create', { target: { entryId: await entryId(w, r, 'Cours') }, kind: 'folder' }),
    );
    // Let the tracking see its own echo.
    await new Promise((res) => setTimeout(res, 600));
    await idle(w);
    expect(await names(w, r, 'Cours')).toEqual(['Nouveau dossier', 'Thermo', 'n2.txt', 'plan.txt']);
    expect(await names(w, r, 'Divers')).toEqual(['notes.txt']);
    expect(await count()).toBe(n0 + 1);
  });

  it('fichiers Office créés : valides (pas 0 octet), lus par le lecteur de ToolBox', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'act-office-'));
    const { w } = await world();
    const r = await addRoot(w, root);
    await scanAll(w);
    await enable(w);
    for (const ext of ['docx', 'xlsx', 'pptx'] as const) {
      done(await act(w, 'create', { target: { rootId: r }, kind: 'file', ext }));
      const file = path.join(root, `Nouveau document.${ext}`);
      const bytes = readFileSync(file);
      expect(bytes.length).toBeGreaterThan(1000);
      expect(bytes.subarray(0, 2).toString()).toBe('PK');
      expect(() => officeText(new Uint8Array(bytes), ext)).not.toThrow();
    }
    expect(
      (await refusal(w, 'create', { target: { rootId: r }, kind: 'file', ext: 'exe' })).status,
    ).toBe(400);
  });

  it('Annuler impossible : l’élément a changé entre-temps, ou son ancienne place est prise', async () => {
    const root = tree();
    const { w } = await world();
    const r = await addRoot(w, root);
    await scanAll(w);
    await enable(w);
    const ren = done(
      await act(w, 'rename', { entryId: await entryId(w, r, 'Cours/notes.txt'), name: 'n2.txt' }),
    );
    write(path.join(root, 'Cours/notes.txt'), 'un nouveau fichier au même nom');
    const u = await undo(w, ren.groupId);
    expect(u).toMatchObject({ ok: false });
    expect((u as { message: string }).message).toMatch(/existe déjà/);
    expect(readFileSync(path.join(root, 'Cours/notes.txt'), 'utf8')).toBe(
      'un nouveau fichier au même nom',
    );
    const mv = done(
      await act(w, 'rename', {
        entryId: await entryId(w, r, 'Divers/plan.txt'),
        name: 'plan2.txt',
      }),
    );
    // Changed by another program meanwhile (replaced: another file under that name).
    renameSync(path.join(root, 'Divers/plan2.txt'), path.join(root, 'Divers/ailleurs.txt'));
    write(path.join(root, 'Divers/plan2.txt'), 'autre contenu, autre fichier');
    const u2 = await undo(w, mv.groupId);
    expect(u2).toMatchObject({ ok: false });
    expect(existsSync(path.join(root, 'Divers/plan.txt'))).toBe(false);
  });
});
