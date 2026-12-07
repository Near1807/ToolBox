// v0.52.1 (ADR 0070): what the scan's routes answer — shared by the server and
// the screen (types only).
import type { NameHitDto } from './search';
import type { LabelDto, LabelFamily, LabelValue } from './types';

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
  /** A code project (its marker), or null: the map stops there. */
  project: string | null;
  /** Hidden by its name (.git, node_modules…) or its Windows attribute. */
  hiddenName: boolean;
  /** « Ne pas afficher ni scanner ». */
  userHidden: boolean;
  /** v0.52.4: « Fin de route » (Thomas's mark): its sub-folders are not in the tree nor the map. */
  endOfRoute: boolean;
  /**
   * v0.53.4: it has sub-folders to show (the tree is loaded on demand: they
   * come once it is opened). A guess from the index: a folder whose
   * sub-folders are all hidden shows an arrow that opens on nothing.
   */
  hasKids: boolean;
  /** v0.53.5: a favorite (the star). */
  favorite: boolean;
  /** v0.53.5: « Discret »: greyed, after the others, no arc in the map. */
  quiet: boolean;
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
  /** v0.52.4: its labels (its own « choisi », its folders' « héritée de … »). */
  labels: LabelDto[];
  /** v0.52.4: « Fin de route ». */
  endOfRoute: boolean;
  /** v0.53.5: a favorite (the star). */
  favorite: boolean;
  /** v0.53.5: « Discret »: greyed, after the others. */
  quiet: boolean;
}

/** v0.53.5: one favorite of the « Favoris » row, in Thomas's order. */
export interface FavoriteDto {
  id: string;
  entryId: string;
  name: string;
  dir: boolean;
  ext: string;
  rootId: string;
  /** Its place in its scanned folder ('' = the scanned folder itself). */
  rel: string;
  path: string;
  /** Its element is gone (moved outside ToolBox and not found again, deleted): « Introuvable ». */
  missing: boolean;
}

/** v0.53.5: one element « Discret » (Réglages › Fichiers › Discrets). */
export interface QuietDto {
  id: string;
  entryId: string;
  name: string;
  dir: boolean;
  path: string;
  missing: boolean;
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
  /** v0.52.4: the folder itself (its id, project marker, « Fin de route »), null for a missing one. */
  self: { id: string; project: string | null; endOfRoute: boolean; inProject: boolean } | null;
}

export interface HiddenDto {
  id: string;
  rootId: string;
  path: string;
  rel: string;
}

/** v0.52.4 (ADR 0072): an element's labels, its proposals, how it was found again. */
export interface EntryLabelsDto {
  labels: LabelDto[];
  /** « deviné », with its reason: written only on a click. */
  proposals: LabelDto[];
  refused: LabelValue[];
  /** Reattached after a move (the last time), or null. */
  attached: { at: string; oldPath: string; how: string } | null;
}

/** A label whose file was not found again (« Étiquettes en attente »). */
export interface LabelPendingDto {
  id: string;
  oldPath: string;
  name: string;
  dir: boolean;
  lostAt: string;
  labels: LabelValue[];
  /** The files that could be it (several, or none): Thomas decides. */
  candidates: (NameHitDto & { path: string })[];
}

export interface LabelSummaryDto {
  families: {
    family: LabelFamily;
    values: { value: string; count: number; folders: number }[];
  }[];
  /** « Étiquettes en attente ». */
  pending: number;
}

export interface LabelFilesDto {
  total: number;
  files: NameHitDto[];
}

/** v0.52.4: a project's or a « Fin de route »'s view: its inner tree, its README, Git read only. */
export interface InsideDto {
  /** The folders inside (recreatable ones collapsed: counted, not opened). */
  tree: { rel: string; name: string; depth: number; files: number; setAside: boolean }[];
  readme: { name: string; text: string } | { name: string; unavailable: string } | null;
  git:
    | {
        branch: string | null;
        commit: { hash: string; message: string; date: string | null } | null;
        changes: { modified: number; deleted: number; untracked: number } | null;
      }
    | { unavailable: string }
    | null;
}
