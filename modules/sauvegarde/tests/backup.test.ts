// v0.54.0: « Sauvegarde » through its routes — a folder plays the external
// disk (TOOLBOX_SAUVEGARDE_VOLUMES). Only « Sauvegarde ToolBox » is written;
// nothing is ever deleted from the disk; interrupted, stopped by an unplugged
// disk, then started again, a backup copies only what is not good yet.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JobInfo } from '@hub/sdk/core';
import { createTestHost, createTestHub, loadModuleFolder, type TestHub } from '@hub/sdk/testing';
import { testHooks } from '../backend/backup';
import { IDENTITY_FILE, TEMP_FOLDER } from '../backend/disk';
import type { BackupResult, StateDto, VolumeDto } from '../shared/types';

const API = '/api/modules/sauvegarde';

let base: string;
let pc: string;
let volume: string;
let hub: TestHub;
let awake: { on: number; off: number };

/** Every file under a folder (relative, « / »), with its content. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else out[path.relative(dir, full).split(path.sep).join('/')] = readFileSync(full, 'utf8');
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

async function ok<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await hub.request<T>(method, `${API}${url}`, body);
  if (r.status >= 400) throw new Error(`${method} ${url} → ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

async function waitJob(id: string): Promise<JobInfo> {
  for (let i = 0; i < 400; i++) {
    const jobs = (await hub.request<JobInfo[]>('GET', '/api/core/jobs?module=sauvegarde')).body;
    const job = jobs.find((j) => j.id === id);
    if (job && !['queued', 'running'].includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('tâche jamais terminée');
}

const state = () => ok<StateDto>('GET', '/state');
const check = async () => waitJob((await ok<{ jobId: string }>('POST', '/check')).jobId);
const backup = async () => waitJob((await ok<{ jobId: string }>('POST', '/backup')).jobId);
const folder = () => path.join(volume, 'Sauvegarde ToolBox');

async function start(dataDir?: string): Promise<void> {
  awake = { on: 0, off: 0 };
  hub = await createTestHub({
    modules: [await loadModuleFolder(path.resolve(import.meta.dirname, '..'))],
    loadExamples: false,
    dataDir,
    host: createTestHost({
      keepAwake: () => {
        awake.on++;
        return () => {
          awake.off++;
        };
      },
    }),
  });
}

beforeEach(async () => {
  base = mkdtempSync(path.join(tmpdir(), 'sauvegarde-'));
  pc = path.join(base, 'pc');
  volume = path.join(base, 'E');
  mkdirSync(path.join(pc, 'Documents', 'Projet', 'src'), { recursive: true });
  mkdirSync(path.join(pc, 'Bureau', 'Projet'), { recursive: true });
  mkdirSync(path.join(volume, 'ToolBox', 'manuel'), { recursive: true });
  writeFileSync(path.join(pc, 'Documents', 'Projet', 'notes.txt'), 'notes');
  writeFileSync(path.join(pc, 'Documents', 'Projet', 'src', 'main.py'), 'print(1)');
  writeFileSync(path.join(pc, 'Bureau', 'Projet', 'autre.txt'), 'autre projet');
  writeFileSync(path.join(pc, 'Documents', 'CV.pdf'), 'cv');
  // Thomas's own backup by hand, on the same disk: never touched.
  writeFileSync(path.join(volume, 'ToolBox', 'manuel', 'garde.txt'), 'à moi');
  process.env.TOOLBOX_SAUVEGARDE_VOLUMES = volume;
  delete process.env.TOOLBOX_SAUVEGARDE_FAKE_ONLINE;
  testHooks.afterFile = null;
  await start(path.join(base, 'data'));
});

afterEach(async () => {
  testHooks.afterFile = null;
  await hub.close();
  delete process.env.TOOLBOX_SAUVEGARDE_VOLUMES;
  delete process.env.TOOLBOX_SAUVEGARDE_FAKE_ONLINE;
  rmSync(base, { recursive: true, force: true });
});

async function addAll(): Promise<void> {
  await ok('POST', '/items', {
    paths: [
      path.join(pc, 'Documents', 'Projet'),
      path.join(pc, 'Bureau', 'Projet'),
      path.join(pc, 'Documents', 'CV.pdf'),
    ],
  });
}

async function chooseDisk(): Promise<void> {
  const volumes = await ok<VolumeDto[]>('GET', '/volumes');
  expect(volumes.map((v) => v.root)).toEqual([volume]);
  await ok('POST', '/disk', { root: volume });
}

describe('Sauvegarde', () => {
  it('saves the list in a readable tree, two « Projet » never mixed, the rest of the disk untouched', async () => {
    await addAll();
    await chooseDisk();
    expect(existsSync(path.join(folder(), IDENTITY_FILE))).toBe(true);
    let s = await state();
    expect(s.disk?.root).toBe(volume);
    expect(s.items.map((i) => i.state)).toEqual(['never', 'never', 'never']);
    const checked = await check();
    expect(checked.result).toMatchObject({ newFiles: 4, changedFiles: 0, bytes: 27 });
    const job = await backup();
    expect(job.status).toBe('succeeded');
    expect(job.result).toMatchObject({ copied: 4, replaced: 0, skipped: 0 });
    expect(awake).toEqual({ on: 1, off: 1 });
    const t = tree(folder());
    delete t[IDENTITY_FILE];
    expect(t).toEqual({
      'Projet/notes.txt': 'notes',
      'Projet/src/main.py': 'print(1)',
      'Projet (Bureau)/autre.txt': 'autre projet',
      'CV.pdf': 'cv',
    });
    expect(tree(path.join(volume, 'ToolBox'))).toEqual({ 'manuel/garde.txt': 'à moi' });
    await check();
    s = await state();
    expect(s.items.map((i) => i.state)).toEqual(['up-to-date', 'up-to-date', 'up-to-date']);
    expect(s.items[1]!.onDisk).toBe('Sauvegarde ToolBox\\Projet (Bureau)');
  });

  it('copies only what is new or changed, replaces a changed file, never deletes from the disk', async () => {
    await addAll();
    await chooseDisk();
    await backup();
    expect((await backup()).result).toMatchObject({ copied: 0, replaced: 0, upToDate: 4 });
    const notes = path.join(pc, 'Documents', 'Projet', 'notes.txt');
    writeFileSync(notes, 'notes v2');
    utimesSync(notes, new Date(), new Date(Date.now() + 5000));
    writeFileSync(path.join(pc, 'Documents', 'Projet', 'nouveau.txt'), 'nouveau');
    rmSync(path.join(pc, 'Documents', 'Projet', 'src'), { recursive: true });
    await check();
    const s = await state();
    expect(s.items[0]).toMatchObject({ state: 'changed', newFiles: 1, changedFiles: 1 });
    expect((await backup()).result).toMatchObject({ copied: 1, replaced: 1 });
    expect(readFileSync(path.join(folder(), 'Projet', 'notes.txt'), 'utf8')).toBe('notes v2');
    // Deleted on the PC: still on the disk.
    expect(readFileSync(path.join(folder(), 'Projet', 'src', 'main.py'), 'utf8')).toBe('print(1)');
    // A copy removed by hand from the disk is copied again.
    rmSync(path.join(folder(), 'CV.pdf'));
    expect((await backup()).result).toMatchObject({ copied: 1 });
  });

  it('removing from the list deletes nothing; the name stays reserved', async () => {
    await addAll();
    await chooseDisk();
    await backup();
    const before = tree(folder());
    const s = await state();
    await ok('DELETE', `/items/${s.items[0]!.id}`);
    expect(existsSync(path.join(pc, 'Documents', 'Projet', 'notes.txt'))).toBe(true);
    expect(tree(folder())).toEqual(before);
    // Another « Projet » added: never in the old one's folder.
    mkdirSync(path.join(pc, 'Musique', 'Projet'), { recursive: true });
    writeFileSync(path.join(pc, 'Musique', 'Projet', 'son.wav'), 'son');
    await ok('POST', '/items', { paths: [path.join(pc, 'Musique', 'Projet')] });
    await backup();
    expect(readFileSync(path.join(folder(), 'Projet (Musique)', 'son.wav'), 'utf8')).toBe('son');
    expect(existsSync(path.join(folder(), 'Projet', 'son.wav'))).toBe(false);
    // « Annuler »: the same element comes back, with its folder.
    await ok('POST', `/items/${s.items[0]!.id}/restore`);
    expect((await state()).items.find((i) => i.id === s.items[0]!.id)?.onDisk).toBe(
      'Sauvegarde ToolBox\\Projet',
    );
  });

  it('refuses an element inside another one, or one that contains one', async () => {
    await addAll();
    const r = await ok<{ added: string[]; refused: { reason: string }[] }>('POST', '/items', {
      paths: [path.join(pc, 'Documents', 'Projet', 'src'), path.join(pc, 'Documents')],
    });
    expect(r.added).toEqual([]);
    expect(r.refused.map((x) => x.reason)).toEqual([
      expect.stringMatching(/déjà sauvegardé avec/),
      expect.stringMatching(/contient/),
    ]);
  });

  it('cancelled half-way, then started again: copies only what is missing', async () => {
    for (let i = 0; i < 10; i++)
      writeFileSync(path.join(pc, 'Documents', 'Projet', `f${i}.txt`), `fichier ${i}`);
    await addAll();
    await chooseDisk();
    let jobId = '';
    testHooks.afterFile = async (n) => {
      if (n === 5) await hub.request('POST', `/api/core/jobs/${jobId}/cancel`);
    };
    jobId = (await ok<{ jobId: string }>('POST', '/backup')).jobId;
    const first = await waitJob(jobId);
    expect(first.status).toBe('cancelled');
    expect(awake.off).toBe(awake.on);
    testHooks.afterFile = null;
    const second = await backup();
    const r = second.result as BackupResult;
    expect(r.copied).toBe(14 - 5);
    expect(r.upToDate).toBe(5);
    expect(readdirSync(path.join(folder(), TEMP_FOLDER))).toEqual([]);
  });

  it('a disk unplugged during the backup stops it; plugged again, it resumes', async () => {
    for (let i = 0; i < 6; i++)
      writeFileSync(path.join(pc, 'Documents', 'Projet', `f${i}.txt`), `fichier ${i}`);
    await addAll();
    await chooseDisk();
    const away = path.join(base, 'debranche');
    testHooks.afterFile = (n) => {
      if (n === 3) renameSync(volume, away);
    };
    const job = await backup();
    expect(job.status).toBe('failed');
    expect(job.error).toMatch(/ne répond plus.*3 fichier\(s\) copiés/);
    testHooks.afterFile = null;
    expect((await state()).disk?.root).toBeNull();
    expect((await hub.request('POST', `${API}/backup`)).status).toBe(409);
    // Plugged again, under another « letter »: recognised by its identity.
    const other = path.join(base, 'F');
    renameSync(away, other);
    process.env.TOOLBOX_SAUVEGARDE_VOLUMES = other;
    volume = other;
    expect((await state()).disk?.root).toBe(other);
    const again = await backup();
    expect(again.result).toMatchObject({ copied: 10 - 3, upToDate: 3 });
    expect(Object.keys(tree(folder())).filter((f) => f.startsWith('Projet/'))).toHaveLength(8);
  });

  it('never copies a node_modules folder, at any depth, and counts them in the summary', async () => {
    const projet = path.join(pc, 'Documents', 'Projet');
    mkdirSync(path.join(projet, 'node_modules', 'lib'), { recursive: true });
    writeFileSync(path.join(projet, 'node_modules', 'lib', 'index.js'), 'x');
    mkdirSync(path.join(projet, 'src', 'app', 'node_modules'), { recursive: true });
    writeFileSync(path.join(projet, 'src', 'app', 'node_modules', 'a.js'), 'a');
    writeFileSync(path.join(projet, 'src', 'app', 'app.js'), 'app');
    // A file of that name is not a folder: copied as any other.
    writeFileSync(path.join(pc, 'Bureau', 'Projet', 'node_modules'), 'fichier');
    await addAll();
    await chooseDisk();
    const checked = await check();
    expect(checked.result).toMatchObject({ newFiles: 6, ignoredNodeModules: 2, skipped: 0 });
    expect((await state()).check?.ignoredNodeModules).toBe(2);
    const job = await backup();
    expect(job.result).toMatchObject({ copied: 6, skipped: 0 });
    const copied = Object.keys(tree(folder()));
    expect(copied.filter((f) => f.includes('node_modules'))).toEqual([
      'Projet (Bureau)/node_modules',
    ]);
    expect(copied).toContain('Projet/src/app/app.js');
  });

  it('never reads a OneDrive file « en ligne uniquement »: reported, not copied', async () => {
    writeFileSync(path.join(pc, 'Documents', 'Projet', 'nuage.mp4'), 'dans le nuage');
    process.env.TOOLBOX_SAUVEGARDE_FAKE_ONLINE = '^nuage';
    await addAll();
    await chooseDisk();
    const job = await backup();
    expect(job.result).toMatchObject({ copied: 4, skipped: 1 });
    expect(job.details?.errors).toEqual([
      { item: 'Projet/nuage.mp4', reason: expect.stringMatching(/en ligne uniquement/) },
    ]);
    expect(existsSync(path.join(folder(), 'Projet', 'nuage.mp4'))).toBe(false);
  });

  it('refuses a « Sauvegarde ToolBox » that is not ToolBox’s, and a backup without a disk', async () => {
    await addAll();
    expect((await hub.request('POST', `${API}/backup`)).status).toBe(409);
    mkdirSync(folder());
    writeFileSync(path.join(folder(), 'perso.txt'), 'perso');
    const r = await hub.request<{ message: string }>('POST', `${API}/disk`, { root: volume });
    expect(r.status).toBe(409);
    expect(tree(folder())).toEqual({ 'perso.txt': 'perso' });
  });

  it('a disk chosen again keeps its identity; a restart resumes nothing by itself', async () => {
    await addAll();
    await chooseDisk();
    const id = (await state()).disk!.id;
    await ok('POST', '/disk', { root: volume });
    expect((await state()).disk!.id).toBe(id);
    await hub.close();
    await start(path.join(base, 'data'));
    const s = await state();
    expect(s.running).toBeNull();
    expect(s.items.map((i) => i.state)).toEqual(['never', 'never', 'never']);
    expect(statSync(folder()).isDirectory()).toBe(true);
    expect(Object.keys(tree(folder()))).toEqual([IDENTITY_FILE]);
  });
});
