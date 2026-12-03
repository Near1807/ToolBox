// v0.52.1 (ADR 0070): what the scan's routes answer — shared by the server and
// the screen (types only).

export type ProblemKind = 'long-path' | 'name' | 'access' | 'link' | 'timeout' | 'error';

/** A scanned folder's state (GET /scan). */
export interface RootScanDto {
  id: string;
  path: string;
  name: string;
  missing: boolean;
  oneDrive: string | null;
  lastScanAt: string | null;
  lastFullAt: string | null;
  files: number;
  dirs: number;
  bytes: number;
  problems: number;
  /** The scan task running or waiting for this folder, or null. */
  jobId: string | null;
}

export interface ScanStateDto {
  paused: boolean;
  /** Folders followed now (0 when paused). */
  watching: number;
  roots: RootScanDto[];
}

/** A folder of the tree and the map. */
export interface FolderNodeDto {
  id: string;
  rootId: string;
  parentId: string | null;
  name: string;
  rel: string;
  /** Files directly in it. */
  count: number;
  /** Files in it and under it. */
  total: number;
  bytes: number;
  /** A code project (its marker), or null: the map stops there. */
  project: string | null;
  /** Hidden by its name (.git, node_modules…) or its Windows attribute. */
  hiddenName: boolean;
  /** « Ne pas afficher ni scanner ». */
  userHidden: boolean;
}

export interface EntryDto {
  id: string;
  name: string;
  ext: string;
  dir: boolean;
  size: number;
  /** ISO, or null. */
  mtime: string | null;
  onlineOnly: boolean;
  link: boolean;
  project: string | null;
  /** Recreatable or dot folder: recorded, never entered. */
  setAside: boolean;
  hidden: boolean;
  userHidden: boolean;
  readonly: boolean;
}

export interface FolderDto {
  rootId: string;
  rootPath: string;
  rel: string;
  path: string;
  crumbs: { rel: string; name: string }[];
  exists: boolean;
  userHidden: boolean;
  setAside: boolean;
  entries: EntryDto[];
}

export interface ProblemDto {
  id: string;
  rootId: string;
  path: string;
  kind: ProblemKind;
  label: string;
  reason: string;
  at: string;
}

export interface HiddenDto {
  id: string;
  rootId: string;
  path: string;
  rel: string;
}
