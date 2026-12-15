// v0.52.0 (ADR 0069): a module that ToolBox no longer ships — its data leaves
// the base cleanly, once, at the start: a backup of hub.db first (like any
// migration), then in ONE transaction its tables (prefix « <id>__ ») and its
// rows in the core's tables; anything failing brings the backup back,
// identical. Its folders (userData/<id>, userData/modules/<id>), which may
// hold the user's files, are NEVER deleted: renamed « <id>-ancien-<date> »
// (instantaneous), and its successor module shows them (ModuleFiles.legacyFolders),
// where only Thomas can send them to the Recycle Bin. Generic: the core knows
// a retired module only by this list (MODULES.md §6).
import { existsSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import type { SqliteDatabase } from './migrations-core';
import { tablePrefix } from './migrations-core';

/** A module no longer shipped. */
export interface RetiredModule {
  /** Its id (its tables: « <id>__* », its rows: scope / module_id = id). */
  id: string;
  /** The version of ToolBox that retired it. */
  since: string;
  /**
   * The module that replaces it, if any: the retirement waits until that
   * module's first migration ran (it may read the old tables once, documented
   * in its ADR), and that module is shown the old folders.
   */
  successor?: string;
  /** Why, in French (logs). */
  reason: string;
}

/** The modules ToolBox no longer ships (never removed from this list). */
export const RETIRED_MODULES: readonly RetiredModule[] = [
  {
    id: 'coffre',
    since: '0.52.0',
    successor: 'fichiers',
    reason: 'remplacé par « Fichiers » (ADR 0069)',
  },
  {
    // v0.54.0: abandoned by Thomas; « Sauvegarde » covers the one need kept (ADR 0076).
    // No successor: its tables never move to Sauvegarde; its folders are renamed only.
    id: 'fichiers',
    since: '0.54.0',
    reason: 'abandonné, remplacé par « Sauvegarde » (décision de Thomas, ADR 0076)',
  },
];

/** core__meta key of the note a retirement leaves (JSON: RetirementNote). */
export const noteKey = (id: string) => `retired:${id}`;

/** What a retirement left behind (core__meta), read by the successor. */
export interface RetirementNote {
  id: string;
  since: string;
  successor: string | null;
  /** When its data left the base (ISO), or null when nothing was there. */
  retiredAt: string | null;
  /** Tables removed, rows removed from the core's tables. */
  tables: string[];
  rows: number;
  /** Its folders, renamed (absolute paths), never deleted by ToolBox. */
  folders: string[];
}

/** The core's tables and the column that names a module (or its tables). */
const CORE_ROWS: readonly { table: string; where: string; byPrefix?: boolean }[] = [
  { table: 'core__migrations', where: 'scope = ?' },
  { table: 'core__module_state', where: 'module_id = ?' },
  { table: 'core__settings', where: 'scope = ?' },
  { table: 'core__jobs', where: 'module_id = ?' },
  { table: 'core__schedules', where: 'module_id = ?' },
  { table: 'core__outputs', where: 'module_id = ?' },
  { table: 'core__sync_cursors', where: 'scope = ?' },
  { table: 'core__sync_conflicts', where: 'scope = ?' },
  // The synchronisation's journal and clocks name the table (« <id>__… »).
  { table: 'core__changes', where: "entity LIKE ? ESCAPE '\\'", byPrefix: true },
  { table: 'core__field_clock', where: "entity LIKE ? ESCAPE '\\'", byPrefix: true },
];

const likePrefix = (prefix: string) => prefix.replace(/[\\%_]/g, (c) => `\\${c}`) + '%';

const tableExists = (db: SqliteDatabase, name: string) =>
  Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

/** The module's schema objects still in the base (tables, views), by name. */
export function leftoverTables(db: SqliteDatabase, id: string): string[] {
  return (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name LIKE ? ESCAPE '\\' ORDER BY name",
      )
      .all(likePrefix(tablePrefix(id))) as { name: string }[]
  ).map((r) => r.name);
}

/** How many rows of the core's tables still name the module. */
export function leftoverRows(db: SqliteDatabase, id: string): number {
  let n = 0;
  for (const c of CORE_ROWS) {
    if (!tableExists(db, c.table)) continue;
    const arg = c.byPrefix ? likePrefix(tablePrefix(id)) : id;
    n += (
      db.prepare(`SELECT COUNT(*) AS n FROM ${c.table} WHERE ${c.where}`).get(arg) as { n: number }
    ).n;
  }
  return n;
}

/**
 * Removes the module's tables and its rows in the core's tables, in ONE
 * transaction (nothing is removed if anything fails). `step` is called after
 * each part (tests make it throw to prove the rollback). Returns what went.
 */
export function dropModuleData(
  db: SqliteDatabase,
  id: string,
  step: (name: string) => void = () => {},
): { tables: string[]; rows: number } {
  const prefix = tablePrefix(id);
  const removed: string[] = [];
  let rows = 0;
  db.transaction(() => {
    // Virtual tables (full-text search) first: they drop their own shadow tables.
    const objects = db
      .prepare(
        "SELECT type, name, IFNULL(sql, '') AS sql FROM sqlite_master WHERE type IN ('table', 'view') AND name LIKE ? ESCAPE '\\'",
      )
      .all(likePrefix(prefix)) as { type: string; name: string; sql: string }[];
    const virtual = objects.filter((o) => /^CREATE VIRTUAL TABLE/i.test(o.sql));
    for (const o of virtual) {
      db.exec(`DROP TABLE IF EXISTS "${o.name}"`);
      removed.push(o.name);
    }
    step('virtual');
    for (const o of objects) {
      if (virtual.includes(o)) continue;
      if (!tableExists(db, o.name) && o.type === 'table') continue; // a shadow table, gone
      db.exec(`DROP ${o.type === 'view' ? 'VIEW' : 'TABLE'} IF EXISTS "${o.name}"`);
      removed.push(o.name);
    }
    step('tables');
    for (const c of CORE_ROWS) {
      if (!tableExists(db, c.table)) continue;
      const arg = c.byPrefix ? likePrefix(prefix) : id;
      const r = db.prepare(`DELETE FROM ${c.table} WHERE ${c.where}`).run(arg) as {
        changes?: number;
      };
      rows += r.changes ?? 0;
      step(c.table);
    }
  })();
  return { tables: removed.sort(), rows };
}

/** « 2026-12-02 » (local date). */
export function dayStamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/**
 * The module's folders set aside: `<dir>/<id>` → `<dir>/<id>-ancien-<date>`
 * (a free name: « (2) », « (3) »… when taken). A rename only, never a
 * deletion; a folder that cannot be renamed now (open in Windows) is left
 * where it is and tried again at the next start. Returns the new paths.
 */
export function setAsideFolders(
  dirs: readonly string[],
  id: string,
  date = new Date(),
  warn: (message: string) => void = () => {},
): string[] {
  const out: string[] = [];
  for (const dir of dirs) {
    const from = path.join(dir, id);
    if (!existsSync(from) || !statSync(from).isDirectory()) continue;
    const base = `${id}-ancien-${dayStamp(date)}`;
    let to = path.join(dir, base);
    for (let n = 2; existsSync(to); n++) to = path.join(dir, `${base} (${n})`);
    try {
      renameSync(from, to);
      out.push(to);
    } catch (error) {
      warn(`Dossier « ${from} » non renommé (réessayé au prochain démarrage) : ${String(error)}`);
    }
  }
  return out;
}

/** The note of a retirement (core__meta), or null. */
export function readNote(db: SqliteDatabase, id: string): RetirementNote | null {
  if (!tableExists(db, 'core__meta')) return null;
  const row = db.prepare('SELECT value FROM core__meta WHERE key = ?').get(noteKey(id)) as
    { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as RetirementNote;
  } catch {
    return null;
  }
}

/** Writes the note (outside the data's transaction: it only describes). */
export function writeNote(db: SqliteDatabase, note: RetirementNote): void {
  db.prepare(
    'INSERT INTO core__meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
  ).run(noteKey(note.id), JSON.stringify(note));
}

/**
 * The folders retired modules left to `successor` that still exist (its
 * page shows them; ModuleFiles.trash accepts exactly these).
 */
export function legacyFoldersOf(
  db: SqliteDatabase,
  successor: string,
  list: readonly RetiredModule[] = RETIRED_MODULES,
): string[] {
  return list
    .filter((r) => r.successor === successor)
    .flatMap((r) => readNote(db, r.id)?.folders ?? [])
    .filter((f) => existsSync(f));
}
