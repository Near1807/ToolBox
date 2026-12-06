import { existsSync } from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { Hub, type DiscoveredModule, type HubOptions } from './core/hub';
import type { HostAdapter } from './core/host';
import { MEDIA_PREFIX } from './core/media';
import { watchPool } from './core/pool-watch';
import { loadRendererFiles, registerRendererFiles } from './core/renderer-files';
import { registerSecurity, StreamTicketStore } from './core/security';
import { registerCoreRoutes } from './routes/core';
import { registerSyncRoutes } from './routes/sync';
import { SyncServer } from './core/sync/server';

export type { SystemInfo } from './routes/core';

export interface ServerOptions {
  /** Root of all user data (Electron's userData folder). Never the install folder. */
  dataDir: string;
  /** Per-session API token, shared with the UI through the preload script. */
  token: string;
  appVersion: string;
  host: HostAdapter;
  /** Modules discovered at build time (virtual:toolbox-modules). */
  modules: DiscoveredModule[];
  /** Also load example modules (folders starting with "_"). */
  loadExamples?: boolean;
  /** Folder containing `<module folder>/assets/` (see HubOptions.assetsRoot). */
  assetsRoot: string;
  /** 0 = random free port (production). */
  port?: number;
  /** Built UI to serve at `/`; omitted in dev, where Vite serves the UI. */
  rendererDir?: string;
  /** Extra allowed origins, e.g. the Vite dev server. */
  extraOrigins?: string[];
  echoLogs?: boolean;
  /** Endpoint overrides of the OAuth providers (tests). */
  accountProviders?: HubOptions['accountProviders'];
}

export interface BuiltServer {
  app: FastifyInstance;
  hub: Hub;
  setPort(port: number): void;
}

export interface RunningServer extends BuiltServer {
  /** Base URL, e.g. http://127.0.0.1:53124 */
  url: string;
  port: number;
  close(): Promise<void>;
}

/**
 * Builds the hub and the Fastify app without listening (tests use inject()).
 * `startHub: false`: the modules' start (scans, watchers, tasks) is left to
 * the caller — startServer starts them only once the server answers (v0.53.2).
 */
export async function buildServer(
  options: ServerOptions,
  { startHub = true }: { startHub?: boolean } = {},
): Promise<BuiltServer & { start(): void }> {
  const hub = await Hub.create({
    dataDir: options.dataDir,
    host: options.host,
    appVersion: options.appVersion,
    modules: options.modules,
    loadExamples: options.loadExamples,
    echoLogs: options.echoLogs,
    assetsRoot: options.assetsRoot,
    accountProviders: options.accountProviders,
  });
  let port = options.port ?? 0;

  // forceCloseConnections: open SSE streams must not block shutdown.
  // maxParamLength: media tokens encode a full file path (backend/core/media.ts).
  const app = Fastify({
    logger: false,
    forceCloseConnections: true,
    routerOptions: { maxParamLength: 4096 },
  });

  registerSecurity(app, {
    token: options.token,
    tickets: new StreamTicketStore(),
    getPort: () => port,
    extraOrigins: options.extraOrigins,
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    if (status >= 500) hub.logger.error(`Erreur sur ${request.method} ${request.url}`, error);
    void reply.code(status).send({ error: error.message });
  });

  app.get('/api/health', async () => ({ status: 'ok' }));
  registerCoreRoutes(app, hub, options.appVersion);
  // The synchronisation with the phone: off until Thomas turns it on (ADR 0044).
  const sync = new SyncServer(hub, options.appVersion);
  registerSyncRoutes(app, hub, sync, options.token);
  hub.mountRoutes(app);

  // v0.53.2: the UI (production) from memory, never through Node's pool of
  // threads (a stuck folder must never keep the page from coming).
  if (options.rendererDir) {
    const started = Date.now();
    let served = false;
    registerRendererFiles(app, loadRendererFiles(options.rendererDir), () => {
      if (served) return;
      served = true;
      hub.logger.info(
        `Page principale envoyée à la fenêtre (${Date.now() - started} ms après la préparation du serveur)`,
      );
    });
  }
  // reply.sendFile() for media files (nothing served by itself).
  void app.register(fastifyStatic, { root: options.dataDir, serve: false });

  app.get<{ Params: { token: string; name: string } }>(
    `${MEDIA_PREFIX}:token/:name`,
    async (request, reply) => {
      const filePath = hub.media.resolve(request.params.token);
      // v0.52.2 (ADR 0071): a module's check, on every request (Range included), before opening.
      if (filePath && !(await hub.mediaAllowed(filePath))) {
        return reply
          .code(409)
          .send({ error: 'Ce fichier ne peut plus être lu sans le télécharger (OneDrive)' });
      }
      if (!filePath || !existsSync(filePath)) {
        return reply.code(404).send({ error: 'Fichier introuvable' });
      }
      return reply.sendFile(path.basename(filePath), path.dirname(filePath));
    },
  );

  app.addHook('onClose', async () => {
    await sync.stop();
    await hub.stop();
  });
  await app.ready();
  let started = false;
  /** The modules' start and the phone's listener: once only. */
  const start = () => {
    if (started) return;
    started = true;
    hub.start();
    void sync.start();
  };
  if (startHub) start();

  return { app, hub, setPort: (value) => (port = value), start };
}

/**
 * Builds, listens on 127.0.0.1, logs « Serveur prêt », and only then starts
 * the modules (v0.53.2): nothing a module does at start can delay the page.
 */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const built = await buildServer(options, { startHub: false });
  await built.app.listen({ host: '127.0.0.1', port: options.port ?? 0 });
  const address = built.app.server.address();
  const port = typeof address === 'object' && address ? address.port : (options.port ?? 0);
  built.setPort(port);
  built.hub.logger.info(`Serveur prêt : http://127.0.0.1:${port}`);
  // v0.53.2: says in the log when Node's pool of threads is stuck (the page does not need it).
  const stopWatch = watchPool(options.dataDir, built.hub.logger);
  // After this tick: the first request of the window is accepted before any module's start.
  let closed = false;
  setImmediate(() => {
    if (closed) return;
    const t0 = Date.now();
    built.start();
    built.hub.logger.info(`Modules démarrés en ${Date.now() - t0} ms`);
  });
  return {
    ...built,
    port,
    url: `http://127.0.0.1:${port}`,
    close: () => {
      closed = true;
      stopWatch();
      return built.app.close();
    },
  };
}
