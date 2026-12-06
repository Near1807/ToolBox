import { TOKEN_HEADER } from '../backend/core/security';

/**
 * v0.53.2: CI only (`TOOLBOX_SMOKE_SEED_DIR`, scripts/smoke-realistic.mjs).
 * Fills a profile as Thomas's is filled, through the API like a user: the
 * given folder (tens of thousands of files) scanned, labels set, actions
 * switched on and two renames in their journal, the downloads followed.
 * The script then puts the base back as a v0.53.0 one (Fichiers migration 5)
 * and starts the packaged app again on it. Returns what it did, or throws.
 */
export async function seedRealisticProfile(
  apiUrl: string,
  token: string,
  dir: string,
): Promise<string> {
  const M = `${apiUrl}/api/modules/fichiers`;
  const call = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const r = await fetch(url, {
      method,
      headers: {
        [TOKEN_HEADER]: token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${method} ${url} : HTTP ${r.status} ${await r.text()}`);
    return (await r.json()) as T;
  };
  const root = await call<{ id: string }>('POST', `${M}/roots`, { path: dir });
  await call('POST', `${M}/scan`, {});
  type Scan = { roots: { id: string; lastScanAt: string | null; jobId: string | null }[] };
  const until = Date.now() + 300_000;
  for (;;) {
    const s = await call<Scan>('GET', `${M}/scan`);
    const mine = s.roots.find((r) => r.id === root.id);
    if (mine?.lastScanAt && !mine.jobId) break;
    if (Date.now() > until) throw new Error('scan non terminé après 300 s');
    await new Promise((r) => setTimeout(r, 1000));
  }
  type Folder = { entries: { id: string; name: string; isDir?: boolean }[] };
  const folder = await call<Folder>(
    'GET',
    `${M}/folder?root=${root.id}&rel=${encodeURIComponent('Projet 0/dossier-0')}`,
  );
  const files = folder.entries.slice(0, 4);
  if (files.length < 4) throw new Error('fichiers scannés introuvables');
  for (const [i, f] of files.entries())
    await call('POST', `${M}/labels/apply`, {
      ops: [
        {
          entryId: f.id,
          family: i % 2 ? 'free' : 'course',
          value: `Étiquette ${i}`,
          op: 'unexclude',
        },
        { entryId: f.id, family: i % 2 ? 'free' : 'course', value: `Étiquette ${i}`, op: 'set' },
      ],
    });
  // The default folders (Documents, Bureau) are scanned too at start: the
  // actions are refused (409) while ANY scan runs, so wait for them all.
  type Job = { status: string };
  for (;;) {
    const jobs = await call<Job[]>('GET', `${apiUrl}/api/core/jobs?module=fichiers`);
    if (!jobs.some((j) => j.status === 'queued' || j.status === 'running')) break;
    if (Date.now() > until) throw new Error('scans non terminés après 300 s');
    await new Promise((r) => setTimeout(r, 1000));
  }
  await call('POST', `${M}/actions/enabled`, { on: true });
  const a = await call<{ ok: boolean; message?: string }>('POST', `${M}/actions/rename`, {
    entryId: files[0]!.id,
    name: 'renomme-par-le-test.txt',
  });
  if (!a.ok) throw new Error(`renommage refusé : ${a.message}`);
  await call('POST', `${M}/actions/rename`, { entryId: files[0]!.id, name: files[0]!.name });
  await call('POST', `${M}/tidy/watch`, { on: true });
  return `dossier scanné, 4 étiquettes, 2 renommages au journal, Téléchargements suivis`;
}
