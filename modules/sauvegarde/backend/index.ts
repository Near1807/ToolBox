// « Sauvegarde » (v0.54.0, Expérimental, ADR 0076): Thomas's list of
// important files and folders, copied to his external disk when he clicks
// « Sauvegarder » — never automatically. Only what is new or changed is
// copied; every copy is read back before it is put in place; nothing is ever
// deleted from the disk, and ToolBox writes only inside the disk's folder
// « Sauvegarde ToolBox ». Removing an element from the list deletes nothing.
// PC only (paths of this PC, an external disk).
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { defineBackendModule, HttpError, uuidParam, type ModuleContext } from '@hub/sdk/core';
import type { DiskDto, ItemDto, StateDto, VolumeDto } from '../shared/types';
import { BACKUP_FOLDER } from '../shared/types';
import { baseNameOf } from '../shared/slots';
import { defineTasks, type Checks } from './backup';
import {
  answers,
  findDisk,
  folderOf,
  prepareDisk,
  readIdentity,
  spaceOf,
  volumeLabel,
  volumeRoots,
} from './disk';
import { ejectDisk } from './eject';
import { MIGRATIONS } from './migrations';
import { refusal } from './places';
import { Store, type ItemRow } from './store';

/** The task of the module queued or running, if any. */
function running(ctx: ModuleContext): StateDto['running'] {
  const job = ctx.jobs.list().find((j) => j.status === 'queued' || j.status === 'running');
  return job ? { jobId: job.id, type: job.type === 'backup' ? 'backup' : 'check' } : null;
}

function refuseWhileRunning(ctx: ModuleContext): void {
  const r = running(ctx);
  if (r)
    throw new HttpError(
      409,
      r.type === 'backup' ? 'Une sauvegarde est en cours' : 'Vérification en cours, un instant',
    );
}

/** The chosen disk, where it is now (bounded: an absent disk never freezes the page). */
async function diskDto(store: Store): Promise<DiskDto | null> {
  const disk = store.disk();
  if (!disk) return null;
  const root = await findDisk(disk.id, disk.last_root);
  if (root) store.seenAt(disk.id, root);
  const space = root ? await spaceOf(root) : null;
  return {
    id: disk.id,
    name: disk.name,
    root,
    folder: root ? folderOf(root) : null,
    free: space?.free ?? null,
    total: space?.total ?? null,
  };
}

function itemDto(
  store: Store,
  checks: Checks,
  item: ItemRow,
  diskId: string | null,
  exists: boolean,
): ItemDto {
  const target = diskId ? store.target(item.id, diskId) : null;
  const c = checks.items.get(item.id);
  const state: ItemDto['state'] = !exists
    ? 'missing'
    : !target?.last_backup_at
      ? 'never'
      : !c
        ? 'unknown'
        : c.newFiles + c.changedFiles > 0
          ? 'changed'
          : 'up-to-date';
  return {
    id: item.id,
    path: item.path,
    name: baseNameOf(item.path),
    kind: item.kind,
    exists,
    state,
    lastBackupAt: target?.last_backup_at ?? null,
    newFiles: c?.newFiles ?? 0,
    changedFiles: c?.changedFiles ?? 0,
    bytes: c?.bytes ?? 0,
    skipped: c?.skipped ?? 0,
    onDisk: target ? `${BACKUP_FOLDER}\\${target.slot}` : null,
  };
}

export default defineBackendModule({
  migrations: MIGRATIONS,

  register(ctx) {
    const store = new Store(ctx);
    const checks: Checks = { items: new Map(), summary: null };
    defineTasks(ctx, store, checks);

    ctx.routes.get('/state', async (): Promise<StateDto> => {
      const disk = await diskDto(store);
      const list = store.list();
      const present = await Promise.all(
        list.map(async (i) => Boolean(await answers(() => stat(i.path), 5000))),
      );
      return {
        items: list.map((i, n) => itemDto(store, checks, i, disk?.id ?? null, present[n]!)),
        disk,
        check: checks.summary,
        running: running(ctx),
      };
    });

    /** Adds files or folders (chosen with the pickers). Each refusal says why. */
    ctx.routes.post('/items', async (request) => {
      const paths = (request.body as { paths?: unknown } | undefined)?.paths;
      if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string'))
        throw new HttpError(400, '« paths » attendu (liste de chemins)');
      const added: string[] = [];
      const refused: { path: string; reason: string }[] = [];
      for (const raw of paths as string[]) {
        const target = path.resolve(raw);
        const why = refusal(
          target,
          store.list().map((i) => i.path),
        );
        if (why) {
          refused.push({ path: raw, reason: why });
          continue;
        }
        const st = await answers(() => stat(target), 5000);
        if (!st || (!st.isFile() && !st.isDirectory())) {
          refused.push({ path: raw, reason: `« ${raw} » est introuvable sur ce PC` });
          continue;
        }
        added.push(store.add(target, st.isDirectory() ? 'folder' : 'file').id);
      }
      if (added.length) ctx.logger.info(`${added.length} élément(s) ajouté(s) à la liste`);
      return { added, refused };
    });

    /** Out of the list: nothing is deleted, on the PC or on the disk (« Annuler » puts it back). */
    ctx.routes.delete('/items/:id', (request) => {
      const id = uuidParam(request.params);
      if (!store.remove(id)) throw new HttpError(404, 'Élément introuvable');
      checks.items.delete(id);
      return { ok: true };
    });

    ctx.routes.post('/items/:id/restore', (request) => {
      const id = uuidParam(request.params);
      const item = store.item(id);
      if (!item) throw new HttpError(404, 'Élément introuvable');
      if (!item.deleted_at) return { ok: true };
      const why = refusal(
        item.path,
        store.list().map((i) => i.path),
      );
      if (why) throw new HttpError(409, why);
      store.add(item.path, item.kind);
      return { ok: true };
    });

    /** The volumes that could become the backup's disk (the system's drive apart). */
    ctx.routes.get('/volumes', async (): Promise<VolumeDto[]> => {
      const roots = await volumeRoots();
      return Promise.all(
        roots.map(async (root) => {
          const space = await spaceOf(root);
          return {
            root,
            label: await volumeLabel(root),
            free: space?.free ?? null,
            total: space?.total ?? null,
            known: (await readIdentity(root)) !== null,
          };
        }),
      );
    });

    /** « Utiliser ce disque »: creates « Sauvegarde ToolBox » there (nothing else is touched). */
    ctx.routes.post('/disk', async (request) => {
      refuseWhileRunning(ctx);
      const root = (request.body as { root?: unknown } | undefined)?.root;
      if (typeof root !== 'string' || !(await volumeRoots()).includes(root))
        throw new HttpError(400, 'Disque inconnu : choisis-le dans la liste');
      const name = (await volumeLabel(root)) || root;
      let identity;
      try {
        identity = await prepareDisk(root, name);
      } catch (error) {
        throw new HttpError(409, error instanceof Error ? error.message : String(error));
      }
      store.chooseDisk(identity.id, identity.name, root);
      checks.items.clear();
      checks.summary = null;
      ctx.logger.info(`Disque de sauvegarde choisi : ${identity.name} (${root})`);
      return diskDto(store);
    });

    /** « Vérifier » (read only): the states and the summary. */
    ctx.routes.post('/check', () => {
      refuseWhileRunning(ctx);
      return { jobId: ctx.jobs.enqueue('check', null, { title: 'Sauvegarde — vérification' }).id };
    });

    /** « Lancer la sauvegarde », after the summary and Thomas's confirmation. */
    ctx.routes.post('/backup', async () => {
      refuseWhileRunning(ctx);
      const disk = await diskDto(store);
      if (!disk) throw new HttpError(409, 'Choisis d’abord le disque de sauvegarde');
      if (!disk.root) throw new HttpError(409, 'Disque non branché : branche-le, puis réessaie');
      if (!store.list().length) throw new HttpError(409, 'La liste est vide');
      ctx.logger.info(`Sauvegarde lancée sur ${disk.name} (${disk.root})`);
      return {
        jobId: ctx.jobs.enqueue(
          'backup',
          { diskId: disk.id },
          { title: `Sauvegarde sur ${disk.name}` },
        ).id,
      };
    });

    /** « Ouvrir sur le disque »: the folder in the Explorer. */
    ctx.routes.post('/disk/open', async () => {
      const disk = await diskDto(store);
      if (!disk?.folder) throw new HttpError(409, 'Disque non branché');
      await ctx.files.open(disk.folder);
      return { ok: true };
    });

    /** « Éjecter »: Windows' own, never forced. */
    ctx.routes.post('/eject', async () => {
      refuseWhileRunning(ctx);
      const disk = await diskDto(store);
      if (!disk?.root) throw new HttpError(409, 'Disque non branché');
      const result = await ejectDisk(disk.root);
      ctx.logger.info(`Éjecter ${disk.root} : ${result.message}`);
      return result;
    });
  },
});
