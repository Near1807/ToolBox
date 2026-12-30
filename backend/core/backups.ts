import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { DatabaseHandle, SqliteDatabase } from './database';

/**
 * Automatic backups in <userData>/backups/, two separate rotations so that a
 * series of deletions never pushes out the backups taken before migrations:
 * - « migration »: before each database migration (hub-<timestamp>-avant-<scope>-v<N>.db);
 * - « module »: requested by a module before deleting data (ctx.db.backup,
 *   hub-<timestamp>-<module>-<reason>.db).
 */
type BackupKind = 'migration' | 'module';
export const KEPT_BACKUPS: Record<BackupKind, number> = { migration: 10, module: 10 };
const AUTOMATIC_PREFIX = 'hub-';
const MIGRATION_NAME = /^hub-[0-9T-]+Z-avant-.+-v\d+\.db$/;

/** Which rotation a backup file belongs to (from its name, also for older files). */
export function backupKind(name: string): BackupKind {
  return MIGRATION_NAME.test(name) ? 'migration' : 'module';
}

interface BackupInfo {
  file: string;
  name: string;
  kind: BackupKind;
  size: number;
  createdAt: string;
}

function timestamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

/** Writes a consistent, compacted copy of the database to `target`. */
export function snapshotDatabase(db: SqliteDatabase, target: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  rmSync(target, { force: true });
  db.prepare('VACUUM INTO ?').run(target);
}

/**
 * Automatic backup: <backupsDir>/hub-<timestamp>-<reason>.db. `kind` says
 * which rotation it joins; only that one is pruned (KEPT_BACKUPS most recent).
 */
export function createAutomaticBackup(
  db: SqliteDatabase,
  backupsDir: string,
  reason: string,
  kind: BackupKind,
  now = new Date(),
): string {
  const safeReason = reason.replace(/[^a-z0-9-]+/gi, '-').slice(0, 60);
  const file = path.join(backupsDir, `${AUTOMATIC_PREFIX}${timestamp(now)}-${safeReason}.db`);
  snapshotDatabase(db, file);
  pruneAutomaticBackups(backupsDir, kind);
  return file;
}

export function listAutomaticBackups(backupsDir: string): BackupInfo[] {
  let names: string[];
  try {
    names = readdirSync(backupsDir);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.startsWith(AUTOMATIC_PREFIX) && name.endsWith('.db'))
    .map((name) => {
      const file = path.join(backupsDir, name);
      const stats = statSync(file);
      return {
        file,
        name,
        kind: backupKind(name),
        size: stats.size,
        createdAt: stats.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * Backups never pushed out by the rotation: one name per line in
 * <backupsDir>/garder.txt (v0.55.1). They hold what was there before data was
 * lost, so ToolBox keeps them until the user decides otherwise.
 */
const HELD_LIST = 'garder.txt';

/** Names of the backups the rotation must never delete. */
export function heldBackups(backupsDir: string): Set<string> {
  try {
    return new Set(
      readFileSync(path.join(backupsDir, HELD_LIST), 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#')),
    );
  } catch {
    return new Set();
  }
}

/**
 * Once (when garder.txt does not exist yet): every automatic backup present
 * now is held, so no later backup can push it out. Returns how many were held.
 */
export function holdExistingBackups(backupsDir: string, why: string): number {
  const list = path.join(backupsDir, HELD_LIST);
  if (existsSync(list)) return 0;
  const names = listAutomaticBackups(backupsDir).map((backup) => backup.name);
  mkdirSync(backupsDir, { recursive: true });
  writeFileSync(list, [`# ${why}`, ...names].join('\n') + '\n');
  return names.length;
}

function pruneAutomaticBackups(
  backupsDir: string,
  kind: BackupKind,
  keep = KEPT_BACKUPS[kind],
): void {
  const held = heldBackups(backupsDir);
  const ofKind = listAutomaticBackups(backupsDir).filter(
    (backup) => backup.kind === kind && !held.has(backup.name),
  );
  for (const backup of ofKind.slice(keep)) rmSync(backup.file, { force: true });
}

/** Read-only view of one automatic backup, given to a module (ModuleDatabase.readBackups). */
export interface BackupReader {
  name: string;
  createdAt: string;
  /** SELECT (or WITH … SELECT) only, on a read-only copy. */
  all(sql: string, ...params: unknown[]): Record<string, unknown>[];
}

/**
 * Reads every automatic backup, newest first, without ever opening the backup
 * itself: each one is copied to `tempDir`, opened read-only, read, then its copy
 * is removed. A backup that cannot be read is skipped. `read` returns undefined
 * when there is nothing for it in that backup; `stopWhen` ends the reading early.
 */
export function readBackupCopies<T>(
  backupsDir: string,
  tempDir: string,
  read: (backup: BackupReader) => T | undefined,
  stopWhen: () => boolean = () => false,
): { name: string; createdAt: string; result: T }[] {
  const results: { name: string; createdAt: string; result: T }[] = [];
  mkdirSync(tempDir, { recursive: true });
  for (const backup of listAutomaticBackups(backupsDir)) {
    if (stopWhen()) break;
    const copy = path.join(tempDir, `lecture-${process.pid}-${backup.name}`);
    let db: SqliteDatabase | null = null;
    try {
      copyFileSync(backup.file, copy);
      const opened = new Database(copy, { readonly: true, fileMustExist: true });
      db = opened;
      const result = read({
        name: backup.name,
        createdAt: backup.createdAt,
        all: (sql, ...params) => {
          if (!/^\s*(select|with)\b/i.test(sql))
            throw new Error('Lecture seule : SELECT uniquement');
          return opened.prepare(sql).all(...params) as Record<string, unknown>[];
        },
      });
      if (result !== undefined) {
        results.push({ name: backup.name, createdAt: backup.createdAt, result });
      }
    } catch {
      // Unreadable or older schema: skipped.
    } finally {
      db?.close();
      rmSync(copy, { force: true });
    }
  }
  return results;
}

/** Replaces the live database with a backup (connection closed and reopened). */
export function restoreBackup(handle: DatabaseHandle, backupFile: string): void {
  handle.reopenAfter(() => {
    for (const suffix of ['-wal', '-shm']) rmSync(handle.file + suffix, { force: true });
    copyFileSync(backupFile, handle.file);
  });
}
