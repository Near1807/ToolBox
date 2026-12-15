// v0.54.0 (ADR 0076): what a backup has to copy for one element — a file is
// NEW (never copied on this disk), CHANGED (its size or date differs from the
// copy made), or up to date. When the disk is plugged, a copy that is no longer
// on it (removed by hand) is copied again. Reads names, sizes and dates only.
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { answers } from './disk';
import { msOf, type CopyRow } from './store';
import type { WalkedFile } from './walk';

export interface PlannedFile extends WalkedFile {
  replace: boolean;
}

export interface ItemPlan {
  todo: PlannedFile[];
  newFiles: number;
  changedFiles: number;
  bytes: number;
  upToDate: number;
}

/** Where a file of an element goes on the disk. */
export const targetOf = (folder: string, slot: string, rel: string) =>
  rel ? path.join(folder, slot, ...rel.split('/')) : path.join(folder, slot);

export async function planItem(
  files: readonly WalkedFile[],
  copies: ReadonlyMap<string, CopyRow>,
  /** The element's place on the plugged disk (folder + its name), or null. */
  onDisk: { folder: string; slot: string } | null,
): Promise<ItemPlan> {
  const plan: ItemPlan = { todo: [], newFiles: 0, changedFiles: 0, bytes: 0, upToDate: 0 };
  for (const f of files) {
    const known = copies.get(f.rel);
    let replace = false;
    let todo = !known;
    if (known && (known.size !== f.size || known.mtime_ms !== msOf(f.mtimeMs))) {
      todo = true;
      replace = true;
    } else if (known && onDisk) {
      // The copy itself is still there, at its size.
      const st = await answers(() => lstat(targetOf(onDisk.folder, onDisk.slot, f.rel)), 10_000);
      if (!st || st.size !== known.size) todo = true;
      if (st && st.size !== known.size) replace = true;
    }
    if (!todo) {
      plan.upToDate++;
      continue;
    }
    plan.todo.push({ ...f, replace });
    if (replace) plan.changedFiles++;
    else plan.newFiles++;
    plan.bytes += f.size;
  }
  return plan;
}
