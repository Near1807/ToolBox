// Versions found again (v0.55.1): rows of the versions table whose project is
// gone (group_id pointing nowhere), and versions present in an automatic backup
// of the database but missing from it now (deleted by an older version, e.g.
// with a Library track). Read only until Thomas clicks « Rattacher » ; the
// backups are read through a copy (ctx.db.readBackups), never opened.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { ModuleContext } from '@hub/sdk/backend';
import { foldText } from '@hub/sdk/core';
import type { GroupRow, MasterStore, VersionRow } from './store';

/** One version that can be attached again to a project. */
export interface FoundVersion {
  /** `orphan:<id>` (row still in the base) or `backup:<backup name>:<id>`. */
  key: string;
  origin: 'orphan' | 'backup';
  /** Name of the backup it was read from (origin « backup »). */
  backup: string | null;
  /** Project it belonged to: its name, and its Library track. */
  groupName: string;
  trackId: number | null;
  row: Omit<VersionRow, 'group_id'> & { group_id: number };
}

/** Where the last search is kept (module data, never in the backups). */
const FILE = 'versions-retrouvees.json';

export function loadFound(ctx: ModuleContext): FoundVersion[] {
  const file = ctx.files.dataPath(FILE);
  if (!existsSync(file)) return [];
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { found: FoundVersion[] }).found ?? [];
  } catch {
    return [];
  }
}

export function saveFound(ctx: ModuleContext, found: FoundVersion[]): void {
  writeFileSync(ctx.files.dataPath(FILE), JSON.stringify({ version: 1, found }, null, 2));
}

/**
 * Looks for versions to attach again: orphan rows of the current base, then
 * every automatic backup (newest first). A version whose audio content is
 * already in the base is not listed; the same version seen in several
 * backups is listed once (newest backup).
 */
export function findLostVersions(
  ctx: ModuleContext,
  store: MasterStore,
  options: { withBackups: boolean },
): FoundVersion[] {
  const groups = new Map(store.groups().map((g) => [g.id, g]));
  const current = store.versions();
  const found: FoundVersion[] = [];
  for (const v of current) {
    if (groups.has(v.group_id)) continue;
    found.push({
      key: `orphan:${v.id}`,
      origin: 'orphan',
      backup: null,
      groupName: `Projet ${v.group_id}`,
      trackId: null,
      row: v,
    });
  }
  if (!options.withBackups || !ctx.db.readBackups) return found;
  const hashes = new Set(current.map((v) => v.hash));
  const versions = store.t.versions;
  const groupsTable = store.t.groups;
  ctx.db.readBackups((backup) => {
    // The former project of an orphan row: its name and track, from the backup.
    for (const orphan of found) {
      if (orphan.origin !== 'orphan' || orphan.groupName !== `Projet ${orphan.row.group_id}`)
        continue;
      const [g] = backup.all(
        `SELECT g.name, g.track_id FROM ${versions} v JOIN ${groupsTable} g ON g.id = v.group_id
          WHERE v.id = ? AND v.hash = ?`,
        orphan.row.id,
        orphan.row.hash,
      ) as { name: string; track_id: number | null }[];
      if (g) Object.assign(orphan, { groupName: g.name, trackId: g.track_id });
    }
    const rows = backup.all(
      `SELECT v.*, g.name AS group_name, g.track_id AS group_track_id
         FROM ${versions} v LEFT JOIN ${groupsTable} g ON g.id = v.group_id
        ORDER BY v.group_id, v.number`,
    );
    for (const raw of rows) {
      const { group_name, group_track_id, ...row } = raw as unknown as VersionRow & {
        group_name: string | null;
        group_track_id: number | null;
      };
      // Same audio content already in the base: not lost (its id may have been reused).
      if (hashes.has(row.hash)) continue;
      if (found.some((f) => f.origin === 'backup' && f.row.hash === row.hash)) continue;
      found.push({
        key: `backup:${backup.name}:${row.id}`,
        origin: 'backup',
        backup: backup.name,
        groupName: group_name ?? `Projet ${row.group_id}`,
        trackId: group_track_id,
        row,
      });
    }
    return true;
  });
  return found;
}

/**
 * The project a found version should go back to: the one of its track, else
 * the one with the same name (a project linked to a track first).
 */
export function suggestedGroup(
  found: FoundVersion,
  groups: GroupRow[],
  titleOf: (g: GroupRow) => string,
): GroupRow | null {
  if (found.trackId !== null) {
    const same = groups.find((g) => g.track_id === found.trackId);
    if (same) return same;
  }
  const name = foldText(found.groupName).trim();
  const named = groups.filter(
    (g) => foldText(titleOf(g)).trim() === name || foldText(g.name).trim() === name,
  );
  return named.find((g) => g.track_id !== null) ?? named[0] ?? null;
}
