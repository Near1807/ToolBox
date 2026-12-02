// v0.52.0 (ADR 0069): what the retired Coffre left, on a REAL v0.51 base
// (tests/fixtures/coffre-v0.51, built with the v0.51 code). Its folder in
// ToolBox's data: renamed, shown with its size, sent to the Recycle Bin only
// with a confirmation. Its « ToolBox-Coffre » on an old disk: proposed when
// plugged in, renamed only after a confirmation. A disk without it (Thomas's
// new SSD, his manual backup on it): not one file created, changed or renamed.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestHost } from '@hub/sdk/testing';
import type { LegacyDto } from '../backend/legacy';
import { API, fichiersHub, ok, snapshot } from './helpers';

const FIXTURE = path.resolve(import.meta.dirname, '../../../tests/fixtures/coffre-v0.51/hub.db');
/** The disk the fixture's Coffre knew. */
const DISK_ID = '1d2d5f09-40df-4aa8-9ed0-42d6018e4d91';
const DISK_REL = path.join('ToolBox-Coffre', 'ToolBox-Coffre');

let base: string;
let E: string;
let SSD: string;
const before = process.env.TOOLBOX_FICHIERS_VOLUMES;

/** The new SSD: Thomas's manual backup, nothing of ToolBox. */
function newSsd(): string {
  const dir = path.join(base, 'SSD');
  mkdirSync(path.join(dir, 'Sauvegarde manuelle', 'Documents'), { recursive: true });
  writeFileSync(path.join(dir, 'Sauvegarde manuelle', 'Documents', 'cv.pdf'), 'pdf');
  writeFileSync(path.join(dir, 'Sauvegarde manuelle', 'notes.txt'), 'notes');
  return dir;
}

/** The old disk: its « ToolBox-Coffre » with the identity the Coffre wrote. */
function oldDisk(): string {
  const dir = path.join(base, 'E');
  const coffre = path.join(dir, DISK_REL);
  mkdirSync(path.join(coffre, 'Cours'), { recursive: true });
  writeFileSync(
    path.join(coffre, '_identite-toolbox-coffre.json'),
    JSON.stringify({
      format: 'toolbox-coffre',
      version: 1,
      id: DISK_ID,
      name: 'Ancien disque 1 To',
    }),
  );
  writeFileSync(path.join(coffre, 'Cours', 'cours.txt'), 'copie');
  return dir;
}

/** A data folder with the v0.51 base and the Coffre's copies. */
function v051(): string {
  const dataDir = path.join(base, 'userData');
  mkdirSync(path.join(dataDir, 'coffre', 'Cours'), { recursive: true });
  writeFileSync(path.join(dataDir, 'coffre', 'Cours', 'a.txt'), '12345');
  writeFileSync(path.join(dataDir, 'coffre', 'b.txt'), '123');
  copyFileSync(FIXTURE, path.join(dataDir, 'hub.db'));
  return dataDir;
}

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'fichiers-legacy-'));
  SSD = newSsd();
  E = '';
});
afterEach(() => {
  if (before === undefined) delete process.env.TOOLBOX_FICHIERS_VOLUMES;
  else process.env.TOOLBOX_FICHIERS_VOLUMES = before;
});

/** Waits until the old folder's size is known. */
async function legacyMeasured(w: Awaited<ReturnType<typeof fichiersHub>>): Promise<LegacyDto> {
  for (let i = 0; i < 100; i++) {
    const l = await ok<LegacyDto>(w, 'GET', `${API}/legacy`);
    if (l.folders.every((f) => f.bytes !== null)) return l;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('taille jamais calculée');
}

describe('ce que l’ancien Coffre a laissé (base v0.51 réelle)', () => {
  it('le dossier des copies : renommé, jamais supprimé ; Corbeille seulement confirmée', async () => {
    process.env.TOOLBOX_FICHIERS_VOLUMES = SSD;
    const trashed: string[] = [];
    const w = await fichiersHub({
      dataDir: v051(),
      host: createTestHost({ trashItem: async (p) => void trashed.push(p) }),
    });
    try {
      const l = await legacyMeasured(w);
      expect(l.folders).toHaveLength(1);
      const f = l.folders[0]!;
      expect(f.name).toMatch(/^coffre-ancien-\d{4}-\d{2}-\d{2}$/);
      expect(f).toMatchObject({ bytes: 8, files: 2 });
      expect(readFileSync(path.join(f.path, 'Cours', 'a.txt'), 'utf8')).toBe('12345');
      expect(existsSync(path.join(w.dataDir, 'coffre'))).toBe(false);

      // Without the confirmation, or another folder: refused, nothing sent.
      expect(
        (await w.hub.request('POST', `${API}/legacy/folders/trash`, { path: f.path })).status,
      ).toBe(400);
      expect(
        (
          await w.hub.request('POST', `${API}/legacy/folders/trash`, {
            path: w.dataDir,
            confirm: true,
          })
        ).status,
      ).toBe(404);
      expect(trashed).toEqual([]);
      await ok(w, 'POST', `${API}/legacy/folders/trash`, { path: f.path, confirm: true });
      expect(trashed).toEqual([f.path]);
    } finally {
      await w.close();
    }
  });

  it('disque sans ToolBox-Coffre (le nouveau SSD) : rien proposé, aucune écriture, pas d’erreur', async () => {
    process.env.TOOLBOX_FICHIERS_VOLUMES = SSD;
    const ssdBefore = snapshot(SSD);
    const w = await fichiersHub({ dataDir: v051() });
    try {
      const l = await ok<LegacyDto>(w, 'GET', `${API}/legacy`);
      expect(l.disks).toEqual([]);
      expect(
        (await w.hub.request('POST', `${API}/legacy/disks/${DISK_ID}/rename`, { confirm: true }))
          .status,
      ).toBe(404);
    } finally {
      await w.close();
    }
    expect(snapshot(SSD)).toEqual(ssdBefore);
  });

  it('ancien disque branché : proposé, renommé seulement après confirmation, rien d’autre touché', async () => {
    E = oldDisk();
    process.env.TOOLBOX_FICHIERS_VOLUMES = [E, SSD].join(path.delimiter);
    const ssdBefore = snapshot(SSD);
    const eBefore = snapshot(path.join(E, DISK_REL));
    const w = await fichiersHub({ dataDir: v051() });
    try {
      const l = await ok<LegacyDto>(w, 'GET', `${API}/legacy`);
      expect(l.disks).toHaveLength(1);
      const d = l.disks[0]!;
      expect(d).toMatchObject({ id: DISK_ID, path: path.join(E, DISK_REL) });
      expect(d.renameTo).toMatch(/^ToolBox-Coffre-ancien-\d{4}-\d{2}-\d{2}$/);

      // Looking changes nothing; without the confirmation: refused.
      expect(snapshot(path.join(E, DISK_REL))).toEqual(eBefore);
      expect(
        (await w.hub.request('POST', `${API}/legacy/disks/${DISK_ID}/rename`, {})).status,
      ).toBe(400);
      expect(existsSync(path.join(E, DISK_REL))).toBe(true);

      const r = await ok<{ path: string }>(w, 'POST', `${API}/legacy/disks/${DISK_ID}/rename`, {
        confirm: true,
      });
      expect(r.path).toBe(path.join(E, 'ToolBox-Coffre', d.renameTo));
      expect(existsSync(path.join(E, DISK_REL))).toBe(false);
      // The same files inside, the same sizes: one rename only.
      expect(snapshot(r.path)).toEqual(eBefore);
      const after = await ok<LegacyDto>(w, 'GET', `${API}/legacy`);
      expect(after.disks).toEqual([]);
      expect(after.renamed).toEqual([
        expect.objectContaining({ name: 'Ancien disque 1 To', path: r.path }),
      ]);
    } finally {
      await w.close();
    }
    expect(snapshot(SSD)).toEqual(ssdBefore);
  });
});
