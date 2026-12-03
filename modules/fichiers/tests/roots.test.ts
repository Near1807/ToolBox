// v0.52.0: Réglages › Fichiers › « Dossiers scannés » — Documents and Bureau
// by default, where Windows says they are (redirected to OneDrive included);
// add, remove (« Annuler »), reorder; refused: missing, removable disk,
// already included (or containing one), network. OneDrive signalled, nothing
// downloaded. Nothing is written in these folders.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestHost } from '@hub/sdk/testing';
import type { RootDto } from '../backend/index';
import { refusal } from '../backend/places';
import { API, fichiersHub, idle, ok, snapshot, type FichiersHub } from './helpers';

const ENV = ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial', 'TOOLBOX_FICHIERS_REMOVABLE'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let home: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'fichiers-roots-'));
  for (const k of ENV) delete process.env[k];
});
afterEach(() => {
  for (const k of ENV)
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
});

/** A PC: Documents redirected into OneDrive, Bureau local, a USB key. */
function pc() {
  const oneDrive = path.join(home, 'OneDrive');
  const documents = path.join(oneDrive, 'Documents');
  const desktop = path.join(home, 'Desktop');
  const usb = path.join(home, 'usb');
  const projets = path.join(home, 'Projets');
  for (const d of [documents, desktop, usb, projets, path.join(projets, 'site')])
    mkdirSync(d, { recursive: true });
  writeFileSync(path.join(documents, 'cv.pdf'), 'pdf');
  process.env.OneDrive = oneDrive;
  process.env.TOOLBOX_FICHIERS_REMOVABLE = usb;
  return { oneDrive, documents, desktop, usb, projets };
}

const open = (p: ReturnType<typeof pc>, dataDir?: string) =>
  fichiersHub({
    dataDir,
    host: createTestHost({
      knownFolder: (name) =>
        name === 'documents' ? p.documents : name === 'desktop' ? p.desktop : null,
    }),
  });

/**
 * A folder added or brought back starts its scan once OneDrive's places are
 * read again (asynchronous: PowerShell on Windows). Waits for that scan (the
 * `n`-th task of the module) and its end, so the hub is never closed while
 * the server still has to answer it.
 */
async function scanned(w: FichiersHub, n: number): Promise<void> {
  const end = Date.now() + 30_000;
  for (;;) {
    const jobs = (await w.hub.request<unknown[]>('GET', '/api/core/jobs?module=fichiers')).body;
    if (jobs.length >= n) break;
    if (Date.now() > end) throw new Error(`Scan n° ${n} jamais lancé`);
    await new Promise((r) => setTimeout(r, 25));
  }
  await idle(w);
}

const roots = (w: FichiersHub) => ok<RootDto[]>(w, 'GET', `${API}/roots`);
const refused = async (w: FichiersHub, dir: string) => {
  const r = await w.hub.request<{ error: string }>('POST', `${API}/roots`, { path: dir });
  expect(r.status).toBe(409);
  return r.body.error;
};

describe('dossiers scannés', () => {
  it('par défaut : Documents et Bureau de Windows, OneDrive signalé ; rien écrit dedans', async () => {
    const p = pc();
    const before = snapshot(home);
    const w = await open(p);
    try {
      const list = await roots(w);
      expect(list.map((r) => [r.path, r.source, r.exists, r.oneDrive])).toEqual([
        [p.documents, 'documents', true, p.oneDrive],
        [p.desktop, 'desktop', true, null],
      ]);
    } finally {
      await w.close();
    }
    expect(snapshot(home)).toEqual(before);
  });

  it('ajouter, refus clairs (inexistant, amovible, inclus, contenant, réseau), retirer et Annuler, réordonner', async () => {
    const p = pc();
    const w = await open(p);
    try {
      const added = await ok<{ id: string; roots: RootDto[] }>(w, 'POST', `${API}/roots`, {
        path: p.projets,
      });
      expect(added.roots.map((r) => r.path)).toEqual([p.documents, p.desktop, p.projets]);
      await scanned(w, 1);

      expect(await refused(w, path.join(home, 'absent'))).toMatch(/n’existe pas/);
      expect(await refused(w, p.usb)).toMatch(/disque amovible/);
      expect(await refused(w, path.join(p.projets, 'site'))).toMatch(/déjà inclus dans/);
      expect(await refused(w, p.projets)).toMatch(/déjà dans la liste/);
      expect(await refused(w, p.oneDrive)).toMatch(/contient déjà/);
      const file = path.join(p.documents, 'cv.pdf');
      expect(await refused(w, file)).toMatch(/n’est pas un dossier/);
      expect(await refusal('\\\\serveur\\partage', [])).toMatch(/dossier réseau/);
      expect((await w.hub.request('POST', `${API}/roots`, { path: 'relatif' })).status).toBe(409);

      // Remove, then « Annuler »: back in its place.
      await ok(w, 'DELETE', `${API}/roots/${added.id}`);
      expect((await roots(w)).map((r) => r.path)).toEqual([p.documents, p.desktop]);
      await ok(w, 'POST', `${API}/roots/${added.id}/restore`);
      await scanned(w, 2);
      expect((await roots(w)).map((r) => r.path)).toEqual([p.documents, p.desktop, p.projets]);

      // Reorder: every id once, or refused.
      const ids = (await roots(w)).map((r) => r.id);
      await ok(w, 'POST', `${API}/roots/order`, { ids: [ids[2], ids[0], ids[1]] });
      expect((await roots(w)).map((r) => r.path)).toEqual([p.projets, p.documents, p.desktop]);
      expect((await w.hub.request('POST', `${API}/roots/order`, { ids: [ids[0]] })).status).toBe(
        400,
      );
    } finally {
      await w.close();
    }
  });

  it('une liste vidée reste vide au redémarrage ; un dossier disparu est marqué introuvable', async () => {
    const p = pc();
    const w = await open(p);
    const dataDir = w.dataDir;
    for (const r of await roots(w)) await ok(w, 'DELETE', `${API}/roots/${r.id}`);
    await ok(w, 'POST', `${API}/roots`, { path: p.projets });
    await scanned(w, 1);
    await w.close();
    const { rmSync } = await import('node:fs');
    rmSync(p.projets, { recursive: true });
    const again = await open(p, dataDir);
    try {
      expect((await roots(again)).map((r) => [r.path, r.exists])).toEqual([[p.projets, false]]);
    } finally {
      await again.close();
    }
  });
});
