// v0.54.0 (ADR 0076): the two tasks of « Sauvegarde ».
// - « check » (read only): what each element would need — the page's states
//   and the summary shown before a backup. Never copies anything.
// - « backup »: on Thomas's click only (never automatic, never resumed alone
//   at a restart), one file at a time through copy.ts; each file checked is
//   recorded at once, so that a backup stopped (Annuler, disk unplugged,
//   sleep, crash) and started again copies only what is not good yet. The
//   computer does not go to sleep while it runs (keepAwake).
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { JobRunContext, ModuleContext } from '@hub/sdk/core';
import type { BackupResult, CheckSummary } from '../shared/types';
import { FakeOnlineReader, PowerShellReader, type AttributeReader } from './attributes';
import { Cancelled, copyFile, Skip } from './copy';
import { answers, findDisk, folderOf, freshTempFolder, stillThere } from './disk';
import { oneDriveRoots } from './places';
import { planItem, targetOf } from './plan';
import type { ItemRow, Store } from './store';
import { walkItem, type WalkContext } from './walk';

/**
 * Tests only: called after each file of a backup (copied or skipped), to stop
 * it or unplug the disk at a chosen moment.
 */
export const testHooks: { afterFile: ((n: number) => Promise<void> | void) | null } = {
  afterFile: null,
};

/** What the last check found for an element (kept in memory until the next one). */
export interface ItemCheck {
  missing: boolean;
  newFiles: number;
  changedFiles: number;
  bytes: number;
  skipped: number;
  ignoredNodeModules: number;
}

export interface Checks {
  items: Map<string, ItemCheck>;
  summary: CheckSummary | null;
}

/** The attribute reader of a task (Windows; tests: the fake one). */
function attributeReader(): AttributeReader | null {
  const fake = process.env.TOOLBOX_SAUVEGARDE_FAKE_ONLINE;
  if (fake) return new FakeOnlineReader(new RegExp(fake));
  return process.platform === 'win32' ? new PowerShellReader() : null;
}

async function walkContext(signal: AbortSignal): Promise<WalkContext & { close(): void }> {
  const reader = attributeReader();
  return {
    oneDrive: await oneDriveRoots(),
    attributes: () => reader,
    signal,
    close: () => reader?.close(),
  };
}

const exists = async (p: string) => Boolean(await answers(() => stat(p), 10_000));

/** « Projet/src/main.py » (an element's name, then the file inside it). */
const label = (item: ItemRow, rel: string) => {
  const name = path.basename(item.path) || item.path;
  return rel ? `${name}/${rel}` : name;
};

export function defineTasks(ctx: ModuleContext, store: Store, checks: Checks): void {
  ctx.jobs.define<null, CheckSummary>('check', async (job) => {
    const disk = store.disk();
    const root = disk ? await findDisk(disk.id, disk.last_root) : null;
    if (disk && root) store.seenAt(disk.id, root);
    const walk = await walkContext(job.signal);
    const summary: CheckSummary = {
      at: new Date().toISOString(),
      newFiles: 0,
      changedFiles: 0,
      bytes: 0,
      skipped: 0,
      ignoredNodeModules: 0,
      diskChecked: root !== null,
    };
    try {
      const items = store.list();
      for (const [i, item] of items.entries()) {
        if (job.signal.aborted) break;
        job.step(i, items.length, { unit: 'éléments', current: item.path });
        if (!(await exists(item.path))) {
          checks.items.set(item.id, {
            missing: true,
            newFiles: 0,
            changedFiles: 0,
            bytes: 0,
            skipped: 0,
            ignoredNodeModules: 0,
          });
          continue;
        }
        const walked = await walkItem(item.path, item.kind, walk);
        const target = disk ? store.target(item.id, disk.id) : null;
        const plan = await planItem(
          walked.files,
          disk ? store.copiesOf(item.id, disk.id) : new Map(),
          root && target ? { folder: folderOf(root), slot: target.slot } : null,
        );
        const c: ItemCheck = {
          missing: false,
          newFiles: plan.newFiles,
          changedFiles: plan.changedFiles,
          bytes: plan.bytes,
          skipped: walked.skipped.length,
          ignoredNodeModules: walked.ignoredNodeModules,
        };
        checks.items.set(item.id, c);
        summary.newFiles += c.newFiles;
        summary.changedFiles += c.changedFiles;
        summary.bytes += c.bytes;
        summary.skipped += c.skipped;
        summary.ignoredNodeModules += c.ignoredNodeModules;
      }
      job.step(items.length, items.length, { unit: 'éléments' });
    } finally {
      walk.close();
    }
    if (!job.signal.aborted) checks.summary = summary;
    return summary;
  });

  ctx.jobs.define<{ diskId: string }, BackupResult>(
    'backup',
    async (job: JobRunContext<{ diskId: string }>) => {
      const disk = store.disk();
      if (!disk || disk.id !== job.input.diskId)
        throw new Error('Le disque de sauvegarde a changé : relance la sauvegarde.');
      const root = await findDisk(disk.id, disk.last_root);
      if (!root) throw new Error('Disque non branché : branche-le, puis relance la sauvegarde.');
      store.seenAt(disk.id, root);
      const folder = folderOf(root);
      const result: BackupResult = {
        copied: 0,
        replaced: 0,
        bytes: 0,
        skipped: 0,
        upToDate: 0,
        diskGone: false,
      };
      const skip = (item: ItemRow, rel: string, reason: string) => {
        result.skipped++;
        job.problem(label(item, rel), reason);
      };
      const temp = await freshTempFolder(folder);
      const walk = await walkContext(job.signal);
      try {
        // 1. What to copy (names, sizes and dates only).
        job.progress(null, 'Préparation : liste des fichiers…');
        const work: { item: ItemRow; slot: string; plan: Awaited<ReturnType<typeof planItem>> }[] =
          [];
        for (const item of store.list()) {
          if (job.signal.aborted) return result;
          if (!(await exists(item.path))) {
            skip(item, '', 'Introuvable sur le PC : rien n’est touché sur le disque');
            continue;
          }
          const walked = await walkItem(item.path, item.kind, walk);
          for (const s of walked.skipped) skip(item, s.rel, s.reason);
          const slot = await store.slotFor(item, disk.id, folder);
          if (item.kind === 'folder') await mkdir(path.join(folder, slot), { recursive: true });
          const plan = await planItem(walked.files, store.copiesOf(item.id, disk.id), {
            folder,
            slot,
          });
          result.upToDate += plan.upToDate;
          work.push({ item, slot, plan });
        }
        const total = work.reduce((n, w) => n + w.plan.todo.length, 0);
        // 2. One file at a time: temporary name, read back, compared, then in place.
        let done = 0;
        let n = 0;
        job.step(0, total, { unit: 'fichiers' });
        for (const w of work) {
          for (const f of w.plan.todo) {
            if (job.signal.aborted) return result;
            job.step(done, total, { unit: 'fichiers', current: label(w.item, f.rel) });
            try {
              const copy = await copyFile(
                f.abs,
                path.join(temp, `${++n}.tmp`),
                targetOf(folder, w.slot, f.rel),
                { signal: job.signal },
              );
              store.copied(disk.id, w.item.id, f.rel, copy);
              if (f.replace) result.replaced++;
              else result.copied++;
              result.bytes += copy.size;
            } catch (error) {
              if (error instanceof Cancelled) return result;
              const skipError = error instanceof Skip ? error : null;
              if (!skipError || skipError.onDisk) {
                if (!(await stillThere(root, disk.id))) {
                  result.diskGone = true;
                  throw new Error(
                    `Le disque ne répond plus (débranché ou en veille) : ${result.copied + result.replaced} fichier(s) copiés et vérifiés avant l’arrêt. Rebranche-le et relance : ce qui est déjà copié ne sera pas recopié.`,
                    { cause: error },
                  );
                }
              }
              skip(w.item, f.rel, skipError ? skipError.message : String(error));
            }
            done++;
            await testHooks.afterFile?.(done);
          }
          store.saved(w.item.id, disk.id, new Date().toISOString());
        }
        job.step(total, total, { unit: 'fichiers' });
        return result;
      } finally {
        walk.close();
        // The last check no longer says what the disk holds: the page checks again.
        checks.items.clear();
        checks.summary = null;
      }
    },
    { keepAwake: true, retry: (input) => input },
  );
}
