// v0.54.0 (ADR 0076): the data of « Sauvegarde » in ToolBox's base — the list,
// the chosen disk, the name of each element on each disk, and every file
// copied and checked (what makes a backup resume without copying again what
// is already good). Nothing here touches a file.
import { readdir } from 'node:fs/promises';
import { newId, type ModuleContext } from '@hub/sdk/core';
import { baseNameOf, slotKey, slotName } from '../shared/slots';
import { answers, IDENTITY_FILE, TEMP_FOLDER } from './disk';

export interface ItemRow {
  id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  path: string;
  kind: 'file' | 'folder';
}

export interface DiskRow {
  id: string;
  name: string;
  last_root: string | null;
}

export interface CopyRow {
  rel: string;
  size: number;
  mtime_ms: number;
}

/** A file's date as stored (whole milliseconds: what two reads of the same file agree on). */
export const msOf = (mtimeMs: number) => Math.floor(mtimeMs);

export class Store {
  private readonly items: string;
  private readonly disks: string;
  private readonly targets: string;
  private readonly copies: string;

  constructor(private readonly ctx: ModuleContext) {
    this.items = ctx.db.table('items');
    this.disks = ctx.db.table('disks');
    this.targets = ctx.db.table('targets');
    this.copies = ctx.db.table('copies');
  }

  /** The list, in the order the elements were added. */
  list(): ItemRow[] {
    return this.ctx.db
      .prepare(`SELECT * FROM ${this.items} WHERE deleted_at IS NULL ORDER BY created_at, rowid`)
      .all() as ItemRow[];
  }

  item(id: string): ItemRow | null {
    return (
      (this.ctx.db.prepare(`SELECT * FROM ${this.items} WHERE id = ?`).get(id) as
        ItemRow | undefined) ?? null
    );
  }

  /**
   * Adds an element; the same path removed before comes back as the same
   * element (its name on the disk and its copies with it).
   */
  add(target: string, kind: 'file' | 'folder'): ItemRow {
    const now = new Date().toISOString();
    const old = (
      this.ctx.db
        .prepare(`SELECT * FROM ${this.items} WHERE path = ? AND kind = ? ORDER BY created_at`)
        .all(target, kind) as ItemRow[]
    )[0];
    if (old) {
      this.ctx.db
        .prepare(`UPDATE ${this.items} SET deleted_at = NULL, updated_at = ? WHERE id = ?`)
        .run(now, old.id);
      return this.item(old.id)!;
    }
    const id = newId();
    this.ctx.db
      .prepare(
        `INSERT INTO ${this.items} (id, created_at, updated_at, path, kind) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, now, now, target, kind);
    return this.item(id)!;
  }

  /** Out of the list (the row stays: its name on the disk stays reserved). Nothing is deleted. */
  remove(id: string): boolean {
    const now = new Date().toISOString();
    return (
      this.ctx.db
        .prepare(
          `UPDATE ${this.items} SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
        )
        .run(now, now, id).changes > 0
    );
  }

  /** The chosen disk, or null. */
  disk(): DiskRow | null {
    return (
      (this.ctx.db
        .prepare(
          `SELECT id, name, last_root FROM ${this.disks} WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
        )
        .get() as DiskRow | undefined) ?? null
    );
  }

  /** Makes `id` the chosen disk (another one chosen before is set aside, its records kept). */
  chooseDisk(id: string, name: string, root: string): void {
    const now = new Date().toISOString();
    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `UPDATE ${this.disks} SET deleted_at = ?, updated_at = ? WHERE id != ? AND deleted_at IS NULL`,
        )
        .run(now, now, id);
      const known = this.ctx.db.prepare(`SELECT 1 FROM ${this.disks} WHERE id = ?`).get(id);
      if (known)
        this.ctx.db
          .prepare(
            `UPDATE ${this.disks} SET deleted_at = NULL, updated_at = ?, last_root = ? WHERE id = ?`,
          )
          .run(now, root, id);
      else
        this.ctx.db
          .prepare(
            `INSERT INTO ${this.disks} (id, created_at, updated_at, name, last_root) VALUES (?, ?, ?, ?, ?)`,
          )
          .run(id, now, now, name, root);
    });
  }

  /** Where the disk was last seen plugged. */
  seenAt(id: string, root: string): void {
    this.ctx.db
      .prepare(`UPDATE ${this.disks} SET last_root = ? WHERE id = ? AND IFNULL(last_root, '') != ?`)
      .run(root, id, root);
  }

  /** An element's name on a disk and its last backup there, or null. */
  target(itemId: string, diskId: string): { slot: string; last_backup_at: string | null } | null {
    return (
      (this.ctx.db
        .prepare(
          `SELECT slot, last_backup_at FROM ${this.targets} WHERE item_id = ? AND disk_id = ?`,
        )
        .get(itemId, diskId) as { slot: string; last_backup_at: string | null } | undefined) ?? null
    );
  }

  /**
   * The element's name on the disk, given once: its own name when free, else
   * another (shared/slots.ts). Free = no other element has it on this disk
   * (ToolBox's records, removed elements included) AND nothing of that name is
   * already in the disk's folder (never mixed with something else).
   */
  async slotFor(item: ItemRow, diskId: string, folder: string): Promise<string> {
    const known = this.target(item.id, diskId);
    if (known) return known.slot;
    const taken = new Set(
      (
        this.ctx.db
          .prepare(`SELECT slot_key FROM ${this.targets} WHERE disk_id = ?`)
          .all(diskId) as { slot_key: string }[]
      ).map((r) => r.slot_key),
    );
    for (const n of (await answers(() => readdir(folder), 30_000)) ?? []) taken.add(slotKey(n));
    taken.add(slotKey(IDENTITY_FILE));
    taken.add(slotKey(TEMP_FOLDER));
    const parts = item.path.split(/[\\/]+/).filter(Boolean);
    const parent = parts.length > 1 ? baseNameOf(parts.slice(0, -1).join('/')) : '';
    const slot = slotName(baseNameOf(item.path), parent, item.kind === 'file', taken);
    this.ctx.db
      .prepare(`INSERT INTO ${this.targets} (item_id, disk_id, slot, slot_key) VALUES (?, ?, ?, ?)`)
      .run(item.id, diskId, slot, slotKey(slot));
    return slot;
  }

  /** The element is saved on the disk as of `at`. */
  saved(itemId: string, diskId: string, at: string): void {
    this.ctx.db
      .prepare(`UPDATE ${this.targets} SET last_backup_at = ? WHERE item_id = ? AND disk_id = ?`)
      .run(at, itemId, diskId);
  }

  /** The files of an element copied and checked on a disk, by path. */
  copiesOf(itemId: string, diskId: string): Map<string, CopyRow> {
    const rows = this.ctx.db
      .prepare(`SELECT rel, size, mtime_ms FROM ${this.copies} WHERE item_id = ? AND disk_id = ?`)
      .all(itemId, diskId) as CopyRow[];
    return new Map(rows.map((r) => [r.rel, r]));
  }

  /** A file copied, read back and put in place: what a later backup will not copy again. */
  copied(
    diskId: string,
    itemId: string,
    rel: string,
    file: { size: number; mtimeMs: number; sha256: string },
  ): void {
    this.ctx.db
      .prepare(
        `INSERT INTO ${this.copies} (disk_id, item_id, rel, size, mtime_ms, sha256, copied_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (disk_id, item_id, rel) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms, sha256 = excluded.sha256, copied_at = excluded.copied_at`,
      )
      .run(
        diskId,
        itemId,
        rel,
        file.size,
        msOf(file.mtimeMs),
        file.sha256,
        new Date().toISOString(),
      );
  }
}
