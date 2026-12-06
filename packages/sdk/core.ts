// Backend side of the module contract, PORTABLE part (`@hub/sdk/core`): what
// `modules/<id>/backend/index.ts` exports and the `ctx` object it receives,
// with no Node, Electron or Fastify import, so that the same module code can
// run elsewhere than in the PC's server (the phone's Worker, ADR 0044).
// The PC part is `@hub/sdk/backend` (this plus the Fastify types). See
// docs/MODULES.md.
import type { ModuleManifest, SettingValue } from './manifest';

export type * from './manifest';
export {
  matchByName,
  nameScore,
  normaliseName,
  phoneticKey,
  soundScore,
  type NameMatch,
} from './match';
export { ELEMENT_STATES, listPhrase } from './assistant-texts';
export {
  changesTableSql,
  newId,
  SYNC_COLUMNS,
  SyncStore,
  syncStamp,
  syncJournalSql,
  type SyncOp,
  type SyncRow,
} from './sync';
export {
  cleanUtterance,
  extractAfter,
  extractName,
  extractNumber,
  extractTags,
  extractTrailing,
  normaliseUtterance,
  stripCommand,
} from './commands';

// ---------------------------------------------------------------------------
// What a module exports
// ---------------------------------------------------------------------------

export interface BackendModule {
  /**
   * Schema migrations, applied by the hub BEFORE register() is called.
   * Never edit or remove a migration once released: add a new one.
   */
  migrations?: Migration[];
  /** Declares routes, jobs, scheduled tasks, services and event listeners. */
  register(ctx: ModuleContext): void | Promise<void>;
  /**
   * The module's data is synchronised between the PC and the phone (ADR
   * 0044, MODULES.md §6 bis): all its tables with SYNC_COLUMNS (except the
   * journal, `*_v1` and `legacy_ids`). Only the portable modules.
   */
  sync?: ModuleSync;
}

/** What a synchronised module tells the engine (MODULES.md §6 bis). */
export interface ModuleSync {
  /**
   * Names that should not exist twice (ingredient, exercise…): two rows of
   * the same name created on two devices are NEVER merged alone; they are
   * listed in « Conflits », with « Fusionner » when `merge` is given (the
   * module's own merge route, called with the row to drop and the one to keep).
   */
  names?: {
    table: string;
    column: string;
    label: string;
    merge?: { route: string; body(from: string, into: string): unknown };
  }[];
  /**
   * Two rows met on a unique key of `table` (the base cannot hold both):
   * `kept` stays, `dropped` is gone. Called on the PC (it always receives the
   * phone's changes first; what it decides goes back in the same exchange),
   * at the end of the batch, inside its transaction, for what goes with
   * them (e.g. the sessions of a week generated twice).
   */
  onDuplicate?(event: SyncDuplicate, tools: SyncTools): void;
  /**
   * Tables whose rows name a file of the module's data folder (a recipe
   * picture…): the file travels after the data, once per fingerprint, in
   * both directions; a missing file never stops the data and arrives at the
   * next synchronisation. `column` holds the file name (in `folder`),
   * `sha256` its fingerprint (hex). A row's file is never deleted by a
   * synchronisation: a deleted row keeps its file (restorable).
   */
  files?: { table: string; folder: string; column: string; sha256: string }[];
}

export interface SyncDuplicate {
  table: string;
  kept: string;
  dropped: string;
  /** The unique key's values (e.g. { week: '2026-11-09' }). */
  key: Record<string, unknown>;
  /** Device that created the dropped row. */
  droppedDevice: string;
}

/** What `onDuplicate` may do: read, and tombstone rows (journaled like SyncStore.remove). */
export interface SyncTools {
  db: ModuleDatabase;
  /** The device that created a row (its first journal entry), or null. */
  creator(table: string, id: string): string | null;
  /** How many journal entries the row has (1: created, never changed since). */
  changes(table: string, id: string): number;
  /** A tombstone, journaled, as if the user had deleted it. */
  remove(table: string, id: string): void;
  /** Lists it in « Conflits » (nothing is decided by it). */
  conflict(c: { table: string; id: string; label: string; detail: string }): void;
}

/** Identity helper giving type inference to `backend/index.ts`. */
export function defineBackendModule(module: BackendModule): BackendModule {
  return module;
}

export interface Migration {
  /** 1, 2, 3… contiguous, in order. */
  version: number;
  description: string;
  /** SQL script, or a function for data migrations. Runs inside a transaction. */
  up: string | ((db: MigrationDatabase) => void);
}

/**
 * v0.50.0: thrown by a migration whose data is not ready for it (e.g. it needs
 * the module's data emptied first). Nothing is changed (the migration's
 * transaction is rolled back, the database restored); the module is NOT loaded
 * at this start, with this message, but stays enabled: the migration is tried
 * again at the next start.
 */
export class MigrationRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationRefusal';
  }
}

export interface MigrationDatabase {
  /**
   * v0.50.0: the folder of the user's files this module keeps (ModuleFiles.libraryDir,
   * PC only; undefined on the phone). Read only: a migration never writes files.
   */
  readonly libraryDir?: string;
  exec(sql: string): void;
  prepare(sql: string): Statement;
  /** Full table name for this module, e.g. table('tracks') → "music_library__tracks". */
  table(name: string): string;
  /**
   * The UUID of a row that had the number `oldId` (« Prêt pour la synchro »
   * migration, §6 bis): the same in every module for the same `kind` and
   * number on this installation, e.g. legacyId('todo:task', 12).
   */
  legacyId(kind: string, oldId: number): string;
}

// ---------------------------------------------------------------------------
// ctx
// ---------------------------------------------------------------------------

export interface ModuleContext {
  readonly id: string;
  readonly manifest: ModuleManifest;
  readonly db: ModuleDatabase;
  readonly files: ModuleFiles;
  /** Registry of the files the module generates: every output must go through it. */
  readonly outputs: ModuleOutputs;
  readonly settings: ModuleSettings;
  readonly routes: ModuleRoutes;
  readonly jobs: ModuleJobs;
  readonly scheduler: ModuleScheduler;
  readonly events: ModuleEvents;
  readonly services: ModuleServices;
  /** Connected accounts (OAuth), for the providers declared in permissions.accounts. */
  readonly accounts: ModuleAccounts;
  /** Desktop notifications (Windows), opening a page of the module when clicked. */
  readonly notifications: ModuleNotifications;
  /** Actions the module offers to the voice assistant (and, with permissions.assistant, the catalog). */
  readonly assistant: ModuleAssistant;
  /** Push-to-talk style global keys (held / released), with permissions.globalKeys. */
  readonly hotkeys: ModuleHotkeys;
  /** The desktop window: open a page, ask for the floating window. */
  readonly ui: ModuleUi;
  /** Images given by the user, decoded and re-encoded (recipe images). */
  readonly images: ModuleImages;
  /** « Prêt pour le calendrier »: the module's dated items, for the general calendar (§5.17). */
  readonly calendar: ModuleCalendar;
  /** v0.47.0: what the module offers to the hub's search (Ctrl+K anywhere, §5.18). */
  readonly search: ModuleSearch;
  readonly binaries: ModuleBinaries;
  readonly logger: ModuleLogger;
  /** Called when the hub shuts down (close watchers, kill processes…). */
  onShutdown(handler: () => void | Promise<void>): void;
  /**
   * v0.53.2: called once, after ToolBox's server answers (the window can load
   * its page). Put here everything a start may do that can take time or wait
   * on the system — scans, file watchers, PowerShell, fingerprints — never in
   * register(): nothing a module does at start may delay the page. On the
   * phone: right after every module is loaded.
   */
  onStarted(handler: () => void | Promise<void>): void;
}

/** How `ctx.images.normalise` re-encodes an image. */
export interface ImageOptions {
  /** Longest side of the stored image (px): a larger image is reduced, never enlarged. */
  maxSide: number;
  /** JPEG quality (0-100). */
  quality: number;
  /** Largest input accepted (bytes). */
  maxBytes: number;
  /** Colour under transparent pixels (a JPEG has none), e.g. '#ffffff'. */
  background: string;
}

/** An image re-encoded as JPEG, with its fingerprint (sha256 of `data`, hex). */
export interface StoredImage {
  data: Uint8Array;
  width: number;
  height: number;
  sha256: string;
}

export interface ModuleImages {
  /**
   * Decodes an image (JPEG, PNG, WebP…) and re-encodes it as a JPEG; throws
   * a French message when it is not one (« Image illisible… »).
   */
  normalise(input: Uint8Array, options: ImageOptions): Promise<StoredImage>;
}

/** Minimal statement interface (better-sqlite3 compatible). */
export interface Statement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface ModuleDatabase {
  /** Prefix of every table owned by the module, e.g. "music_library__". */
  readonly prefix: string;
  /** Full table name: table('tracks') → "music_library__tracks". */
  table(name: string): string;
  /** Prepares a query. Schema changes (CREATE/ALTER/DROP) are refused: use a migration. */
  prepare(sql: string): Statement;
  /** Runs fn inside a transaction (all or nothing). */
  transaction<T>(fn: () => T): T;
  /**
   * Automatic backup of the whole database (<userData>/backups/, its own
   * rotation of 10, separate from the backups before migrations, which it
   * never pushes out), to take before deleting data at the
   * user's request. Returns the backup's file name.
   */
  backup(reason: string): string;
  /**
   * v0.46.0 (PC, absent on the phone): writes a consistent copy of the WHOLE
   * database (SQLite's own copy, never a copy of the open file) to `file`,
   * an absolute path the module chose (an external disk: write it under a
   * temporary name, then rename it). Replaces `file` if it exists.
   */
  snapshotTo?(file: string): void;
  /**
   * The synchronisation's clock (ADR 0044), given by the hub to the modules
   * that declare `sync` (SyncStore writes it in the journal). Absent elsewhere.
   */
  readonly syncClock?: SyncClock;
}

/** Hybrid logical clock of this device (backend/core/sync/hlc.ts). */
export interface SyncClock {
  /** This device's id. */
  readonly device: string;
  /** A new HLC for a local change. */
  next(): string;
  /**
   * Called after a synchronisation changed this module's rows (after its
   * transaction): the module brings its live state up to date (a timer
   * received…) and, on the device that decides (`tools.master`, the PC: it
   * always receives the phone's changes first, and what it writes here goes
   * back in the same exchange), applies its rules. Returns the unsubscribe.
   */
  onReceived?(handler: (tools: SyncTools & { master: boolean }) => void): () => void;
}

/** v0.45.0: Windows' « Mark of the Web » of a downloaded file. */
export interface FileProvenance {
  /** 3 = Internet, 2 = trusted sites, 1 = intranet… (null when not written). */
  zone: number | null;
  /** The address of the file itself. */
  hostUrl: string | null;
  /** The page it was downloaded from. */
  referrerUrl: string | null;
}

/**
 * v0.45.0: the extensions of files that RUN something when opened (programs,
 * installers, scripts, shortcuts). ctx.files.open refuses them without a
 * confirmation that named the file.
 * v0.47.1: completed from Microsoft's list of attachments Outlook blocks
 * (« Blocked attachments in Outlook », level 1) and Windows' own dangerous
 * types: scripts (Python, AutoHotkey, PowerShell data / formats, Windows
 * Script), help files, ClickOnce and settings shortcuts, installer
 * transforms, Office add-ins, and disk images (opening one MOUNTS it as a
 * drive, whose autorun or shortcuts may then run).
 */
export const RUNNABLE_EXTENSIONS: readonly string[] = [
  // Programs and installers.
  'exe',
  'com',
  'scr',
  'pif',
  'cpl',
  'msi',
  'msp',
  'mst',
  'msu',
  'msix',
  'msixbundle',
  'appx',
  'appxbundle',
  'application',
  'appref-ms',
  'xbap',
  'gadget',
  'msc',
  'cab',
  'diagcab',
  'jar',
  'jnlp',
  'xll',
  'ade',
  'adp',
  'app',
  'mde',
  'mda',
  'mdb',
  'mdt',
  'mdw',
  'mdz',
  'ops',
  'prg',
  'fxp',
  'vsmacros',
  'vsw',
  'wsb',
  'printerexport',
  'theme',
  'themepack',
  'deskthemepack',
  // Scripts.
  'bat',
  'cmd',
  'ps1',
  'ps1xml',
  'ps2',
  'ps2xml',
  'psc1',
  'psc2',
  'psd1',
  'psm1',
  'psdm1',
  'pssc',
  'msh',
  'msh1',
  'msh2',
  'mshxml',
  'msh1xml',
  'msh2xml',
  'vb',
  'vbe',
  'vbp',
  'vbs',
  'js',
  'jse',
  'ws',
  'wsc',
  'wsf',
  'wsh',
  'sct',
  'hta',
  'htc',
  'py',
  'pyc',
  'pyo',
  'pyw',
  'pyz',
  'pyzw',
  'pl',
  'rb',
  'sh',
  'csh',
  'ksh',
  'ahk',
  'bas',
  'shb',
  'shs',
  // Shortcuts and system settings that point to something run.
  'lnk',
  'url',
  'website',
  'scf',
  'settingcontent-ms',
  'library-ms',
  'search-ms',
  'searchconnector-ms',
  'reg',
  'inf',
  'ins',
  'isp',
  'its',
  'mcf',
  'udl',
  'webpnp',
  'grp',
  'cnt',
  'hlp',
  'hpj',
  'chm',
  'xnk',
  'plg',
  'prf',
  'osd',
  'pcd',
  'bgi',
  'crt',
  'cer',
  'der',
  // Disk images: opening one MOUNTS it (its programs are then one click away).
  'iso',
  'img',
  'vhd',
  'vhdx',
];

/** v0.47.1: the disk images (opening one mounts a drive): named so by the confirmation. */
export const MOUNTING_EXTENSIONS: readonly string[] = ['iso', 'img', 'vhd', 'vhdx'];

const extOfName = (name: string) => /\.([^./\\]+)$/.exec(name.trim().toLowerCase())?.[1];

/** Does opening this file run something (see RUNNABLE_EXTENSIONS)? */
export function isRunnable(name: string): boolean {
  const ext = extOfName(name);
  return ext !== undefined && RUNNABLE_EXTENSIONS.includes(ext);
}

/** v0.47.1: does opening this file mount a drive (a disk image)? */
export function mountsDisk(name: string): boolean {
  const ext = extOfName(name);
  return ext !== undefined && MOUNTING_EXTENSIONS.includes(ext);
}

/**
 * v0.47.1: the question asked before opening a runnable file — it names the
 * file and what opening it does (runs it, or mounts a disk image).
 */
export function runnableQuestion(name: string): string {
  return mountsDisk(name)
    ? `« ${name} » est une image de disque : l’ouvrir la MONTE comme un lecteur sur ce PC (ses programmes seront alors à un clic).\n\nL’ouvrir quand même ?`
    : `« ${name} » est un programme ou un script : l’ouvrir le LANCE sur ce PC.\n\nLe lancer quand même ?`;
}

/**
 * v0.45.0: the « Mark of the Web » text (a :Zone.Identifier stream, INI) →
 * its zone and addresses; null when it holds none of them.
 */
export function parseZoneIdentifier(text: string): FileProvenance | null {
  const value = (key: string) => {
    const m = new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`, 'im').exec(text);
    return m?.[1] ? m[1] : null;
  };
  const zoneText = value('ZoneId');
  const zone = zoneText !== null && /^\d+$/.test(zoneText) ? Number(zoneText) : null;
  const hostUrl = value('HostUrl');
  const referrerUrl = value('ReferrerUrl');
  if (zone === null && !hostUrl && !referrerUrl) return null;
  return { zone, hostUrl, referrerUrl };
}

/** v0.52.2: options of `ctx.files.allowMediaRoot` (ADR 0071). */
export interface MediaRootOptions {
  /** May this file be served now? Called on every request, before the file is opened. */
  check?: (file: string) => boolean | Promise<boolean>;
}

export interface ModuleFiles {
  /** Private data folder: <userData>/modules/<id>/ (created when the module loads). */
  readonly dataDir: string;
  /** Path inside dataDir; throws if it escapes the folder. */
  dataPath(...segments: string[]): string;
  /** Output folder for user-facing files: <output root>/<id>/ (created on demand). */
  outputDir(): string;
  /** Path inside outputDir() (for a generated file); throws if it escapes the folder. */
  outputPath(...segments: string[]): string;
  /**
   * Opens a file or folder with the OS (Explorer, default app). v0.45.0: a
   * file that RUNS something (an executable, a script, a shortcut: see
   * isRunnable) is refused unless `runnable: true` says the user confirmed,
   * in a question that named it.
   */
  open(path: string, options?: { runnable?: boolean }): Promise<void>;
  /** Shows a file selected in the OS file explorer. */
  reveal(path: string): void;
  /**
   * URL usable in <img>, <audio>, <video> (which cannot send the API token):
   * signed for this session, only for files under the hub's data folders, the
   * output folder or module assets. Supports seeking (HTTP Range).
   */
  mediaUrl(path: string): string;
  /**
   * Same, but null when there is no file, it no longer exists, or it was moved
   * outside the allowed folders (for DTOs: a missing file shows « Fichier introuvable »).
   */
  mediaUrlIfExists(path: string | null | undefined): string | null;
  /**
   * Export asked by the user: shows the « Enregistrer sous » dialog (the OS
   * asks before replacing an existing file), then writes `data` there.
   * Returns the path, or null when the user cancelled. Not a generated file:
   * nothing is registered in ctx.outputs. Outside the desktop app: null.
   */
  saveAs(options: {
    title: string;
    /** File name proposed (in the output root by default). */
    defaultName: string;
    filters?: { name: string; extensions: string[] }[];
    data: string | Uint8Array;
  }): Promise<string | null>;
  /**
   * Sends a file of the module's data folder (dataDir) to the Recycle Bin,
   * after a deletion the user asked for (e.g. a recipe image replaced or
   * removed). v0.49.0: also a file or folder of libraryDir (the user's files
   * the module keeps). Refuses any other path and these folders themselves;
   * a missing file is no error. v0.52.0: also exactly one of legacyFolders()
   * (sent whole to the Recycle Bin, after the user confirmed).
   */
  trash(path: string): Promise<void>;
  /**
   * v0.52.0 (PC, ADR 0069): the folders a RETIRED module left to this one (its
   * successor): renamed « <id>-ancien-<date> » by the core, never deleted;
   * those that still exist. The module shows them; only the user sends one to
   * the Recycle Bin (trash). Empty for any other module.
   */
  legacyFolders(): string[];
  /**
   * v0.52.0 (PC): a folder Windows knows for the user — `documents`,
   * `desktop`, `downloads` — where Windows says it is (redirected to OneDrive
   * included); outside the desktop app, under the user's home folder. Null
   * when Windows gives none.
   */
  knownFolder(name: 'documents' | 'desktop' | 'downloads'): string | null;
  /**
   * The whole content of a file: one of the module's data, or one the user
   * picked (a path from the file dialog). Throws when it cannot be read.
   */
  readFile(path: string): Uint8Array;
  /** Size of a file in bytes, or null when there is none (or it cannot be read). */
  fileSize(path: string): number | null;
  /**
   * Writes a file of the module's data folder (dataDir) or of its output
   * folder (outputDir(), a generated file to register in ctx.outputs), its
   * folder created first. Refuses any other path.
   */
  writeFile(path: string, data: Uint8Array | string): void;
  /**
   * Deletes for good a file of dataDir the module has just written (to undo a
   * save that failed). A deletion the user asked for goes through trash().
   */
  removeFile(path: string): void;
  /**
   * v0.45.0 (PC): the folder of the USER's files the module keeps for them
   * (not generated files, not its internal data): <userData>/<id>/, beside
   * the modules' data — the whole of ToolBox in one folder, never removed by
   * the uninstaller. Created on first use; served by mediaUrl. The module
   * keeps its files readable without ToolBox (clear names and folders).
   */
  readonly libraryDir: string;
  /** Path inside libraryDir; throws if it escapes the folder. */
  libraryPath(...segments: string[]): string;
  /**
   * v0.45.0 (PC): where a file was downloaded from, as Windows marked it
   * (« Mark of the Web », its :Zone.Identifier stream): read on the file
   * itself (an original the user dropped). Null when there is no mark.
   */
  provenance(path: string): FileProvenance | null;
  /**
   * v0.46.0 (PC, absent on the phone): lets mediaUrl serve the files of a
   * folder OUTSIDE ToolBox's own folders — an external disk the user chose
   * (an external disk). Returns the function that withdraws it. The module
   * registers only a folder the user chose, and withdraws it when the folder
   * goes away (disk unplugged).
   *
   * v0.52.2 (ADR 0071): `check`, when given, is called on EVERY request of a
   * signed URL under this folder (a video's partial « Range » requests
   * included), before anything is opened: false → refused (409), the file is
   * not served. For a file whose readability may change after its URL was
   * signed (a OneDrive file that became « en ligne uniquement »).
   */
  allowMediaRoot?(dir: string, options?: MediaRootOptions): () => void;
  /**
   * v0.53.0 (PC, ADR 0073): sends to the OS Recycle Bin a file or folder
   * strictly UNDER a folder this module registered with allowMediaRoot (a
   * folder the user chose), after a click of the user. Never one of these
   * folders themselves, never anything elsewhere. Refused (throws, nothing
   * done) when the host has no real Recycle Bin: NEVER a permanent deletion.
   * Also throws when the Recycle Bin refuses the item (too big, a disk without
   * one, a file in use): the item stays where it is.
   */
  trashUnderMediaRoot?(path: string): Promise<void>;
  /** Read-only files shipped with the module: modules/<id>/assets/ (fonts, images…). */
  readonly assetsDir: string;
  /** Path inside assetsDir; throws if it escapes the folder. */
  assetPath(...segments: string[]): string;
}

/** A generated file, as registered in ctx.outputs. */
export interface OutputRecord {
  id: number;
  moduleId: string;
  /** The module's own identifier of the element, e.g. "video:12". */
  ref: string;
  /** Group the element belongs to (e.g. "pack:3"): deleting the group deletes all of it. */
  parent: string | null;
  /** What the file is about, shared across modules (e.g. "music-library:track:7"). */
  subject: string | null;
  /** Short French label shown in lists ("Vidéo YouTube", "Reel 2"…). */
  label: string;
  kind: string | null;
  path: string;
  fileName: string;
  createdAt: string;
  /** Checked on disk at every read: false when the file was moved or deleted outside the app. */
  exists: boolean;
  /** Signed media URL when the file exists. */
  url: string | null;
}

export interface OutputFilter {
  ids?: number[];
  refs?: string[];
  ref?: string;
  parent?: string;
  /** Only the records whose file is missing. */
  missing?: boolean;
}

/**
 * Called after records of this module were removed — by the module itself,
 * the « Fichiers générés » page or the cleaning of missing files. The module
 * deletes or resets its own rows for these refs ("deleted": files sent to the
 * Recycle Bin; "forgotten": files left as they are, only removed from the lists).
 */
export type OutputRemovedHandler = (
  records: OutputRecord[],
  reason: 'deleted' | 'forgotten',
) => void;

/**
 * Called when the user attaches records of this module to another project
 * (« Sans projet » > Rattacher), with the new `subject`. The core record is
 * already updated; the module moves its OWN row (track_id…), then re-registers
 * the file if `parent` depends on it. Runs inside the same transaction:
 * synchronous only; throw (e.g. HttpError 409) to refuse, nothing changes.
 */
export type OutputReattachHandler = (records: OutputRecord[], subject: string) => void;

export interface ModuleOutputs {
  /** Records (or updates, same path) a generated file. Call it after every render. */
  register(output: {
    path: string;
    ref: string;
    label: string;
    kind?: string;
    parent?: string;
    /**
     * Project the element belongs to — mandatory (docs/MODULES.md §5.13). Music:
     * `music-library:track:<id>`, the track it was made from.
     */
    subject: string;
    /** Default: now. */
    createdAt?: string;
  }): OutputRecord;
  /** Records of this module, newest first, with `exists` checked on disk. */
  list(filter?: OutputFilter): OutputRecord[];
  /** Sends the files to the Recycle Bin and forgets the records. Returns the count. */
  delete(filter: OutputFilter): Promise<number>;
  /** Forgets the records, leaving the files alone (« Retirer de la liste »). */
  forget(filter: OutputFilter): number;
  /** Declares how the module cleans its own data when records are removed. */
  onRemoved(handler: OutputRemovedHandler): void;
  /** Records of every module about a subject (e.g. all files made from a track). */
  bySubject(subject: string): OutputRecord[];
  /** Deletes the files of every module about a subject; each owner cleans its data. */
  deleteBySubject(subject: string): Promise<number>;
  /**
   * Records of every module without a project: no subject, or one for which
   * `isKnown` returns false (e.g. a deleted track). For the « Sans projet » list.
   */
  orphans(isKnown: (subject: string) => boolean): OutputRecord[];
  /**
   * Attaches records of any module to a project chosen by the user (kept from
   * then on). Each owner module follows through its onReattach handler, in one
   * transaction; refused when an owner declares none (absent or too old).
   */
  attach(ids: number[], subject: string): number;
  /** Declares how the module moves its own rows when records change project. */
  onReattach(handler: OutputReattachHandler): void;
}

/** Executables embedded in the app, usable by any module (child_process.execFile/spawn). */
export interface ModuleBinaries {
  /** FFmpeg (6.1 on Windows): stay compatible with it. */
  readonly ffmpeg: string;
  readonly ffprobe: string;
}

export interface ModuleSettings {
  /** Current value, or the declared default. Secrets are returned decrypted. */
  get<T extends SettingValue = SettingValue>(key: string): T | null;
  set(key: string, value: SettingValue): void;
  /** Called after a setting of this module changes. Returns an unsubscribe function. */
  onChange(handler: (key: string) => void): () => void;
}

/**
 * What a route handler reads of its request: the `:params` of the path, the
 * query string and the JSON body. On the PC it is Fastify's request (which
 * has more, never needed by a module); `raw` serves `openEventStream`.
 */
export interface RouteRequest {
  params: unknown;
  query: unknown;
  body: unknown;
  raw: { on(event: 'close', listener: () => void): unknown };
}

/** The reply of a route: only `openEventStream` uses it (a handler returns its answer). */
export interface RouteReply {
  hijack(): void;
  raw: {
    writeHead(status: number, headers: Record<string, string>): unknown;
    write(chunk: string): unknown;
    end(): unknown;
  };
}

export type RouteHandler = (request: RouteRequest, reply: RouteReply) => unknown;

export interface RouteOptions {
  /** GET routes read with EventSource: accept a single-use ?ticket= (see ARCHITECTURE.md). */
  streamTicket?: boolean;
  /** Maximum request body in bytes (default 1 MB). */
  bodyLimit?: number;
}

/** Routes are mounted under /api/modules/<id>/. Paths start with "/". */
export interface ModuleRoutes {
  get(path: string, handler: RouteHandler, options?: RouteOptions): void;
  post(path: string, handler: RouteHandler, options?: RouteOptions): void;
  put(path: string, handler: RouteHandler, options?: RouteOptions): void;
  patch(path: string, handler: RouteHandler, options?: RouteOptions): void;
  delete(path: string, handler: RouteHandler, options?: RouteOptions): void;
}

/** Thrown from a route handler to answer with a clean HTTP error (French message). */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/**
 * « Je ne trouve pas le morceau « obsidienne ». » with the closest names: the
 * assistant then offers « Tu voulais dire « Obsidian » ? » and, on « oui »,
 * runs the same action with that value (same rights and confirmations).
 */
export class NotFoundError extends HttpError {
  constructor(
    /** The parameter of the action that matched nothing (« track »). */
    readonly param: string,
    /** What it is, with its article: « le morceau », « la tâche », « l’outil ». */
    readonly what: string,
    readonly value: string,
    /** Closest existing names, best first. */
    readonly suggestions: string[] = [],
  ) {
    super(404, `Je ne trouve pas ${what} « ${value} ».`);
  }
}

/** The `:id` of a route (a positive integer); answers 400 otherwise. */
export function idParam(params: unknown): number {
  const id = Number((params as { id?: string }).id);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Identifiant invalide');
  return id;
}

/** The `:id` of a route when it is a UUID (« Prêt pour la synchro » modules). */
export function uuidParam(params: unknown): string {
  const id = String((params as { id?: string }).id ?? '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    throw new HttpError(400, 'Identifiant invalide');
  return id.toLowerCase();
}

/** Node's Buffer, when the code runs in Node or Electron (never imported: not on the phone). */
interface NodeBufferClass {
  from(
    data: ArrayBufferLike,
    offset: number,
    length: number,
  ): { toString(encoding: 'base64'): string };
  from(data: string, encoding: 'base64'): Uint8Array;
}
const nodeBuffer = () => (globalThis as { Buffer?: NodeBufferClass }).Buffer;

/** Base64 of bytes (Node's Buffer when there is one: same text; else btoa). */
export function bytesToBase64(data: Uint8Array): string {
  const B = nodeBuffer();
  if (B) return B.from(data.buffer, data.byteOffset, data.byteLength).toString('base64');
  let binary = '';
  for (let i = 0; i < data.length; i += 0x8000)
    binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Bytes of a base64 text (Node's Buffer when there is one; else atob, spaces ignored). */
export function base64ToBytes(text: string): Uint8Array {
  const B = nodeBuffer();
  if (B) return B.from(text, 'base64');
  const binary = atob(text.replace(/\s+/g, ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** The JSON body of a request, or {} when there is none (fields still to be checked). */
export function requestBody(request: { body?: unknown }): Record<string, unknown> {
  return (request.body ?? {}) as Record<string, unknown>;
}

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';

export interface JobInfo {
  id: string;
  moduleId: string;
  type: string;
  title: string;
  status: JobStatus;
  /** 0..1, or null when unknown. */
  progress: number | null;
  message: string | null;
  error: string | null;
  result: unknown;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** v0.49.0: what the job reports beyond a fraction (counts, current item, errors), or null. */
  details: JobDetails | null;
}

/**
 * v0.49.0 (MODULES.md §5.6 bis): the detail of a background task — « 1 234 /
 * 5 000 fichiers », what it works on now, the time left, every item that
 * failed with its reason (« Réessayer ceux-là »).
 */
export interface JobDetails {
  done: number | null;
  total: number | null;
  /** The unit, plural (« fichiers »). */
  unit: string | null;
  /** What is being worked on now (a file name), or null. */
  current: string | null;
  /** Seconds left, estimated by the hub from the progress so far, or null. */
  etaSeconds: number | null;
  /** The items that failed and why (the first 500). */
  errors: { item: string; reason: string }[];
  /** Every item that failed (more than kept above, possibly). */
  errorCount: number;
  /** « Réessayer ceux-là » is possible (the job type declares retry). */
  retryable: boolean;
  /** Re-queued at a start after ToolBox closed while it ran (resumable job). */
  resumed: boolean;
}

export interface JobRunContext<TInput> {
  readonly id: string;
  readonly input: TInput;
  /** Aborted when the user cancels the job or the hub shuts down. */
  readonly signal: AbortSignal;
  /** Reports progress (0..1) and an optional French status message. */
  progress(fraction: number | null, message?: string): void;
  /**
   * v0.49.0: reports « done / total unit » and the item being worked on; the
   * fraction and the time left follow. `total` null: unknown yet.
   */
  step(
    done: number,
    total: number | null,
    options?: { unit?: string; current?: string | null },
  ): void;
  /** v0.49.0: one item failed (it stays where it was): listed in the report, never silent. */
  problem(item: string, reason: string): void;
  /**
   * v0.49.0: what a resumable job saved last (checkpoint), given back when it
   * is resumed after a restart; null the first time.
   */
  readonly state: unknown;
  /** v0.49.0: saves where the job is (resumable jobs): kept across a restart. */
  checkpoint(state: unknown): void;
  readonly logger: ModuleLogger;
}

export interface JobDefinitionOptions {
  /** How many jobs of this type may run at the same time (default 1). */
  concurrency?: number;
  /**
   * v0.49.0: queued again at the next start when ToolBox closed while it ran
   * (its last checkpoint in `state`). Otherwise it is « interrompue » with
   * what it had done.
   */
  resumable?: boolean;
  /**
   * v0.49.0: « Réessayer ceux-là » — the input of a new job for the items
   * that failed (null: nothing to retry).
   */
  retry?: (input: unknown, errors: { item: string; reason: string }[], result: unknown) => unknown;
}

export interface ModuleJobs {
  /** Declares a job type (during register). */
  define<TInput, TResult>(
    type: string,
    handler: (job: JobRunContext<TInput>) => Promise<TResult>,
    options?: JobDefinitionOptions,
  ): void;
  /** Queues a job of a type defined by THIS module. */
  enqueue<TInput>(type: string, input: TInput, options: { title: string }): JobInfo;
  get(id: string): JobInfo | null;
  /** Jobs of this module, most recent first. */
  list(): JobInfo[];
  cancel(id: string): boolean;
}

export type ScheduleSpec =
  /** Every day at a local time "HH:MM". */
  | { daily: string }
  /** Every N minutes. */
  | { everyMinutes: number };

export interface ScheduledTaskContext {
  readonly signal: AbortSignal;
  /** When the task last succeeded (null on first run). */
  readonly lastSuccessAt: Date | null;
  readonly logger: ModuleLogger;
}

export interface ModuleScheduler {
  /**
   * Declares a periodic task (during register). Missed runs (app closed at the
   * scheduled time) are caught up once at startup. A failed run is retried after 15 minutes.
   */
  schedule(
    name: string,
    spec: ScheduleSpec,
    handler: (task: ScheduledTaskContext) => Promise<void>,
  ): void;
}

export interface ModuleEvents {
  /** Emits "<module id>:<name>". A module can only emit in its own namespace. */
  emit(name: string, payload?: unknown): void;
  /** Listens to a fully-qualified event, e.g. "music-library:track.created". */
  on(event: string, handler: (payload: unknown) => void | Promise<void>): () => void;
}

/** One dated item, as the general calendar shows it (« Prêt pour le calendrier », §5.17). */
export interface CalendarEvent {
  /** Stable id inside the module (a UUID for « Prêt pour la synchro » modules). */
  id: string;
  title: string;
  /** Local date-time « YYYY-MM-DDTHH:mm » (or a date « YYYY-MM-DD » for an all-day item). */
  start: string;
  /** Minutes (0 for a moment). May run past midnight (a night, a camp from Friday 18:00). */
  durationMin: number;
  /** Set by the hub: the module the event comes from. */
  moduleId?: string;
  /** UI route that opens the item (« /m/sport?week=2026-10-26 »). */
  open: string;
  /** Free details for the calendar (« fait », « 2 portions »…). */
  status?: string;
  /**
   * v0.34.0, optional: a readable category (« Sport », « Repas », « Cours »…).
   * Without it, the source's `category`, else the module's name.
   */
  category?: string;
  /**
   * v0.34.0, optional: for an all-day item (`start` is a date), its LAST day
   * « YYYY-MM-DD » (inclusive) when it spans several days (a camp, exams).
   */
  endDate?: string;
  /**
   * v0.35.0, optional: this event is one of the source's items to fit in
   * (`CalendarItem.id`), now placed at a time (a planned task). A reader
   * that shows the items (the Agenda) shows these events and leaves out
   * the source's other ones (the due dates of the same items).
   */
  itemId?: string;
}

/**
 * v0.34.0: something to fit in somewhere, with no time of its own (a task of
 * the To-do): the Agenda shows them in « À caser », never in the grid.
 */
export interface CalendarItem {
  id: string;
  title: string;
  /** « YYYY-MM-DD », or null when it has no due date. */
  due: string | null;
  /** Estimated minutes, or null when not given. */
  estimateMin: number | null;
  open: string;
  category?: string;
  status?: string;
}

export interface CalendarSource {
  /** Events between two local dates (inclusive, « YYYY-MM-DD »). Read only. */
  events(from: string, to: string): CalendarEvent[] | Promise<CalendarEvent[]>;
  /** v0.34.0, optional: the readable category of its events (« Sport », « Repas »…). */
  category?: string;
  /**
   * v0.34.0, optional: the items to fit in (no time of their own): those due
   * on or before `to` (late ones included) and those without a due date.
   * Read only.
   */
  unscheduled?(from: string, to: string): CalendarItem[] | Promise<CalendarItem[]>;
}

/** v0.34.0: what `ctx.calendar.query` gives (every source; module and category set). */
export interface CalendarView {
  events: (CalendarEvent & { moduleId: string; category: string })[];
  items: (CalendarItem & { moduleId: string; category: string })[];
  /**
   * The modules whose source gives items to fit in (the To-do): their
   * events (the same tasks, on their due day) need not be shown twice.
   */
  itemSources: string[];
}

export interface ModuleCalendar {
  /** Registers the module's source (one per module; replaces the previous one). */
  provide(source: CalendarSource): void;
  /**
   * v0.34.0: reads every source for a period (the Agenda): events and items to
   * fit in, each with its module and its category. Read only.
   */
  query(from: string, to: string): Promise<CalendarView>;
}

/** v0.47.0: the marks around a found word in `SearchResult.snippet` (U+0001 … U+0002). */
export const SEARCH_MARK_OPEN = '\u0001';
export const SEARCH_MARK_CLOSE = '\u0002';

/** v0.47.0: one result of the hub's search (Ctrl+K anywhere, MODULES.md §5.18). */
export interface SearchResult {
  /** Stable id inside the module. */
  id: string;
  title: string;
  /** An extract, the found words between SEARCH_MARK_OPEN and SEARCH_MARK_CLOSE. */
  snippet?: string;
  /** A short line under the title (« Cours › Thermo · page 3 »). */
  hint?: string;
  /** An icon of the SDK (« file », « folder »…); the module's own by default. */
  icon?: string;
  /** UI route that opens the result (« /m/fichiers/voir/<id>?page=3&q=mot »). */
  open: string;
}

export interface SearchProvider {
  /** The group's title (the module's name by default). */
  label?: string;
  /**
   * The results for a query (at most `limit`), most relevant first. Read
   * only: never changes anything; fast (it runs while Thomas types).
   */
  search(query: string, limit: number): SearchResult[] | Promise<SearchResult[]>;
  /** Optional: the module's own page with every result (« Tous les résultats »). */
  more?(query: string): string;
}

export interface ModuleSearch {
  /** Registers the module's provider (one per module; replaces the previous one). */
  provide(provider: SearchProvider): void;
}

export interface ModuleServices {
  /** Registers a service declared in manifest.provides.services. */
  provide<T extends object>(name: string, implementation: T): void;
  /** Returns a service declared in manifest.dependsOn.services. */
  get<T extends object>(name: string): T;
  /**
   * Returns a service declared in manifest.dependsOn.optionalServices, or
   * undefined when no loaded module provides it (the module must work without).
   */
  optional<T extends object>(name: string): T | undefined;
}

/** State of a connected account (OAuth), as seen by modules and the Settings page. */
export interface AccountStatus {
  /** Provider id, e.g. "google". */
  provider: string;
  label: string;
  /** True when the OAuth client (ID, secret) is entered in Réglages > Comptes connectés. */
  configured: boolean;
  connected: boolean;
  /** The authorization expired or was revoked: connect again. */
  needsReconnect: boolean;
  /** Scopes granted by the user. */
  scopes: string[];
  connectedAt: string | null;
  error: string | null;
  /** A consent page is open in the browser, waiting for the user. */
  connecting: boolean;
}

export type AccountErrorCode =
  | 'not-configured'
  | 'not-connected'
  | 'reauth-required'
  | 'denied'
  | 'cancelled'
  | 'network'
  | 'encryption';

/** Error of ctx.accounts, with a French message ready to show. */
export class AccountError extends Error {
  constructor(
    readonly code: AccountErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AccountError';
  }
}

export interface ModuleAccounts {
  readonly available: boolean;
  status(provider: string): AccountStatus;
  /**
   * Opens the provider's consent page in the browser and resolves once the user
   * answered (5 min max). Scopes already granted are kept (incremental).
   */
  connect(provider: string, scopes: string[]): Promise<AccountStatus>;
  /** Revokes the authorization at the provider and forgets the tokens. */
  disconnect(provider: string): Promise<void>;
  /** A valid access token (refreshed when needed). Throws AccountError. */
  accessToken(provider: string): Promise<string>;
  /**
   * fetch() with the bearer token; "/path" is resolved against the provider's
   * API base (Google: https://www.googleapis.com). A 401 refreshes the token and
   * sends the request once more, so the body must be a string or a Buffer.
   */
  fetch(provider: string, url: string, init?: RequestInit): Promise<Response>;
}

export interface ModuleNotifications {
  /**
   * Shows a Windows notification (when the app runs). `path` is a page of the
   * module ("" = its main page, "items/3"…) opened when the notification is clicked.
   */
  notify(notification: { title: string; body: string; path?: string }): void;
}

// ---------------------------------------------------------------------------
// Assistant actions (docs/MODULES.md §5.15, ADR 0028)
// ---------------------------------------------------------------------------

/**
 * Risk level of an action, enforced by the hub:
 * - `read`: reads only, run directly;
 * - `change`: harmless change (add, tick), run directly, undoable;
 * - `destructive`: change that loses something (delete), run only after the
 *   user confirmed (`confirmation()` gives the question);
 * - `sensitive`: publishes, uploads, deletes files, moves a scheduled date…
 *   never run by the assistant: it says so and offers to open `page`.
 */
export type AssistantRisk = 'read' | 'change' | 'destructive' | 'sensitive';

/** One parameter of an action (a small JSON Schema subset, sent to the model). */
export interface AssistantParameter {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'string[]';
  /** French: what to put there, with an example. */
  description: string;
  enum?: string[];
}

export type AssistantParams = Record<string, string | number | boolean | string[] | undefined>;

export interface AssistantActionResult {
  /** French sentence stating what was done or found (« J'ai ajouté … »): never more than what happened. */
  message: string;
  /** Facts for the model to answer from (small, JSON-serializable). */
  data?: unknown;
  /** Undoes a `change` / `destructive` action (« Annuler »). */
  undo?: () => void | Promise<void>;
  /** A UI route to open (« ouvre le Planning »): "/m/<module id>/…". */
  open?: string;
}

export interface AssistantActionDefinition {
  /** kebab-case, unique in the module; the full id is "<module id>.<name>". */
  name: string;
  /** French, for the model: what it does and when to use it. */
  description: string;
  parameters?: Record<string, AssistantParameter>;
  required?: string[];
  risk: AssistantRisk;
  /** `destructive` only (required): the question asked before running (« Supprimer la tâche « … » ? »). */
  confirmation?: (params: AssistantParams) => string | Promise<string>;
  /** `sensitive` only: the page where the user does it himself (relative to the module: "" or "items/3"). */
  page?: string;
  /** Not called for `sensitive` actions. Throw an HttpError with a French message on bad input. */
  run?: (params: AssistantParams) => AssistantActionResult | Promise<AssistantActionResult>;
  /**
   * Standardised command (no generative AI): French example phrases, several
   * natural wordings (« ajoute une tâche finir le mix pour vendredi »). The
   * assistant recognises a request by its meaning against these phrases.
   */
  /** Short French label shown and said (« Tu voulais dire : … ? », page Commandes). */
  label?: string;
  examples?: string[];
  /**
   * Parameters taken from the request by code (title, tag, track, date,
   * numbers). Return what was found; missing optional parameters stay absent
   * (never asked). Return null when the phrase cannot be this command.
   */
  extract?: (utterance: string) => AssistantParams | null | Promise<AssistantParams | null>;
  /**
   * `change` and `destructive` (required): the switch that allows the assistant
   * to do it, OFF by default (« L'assistant peut ajouter et cocher des tâches »).
   * Several actions may share a switch (same id).
   */
  right?: { id: string; label: string };
}

/** An action as listed in the catalog. */
export interface AssistantActionInfo {
  /** "<module id>.<name>" */
  id: string;
  moduleId: string;
  moduleName: string;
  name: string;
  description: string;
  parameters: Record<string, AssistantParameter>;
  required: string[];
  risk: AssistantRisk;
  /** Full UI route of a sensitive action's page. */
  page: string | null;
  /** Example phrases of the module (standardised command). */
  /** Short label (the description when none was given). */
  label: string;
  examples: string[];
  /** True when the module extracts the parameters itself (extract()). */
  extracts: boolean;
  /** The switch needed (`change`, `destructive`), and whether it is on. */
  right: { id: string; label: string; granted: boolean } | null;
}

export type AssistantOutcome =
  | {
      status: 'done';
      id: string;
      message: string;
      data: unknown;
      /** Pass to undo(); null when the action cannot be undone. */
      undoId: string | null;
      open: string | null;
    }
  /** Destructive action not confirmed yet: ask `question`, then run again with confirmed. */
  | { status: 'confirm'; id: string; question: string }
  /** Sensitive action: never run; `open` is the page where the user does it. */
  | { status: 'refused'; id: string; message: string; open: string | null }
  /** A change the assistant has no right to make (its switch is off). */
  | { status: 'forbidden'; id: string; message: string; right: { id: string; label: string } }
  /** Unknown action or bad parameters (French message, for the model to fix or ask). */
  | { status: 'invalid'; id: string; message: string }
  | {
      status: 'error';
      id: string;
      message: string;
      /** A parameter matched nothing (NotFoundError): its value and the closest names. */
      notFound?: { param: string; what: string; value: string; suggestions: string[] };
    };

export interface ModuleAssistant {
  /** Declares an action of this module. */
  define(action: AssistantActionDefinition): void;
  /** Every action of the loaded modules (requires permissions.assistant). */
  actions(): AssistantActionInfo[];
  /** Validates the parameters, applies the risk rules and runs (requires permissions.assistant). */
  run(id: string, params: unknown, options?: { confirmed?: boolean }): Promise<AssistantOutcome>;
  /** Undoes a done action (requires permissions.assistant). */
  undo(undoId: string): Promise<{ ok: boolean; message: string }>;
  /** Parameters of a standardised command, taken from a phrase by the module's code (permissions.assistant). */
  extract(id: string, utterance: string): Promise<AssistantParams | null>;
  /** The rights (switches) of every module, with their state (permissions.assistant). */
  rights(): {
    id: string;
    label: string;
    moduleName: string;
    granted: boolean;
    actions: string[];
  }[];
  /** Turns a right on or off: only from a click of the user (permissions.assistant). */
  setRight(id: string, granted: boolean): void;
  /**
   * Other names of the tools and pages for « ouvre … » (key: module id or page
   * route, e.g. { todo: ['mes tâches'] }), kept by the voice assistant.
   */
  setToolNicknames(nicknames: Record<string, string[]>): void;
}

// ---------------------------------------------------------------------------
// Global keys, window (desktop only)
// ---------------------------------------------------------------------------

/** A key of the keyboard, as seen by the system-wide hook (libuiohook key code). */
export type HotkeyModifier = 'ctrl' | 'alt' | 'shift' | 'meta';

export interface HotkeySpec {
  code: number;
  /** French, for the UI (« Touche Copilot », « Ctrl droit », « Ctrl + Espace »). */
  label: string;
  /** A combination: these modifiers held (either side) when `code` goes down. */
  modifiers?: HotkeyModifier[];
}

export interface ModuleHotkeys {
  /** False outside the desktop app or when the system hook could not start (`reason` says why). */
  status(): { available: boolean; reason: string | null };
  /**
   * Calls onPress when `key` goes down and onRelease when it comes back up,
   * even when ToolBox has no focus (auto-repeat is filtered). A combination
   * (`modifiers`) fires only with exactly those modifiers held. Replaces the
   * previous binding of this module with the same `name` (a module may have
   * several: « mic », « bar »); `null` stops it.
   */
  hold(
    key: HotkeySpec | null,
    handlers: { onPress: () => void; onRelease: () => void },
    name?: string,
  ): void;
  /**
   * Resolves with the next key or combination pressed anywhere (« appuie sur
   * la touche voulue »): a key with the modifiers held at that moment, or a
   * modifier alone pressed and released; null after timeoutMs.
   */
  capture(timeoutMs?: number): Promise<HotkeySpec | null>;
}

export interface ModuleUi {
  /** Shows the main window (restored, focused) on a UI route ("/m/todo", "/jobs"…). */
  open(route: string): void;
  /**
   * Asks for (or releases) the floating window of the hub, which shows the
   * module's `Overlay` component (always on top, shared by all modules: MODULES.md §5.16).
   */
  setOverlay(visible: boolean): void;
  /**
   * v0.47.0: opens one of the module's routes (« /m/fichiers/lire/<id> ») in a
   * window of its own, without the ToolBox interface (Alt+Tab, several at
   * once, F11; ADR 0058). Returns false where there is no such window (the
   * phone, the tests without a desktop host).
   */
  openWindow(route: string, options: { title: string }): boolean;
  /**
   * v0.47.0: the module receives the files Windows sends to ToolBox (the
   * Explorer's « Ranger dans ToolBox », « Envoyer vers », ADR 0059): one batch
   * (several files sent together) at a time; the handler answers with the
   * route that shows them (the window comes to the front there), or null.
   * One module only (the first to ask); read only until Thomas acts.
   */
  receiveFiles(handler: (paths: string[]) => string | null | Promise<string | null>): void;
}

export interface ModuleLogger {
  debug(message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

// ---------------------------------------------------------------------------
// Server-Sent Events helper
// ---------------------------------------------------------------------------

export interface EventStream {
  /** Sends one SSE message; `data` is JSON-encoded. */
  send(event: string, data: unknown): void;
  /** Called once when the client disconnects. */
  onClose(handler: () => void): void;
  close(): void;
}

/**
 * Turns a GET route into an SSE stream. Declare the route with
 * `{ streamTicket: true }` so EventSource can authenticate with ?ticket=.
 */
export function openEventStream(request: RouteRequest, reply: RouteReply): EventStream {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
  });
  res.write(': connected\n\n');

  const closeHandlers: (() => void)[] = [];
  let closed = false;
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    for (const handler of closeHandlers) handler();
  };
  request.raw.on('close', cleanup);

  return {
    send: (event, data) => {
      if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    onClose: (handler) => closeHandlers.push(handler),
    close: () => {
      cleanup();
      res.end();
    },
  };
}

/**
 * The quick check of a track's master before a generation (generators): asks
 * the optional masterAnalysis service, and answers « nothing to say » when it
 * is absent, disabled or fails — a generation is never blocked by it.
 */
export async function precheckTrack(
  ctx: ModuleContext,
  track: { id: number; audioPath: string } | null,
): Promise<{ ok: boolean; issues: { kind: string; text: string }[]; path: string | null }> {
  const service = ctx.services.optional<{
    quickCheck(
      path: string,
      trackId?: number | null,
    ): Promise<{ ok: boolean; issues: { kind: string; text: string }[] }>;
    pagePath(trackId: number | null): string;
  }>('masterAnalysis');
  if (!service || !track) return { ok: true, issues: [], path: null };
  try {
    const result = await service.quickCheck(track.audioPath, track.id);
    return { ok: result.ok, issues: result.issues, path: service.pagePath(track.id) };
  } catch (error) {
    ctx.logger.warn('Vérification rapide du master impossible', error);
    return { ok: true, issues: [], path: null };
  }
}
