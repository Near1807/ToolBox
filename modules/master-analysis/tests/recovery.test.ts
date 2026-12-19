// v0.55.1 — the 10 versions of « Croute »: how they were lost and how they come
// back. Deleting a track in the Library (generated files ticked, the default)
// sent the master copies to the Recycle Bin and deleted the version rows; then
// the track re-created with a new id left two « Croute » projects at 0 version.
// Fixed: the copies of the user's files are never part of that deletion,
// « Retirer de la liste » forgets the entry only, and the versions still in a
// backup (or whose project vanished) are attached back on a click.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleContext } from '@hub/sdk/backend';
import {
  createTestHub,
  loadModuleFolder,
  type DiscoveredModule,
  type TestHub,
} from '@hub/sdk/testing';
import type { MusicLibraryService, Track } from '../../music-library/contract';
import { noise, seconds, writeWav } from './signals';

const API = '/api/modules/master-analysis';

function fakeLibrary(tracks: Track[]): DiscoveredModule {
  return {
    folder: 'music-library',
    manifest: {
      id: 'music-library',
      name: 'Bibliothèque',
      description: 'fake',
      version: '1.0.0',
      section: 'Tests',
      icon: '🧪',
      provides: { services: ['musicLibrary'] },
    },
    backend: {
      register: (ctx: ModuleContext) =>
        ctx.services.provide<Partial<MusicLibraryService>>('musicLibrary', {
          listTracks: () => tracks,
          getTrack: (id) => tracks.find((t) => t.id === id) ?? null,
          trackIdOf: (subject) => {
            const m = /^music-library:track:(\d+)$/.exec(subject);
            return m && tracks.some((t) => t.id === Number(m[1])) ? Number(m[1]) : null;
          },
          registerTrackInfo: () => () => {},
        }),
    },
  } as DiscoveredModule;
}

/** A short master of its own content (seed). */
function master(file: string, seed: number) {
  const n = seconds(4);
  writeWav(file, [
    noise(n, seed, true).map((x) => x * 0.3),
    noise(n, seed + 1, true).map((x) => x * 0.3),
  ]);
}

type Project = {
  groupId: number;
  trackId: number | null;
  title: string;
  missingTrack: boolean;
  versions: { id: number; name: string; status: string; error: string | null }[];
};
type Found = {
  key: string;
  origin: string;
  name: string;
  fileExists: boolean;
  suggestedGroupId: number | null;
};

describe('master-analysis: versions lost with a Library track, found and attached back', () => {
  let hub: TestHub;
  let dir: string;
  let consumer: ModuleContext | null = null;
  const tracks: Track[] = [];
  const croute = (id: number) =>
    ({
      id,
      title: 'Croute',
      artist: 'Thomas',
      nicknames: [],
      audioPath: path.join(dir, 'Croute v1.wav'),
      coverPath: null,
    }) as unknown as Track;
  const projects = async () =>
    (await hub.request<{ projects: Project[] }>('GET', `${API}/state`)).body.projects;
  const waitJobs = async () => {
    for (let i = 0; i < 600; i++) {
      const jobs = (
        await hub.request<{ status: string }[]>('GET', '/api/core/jobs?module=master-analysis')
      ).body;
      if (jobs.every((j) => !['queued', 'running'].includes(j.status))) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('Analyse trop longue');
  };
  const md5 = (file: string) => createHash('md5').update(readFileSync(file)).digest('hex');

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'toolbox-ma-rec-'));
    for (let i = 1; i <= 3; i++) master(path.join(dir, `Croute v${i}.wav`), i * 10);
    tracks.push(croute(1));
    hub = await createTestHub({
      modules: [
        fakeLibrary(tracks),
        await loadModuleFolder(path.resolve(import.meta.dirname, '..')),
        {
          folder: 'consumer',
          manifest: {
            id: 'consumer',
            name: 'consumer',
            description: 'fake',
            version: '1.0.0',
            section: 'Tests',
            icon: '🧪',
          },
          backend: { register: (ctx: ModuleContext) => void (consumer = ctx) },
        } as DiscoveredModule,
      ],
    });
    const paths = [1, 2, 3].map((i) => path.join(dir, `Croute v${i}.wav`));
    expect((await hub.request('POST', `${API}/versions`, { paths, trackId: 1 })).status).toBe(200);
    await waitJobs();
  }, 60_000);

  afterAll(async () => {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('deleting the track with its generated files (what the Library does) keeps the versions', async () => {
    // Before v0.55.1 this deleted the three versions (copies to the Recycle Bin, rows gone).
    await consumer!.outputs.deleteBySubject('music-library:track:1');
    const project = (await projects()).find((p) => p.trackId === 1)!;
    expect(project.versions.map((v) => v.status)).toEqual(['done', 'done', 'done']);
  });

  it('« Retirer de la liste » forgets the entry only, the version stays', async () => {
    const [record] = consumer!.outputs.bySubject('music-library:track:1');
    expect(record).toBeDefined();
    await hub.request('POST', '/api/core/outputs/forget', { ids: [record!.id] });
    expect((await projects()).find((p) => p.trackId === 1)!.versions).toHaveLength(3);
  });

  it('versions lost by an older version come back from a backup, the two projects merge', async () => {
    const db = hub.hub.handle.db;
    const backups = path.join(hub.dataDir, 'backups');
    mkdirSync(backups, { recursive: true });
    const backup = path.join(backups, 'hub-2026-12-18T10-00-00-000Z-test-avant.db');
    db.exec(`VACUUM INTO '${backup.replaceAll("'", "''")}'`);
    const before = md5(backup);
    const group = (await projects()).find((p) => p.trackId === 1)!;
    const names = group.versions.map((v) => v.name);
    // The loss as it happened: v2 and v3 rows deleted, v1 left in a project that no longer exists.
    db.prepare('DELETE FROM master_analysis__versions WHERE group_id = ? AND number > 1').run(
      group.groupId,
    );
    db.prepare('UPDATE master_analysis__versions SET group_id = 999 WHERE group_id = ?').run(
      group.groupId,
    );
    // The track deleted from the Library, then added again (new id): two « Croute ».
    tracks.splice(0, 1, croute(2));
    const lost = await projects();
    expect(lost.find((p) => p.groupId === group.groupId)).toMatchObject({
      missingTrack: true,
      versions: [],
    });

    const found = (await hub.request<Found[]>('POST', `${API}/recovery/search`)).body;
    expect(found.map((f) => [f.origin, f.name]).sort()).toEqual(
      [
        ['backup', names[1]],
        ['backup', names[2]],
        ['orphan', names[0]],
      ].sort(),
    );
    expect(found.map((f) => [f.fileExists, f.suggestedGroupId])).toEqual(
      found.map(() => [true, group.groupId]),
    );
    // Read only: the backup untouched, its working copy gone.
    expect(md5(backup)).toBe(before);
    expect(readdirSync(path.join(hub.dataDir, 'modules', 'master-analysis', '.lecture'))).toEqual(
      [],
    );

    // Merge: the project of the deleted track goes to the new track (no version lost).
    expect(
      (await hub.request('POST', `${API}/groups/${group.groupId}/attach`, { trackId: 2 })).status,
    ).toBe(200);
    const merged = await projects();
    expect(merged.filter((p) => p.title === 'Croute')).toHaveLength(1);
    const target = merged.find((p) => p.trackId === 2)!;
    expect(target.missingTrack).toBe(false);

    const res = await hub.request<{ attached: number }>('POST', `${API}/recovery/attach`, {
      keys: found.map((f) => f.key),
      groupId: target.groupId,
    });
    expect(res.status).toBe(200);
    // v1 came back with the merge (its file entry still named the old project).
    expect(res.body.attached).toBe(2);
    await waitJobs();
    const back = (await projects()).find((p) => p.trackId === 2)!;
    expect(back.versions.map((v) => v.name)).toEqual(names);
    expect(back.versions.every((v) => v.status === 'done')).toBe(true);
    // A backup of the base was taken before, nothing left to attach.
    expect(readdirSync(backups).some((f) => f.includes('avant-rattacher-versions'))).toBe(true);
    expect((await hub.request<Found[]>('GET', `${API}/recovery`)).body).toEqual([]);
  });
});
