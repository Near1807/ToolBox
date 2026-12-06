import './threadpool';
import path from 'node:path';
import { existsSync } from 'node:fs';
import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  ipcMain,
  nativeImage,
  session,
  shell,
} from 'electron';
import discoveredModules from 'virtual:toolbox-modules';
import { toUnpackedPath } from '../backend/core/ffmpeg-binaries';
import { mediaTokenFromUrl } from '../backend/core/media';
import { generateToken } from '../backend/core/security';
import { startServer, type RunningServer } from '../backend/server';
import { attachDesktop, showWindow, startedHidden } from './desktop';
import { closeOverlay, initOverlay } from './overlay';
import { closeReaderWindows, initReaderWindows } from './reader-windows';
import { FileBatcher, pathsFromArgv } from '../backend/core/received-files';
import { createElectronHost } from './host';
import { runSmokeTest } from './smoke-test';
import { problemPage, startupPage, type StartupProblem } from './startup-pages';
import {
  applyWindowChrome,
  attachWindowControls,
  startsFullscreen,
  windowBackground,
  windowScheme,
} from './window-controls';

const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const isDev = !app.isPackaged && Boolean(devServerUrl);
const smokeTestArg = process.argv.find((arg) => arg.startsWith('--smoke-test='));
const smokeTestFile = smokeTestArg?.slice('--smoke-test='.length);

// Lets CI and tests run against an isolated profile instead of the user's real data.
if (process.env.TOOLBOX_USER_DATA_DIR) app.setPath('userData', process.env.TOOLBOX_USER_DATA_DIR);

// In dev, scripts/dev.mjs chooses the token and port so the Vite proxy can use them.
const token = (isDev && process.env.TOOLBOX_DEV_TOKEN) || generateToken();
const apiPort = isDev ? Number(process.env.TOOLBOX_API_PORT ?? 47321) : 0;
// Example modules (modules/_*) are loaded on demand: smoke test, or TOOLBOX_LOAD_EXAMPLES=1.
const loadExamples = Boolean(smokeTestFile) || process.env.TOOLBOX_LOAD_EXAMPLES === '1';

// A bug anywhere must not take the whole hub down: log it and keep running.
process.on('uncaughtException', (error) => {
  server?.hub.logger.error('Exception non gérée', error);
  console.error(error);
});
process.on('unhandledRejection', (reason) => {
  server?.hub.logger.error('Promesse rejetée non gérée', reason);
  console.error(reason);
});

let server: RunningServer | null = null;
let mainWindow: BrowserWindow | null = null;
/** The UI's address, known once the server listens (null before). */
let appUrl: string | null = null;

// ---------------------------------------------------------------------------
// v0.53.2: the start, said in the log and on screen (never a mute black window)
// ---------------------------------------------------------------------------

/** How long the main page may take to come before the problem page shows. */
const PAGE_TIMEOUT_MS = Number(process.env.TOOLBOX_PAGE_TIMEOUT_MS) || 20_000;
/** How long the engine may take to start before the window says so (it keeps starting). */
const ENGINE_TIMEOUT_MS = 60_000;
const logsDir = () => path.join(app.getPath('userData'), 'logs');

/** Lines said before the engine (and its log file) exists: written once it does. */
const early: { level: 'info' | 'warn' | 'error'; message: string; data?: unknown }[] = [];

/** Into ToolBox's log file (%APPDATA%\ToolBox\logs), source « fenetre ». */
function windowLog(level: 'info' | 'warn' | 'error', message: string, data?: unknown): void {
  const logger = server?.hub.logs.logger('fenetre');
  if (logger) logger[level](message, data);
  else {
    early.push({ level, message: `${message} (à ${new Date().toISOString()})`, data });
    console[level === 'info' ? 'log' : level](message, data ?? '');
  }
}

function flushEarlyLogs(): void {
  for (const line of early.splice(0)) windowLog(line.level, line.message, line.data);
}

/** The main page's loading: started at, the watchdog, done. */
const loading = {
  startedAt: 0,
  timer: null as ReturnType<typeof setTimeout> | null,
  done: false,
  /** The problem page is being shown (its own load must not count as the app's). */
  problem: false,
};
/** The smoke test waits on this: the main page's load time (ms), or its failure. */
let pageLoaded: { resolve(ms: number): void; reject(e: Error): void } | null = null;

function clearWatchdog(): void {
  if (loading.timer) clearTimeout(loading.timer);
  loading.timer = null;
}

/** Replaces whatever the window shows by the local problem page (no server needed). */
function showProblem(window: BrowserWindow, problem: Omit<StartupProblem, 'logsDir'>): void {
  if (window.isDestroyed()) return;
  clearWatchdog();
  loading.problem = true;
  pageLoaded?.reject(new Error(`${problem.title} — ${problem.technical}`));
  pageLoaded = null;
  void window
    .loadURL(problemPage(windowScheme(), { ...problem, logsDir: logsDir() }))
    .catch(() => undefined);
  if (!startedHidden && !smokeTestFile) window.show();
}

/** Loads the main page, with its watchdog (PAGE_TIMEOUT_MS). */
function loadApp(window: BrowserWindow): void {
  if (!appUrl || window.isDestroyed()) return;
  clearWatchdog();
  loading.startedAt = Date.now();
  loading.done = false;
  loading.problem = false;
  loading.timer = setTimeout(() => {
    if (loading.done) return;
    windowLog(
      'error',
      `Page principale non chargée après ${PAGE_TIMEOUT_MS / 1000} s (${appUrl}) : page d'erreur affichée`,
    );
    showProblem(window, {
      title: 'La page de ToolBox ne s’est pas chargée',
      detail: `Le moteur de ToolBox tourne, mais la fenêtre n’a pas reçu sa page après ${PAGE_TIMEOUT_MS / 1000} secondes. Tes données ne sont pas touchées.`,
      technical: `aucune réponse de ${appUrl} en ${PAGE_TIMEOUT_MS / 1000} s`,
    });
  }, PAGE_TIMEOUT_MS);
  void window.loadURL(appUrl).catch(() => undefined); // failures: did-fail-load below.
}

/** Everything the main window can say about its page, into the log (and the problem page). */
function watchWindow(window: BrowserWindow): void {
  const contents = window.webContents;
  contents.on('did-finish-load', () => {
    if (!appUrl || !contents.getURL().startsWith(appUrl) || loading.done) return;
    loading.done = true;
    clearWatchdog();
    const ms = Date.now() - loading.startedAt;
    windowLog('info', `Fenêtre principale chargée en ${ms} ms`);
    pageLoaded?.resolve(ms);
    pageLoaded = null;
    // Started by a right click while closed: the rangement window once the page is there.
    received.release();
  });
  contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || !appUrl || !url.startsWith(appUrl) || loading.problem) return;
    windowLog('error', `Chargement de la fenêtre échoué : ${code} ${description} (${url})`);
    showProblem(window, {
      title: 'La page de ToolBox n’a pas pu se charger',
      detail:
        'La fenêtre a reçu une erreur en demandant sa page au moteur de ToolBox. Tes données ne sont pas touchées.',
      technical: `${code} ${description}`,
    });
  });
  contents.on('render-process-gone', (_event, details) => {
    windowLog(
      'error',
      `Processus de la page arrêté : ${details.reason} (code ${details.exitCode})`,
    );
    if (details.reason === 'clean-exit') return;
    showProblem(window, {
      title: 'La page de ToolBox s’est arrêtée',
      detail:
        'Le processus qui affiche la page s’est arrêté. « Réessayer » la recharge ; tes données ne sont pas touchées.',
      technical: `${details.reason} (code ${details.exitCode})`,
    });
  });
  window.on('unresponsive', () => windowLog('warn', 'La fenêtre ne répond plus'));
  window.on('responsive', () => windowLog('info', 'La fenêtre répond de nouveau'));
}

// The local problem page's buttons (main window only).
ipcMain.on('toolbox:startup', (event, action: unknown) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  if (action === 'open-logs') void shell.openPath(logsDir());
  if (action === 'retry') {
    windowLog('info', 'Réessayer (page d’erreur) : nouvelle demande de la page');
    if (appUrl) loadApp(mainWindow);
    else void mainWindow.loadURL(startupPage(windowScheme())).catch(() => undefined);
  }
});

// The GPU, the network service…: a helper process of the window that stops is said in the log.
app.on('child-process-gone', (_event, details) => {
  windowLog(
    details.reason === 'clean-exit' ? 'info' : 'warn',
    `Processus « ${details.type} » arrêté : ${details.reason} (code ${details.exitCode})`,
  );
});

// v0.47.0: files sent by Windows (« Ranger dans ToolBox », « Envoyer vers »,
// ADR 0059): every launch's paths, gathered into one batch (one window), held
// until ToolBox has started.
// Windows starts one ToolBox per file of a right click: they arrive over a second or two.
const received = new FileBatcher((paths) => {
  void server?.hub.receiveFiles(paths);
}, 1500);
received.hold();
const appFolders = () => [app.getAppPath()];
const sentAtStart = pathsFromArgv(process.argv, appFolders());
if (sentAtStart?.length) received.add(sentAtStart);

ipcMain.on('toolbox:get-config', (event) => {
  event.returnValue = { token };
});

// v0.44.0: an image the page made (the Agenda's calendar) into the system's
// clipboard. Only from the main window, only a PNG (its signature checked),
// 40 MB at most; nothing is written on disk. Returns its size, or null.
const MAX_CLIPBOARD_IMAGE = 40 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
ipcMain.handle('toolbox:copy-image', async (event, png: unknown) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return null;
  if (!(png instanceof Uint8Array) || png.byteLength > MAX_CLIPBOARD_IMAGE) return null;
  if (PNG_SIGNATURE.some((byte, i) => png[i] !== byte)) return null;
  const image = nativeImage.createFromBuffer(Buffer.from(png));
  if (image.isEmpty()) return null;
  await clipboard.write([
    new ClipboardItem({ 'image/png': new Blob([png as BlobPart], { type: 'image/png' }) }),
  ]);
  return image.getSize();
});

// Drag a generated file out of the window (to a browser, the Explorer…). Only
// files with a valid signed media URL can be dragged (backend/core/media.ts).
ipcMain.on('toolbox:start-drag', (event, mediaUrl: unknown) => {
  if (typeof mediaUrl !== 'string' || !server) return;
  const mediaToken = mediaTokenFromUrl(mediaUrl);
  const file = mediaToken ? server.hub.media.resolve(mediaToken) : null;
  if (!file || !existsSync(file)) return;
  const sender = event.sender;
  const isImage = /\.(jpe?g|png)$/i.test(file);
  const iconPromise = isImage
    ? Promise.resolve(nativeImage.createFromPath(file).resize({ width: 96 }))
    : app.getFileIcon(file, { size: 'normal' });
  void iconPromise.then((icon) => sender.startDrag({ file, icon }));
});

/** The main window, at once, on the local « ToolBox démarre… » page (v0.53.2). */
function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'ToolBox',
    backgroundColor: windowBackground(),
    show: false,
    autoHideMenuBar: true,
    fullscreen: !smokeTestFile && startsFullscreen(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // The assistant records and speaks while the window is minimised or in the tray.
      backgroundThrottling: false,
    },
  });

  attachWindowControls(window);
  attachDesktop(window, () =>
    (server?.hub.jobs.list({ limit: 50 }) ?? [])
      .filter((job) => job.status === 'queued' || job.status === 'running')
      .map((job) => job.title),
  );
  window.once('ready-to-show', () => {
    if (!smokeTestFile && !startedHidden) window.show();
  });

  // Links to external sites open in the default browser, never inside the app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!appUrl || !url.startsWith(appUrl)) event.preventDefault();
  });

  watchWindow(window);
  void window.loadURL(startupPage(windowScheme())).catch(() => undefined);
  return window;
}

/**
 * Permissions only for the app's own pages; from the media devices, only the
 * microphone (assistant), never the camera or the screen.
 */
function allowOnlyMicrophone(appUrl: string): void {
  const origin = new URL(appUrl).origin;
  const fromApp = (url: string) => {
    try {
      return new URL(url).origin === origin;
    } catch {
      return false;
    }
  };
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    if (!fromApp(details.requestingUrl)) return callback(false);
    if (permission !== 'media') return callback(true);
    const types = 'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
    callback(types.length > 0 && types.every((type) => type === 'audio'));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, _permission, requestingOrigin) =>
    fromApp(requestingOrigin),
  );
}

async function bootstrap(): Promise<void> {
  applyWindowChrome();
  // v0.53.2: the window first, with its local page; the engine starts behind it.
  const window = createWindow();
  mainWindow = window;
  mainWindow.on('closed', closeReaderWindows);
  const uiLoaded = new Promise<number>((resolve, reject) => {
    pageLoaded = { resolve, reject };
  });
  // Never an unhandled rejection: the smoke test reads it, the app does not need it.
  uiLoaded.catch(() => undefined);
  const engineTimer = setTimeout(() => {
    windowLog('warn', `Moteur toujours en démarrage après ${ENGINE_TIMEOUT_MS / 1000} s`);
    showProblem(window, {
      title: 'ToolBox met longtemps à démarrer',
      detail: `Le moteur de ToolBox n’a pas fini de démarrer après ${ENGINE_TIMEOUT_MS / 1000} secondes (une copie de sécurité d’une grosse base peut être longue). Il continue : la page s’affichera dès qu’il sera prêt.`,
      technical: 'moteur en démarrage',
    });
  }, ENGINE_TIMEOUT_MS);

  const t0 = Date.now();
  try {
    server = await startServer({
      dataDir: app.getPath('userData'),
      token,
      appVersion: app.getVersion(),
      host: createElectronHost(),
      modules: discoveredModules,
      loadExamples,
      // Module assets are copied to build/modules at build time and unpacked from
      // app.asar (external tools such as FFmpeg must be able to read them).
      assetsRoot: toUnpackedPath(path.join(__dirname, '..', 'modules')),
      echoLogs: isDev,
      port: apiPort,
      rendererDir: isDev ? undefined : path.join(__dirname, '..', 'renderer'),
      extraOrigins: isDev && devServerUrl ? [new URL(devServerUrl).origin] : [],
    });
  } finally {
    clearTimeout(engineTimer);
  }
  flushEarlyLogs();
  windowLog('info', `Moteur démarré en ${Date.now() - t0} ms, page demandée à la fenêtre`);

  appUrl = isDev && devServerUrl ? devServerUrl : `${server.url}/`;
  allowOnlyMicrophone(appUrl);
  loadApp(window);
  initOverlay(appUrl);
  initReaderWindows(appUrl, path.join(__dirname, 'preload.cjs'));

  if (smokeTestFile) {
    const ok = await runSmokeTest(smokeTestFile, server.url, token, window, uiLoaded);
    app.exit(ok ? 0 : 1);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const sent = pathsFromArgv(argv, appFolders());
    if (sent?.length) received.add(sent);
    else showWindow();
  });

  app
    .whenReady()
    .then(bootstrap)
    .catch((error: unknown) => {
      dialog.showErrorBox('ToolBox', `Démarrage impossible : ${String(error)}`);
      app.exit(1);
    });

  app.on('window-all-closed', () => app.quit());

  app.on('will-quit', (event) => {
    if (!server) return;
    event.preventDefault();
    const closing = server;
    server = null;
    closeOverlay();
    closeReaderWindows();
    // Never hang on exit: give the hub 5 s to stop cleanly.
    const timeout = new Promise((resolve) => setTimeout(resolve, 5000));
    // app.quit() is ignored once will-quit was prevented: exit explicitly.
    void Promise.race([closing.close(), timeout]).finally(() => app.exit(0));
  });
}
