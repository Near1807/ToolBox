// v0.46.0, moved in v0.52.0 (ADR 0055, 0069): the layout of a ToolBox folder
// on an external disk — recognised by its identity file, NEVER by its drive
// letter or path. Inside, the same tree as on the PC (readable without
// ToolBox), and ToolBox's own folder « _ToolBox » (history, disk Recycle Bin,
// copies of the database, temporary files). The names below are the ones the
// v0.46–v0.51 disks carry (« ToolBox-Coffre », LEGACY): kept to RECOGNISE such
// a disk; the backup of v0.54 chooses its own. Pure (tested).
import { newId } from '@hub/sdk/core';
import { DISK_SYSTEM_FOLDER } from '../shared/names';

/** LEGACY: the folder the v0.46–v0.51 disks hold (in the folder Thomas chose). */
export const DISK_FOLDER = 'ToolBox-Coffre';
/** LEGACY: the identity file, at the root of DISK_FOLDER (its format « toolbox-coffre »). */
export const IDENTITY_FILE = '_identite-toolbox-coffre.json';
/** ToolBox's own folder on the disk (a folder never takes this name: folderName). */
export const SYSTEM_FOLDER = DISK_SYSTEM_FOLDER;
export const HISTORY_DIR = `${SYSTEM_FOLDER}/Historique`;
export const DISK_TRASH_DIR = `${SYSTEM_FOLDER}/Corbeille`;
export const BASE_DIR = `${SYSTEM_FOLDER}/Base`;
/** Temporary files of a copy: never at a final place, wiped at the start of each update. */
export const TMP_DIR = `${SYSTEM_FOLDER}/tmp`;
/** Elements on their way from one place to another (kept: a move in progress). */
export const MOVING_DIR = `${SYSTEM_FOLDER}/Deplacement`;
/** Damaged files found by « Vérifier le disque », set aside before a fresh copy. */
export const DAMAGED_DIR = `${SYSTEM_FOLDER}/Abimes`;

export interface DiskIdentity {
  format: 'toolbox-coffre';
  version: 1;
  id: string;
  name: string;
  createdAt: string;
  /** Written at each update (information). */
  lastUpdateAt?: string | null;
}

export function newIdentity(name: string, now = new Date()): DiskIdentity {
  return {
    format: 'toolbox-coffre',
    version: 1,
    id: newId(),
    name: name.trim() || 'Ancien disque',
    createdAt: now.toISOString(),
  };
}

/** An identity read from a file, or null when it is not one. */
export function parseIdentity(text: string): DiskIdentity | null {
  try {
    const v = JSON.parse(text) as Partial<DiskIdentity>;
    if (v.format !== 'toolbox-coffre' || typeof v.id !== 'string' || !v.id) return null;
    return {
      format: 'toolbox-coffre',
      version: 1,
      id: v.id,
      name: typeof v.name === 'string' && v.name ? v.name : 'Ancien disque',
      createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
      lastUpdateAt: typeof v.lastUpdateAt === 'string' ? v.lastUpdateAt : null,
    };
  } catch {
    return null;
  }
}

export const isInDiskTrash = (rel: string) => rel.startsWith(`${DISK_TRASH_DIR}/`);

export const baseName = (rel: string) => rel.split('/').filter(Boolean).pop() ?? rel;

/** « 2026-11-24 14-05-09 » (a name Windows accepts, sorted by time). */
export function stamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`;
}

/** v0.51.0: an old version of a file inside a project: « _ToolBox/Historique/<id>/<date>/src/main.py ». */
export const innerHistoryPath = (itemId: string, rel: string, date = new Date()) =>
  `${HISTORY_DIR}/${itemId}/${stamp(date)}/${rel}`;

/** The place of an old version: « _ToolBox/Historique/<id>/<date> nom.pdf ». */
export const historyPath = (itemId: string, name: string, date = new Date()) =>
  `${HISTORY_DIR}/${itemId}/${stamp(date)} ${name}`;

/**
 * The history to remove to fit in `quota` bytes: the OLDEST first (first in,
 * first out). A version larger than the whole quota is never removed by the
 * quota (it is reported instead); the current files and the archives are not
 * in `versions` at all.
 */
export function quotaPlan(
  versions: readonly { id: string; size: number; savedAt: string }[],
  quota: number,
): {
  remove: string[];
  oversized: string[];
  total: number;
  /** The history counted by the quota after the removals (oversized versions apart). */
  after: number;
} {
  const total = versions.reduce((s, v) => s + v.size, 0);
  const oversized = versions.filter((v) => v.size > quota).map((v) => v.id);
  // A version larger than the quota on its own is kept and reported: it never
  // makes the quota remove the others (they are counted without it).
  let after = versions.filter((v) => v.size <= quota).reduce((s, v) => s + v.size, 0);
  const remove: string[] = [];
  const oldestFirst = [...versions]
    .filter((v) => v.size <= quota)
    .sort((a, b) => a.savedAt.localeCompare(b.savedAt) || a.id.localeCompare(b.id));
  for (const v of oldestFirst) {
    if (after <= quota) break;
    remove.push(v.id);
    after -= v.size;
  }
  return { remove, oversized, total, after };
}
