// v0.54.0: what the page of « Sauvegarde » receives (ADR 0076).

/** One element of Thomas's list, as the page shows it. */
export interface ItemDto {
  id: string;
  /** Its place on the PC. */
  path: string;
  name: string;
  kind: 'file' | 'folder';
  /** Still there on the PC. */
  exists: boolean;
  /**
   * never: never saved on the chosen disk; up-to-date: every file is on it as
   * it is now; changed: files new or changed since `lastBackupAt`; missing:
   * not on the PC any more; unknown: not checked yet.
   */
  state: 'never' | 'up-to-date' | 'changed' | 'missing' | 'unknown';
  /** The end of the last backup that copied (or found up to date) it, on the chosen disk. */
  lastBackupAt: string | null;
  /** What the next backup would copy (from the last check). */
  newFiles: number;
  changedFiles: number;
  bytes: number;
  /** Files the check could not take (locked, OneDrive « en ligne uniquement », unreadable, links). */
  skipped: number;
  /** Its folder on the disk (« Sauvegarde ToolBox\Projet »), once saved there. */
  onDisk: string | null;
}

/** The chosen disk. */
export interface DiskDto {
  id: string;
  /** Its name (the volume's label when chosen). */
  name: string;
  /** Where it is plugged now (« E:\ »), or null when it is not plugged. */
  root: string | null;
  /** Its folder « Sauvegarde ToolBox », when plugged. */
  folder: string | null;
  free: number | null;
  total: number | null;
}

/** A volume that could become the backup's disk. */
export interface VolumeDto {
  root: string;
  label: string;
  free: number | null;
  total: number | null;
  /** It already holds a « Sauvegarde ToolBox » of ToolBox (chosen before). */
  known: boolean;
}

/** The last check (« analyse »): the summary shown before a backup. */
export interface CheckSummary {
  at: string;
  newFiles: number;
  changedFiles: number;
  bytes: number;
  skipped: number;
  /** `node_modules` folders left out (never copied: `npm install` recreates them). */
  ignoredNodeModules: number;
  /** The disk was plugged during the check (its copies were looked at). */
  diskChecked: boolean;
}

export interface StateDto {
  items: ItemDto[];
  disk: DiskDto | null;
  check: CheckSummary | null;
  /** A task of the module queued or running (its id and type), or null. */
  running: { jobId: string; type: 'check' | 'backup' } | null;
}

/** What a backup did (its result; each skipped file is a problem of the task). */
export interface BackupResult {
  copied: number;
  replaced: number;
  bytes: number;
  skipped: number;
  upToDate: number;
  /** Stopped because the disk went away (unplugged, asleep). */
  diskGone: boolean;
}

/** The folder at the root of the disk, the only place ToolBox writes. */
export const BACKUP_FOLDER = 'Sauvegarde ToolBox';
