import { CalendarRegistry } from './calendar';
import { SearchRegistry } from './search';
import {
  applyPendingRestore,
  finishRestore,
  raiseJournalFloors,
  resetSyncAfterRestore,
  rollbackRestore,
  type PendingRestore,
} from './restore';
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type {
  BackendModule,
  Migration,
  ModuleContext,
  ModuleDatabase,
  ModuleLogger,
} from '../../packages/sdk/backend';
import type { ModuleInfo, ModuleManifest, SettingField } from '../../packages/sdk/manifest';
import {
  AccountManager,
  accountSettingsFields,
  ACCOUNTS_SCOPE,
  type OAuthProvider,
} from './accounts';
import { AssistantRegistry, rightKey } from './assistant';
import { registerCoreActions } from './assistant-core';
import { createAutomaticBackup, restoreBackup, snapshotDatabase } from './backups';
import {
  dropModuleData,
  leftoverRows,
  leftoverTables,
  legacyFoldersOf,
  readNote,
  RETIRED_MODULES,
  setAsideFolders,
  writeNote,
  type RetiredModule,
} from './retired-modules';
import { coreMigrations } from './core-migrations';
import { randomUUID } from 'node:crypto';
import { SyncEngine } from './sync/engine';
import { DatabaseHandle } from './database';
import { EventBus } from './events';
import { getFfmpegPath, getFfprobePath } from './ffmpeg-binaries';
import { createModuleFiles } from './files';
import { normaliseImage } from './images';
import type { HostAdapter } from './host';
import { HotkeyManager } from './hotkeys';
import { JobManager } from './jobs';
import { LogStore } from './logger';
import { MediaSigner } from './media';
import { createModuleNotifications } from './notifications';
import { OutputStore } from './outputs';
import {
  applyMigrations,
  assertNotSchemaChange,
  ensureMigrationsTable,
  getAppliedVersion,
  getPendingMigrations,
  MigrationError,
  prefixedTable,
  tablePrefix,
} from './migrations';
import { planModuleLoading } from './modules/dependencies';
import { ManifestError, validateManifest } from './modules/manifest';
import { createRouteCollector, mountModuleRoutes, type RouteDefinition } from './modules/routes';
import { Scheduler } from './scheduler';
import { ServiceRegistry } from './services';
import { SETTINGS_CHANGED_EVENT, SettingsStore } from './settings';

/** A module folder found at build time (see scripts/esbuild-config.mjs). */
export interface DiscoveredModule {
  /** Folder name under modules/. Folders starting with "_" are examples. */
  folder: string;
  /** Parsed module.json (validated by the hub). */
  manifest: unknown;
  /** Default export of backend/index.ts, if the module has a backend. */
  backend?: BackendModule;
}

export interface HubOptions {
  dataDir: string;
  host: HostAdapter;
  appVersion: string;
  modules: DiscoveredModule[];
  /** Also load example modules (folders starting with "_"), e.g. for the smoke test. */
  loadExamples?: boolean;
  /** Echo logs to the console (dev). */
  echoLogs?: boolean;
  /**
   * Folder containing `<module folder>/assets/` for every module: the source
   * `modules/` folder in dev and tests, `build/modules` (unpacked) when packaged.
   */
  assetsRoot: string;
  /** Endpoint overrides of the OAuth providers (tests: mock servers). */
  accountProviders?: Record<string, Partial<OAuthProvider>>;
  /** v0.52.0: the retired modules (tests); default RETIRED_MODULES. */
  retiredModules?: readonly RetiredModule[];
  /** v0.52.0 (tests): called after each part of a retirement; throwing simulates a failure. */
  retireStep?: (moduleId: string, step: string) => void;
}

interface ModuleRecord {
  id: string;
  folder: string;
  manifest: ModuleManifest | null;
  backend?: BackendModule;
  example: boolean;
  status: ModuleInfo['status'];
  error?: string;
  disabled: boolean;
  routes: RouteDefinition[];
  shutdownHandlers: (() => void | Promise<void>)[];
  /** v0.53.2: run by start(), once the server answers (ctx.onStarted). */
  startHandlers: (() => void | Promise<void>)[];
}

export const CORE_SCOPE = 'core';
/** Settings section of the assistant's rights (one boolean per right). */
export const ASSISTANT_RIGHTS_SCOPE = 'assistant-rights';

/** Interface preferences (theme, sidebar layout): a hidden settings section, see /api/core/ui. */
export const UI_SCOPE = 'ui';
export const UI_SETTINGS: SettingField[] = [
  { key: 'theme', type: 'string', label: 'Thème', default: '' },
  // « Thème du soir » (off by default) and the shortcut to the next theme (none by default).
  { key: 'themeEvening', type: 'boolean', label: 'Thème du soir', default: false },
  { key: 'themeNight', type: 'string', label: 'Thème du soir : thème', default: '' },
  {
    key: 'themeEveningFrom',
    type: 'string',
    label: 'Thème du soir : à partir de',
    default: '20:00',
  },
  { key: 'themeEveningTo', type: 'string', label: 'Thème du soir : jusqu’à', default: '07:00' },
  { key: 'themeShortcut', type: 'string', label: 'Raccourci : thème suivant', default: '' },
  // v0.36.0: the « Ajouter » bar (Ctrl+N by default; empty: no shortcut, the « + » button stays).
  { key: 'quickAddShortcut', type: 'string', label: 'Raccourci : Ajouter', default: 'Ctrl+N' },
  // JSON of the sidebar layout (categories, placement and order of the tools).
  { key: 'navigation', type: 'text', label: 'Barre latérale', default: '' },
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The hub core: owns the database, the shared services and the module
 * lifecycle. It knows nothing about any particular module.
 */
export class Hub {
  readonly dataDir: string;
  readonly backupsDir: string;
  readonly modulesDataDir: string;
  /** v0.45.0: the libraries of the loaded modules (served as media). */
  private readonly libraryDirs: string[];
  /** v0.46.0: folders outside userData a module lets the UI show (ctx.files.allowMediaRoot), by module. */
  private readonly extraMediaRoots = new Map<string, Set<string>>();
  /** v0.52.2 (ADR 0071): the checks made on every request of a media under a root, by root. */
  private readonly mediaChecks = new Map<
    string,
    Set<(file: string) => boolean | Promise<boolean>>
  >();
  readonly handle: DatabaseHandle;
  readonly logs: LogStore;
  readonly logger: ModuleLogger;
  readonly bus = new EventBus();
  readonly services = new ServiceRegistry();
  /** The synchronisation with the phone (ADR 0044), created once the core is migrated. */
  sync!: SyncEngine;
  readonly settings: SettingsStore;
  readonly jobs: JobManager;
  readonly scheduler: Scheduler;
  readonly media: MediaSigner;
  readonly outputs: OutputStore;
  readonly accounts: AccountManager;
  readonly assistant = new AssistantRegistry();
  readonly calendar = new CalendarRegistry((id) => this.records.get(id)?.manifest?.name ?? id);
  /** v0.47.0: the search of every module (Ctrl+K anywhere, §5.18). */
  readonly search = new SearchRegistry((id) => this.records.get(id)?.manifest?.name ?? id);
  readonly hotkeys: HotkeyManager;
  /** Modules currently asking for the floating indicator. */
  private readonly overlayRequests = new Set<string>();
  private readonly records = new Map<string, ModuleRecord>();

  private constructor(readonly options: HubOptions) {
    this.dataDir = options.dataDir;
    this.backupsDir = path.join(options.dataDir, 'backups');
    this.modulesDataDir = path.join(options.dataDir, 'modules');
    this.libraryDirs = [];
    for (const dir of [this.dataDir, this.backupsDir, this.modulesDataDir]) {
      mkdirSync(dir, { recursive: true });
    }
    this.logs = new LogStore(path.join(options.dataDir, 'logs'), options.echoLogs);
    this.logger = this.logs.logger(CORE_SCOPE);
    const opening = Date.now();
    this.handle = new DatabaseHandle(path.join(options.dataDir, 'hub.db'));
    this.openedInMs = Date.now() - opening;
    this.settings = new SettingsStore(this.handle, options.host, this.bus);
    this.jobs = new JobManager(this.handle, this.bus);
    this.scheduler = new Scheduler(this.handle);
    this.media = new MediaSigner(() => [
      this.modulesDataDir,
      // v0.45.0: the user's files kept by modules (<userData>/<id>/, ctx.files.libraryDir).
      ...this.libraryDirs,
      // v0.46.0: an external folder a module was given by the user (e.g. an external disk).
      ...[...this.extraMediaRoots.values()].flatMap((set) => [...set]),
      this.getOutputRoot(),
      options.assetsRoot,
    ]);
    this.outputs = new OutputStore(this.handle, options.host, (file) => this.media.url(file));
    this.accounts = new AccountManager(
      this.handle,
      options.host,
      this.settings,
      this.logs.logger(ACCOUNTS_SCOPE),
      options.accountProviders,
    );
    this.hotkeys = new HotkeyManager(options.host, this.logger);
  }

  static async create(options: HubOptions): Promise<Hub> {
    // v0.47.0 (ADR 0063): a restore confirmed before the restart takes place now,
    // BEFORE the base is opened; any failure brings the base of before back.
    let pending: PendingRestore | null = null;
    try {
      pending = applyPendingRestore(options.dataDir);
    } catch (error) {
      console.error('Restauration de la base : mise en place impossible', error);
    }
    let hub: Hub | null = null;
    try {
      hub = new Hub(options);
      await hub.initialize();
      if (pending && hub.migrationFailures.length)
        throw new Error(hub.migrationFailures.join(' ; '));
    } catch (error) {
      if (hub) await hub.stop().catch(() => hub?.handle.close());
      if (!pending) throw error;
      rollbackRestore(options.dataDir, pending, errorMessage(error));
      const again = await Hub.create(options);
      again.logger.error(
        `Restauration annulée, la base d’avant est revenue : ${errorMessage(error)}`,
      );
      return again;
    }
    if (pending) {
      raiseJournalFloors(hub.handle.db, pending.seqFloors, () => randomUUID());
      resetSyncAfterRestore(hub.handle.db);
      finishRestore(options.dataDir, pending);
      hub.logger.info(`Base restaurée depuis ${pending.source}`);
    }
    return hub;
  }

  /**
   * v0.47.0: the last migration this ToolBox knows for each scope (core and
   * every module it ships, loaded or not): a base with a higher one was written
   * by a newer ToolBox (a restore refuses it).
   */
  knownMigrations(): Map<string, number> {
    const out = new Map<string, number>([
      [CORE_SCOPE, Math.max(0, ...coreMigrations.map((m) => m.version))],
    ]);
    for (const r of this.records.values())
      out.set(r.id, Math.max(0, ...(r.backend?.migrations ?? []).map((m) => m.version)));
    return out;
  }

  /** v0.47.0: a module's name (its manifest), else its id. */
  moduleName(id: string): string {
    return this.records.get(id)?.manifest?.name ?? id;
  }

  /** v0.47.0: the migrations that failed at this start (a restore is then undone). */
  readonly migrationFailures: string[] = [];
  /** v0.50.0: the scopes whose migration refused (MigrationRefusal) at this start. */
  private readonly refusedScopes = new Set<string>();

  get host(): HostAdapter {
    return this.options.host;
  }

  /** Root folder for generated files (core setting "outputRoot"). */
  /** v0.45.0: <userData>/<id>/, the user's files a module keeps (ctx.files.libraryDir), served as media. */
  private libraryDirOf(id: string): string {
    const dir = path.join(this.dataDir, id);
    if (!this.libraryDirs.includes(dir)) this.libraryDirs.push(dir);
    return dir;
  }

  /**
   * v0.52.2 (ADR 0071): may this signed media file be served now? Every check
   * a module gave for a root holding it (ctx.files.allowMediaRoot) must say
   * yes; a check that throws says no. Called on every request (Range included).
   */
  async mediaAllowed(file: string): Promise<boolean> {
    const absolute = path.resolve(file);
    for (const [root, checks] of this.mediaChecks) {
      if (absolute !== root && !absolute.startsWith(root + path.sep)) continue;
      for (const check of checks) {
        try {
          if (!(await check(absolute))) return false;
        } catch {
          return false;
        }
      }
    }
    return true;
  }

  getOutputRoot(): string {
    return String(this.settings.get(CORE_SCOPE, 'outputRoot') ?? this.host.getDefaultOutputRoot());
  }

  /** v0.53.2: how long the base took to open (the start's log). */
  private readonly openedInMs: number;

  private async initialize(): Promise<void> {
    const t0 = Date.now();
    let size = 0;
    try {
      size = statSync(this.handle.file).size;
    } catch {
      // A base just created.
    }
    this.logger.info(
      `Démarrage de ToolBox ${this.options.appVersion} (base de ${Math.round(size / 1e6)} Mo ouverte en ${this.openedInMs} ms)`,
    );
    ensureMigrationsTable(this.handle.db);
    const coreFailure = this.migrateScope(CORE_SCOPE, coreMigrations);
    if (coreFailure) throw new Error(coreFailure);
    // v0.47.0: the ToolBox that last opened this base (a restore's preview shows it).
    this.handle.db
      .prepare(
        "INSERT INTO core__meta (key, value) VALUES ('app_version', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      )
      .run(this.options.appVersion);
    this.sync = new SyncEngine({
      db: this.handle.db,
      role: 'pc',
      randomId: () => randomUUID(),
    });
    this.sync.setSettings({
      keys: () => this.settings.syncedKeys(),
      read: (scope, key) => this.settings.get(scope, key),
      write: (scope, key, value) => this.settings.set(scope, key, value, true),
    });
    this.settings.onSynced = (scope, key, value) => this.sync.logSetting(scope, key, value);

    this.settings.register(CORE_SCOPE, 'Général', [
      {
        key: 'outputRoot',
        type: 'folder',
        label: 'Dossier de sortie',
        description:
          'Les fichiers générés par les outils (vidéos…) y sont rangés, dans un sous-dossier par outil.',
        default: this.host.getDefaultOutputRoot(),
      },
      {
        key: 'launchAtStartup',
        type: 'boolean',
        label: 'Lancer ToolBox au démarrage de Windows',
        description:
          'Réduit dans la zone de notification, pour que les rappels et les tâches planifiées tournent sans ouvrir l’app. Fermer la fenêtre la garde alors dans la zone de notification (clic droit sur l’icône > Quitter).',
        default: false,
      },
    ]);
    this.settings.register(ACCOUNTS_SCOPE, 'Comptes connectés', accountSettingsFields());
    this.settings.register(UI_SCOPE, 'Interface', UI_SETTINGS, { hidden: true });
    this.applyLaunchAtStartup();
    this.bus.on(SETTINGS_CHANGED_EVENT, (payload) => {
      const { scope, key } = payload as { scope: string; key: string };
      if (scope === CORE_SCOPE && key === 'launchAtStartup') this.applyLaunchAtStartup();
    });
    this.jobs.recover();
    registerCoreActions(this);

    this.discover();
    await this.loadModules();
    // v0.49.0: a resumable task interrupted by the last close goes on where it stopped.
    const resumed = this.jobs.resumeInterrupted();
    if (resumed) this.logger.info(`${resumed} tâche(s) reprise(s) après la fermeture de ToolBox`);
    this.registerAssistantRights();

    // Generated files deleted or moved outside the app since the last start.
    const missing = this.outputs.sync();
    if (missing > 0) {
      this.logger.warn(`${missing} fichier(s) généré(s) introuvable(s) sur le disque`);
    }
    this.logger.info(`Moteur prêt en ${Date.now() - t0} ms (base, migrations, modules)`);
  }

  /**
   * « Droits de l'assistant vocal »: one switch per right declared by the
   * modules' actions, off by default (Contrôle et sécurité, MODULES.md §1 bis).
   */
  private registerAssistantRights(): void {
    const rights = this.assistant.rights();
    this.settings.register(
      ASSISTANT_RIGHTS_SCOPE,
      'Droits de l’assistant vocal',
      rights.map((right) => ({
        key: rightKey(right.id),
        type: 'boolean' as const,
        label: right.label,
        description: `${right.moduleName} — désactivé par défaut. Sans ce droit, l’assistant le dit et propose d’ouvrir la page.`,
        default: false,
      })),
    );
    this.assistant.useRights({
      get: (id) => this.settings.get(ASSISTANT_RIGHTS_SCOPE, rightKey(id)) === true,
      set: (id, granted) => this.settings.set(ASSISTANT_RIGHTS_SCOPE, rightKey(id), granted),
    });
  }

  /** Keeps the OS login item in line with the core setting. */
  private applyLaunchAtStartup(): void {
    try {
      this.host.setLaunchAtStartup(this.settings.get(CORE_SCOPE, 'launchAtStartup') === true);
    } catch (error) {
      this.logger.warn('Lancement au démarrage de Windows : réglage non appliqué', error);
    }
  }

  // -------------------------------------------------------------------------
  // Migrations (with automatic backup and restore)
  // -------------------------------------------------------------------------

  /**
   * Applies pending migrations of a scope. Takes a timestamped backup first
   * (unless the database was just created). On failure, restores the backup and
   * returns the error message; returns null on success.
   */
  private migrateScope(scope: string, migrations: Migration[]): string | null {
    let backupFile: string | null = null;
    try {
      const pending = getPendingMigrations(this.handle.db, scope, migrations);
      if (pending.length === 0) return null;
      if (!this.handle.createdNow) {
        const target = pending[pending.length - 1]!.version;
        const t0 = Date.now();
        backupFile = createAutomaticBackup(
          this.handle.db,
          this.backupsDir,
          `avant-${scope}-v${target}`,
          'migration',
        );
        this.logger.info(
          `Sauvegarde avant migration de « ${scope} » : ${path.basename(backupFile)} (copie de la base en ${Date.now() - t0} ms)`,
        );
      }
      const t1 = Date.now();
      applyMigrations(this.handle.db, scope, pending, (id) => path.join(this.dataDir, id));
      this.logger.info(
        `Migrations de « ${scope} » appliquées jusqu'à la version ${pending.at(-1)!.version} (${Date.now() - t1} ms)`,
      );
      return null;
    } catch (error) {
      // Any failure (bad migration, backup impossible, disk full…) only affects this scope.
      const message =
        error instanceof MigrationError
          ? error.message
          : `Mise à jour de la base de « ${scope} » impossible : ${errorMessage(error)}`;
      this.logger.error(message, error);
      // v0.50.0: a refusal (data not ready) does not disable the module: tried again next start.
      if (error instanceof MigrationError && error.refused) this.refusedScopes.add(scope);
      else this.migrationFailures.push(message);
      if (backupFile) {
        restoreBackup(this.handle, backupFile);
        this.logger.warn(`Base restaurée depuis ${path.basename(backupFile)}`);
      }
      return message;
    }
  }

  // -------------------------------------------------------------------------
  // Retired modules (v0.52.0, ADR 0069, MODULES.md §6)
  // -------------------------------------------------------------------------

  /**
   * Each retired module still present in the base leaves it: a backup of
   * hub.db first, then its tables and its rows in the core's tables in ONE
   * transaction; on any failure the backup comes back (the base identical) and
   * it is tried again at the next start. Its folders are renamed, never
   * deleted. A module shipped again under that id is never touched; one with a
   * successor waits for the successor's first migration.
   */
  private retireModules(): void {
    const db = this.handle.db;
    for (const r of this.options.retiredModules ?? RETIRED_MODULES) {
      if (this.records.has(r.id)) continue;
      try {
        const before = readNote(db, r.id);
        let done: { tables: string[]; rows: number } | null = null;
        if (leftoverTables(db, r.id).length || leftoverRows(db, r.id)) {
          if (r.successor && this.records.has(r.successor) && !getAppliedVersion(db, r.successor)) {
            this.logger.warn(
              `Module retiré « ${r.id} » : ses données attendent « ${r.successor} » (sa migration n’a pas eu lieu)`,
            );
            continue;
          }
          const backup = createAutomaticBackup(
            db,
            this.backupsDir,
            `avant-retrait-${r.id}-v0`,
            'migration',
          );
          this.logger.info(`Sauvegarde avant le retrait de « ${r.id} » : ${path.basename(backup)}`);
          try {
            done = dropModuleData(db, r.id, (step) => this.options.retireStep?.(r.id, step));
          } catch (error) {
            restoreBackup(this.handle, backup);
            this.logger.error(
              `Retrait de « ${r.id} » impossible, base restaurée depuis ${path.basename(backup)} : ${errorMessage(error)}`,
            );
            continue;
          }
          this.logger.info(
            `Module retiré « ${r.id} » (${r.reason}) : ${done.tables.length} table(s), ${done.rows} ligne(s) du socle`,
          );
        }
        const folders = setAsideFolders(
          [this.dataDir, this.modulesDataDir],
          r.id,
          new Date(),
          (message) => this.logger.warn(message),
        );
        for (const f of folders) this.logger.info(`Dossier de « ${r.id} » gardé sous ${f}`);
        if (done || folders.length)
          writeNote(db, {
            id: r.id,
            since: r.since,
            successor: r.successor ?? null,
            retiredAt: done ? new Date().toISOString() : (before?.retiredAt ?? null),
            tables: [...(before?.tables ?? []), ...(done?.tables ?? [])],
            rows: (before?.rows ?? 0) + (done?.rows ?? 0),
            folders: [...(before?.folders ?? []), ...folders],
          });
      } catch (error) {
        this.logger.error(`Module retiré « ${r.id} » : ${errorMessage(error)}`, error);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Module lifecycle
  // -------------------------------------------------------------------------

  private discover(): void {
    for (const found of this.options.modules) {
      const example = found.folder.startsWith('_');
      if (example && !this.options.loadExamples) continue;
      const expectedId = example ? found.folder.slice(1) : found.folder;
      const record: ModuleRecord = {
        id: expectedId,
        folder: found.folder,
        manifest: null,
        backend: found.backend,
        example,
        status: 'failed',
        disabled: false,
        routes: [],
        shutdownHandlers: [],
        startHandlers: [],
      };
      try {
        record.manifest = validateManifest(found.manifest, expectedId);
        if (this.records.has(record.id)) throw new ManifestError(`id « ${record.id} » en double`);
        if (found.backend && typeof found.backend.register !== 'function') {
          throw new ManifestError(
            'backend/index.ts doit exporter par défaut un objet avec register(ctx)',
          );
        }
      } catch (error) {
        record.error = errorMessage(error);
        this.logger.error(`Module « ${found.folder} » ignoré : ${record.error}`);
      }
      if (!this.records.has(record.id)) this.records.set(record.id, record);
    }
  }

  private readDisabledState(): Map<string, string | null> {
    const rows = this.handle.db
      .prepare('SELECT module_id, disabled_reason FROM core__module_state WHERE enabled = 0')
      .all() as { module_id: string; disabled_reason: string | null }[];
    return new Map(rows.map((row) => [row.module_id, row.disabled_reason]));
  }

  private async loadModules(): Promise<void> {
    const valid = [...this.records.values()].filter((r) => r.manifest !== null);
    const disabled = this.readDisabledState();
    const unavailable = new Map<string, string>();
    for (const record of this.records.values()) {
      if (record.manifest === null) unavailable.set(record.id, record.error ?? 'manifest invalide');
      if (disabled.has(record.id)) {
        record.status = 'disabled';
        record.disabled = true;
        record.error = disabled.get(record.id) ?? 'Désactivé dans les réglages';
        unavailable.set(record.id, 'désactivé');
      }
    }

    // 1. Migrations of every loadable module, BEFORE any register(): restoring a
    //    backup reopens the database, which must not happen under live modules.
    let plan = planModuleLoading(
      valid.map((r) => r.manifest!),
      unavailable,
    );
    for (const id of plan.order) {
      const record = this.records.get(id)!;
      const failure = this.migrateScope(id, record.backend?.migrations ?? []);
      if (failure) {
        record.status = 'failed';
        record.error = failure;
        if (this.refusedScopes.has(id)) {
          // Not loaded at this start, but still enabled: the migration is tried again.
          unavailable.set(id, 'migration en attente');
        } else {
          record.disabled = true;
          this.setModuleEnabled(id, false, failure);
          unavailable.set(id, 'migration échouée');
        }
      }
    }
    // 1 bis. v0.52.0: the modules ToolBox no longer ships leave the base (after their
    //    successor's migrations, before any register(): a restore reopens the base).
    this.retireModules();
    plan = planModuleLoading(
      valid.map((r) => r.manifest!),
      unavailable,
    );

    for (const [id, reason] of plan.blocked) {
      const record = this.records.get(id)!;
      record.status = 'missing-dependencies';
      record.error = reason;
      this.logger.warn(`Module « ${id} » non chargé : ${reason}`);
    }

    // 2. Registration, providers first.
    const loaded = new Set<string>();
    for (const id of plan.order) {
      const record = this.records.get(id)!;
      const manifest = record.manifest!;
      const providersReady =
        (manifest.dependsOn?.modules ?? []).every((dep) => loaded.has(dep)) &&
        (manifest.dependsOn?.services ?? []).every((service) => this.services.has(service));
      if (!providersReady) {
        record.status = 'missing-dependencies';
        record.error = 'Dépendance manquante : un module requis n’a pas pu démarrer';
        this.logger.warn(`Module « ${id} » non chargé : ${record.error}`);
        continue;
      }
      if (await this.registerModule(record)) loaded.add(id);
    }
  }

  private async registerModule(record: ModuleRecord): Promise<boolean> {
    const manifest = record.manifest!;
    const id = manifest.id;
    const logger = this.logs.logger(id);
    const loading = Date.now();
    const disposers: (() => void)[] = [];
    const pendingServices = new Map<string, object>();
    const { api: routes, routes: routeList } = createRouteCollector();

    this.settings.register(id, manifest.name, manifest.settings ?? []);

    const db: ModuleDatabase = {
      prefix: tablePrefix(id),
      table: (name) => prefixedTable(id, name),
      prepare: (sql) => {
        assertNotSchemaChange(sql);
        return this.handle.db.prepare(sql);
      },
      transaction: (fn) => this.handle.db.transaction(fn)(),
      syncClock: record.backend?.sync ? this.sync.clockFor(id) : undefined,
      backup: (reason) => {
        const file = createAutomaticBackup(
          this.handle.db,
          this.backupsDir,
          `${id}-${reason}`,
          'module',
        );
        logger.info(`Sauvegarde de la base : ${path.basename(file)}`);
        return path.basename(file);
      },
      snapshotTo: (file) => {
        if (!path.isAbsolute(file)) throw new Error('Copie de la base : chemin absolu attendu');
        snapshotDatabase(this.handle.db, file);
        logger.info(`Copie de la base écrite : ${file}`);
      },
    };

    const events = this.bus.forSource(id, logger, (off) => disposers.push(off));

    const ctx: ModuleContext = {
      id,
      manifest,
      db,
      files: createModuleFiles({
        moduleId: id,
        modulesDataDir: this.modulesDataDir,
        libraryDir: this.libraryDirOf(id),
        legacyFolders: () =>
          legacyFoldersOf(this.handle.db, id, this.options.retiredModules ?? RETIRED_MODULES),
        assetsDir: path.join(this.options.assetsRoot, record.folder, 'assets'),
        getOutputRoot: () => this.getOutputRoot(),
        host: this.host,
        mediaUrl: (filePath) => this.media.url(filePath),
        mediaRoots: () => [...(this.extraMediaRoots.get(id) ?? [])],
        allowMediaRoot: (dir, rootOptions) => {
          const resolved = path.resolve(dir);
          const set = this.extraMediaRoots.get(id) ?? new Set<string>();
          set.add(resolved);
          this.extraMediaRoots.set(id, set);
          const check = rootOptions?.check;
          if (check) {
            const checks = this.mediaChecks.get(resolved) ?? new Set();
            checks.add(check);
            this.mediaChecks.set(resolved, checks);
          }
          return () => {
            this.extraMediaRoots.get(id)?.delete(resolved);
            if (check) this.mediaChecks.get(resolved)?.delete(check);
          };
        },
      }),
      outputs: this.outputs.forModule(id),
      settings: {
        get: <T>(key: string) => this.settings.get(id, key) as T | null,
        set: (key, value) => this.settings.set(id, key, value),
        onChange: (handler) => {
          const off = this.bus.on(SETTINGS_CHANGED_EVENT, (payload) => {
            const { scope, key } = payload as { scope: string; key: string };
            if (scope === id) handler(key);
          });
          disposers.push(off);
          return off;
        },
      },
      routes,
      jobs: this.jobs.forModule(id, logger),
      scheduler: this.scheduler.forModule(id, logger),
      events,
      services: this.services.forModule(manifest, pendingServices),
      accounts: this.accounts.forModule(manifest),
      notifications: createModuleNotifications(id, this.host, logger),
      assistant: this.assistant.forModule(manifest, logger, (off) => disposers.push(off)),
      calendar: this.calendar.forModule(id, (off) => disposers.push(off)),
      search: this.search.forModule(id, (off) => disposers.push(off)),
      hotkeys: this.hotkeys.forModule(id, manifest.permissions?.globalKeys === true, (off) =>
        disposers.push(off),
      ),
      ui: {
        open: (route) => {
          if (!route.startsWith('/')) throw new Error(`Route invalide « ${route} »`);
          this.host.showWindow(route);
        },
        setOverlay: (visible) => this.setOverlay(id, visible),
        openWindow: (route, options) => {
          if (!route.startsWith(`/m/${id}/`)) throw new Error(`Route invalide « ${route} »`);
          if (!this.host.openWindow) return false;
          this.host.openWindow(route, { title: String(options?.title ?? '').slice(0, 200) });
          return true;
        },
        receiveFiles: (handler) => {
          if (this.fileReceiver && this.fileReceiver.moduleId !== id) {
            logger.warn(
              `Fichiers envoyés par Windows : déjà reçus par « ${this.fileReceiver.moduleId} »`,
            );
            return;
          }
          this.fileReceiver = { moduleId: id, handler };
          disposers.push(() => {
            if (this.fileReceiver?.moduleId === id) this.fileReceiver = null;
          });
        },
      },
      images: { normalise: normaliseImage },
      binaries: {
        get ffmpeg() {
          return getFfmpegPath();
        },
        get ffprobe() {
          return getFfprobePath();
        },
      },
      logger,
      onShutdown: (handler) => record.shutdownHandlers.push(handler),
      onStarted: (handler) => record.startHandlers.push(handler),
    };

    try {
      await record.backend?.register(ctx);
      const missing = (manifest.provides?.services ?? []).filter((s) => !pendingServices.has(s));
      if (missing.length > 0) {
        throw new Error(`service(s) déclaré(s) mais non fourni(s) : ${missing.join(', ')}`);
      }
      this.services.commit(id, pendingServices);
      if (record.backend?.sync)
        this.sync.addModule({ id, sync: record.backend.sync, db, files: ctx.files });
      record.routes = routeList;
      record.status = 'loaded';
      record.error = undefined;
      logger.info(`Module chargé (v${manifest.version}, ${Date.now() - loading} ms)`);
      return true;
    } catch (error) {
      // Undo everything the module declared before failing.
      for (const dispose of disposers) dispose();
      this.jobs.forget(id);
      this.scheduler.forget(id);
      this.outputs.forgetModule(id);
      this.settings.unregister(id);
      this.setOverlay(id, false);
      record.shutdownHandlers = [];
      record.startHandlers = [];
      record.status = 'failed';
      record.error = `Erreur au démarrage du module : ${errorMessage(error)}`;
      logger.error(record.error, error);
      return false;
    }
  }

  /** v0.47.0: the module that receives the files Windows sends (ADR 0059). */
  private fileReceiver: {
    moduleId: string;
    handler: (paths: string[]) => string | null | Promise<string | null>;
  } | null = null;

  /**
   * v0.47.0: files sent by Windows (right click « Ranger dans ToolBox »,
   * « Envoyer vers »), one batch: given to the receiving module, then the
   * window comes to the front on the route it answers. Absolute paths only.
   */
  async receiveFiles(paths: readonly string[]): Promise<string | null> {
    const list = paths.filter((p) => typeof p === 'string' && path.isAbsolute(p));
    if (!list.length) return null;
    let route: string | null = null;
    if (this.fileReceiver)
      try {
        route = await this.fileReceiver.handler([...list]);
      } catch (error) {
        this.logger.error('Fichiers envoyés par Windows : échec', error);
      }
    else this.logger.warn('Fichiers envoyés par Windows : aucun outil pour les recevoir');
    this.host.showWindow(route ?? undefined);
    return route;
  }

  private setOverlay(moduleId: string, visible: boolean): void {
    const before = this.overlayRequests.size > 0;
    if (visible) this.overlayRequests.add(moduleId);
    else this.overlayRequests.delete(moduleId);
    const after = this.overlayRequests.size > 0;
    if (before !== after) this.host.setOverlayVisible(after);
  }

  /** Routes of loaded modules, under /api/modules/<id>/. */
  mountRoutes(app: FastifyInstance): void {
    for (const record of this.records.values()) {
      if (record.status !== 'loaded' || !record.manifest) continue;
      mountModuleRoutes(
        app,
        record.id,
        record.manifest.name,
        record.routes,
        this.logs.logger(record.id),
      );
    }
  }

  moduleInfos(): ModuleInfo[] {
    return [...this.records.values()].map((r) => ({
      id: r.id,
      manifest:
        r.manifest ??
        ({
          id: r.id,
          name: r.folder,
          description: '',
          version: '0.0.0',
          section: 'Autres',
          icon: 'warning',
        } as ModuleManifest),
      status: r.status,
      error: r.error,
      disabled: r.disabled,
      example: r.example,
    }));
  }

  hasModule(id: string): boolean {
    return this.records.has(id);
  }

  /** Persists the enabled state; takes effect at the next start. */
  setModuleEnabled(id: string, enabled: boolean, reason: string | null = null): void {
    this.handle.db
      .prepare(
        `INSERT INTO core__module_state (module_id, enabled, disabled_reason, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (module_id) DO UPDATE SET enabled = excluded.enabled,
           disabled_reason = excluded.disabled_reason, updated_at = excluded.updated_at`,
      )
      .run(id, enabled ? 1 : 0, enabled ? null : reason, new Date().toISOString());
  }

  /**
   * After the server answers (startServer, v0.53.2): the scheduled tasks and
   * each module's ctx.onStarted, one module at a time, each timed in the log;
   * a failure is logged, never stops the others.
   */
  start(): void {
    this.scheduler.start();
    for (const record of this.records.values()) {
      if (record.status !== 'loaded') continue;
      const logger = this.logs.logger(record.id);
      for (const handler of record.startHandlers.splice(0)) {
        const t0 = Date.now();
        try {
          void Promise.resolve(handler())
            .catch((error: unknown) => logger.error('Échec du démarrage en tâche de fond', error))
            .finally(() => {
              const ms = Date.now() - t0;
              if (ms >= 1000) logger.info(`Démarrage en tâche de fond terminé en ${ms} ms`);
            });
        } catch (error) {
          logger.error('Échec du démarrage en tâche de fond', error);
        }
        const sync = Date.now() - t0;
        if (sync >= 100) logger.warn(`Démarrage du module : ${sync} ms sans rendre la main`);
      }
    }
  }

  async stop(): Promise<void> {
    this.scheduler.stop();
    this.hotkeys.stop();
    this.accounts.stop();
    this.jobs.stop();
    for (const record of this.records.values()) {
      for (const handler of record.shutdownHandlers) {
        try {
          await handler();
        } catch (error) {
          this.logs.logger(record.id).error('Erreur à l’arrêt du module', error);
        }
      }
    }
    this.logger.info('Arrêt de ToolBox');
    this.handle.close();
  }
}
