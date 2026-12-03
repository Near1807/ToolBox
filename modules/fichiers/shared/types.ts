// v0.45.0, moved in v0.52.0 (ADR 0069): the shapes the moved pages and tables
// use (folders, labels, proposals, downloads, the index). Reshaped by the scan (v0.52.1).

/**
 * v0.50.0 (ADR 0067): an entry (v0.50: of the Coffre) — a file, or the content of a
 * Projet folder (one entry: the disk copies, archives and checks it whole).
 */
export type ItemKind = 'file' | 'project';

/**
 * « deviné » (a deduction, with its reason), « choisi » (Thomas's: never
 * replaced by a deduction), or « par défaut du dossier » (its folder's).
 */
export type LabelOrigin = 'guessed' | 'chosen' | 'default';

/** v0.50.0: the families of the labels (several values each). */
export const LABEL_FAMILIES = [
  'nature',
  'language',
  'year',
  'origin',
  'site',
  'course',
  'prof',
  'free',
] as const;

export type LabelFamily = (typeof LABEL_FAMILIES)[number];

export interface LabelDto {
  family: LabelFamily;
  value: string;
  origin: LabelOrigin;
  /** Why it was guessed (« extension .py »), shown on hover; null when chosen. */
  reason: string | null;
}

/** A label without its origin (a folder's default labels, a named set, the clipboard). */
export interface LabelValue {
  family: LabelFamily;
  value: string;
}

/** v0.50.0: a folder (a real folder, its route = its path). */
export interface FolderDto {
  id: string;
  parentId: string | null;
  name: string;
  /** « p:<palette id> » (the Agenda's category palette) or « #rrggbb », or null. */
  color: string | null;
  /** The CSS value of its colour (a theme token, or the free colour). */
  css: string;
  sort: number | null;
  /** Its route: the names from the top (« Cours », « Thermo »). */
  path: string[];
  /** Files in it (its sub-folders' not counted; a project: the files of its folder). */
  count: number;
  /** Files of it and of its descendants (the map's numbers). */
  total: number;
  /** Files added in the last 7 days. */
  fresh: number;
  /** « Fin de route »: its sub-folders are not on the map nor in the tree. */
  endOfRoute: boolean;
  /** « Projet »: indivisible, VS Code, Git read (an end of route too). */
  project: boolean;
  /** Inside a Projet or a Fin de route above it (not on the map, browsed inside). */
  inside: boolean;
  /** Its default labels (proposed to the files put in it and its sub-folders). */
  defaults: LabelValue[];
  /** « Lié au cours … » (null: automatic, by name or code; « - »: no course). */
  courseName: string | null;
  /**
   * v0.51.0 F (ADR 0068): a project « suivi en place » — its real folder on the
   * PC (ToolBox never moves it), and whether it is found there now.
   */
  tracked: { path: string; missing: boolean } | null;
}

/**
 * v0.52.1: what the tree and the map need of a folder (a scanned folder of the
 * PC, or a folder of the old Coffre's model).
 */
export type MapFolder = Pick<
  FolderDto,
  | 'id'
  | 'parentId'
  | 'name'
  | 'sort'
  | 'css'
  | 'path'
  | 'count'
  | 'total'
  | 'fresh'
  | 'endOfRoute'
  | 'project'
>;

export interface ItemDto {
  id: string;
  kind: ItemKind;
  name: string;
  /** « pdf », « py »… (« » for a project). */
  ext: string;
  size: number;
  sha256: string | null;
  folderId: string | null;
  /** Its route (« Cours », « Thermo »), or null: À ranger. */
  folderPath: string[] | null;
  /** In a Projet (or is one): no action file by file (indivisible). */
  inProject: boolean;
  pinned: boolean;
  /** In ToolBox's Recycle Bin since (ISO), or null. */
  trashedAt: string | null;
  /** v0.50.0: where it was dropped from (the original, never touched) and its fingerprint then. */
  sourcePath: string | null;
  sourceSha256: string | null;
  /** Its file's date (the original's), ISO. */
  fileDate: string | null;
  createdAt: string;
  updatedAt: string;
  labels: LabelDto[];
  /** A URL to show it (images, PDF, text, video…), or null (a project). */
  url: string | null;
  /** Its file on the disk, to open or show in the Explorer. */
  path: string | null;
  /** Its state with the disk (« pas encore sur le disque », actif, archivé…). */
  diskState: DiskState;
  /** Archived and the disk absent: its file cannot be opened now. */
  unavailable: boolean;
  /** The name it had before being renamed (searchable), or null. */
  originalName: string | null;
  /** v0.51.0 F: a project followed in place (its real folder, `path`). */
  tracked: boolean;
}

/** v0.47.0: where the reading of the texts (search in the content) stands. */
export interface IndexStatusDto {
  /** Elements with a fingerprint (files and projects, not in the Recycle Bin). */
  total: number;
  /** Read for their current content. */
  done: number;
  pending: number;
  withText: number;
  /** « Pas de texte » (a scanned PDF): no OCR. */
  noText: number;
  errors: number;
  running: boolean;
}

/** A course of the Agenda (its service), for the deductions and a course folder's header. */
export interface CourseHint {
  name: string;
  code: string | null;
  teachers: string[];
  next: { start: string; end: string; location: string | null } | null;
}

/** A sub-folder of a dropped folder that looks like a code project (« Projet » proposed). */
export interface ProjectHintDto {
  /** Relative to the dropped folder (« » for itself). */
  rel: string;
  /** Why (« .git », « package.json », « contient du code »). */
  reason: string;
  /** Inside another project hint: only the highest counts (signalled). */
  nested: boolean;
}

/** The route proposed for a dropped file or folder: an existing folder, a new route, or none. */
type RouteProposal =
  | { kind: 'existing'; id: string; path: string[]; reason: string }
  | { kind: 'new'; path: string[]; reason: string }
  | null;

/** What ToolBox proposes for a dropped file or folder (nothing written yet). */
export interface ProposalDto {
  /** The path of the original (dropped). */
  path: string;
  name: string;
  isDirectory: boolean;
  /** Files inside a folder (its excluded folders apart). */
  fileCount: number;
  /** Sub-folders inside a folder (hidden ones apart). */
  folderCount: number;
  size: number;
  sha256: string | null;
  /** Already known (same content), or null. */
  duplicate: { id: string; name: string; folderPath: string[] | null } | null;
  /** A folder: its files already known (same content), counted (they come anyway). */
  innerDuplicates?: number;
  /** A folder's recreatable folders set aside before counting (node_modules…), with their size. */
  setAside?: SetAsideDto[];
  /** A folder: the sub-folders (or itself) proposed as « Projet ». */
  projects?: ProjectHintDto[];
  route: RouteProposal;
  labels: LabelDto[];
}

/** An element's state with the disk (ADR 0055). */
export type DiskState =
  /** On the PC only (new, or changed since the last update): the one fragile state. */
  | 'pending'
  /** On the PC and on the disk, the same (same fingerprint). */
  | 'active'
  /** On the disk only. */
  | 'archived'
  /** In ToolBox's Recycle Bin. */
  | 'trash'
  /** Its file is not on the PC any more (moved or deleted outside ToolBox). */
  | 'missing';

/** v0.47.0: a new download proposed (« Proposer de ranger mes nouveaux téléchargements »). */
export interface DownloadDto {
  path: string;
  name: string;
  size: number;
  modifiedAt: string;
}

export interface DownloadsDto {
  enabled: boolean;
  folder: string;
  pending: DownloadDto[];
  /** Seen, not stable yet (a download in progress). */
  waiting: number;
}

/** A recreatable folder set aside before counting (node_modules…). */
export interface SetAsideDto {
  rel: string;
  name: string;
  files: number;
  bytes: number;
  /** Counted only partly (time budget): « plus de ». */
  partial: boolean;
}
