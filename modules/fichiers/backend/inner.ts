// v0.51.0, moved in v0.52.0 (ADR 0068, 0069): the files INSIDE a folder of
// the PC (a project followed in place, tomorrow every scanned folder), as last
// seen — path, name, type, size, date, fingerprint — its excluded paths apart
// (exclusions.ts). Only the files whose size or date changed are read again. A
// derived index of THIS PC (rebuilt from the files, never synchronised): the
// search finds each file on its own, the disk is updated file by file. Never
// writes in the folder. Not branched to a page yet (the scan, v0.52.1): its
// tables are created by the migration that will use them (INNER_INDEX_SQL).
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ModuleContext } from '@hub/sdk/core';
import { fold } from '../shared/deduce';
import { extOf } from '../shared/kinds';
import { hashFileChecked, projectHash } from './copy';
import { parseChoices, walkProject, type ExcludedEntry, type ExclusionChoices } from './exclusions';

/** A folder whose files are indexed: its id, where it is on the PC, its exclusions. */
export interface IndexedRoot {
  id: string;
  /** Its real folder on the PC; null when it has none (nothing to read). */
  root: string | null;
  exclusions_json: string | null;
}

/** A file of an indexed folder (`item_id`: the folder's id). */
export interface InnerFileRow {
  item_id: string;
  rel: string;
  name: string;
  ext: string;
  /** Its path folded (accents, case) for the search by name. */
  folded: string;
  size: number;
  mtime: number;
  sha256: string;
  /** The fingerprint whose text is in the index, its state, its rows (« first-last »). */
  text_sha: string | null;
  text_status: string | null;
  text_rows: string | null;
  text_at: string | null;
}

/** What a folder's copy on a disk holds, file by file (its manifest). */
export interface InnerCopyRow {
  disk_id: string;
  item_id: string;
  rel: string;
  sha256: string;
  size: number;
  copied_at: string;
}

/**
 * The tables of the index and of the disk's manifests (the same as the
 * v0.51 migration 9), for the migration of the scan that will use them.
 */
export const INNER_INDEX_SQL = (files: string, copies: string) => `
  CREATE TABLE ${files} (
    item_id TEXT NOT NULL,
    rel TEXT NOT NULL,
    name TEXT NOT NULL,
    ext TEXT NOT NULL DEFAULT '',
    folded TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    mtime INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT NOT NULL,
    text_sha TEXT,
    text_status TEXT,
    text_rows TEXT,
    text_at TEXT,
    PRIMARY KEY (item_id, rel)
  );
  CREATE TABLE ${copies} (
    disk_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    rel TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    copied_at TEXT NOT NULL,
    PRIMARY KEY (disk_id, item_id, rel)
  );
`;

export interface RefreshResult {
  /** The project's folder is not there (a followed project moved or renamed). */
  missing: boolean;
  sha256: string | null;
  size: number;
  files: number;
  /** Files read again (new or changed) and gone. */
  read: number;
  removed: number;
  excluded: ExcludedEntry[];
}

/** Rows written per transaction (a big project never holds the database long). */
const BATCH = 500;

export class ProjectIndex {
  readonly table: string;
  /** The disk's manifest of each project (what its copy holds, file by file). */
  readonly copiesTable: string;
  private readonly textTable: string;
  /** One refresh per project at a time (a second call waits for the first). */
  private readonly running = new Map<string, Promise<RefreshResult>>();

  /** Works on the module's tables `inner_files`, `inner_copies` and `text` (its search index). */
  constructor(private readonly ctx: ModuleContext) {
    this.table = ctx.db.table('inner_files');
    this.copiesTable = ctx.db.table('inner_copies');
    this.textTable = ctx.db.table('text');
  }

  // --- The disk's manifest (B, ADR 0068) ---------------------------------------------

  /** What the project's copy on this disk holds, file by file. */
  diskFiles(diskId: string, itemId: string): InnerCopyRow[] {
    return this.ctx.db
      .prepare(`SELECT * FROM ${this.copiesTable} WHERE disk_id = ? AND item_id = ? ORDER BY rel`)
      .all(diskId, itemId) as InnerCopyRow[];
  }

  setDiskFile(diskId: string, itemId: string, rel: string, sha256: string, size: number): void {
    this.ctx.db
      .prepare(
        `INSERT INTO ${this.copiesTable} (disk_id, item_id, rel, sha256, size, copied_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (disk_id, item_id, rel) DO UPDATE SET sha256 = excluded.sha256, size = excluded.size, copied_at = excluded.copied_at`,
      )
      .run(diskId, itemId, rel, sha256, size, new Date().toISOString());
  }

  dropDiskFile(diskId: string, itemId: string, rel: string): void {
    this.ctx.db
      .prepare(`DELETE FROM ${this.copiesTable} WHERE disk_id = ? AND item_id = ? AND rel = ?`)
      .run(diskId, itemId, rel);
  }

  /** The copy's fingerprint and size from its manifest (projectHash's formula). */
  diskHash(diskId: string, itemId: string): { sha256: string; size: number; files: number } {
    const rows = this.diskFiles(diskId, itemId);
    return {
      sha256: projectHash(rows),
      size: rows.reduce((s, r) => s + r.size, 0),
      files: rows.length,
    };
  }

  /**
   * What an update must do for a project, file by file: the files added or
   * changed on the PC (to copy), the ones gone (renamed or deleted: to the
   * history). `adopt`: a copy made whole (v0.50) with no manifest yet — its
   * files are compared by their fingerprint, never copied again when equal.
   */
  diffWithDisk(
    diskId: string,
    itemId: string,
    /** What the project no longer saves is left on the disk (proposed apart), never removed. */
    isExcluded: (rel: string) => boolean = () => false,
  ): { copy: InnerFileRow[]; remove: InnerCopyRow[]; adopt: boolean; bytes: number } {
    const here = this.files(itemId);
    const there = this.diskFiles(diskId, itemId);
    const onDisk = new Map(there.map((r) => [r.rel, r]));
    const copy = here.filter((f) => onDisk.get(f.rel)?.sha256 !== f.sha256);
    const kept = new Set(here.map((f) => f.rel));
    const remove = there.filter((r) => !kept.has(r.rel) && !isExcluded(r.rel));
    return { copy, remove, adopt: false, bytes: copy.reduce((s, f) => s + f.size, 0) };
  }

  /** The folder's exclusion choices (« Ne pas sauvegarder ce dossier »…). */
  choicesOf(row: Pick<IndexedRoot, 'exclusions_json'>): ExclusionChoices {
    return parseChoices(row.exclusions_json);
  }

  /** The indexed files of a project (sorted by path). */
  files(itemId: string): InnerFileRow[] {
    return this.ctx.db
      .prepare(`SELECT * FROM ${this.table} WHERE item_id = ? ORDER BY rel`)
      .all(itemId) as InnerFileRow[];
  }

  file(itemId: string, rel: string): InnerFileRow | null {
    return (
      (this.ctx.db
        .prepare(`SELECT * FROM ${this.table} WHERE item_id = ? AND rel = ?`)
        .get(itemId, rel) as InnerFileRow | undefined) ?? null
    );
  }

  count(itemId: string): number {
    return (
      (
        this.ctx.db
          .prepare(`SELECT COUNT(*) AS n FROM ${this.table} WHERE item_id = ?`)
          .get(itemId) as { n: number }
      ).n ?? 0
    );
  }

  /** The project's fingerprint from its index (the same formula as copy.ts projectHash). */
  hashOf(itemId: string): { sha256: string; size: number; files: number } {
    const rows = this.ctx.db
      .prepare(`SELECT rel, sha256, size FROM ${this.table} WHERE item_id = ?`)
      .all(itemId) as { rel: string; sha256: string; size: number }[];
    return {
      sha256: projectHash(rows),
      size: rows.reduce((s, r) => s + r.size, 0),
      files: rows.length,
    };
  }

  /**
   * Looks at the project's files now: the new or changed ones (size or date)
   * are read again, the gone ones leave the index (and their text). Never
   * writes in the project's folder.
   */
  refresh(
    row: IndexedRoot,
    options: { signal?: AbortSignal; onFile?: (n: number, rel: string) => void } = {},
  ): Promise<RefreshResult> {
    const known = this.running.get(row.id);
    if (known) return known;
    const run = this.refreshOnce(row, options).finally(() => this.running.delete(row.id));
    this.running.set(row.id, run);
    return run;
  }

  private async refreshOnce(
    row: IndexedRoot,
    options: { signal?: AbortSignal; onFile?: (n: number, rel: string) => void },
  ): Promise<RefreshResult> {
    const root = row.root;
    const empty: RefreshResult = {
      missing: true,
      sha256: null,
      size: 0,
      files: 0,
      read: 0,
      removed: 0,
      excluded: [],
    };
    if (!root || !existsSync(root) || !statSync(root).isDirectory()) return empty;
    const walked = await walkProject(root, this.choicesOf(row), {
      signal: options.signal,
      measureExcluded: false,
    });
    const known = new Map(
      (
        this.ctx.db
          .prepare(`SELECT rel, size, mtime, sha256 FROM ${this.table} WHERE item_id = ?`)
          .all(row.id) as Pick<InnerFileRow, 'rel' | 'size' | 'mtime' | 'sha256'>[]
      ).map((r) => [r.rel, r]),
    );
    const changed: { rel: string; size: number; mtime: number; sha256: string }[] = [];
    let n = 0;
    for (const f of walked.files) {
      if (options.signal?.aborted) throw new Error('Annulée');
      const k = known.get(f.rel);
      known.delete(f.rel);
      options.onFile?.(++n, f.rel);
      if (k && k.size === f.size && k.mtime === f.mtime) continue;
      let sha256: string;
      try {
        sha256 = await hashFileChecked(path.join(root, ...f.rel.split('/')), {
          signal: options.signal,
        });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        // Gone between the listing and the reading (being written): seen at the next look.
        continue;
      }
      changed.push({ ...f, sha256 });
    }
    const removed = [...known.keys()];
    const upsert = this.ctx.db.prepare(
      `INSERT INTO ${this.table} (item_id, rel, name, ext, folded, size, mtime, sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (item_id, rel) DO UPDATE SET size = excluded.size, mtime = excluded.mtime,
         sha256 = excluded.sha256, name = excluded.name, ext = excluded.ext, folded = excluded.folded`,
    );
    const drop = this.ctx.db.prepare(`DELETE FROM ${this.table} WHERE item_id = ? AND rel = ?`);
    for (let i = 0; i < changed.length; i += BATCH)
      this.ctx.db.transaction(() => {
        for (const f of changed.slice(i, i + BATCH)) {
          const name = path.posix.basename(f.rel);
          upsert.run(row.id, f.rel, name, extOf(name), fold(f.rel), f.size, f.mtime, f.sha256);
        }
      });
    for (let i = 0; i < removed.length; i += BATCH)
      this.ctx.db.transaction(() => {
        for (const rel of removed.slice(i, i + BATCH)) {
          this.forgetText(row.id, rel);
          drop.run(row.id, rel);
        }
      });
    const h = this.hashOf(row.id);
    return {
      missing: false,
      sha256: h.sha256,
      size: h.size,
      files: h.files,
      read: changed.length,
      removed: removed.length,
      excluded: walked.excluded,
    };
  }

  /** Removes the text of one inner file from the search index (its rows, kept as a range). */
  forgetText(itemId: string, rel: string): void {
    const r = this.ctx.db
      .prepare(`SELECT text_rows FROM ${this.table} WHERE item_id = ? AND rel = ?`)
      .get(itemId, rel) as { text_rows: string | null } | undefined;
    const range = parseRange(r?.text_rows ?? null);
    if (range)
      this.ctx.db
        .prepare(`DELETE FROM ${this.textTable} WHERE rowid BETWEEN ? AND ?`)
        .run(range[0], range[1]);
  }
}

/** « 12-40 » → [12, 40]. */
export function parseRange(text: string | null): [number, number] | null {
  const m = /^(\d+)-(\d+)$/.exec(text ?? '');
  return m ? [Number(m[1]), Number(m[2])] : null;
}
