// Frontend side of the module contract: what `modules/<id>/frontend/index.tsx`
// exports, plus the API client, hooks and UI components shared by the shell
// and all modules. See docs/MODULES.md.
import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ButtonHTMLAttributes,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import type { JobInfo, OutputRecord } from './core';
import { closesPanel, opensToolBox, PANEL_CONTROLS, startLifetime } from './floating';
import { Icon } from './icons';
import type { ModuleManifest } from './manifest';

export type * from './manifest';
export type { JobInfo, JobStatus, OutputRecord } from './backend';

// ---------------------------------------------------------------------------
// What a module exports
// ---------------------------------------------------------------------------

export interface ModulePage {
  /** Relative to /m/<id>/ : "" for the main page, "items/:itemId" for a sub-page. */
  path: string;
  component: ComponentType;
}

export interface FrontendModule {
  /** Pages of the module; the one with path "" is linked from the sidebar and the home card. */
  pages?: ModulePage[];
  /**
   * Sidebar entry (default: the manifest name). `hidden: true` removes it.
   * v0.46.0: `badge`, a tiny component shown at the end of the entry (a
   * state at a glance: « disque branché »), rendered in the module's context;
   * keep it light (it is always mounted). MODULES.md §7.8.
   */
  nav?: { label?: string; hidden?: boolean; badge?: ComponentType };
  /** Small component shown in the module's card on the home page. */
  HomeWidget?: ComponentType;
  /**
   * Invisible component mounted once for the whole session in the main window
   * (even when the module's page is closed, the window minimised or in the
   * tray): microphone, playback, live streams. Keep it light.
   */
  Background?: ComponentType;
  /**
   * Content of the module in the floating window (always on top, transparent
   * background, shown over the application in use even when ToolBox is
   * minimised), while the module's backend asks for it with
   * ctx.ui.setOverlay(true). Return null when there is nothing to show. Wrap
   * each element in <FloatingPanel>: the panels of all modules are stacked
   * (never overlap) and the window takes the size of its content. MODULES.md §5.16.
   */
  Overlay?: ComponentType;
  /**
   * v0.36.0, optional: components this module LENDS to the others, by name
   * (« todo.taskEditor »). Their props are typed in the lender's
   * `contract.ts` (types only). A borrower renders one with
   * `<Lent name="todo.taskEditor" props={…} />` and checks
   * `useLentAvailable(name)` to hide a button when the lender is absent. The component runs in its lender's context: its useModule()
   * and API are the lender's own — it changes only its own data. ADR 0046.
   */
  provides?: Record<string, ComponentType<never>>;
  /**
   * v0.36.0, optional: this module's destination in the « Ajouter » bar of
   * the shell (PC and phone). The shell knows no module: it lists the
   * destinations of the modules present. ADR 0046, MODULES.md §7.5.
   */
  quickAdd?: QuickAddDestination;
  /**
   * v0.37.0, optional: the module's own panel in its section of Réglages
   * (« Réglages › Agenda › Sources »), under its declared settings, rendered
   * in the module's context (its useModule() and API). `label` is what the
   * settings search finds. The shell knows no module: it shows the panel of
   * the module whose section is open. MODULES.md §7.6.
   */
  settingsPanel?: { label: string; component: ComponentType };
}

/** What the « Ajouter » bar shows before validating: one line, or why not. */
type QuickAddPreview = { ok: true; text: string } | { ok: false; text: string };

/** What an added thing gives back: the confirmation, and how to open or undo it. */
export interface QuickAddResult {
  /** « « Réviser » ajoutée à la To-do ». */
  message: string;
  /** UI route that opens it. */
  open?: string;
  /** Undoes the addition (with « Annuler »), when possible. */
  undo?: () => Promise<unknown>;
}

export interface QuickAddDestination {
  /** « Tâche », « Rendez-vous », « Idée ». */
  label: string;
  /** An icon of the SDK (« list-checks »). */
  icon: string;
  /** Lower first: the default destination is the first one (« Tâche »). */
  order?: number;
  placeholder: string;
  /** Pure: what will be added (`today`: « YYYY-MM-DD »). */
  preview(text: string, today: string): QuickAddPreview;
  /** Adds it, with the module's own API (only on Entrée or a click). */
  add(
    text: string,
    ctx: { api: ModuleContextValue['api']; today: string },
  ): Promise<QuickAddResult>;
}

/** Identity helper giving type inference to `frontend/index.tsx`. */
export function defineFrontendModule(module: FrontendModule): FrontendModule {
  return module;
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    toolbox?: {
      token: string;
      getPathForFile?: (file: File) => string;
      startDrag?: (mediaUrl: string) => void;
      /** v0.44.0: an image (PNG) into the system's clipboard: its size, or null if refused. */
      copyImage?: (png: Uint8Array) => Promise<{ width: number; height: number } | null>;
      /** Desktop window buttons (absent in a browser). */
      window?: {
        isFullscreen: () => Promise<boolean>;
        onFullscreenChange: (listener: (fullscreen: boolean) => void) => () => void;
        toggleFullscreen: () => void;
        minimize: () => void;
        close: () => void;
        setColorScheme?: (scheme: 'dark' | 'light') => void;
      };
      /** Called with a UI route when a desktop notification is clicked. */
      onNavigate?: (listener: (target: string) => void) => () => void;
      /** Floating window only: its size and what it accepts (the shell sends it). */
      overlay?: {
        layout: (layout: FloatingLayout) => void;
        hover: (over: boolean) => void;
        /** Whether the window got the keyboard after asking for it (false: a click is needed). */
        onKeyboard?: (listener: (has: boolean) => void) => () => void;
        onPrefs: (listener: (prefs: { locked: boolean }) => void) => () => void;
        position: (value?: FloatingPosition) => Promise<FloatingPosition>;
        /** v0.55.2: shows the main window, in front, on a UI route (a panel clicked). */
        open?: (route: string) => void;
      };
    };
  }
}

// ---------------------------------------------------------------------------
// Floating window (MODULES.md §5.16)
// ---------------------------------------------------------------------------

/** Where the floating window goes (Settings > Général > Fenêtre flottante). */
export interface FloatingPosition {
  anchor:
    | 'bottom-center'
    | 'top-center'
    | 'top-left'
    | 'top-right'
    | 'bottom-left'
    | 'bottom-right'
    | 'custom';
  locked: boolean;
  x?: number;
  y?: number;
  edge?: 'top' | 'bottom';
}

/** What the floating window needs, from the panels shown. */
interface FloatingLayout {
  width: number;
  height: number;
  /** A panel has buttons: the window takes the mouse (else clicks go through). */
  interactive: boolean;
  /** A panel has a text field: the window takes the keyboard focus. */
  focus: boolean;
}

type FloatingReport = (id: object, needs: { interactive: boolean; focus: boolean } | null) => void;
const FloatingContext = createContext<FloatingReport | null>(null);
/** Provided by the shell's floating window (collects the needs of the panels). */
export const FloatingProvider = FloatingContext.Provider;

/**
 * One element of the floating window (indicator, question, command bar). The
 * panels are stacked one under the other, so they never overlap. `interactive`:
 * it has buttons; `focus`: it has a text field that takes the keyboard (the
 * window is then focused, the application in use loses the keys until the
 * panel goes). Without either, the panel lets the clicks through.
 *
 * v0.55.2 rule: a panel that shows an error or waits always goes by itself
 * (`lifetimeMs`) or can be closed (`onClose`: a cross, and Échap). A panel
 * with a page (`openRoute`) opens ToolBox there when clicked (not on its
 * buttons, not when dragged). MODULES.md §5.16.
 */
export function FloatingPanel(props: {
  label: string;
  interactive?: boolean;
  focus?: boolean;
  /**
   * A message, a confirmation, a transition: gone by itself after this long
   * (the window shrinks), until `contentKey` changes. Leave it out for what
   * stays (mini-timer) or waits for an answer (a question).
   */
  lifetimeMs?: number;
  /** What the panel shows (a new value shows it again for `lifetimeMs`). */
  contentKey?: string | number;
  /** v0.55.2: closes the panel (a cross « Fermer » is shown, and Échap closes it). */
  onClose?: () => void;
  /**
   * v0.55.2: the panel's page (« /m/timer »). A click on the panel — not on
   * one of its buttons or fields, not a drag — shows ToolBox's main window
   * (even hidden in the notification area or minimised), in front, on it.
   */
  openRoute?: string;
  className?: string;
  children: ReactNode;
}) {
  const key = String(props.contentKey ?? '');
  const [expired, setExpired] = useState<string | null>(null);
  const { lifetimeMs } = props;
  useEffect(
    () =>
      startLifetime(lifetimeMs, () => setExpired(key), {
        set: (fn, ms) => setTimeout(fn, ms),
        clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
      }),
    [lifetimeMs, key],
  );
  if (lifetimeMs && expired === key) return null;
  return <FloatingPanelBody {...props} />;
}

function FloatingPanelBody(props: {
  label: string;
  interactive?: boolean;
  focus?: boolean;
  onClose?: () => void;
  openRoute?: string;
  className?: string;
  children: ReactNode;
}) {
  const report = useContext(FloatingContext);
  const [id] = useState(() => ({}));
  const { onClose, openRoute } = props;
  // A cross or a page to open: the window takes the mouse over the panel.
  const interactive =
    props.interactive === true || props.focus === true || Boolean(onClose || openRoute);
  const focus = props.focus === true;
  useEffect(() => {
    report?.(id, { interactive, focus });
    return () => report?.(id, null);
  }, [report, id, interactive, focus]);
  useEffect(() => {
    if (!onClose) return;
    const onKey = (event: KeyboardEvent) => {
      if (!closesPanel(event.key)) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const [down, setDown] = useState<{ x: number; y: number } | null>(null);
  return (
    <section
      className={`floating-panel${openRoute ? ' floating-panel--opens' : ''}${props.className ? ` ${props.className}` : ''}`}
      aria-label={props.label}
      title={openRoute ? 'Ouvrir dans ToolBox' : undefined}
      onPointerDown={(e) => setDown({ x: e.clientX, y: e.clientY })}
      onClick={(e) => {
        const target = e.target instanceof Element ? e.target : null;
        const moved = down ? Math.hypot(e.clientX - down.x, e.clientY - down.y) : 0;
        setDown(null);
        if (
          opensToolBox({
            route: openRoute,
            onControl: Boolean(target?.closest(PANEL_CONTROLS)),
            movedPx: moved,
          })
        )
          window.toolbox?.overlay?.open?.(openRoute!);
      }}
    >
      {props.children}
      {onClose && (
        <button
          type="button"
          className="floating-panel__close"
          aria-label="Fermer"
          title="Fermer (Échap)"
          onClick={onClose}
        >
          <Icon name="close" size={14} />
        </button>
      )}
    </section>
  );
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * How the pages reach the module code: the same paths and the same contract
 * whatever the transport. On the PC (default) it is HTTP to the local server
 * (session token, SSE with single-use tickets); the phone version will give
 * one that talks to its Worker (ADR 0044). Pages never see the difference.
 */
export interface ApiTransport {
  /** Where the pages run: absent on the PC; 'phone' for the phone app (ADR 0044). */
  device?: 'phone';
  /** One request on an API path (`/api/...`); answers like fetch. */
  request(path: string, init: RequestInit): Promise<Response>;
  /** An event stream (route declared with `streamTicket: true`); returns a function that closes it. */
  openEventStream(path: string, handlers: Record<string, (data: unknown) => void>): () => void;
}

/** The PC's transport: HTTP to the local backend (same origin), with the session token. */
export const httpTransport: ApiTransport = {
  request: (path, init) => {
    const headers = new Headers(init.headers);
    if (window.toolbox?.token) headers.set('x-toolbox-token', window.toolbox.token);
    return fetch(path, { ...init, headers });
  },
  /**
   * v0.56.2 (ADR 0080): every stream of the window shares ONE connection
   * (`sharedStreams`): a browser keeps at most 6 connections to the server,
   * and one stream each could take them all (every request then waited).
   */
  openEventStream: (path, handlers) => sharedStreams.subscribe(path, handlers),
};

/**
 * The window's one connection for all its streams (`GET /api/core/streams`,
 * backend/core/stream-mux.ts). EventSource cannot send the token header, so
 * each connection first obtains a single-use ticket; on error it reconnects
 * with a fresh ticket. A new subscriber reconnects it (debounced), so that
 * every stream sends its current state again; a leaving one does not.
 */
const sharedStreams = (() => {
  const subscribers = new Map<
    number,
    { path: string; handlers: Record<string, (data: unknown) => void> }
  >();
  let nextId = 0;
  let source: EventSource | null = null;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** The distinct paths asked for, in a stable order. */
  const paths = () => [...new Set([...subscribers.values()].map((s) => s.path))].sort();
  /** Closes the current connection (and forgets a pending attempt). */
  const disconnect = () => {
    generation++;
    if (timer) clearTimeout(timer);
    timer = null;
    source?.close();
    source = null;
  };
  /** Opens the connection for the paths asked for now (none: stays closed). */
  const connect = async () => {
    disconnect();
    const wanted = paths();
    if (wanted.length === 0) return;
    const mine = generation;
    try {
      const { ticket } = await api.post<{ ticket: string }>('/api/core/stream-tickets');
      if (mine !== generation) return;
      const query = wanted.map((p) => `p=${encodeURIComponent(p)}`).join('&');
      const opened = new EventSource(
        `/api/core/streams?${query}&ticket=${encodeURIComponent(ticket)}`,
      );
      source = opened;
      opened.addEventListener('m', (message) => {
        const { p, e, d } = JSON.parse((message as MessageEvent<string>).data) as {
          p: string;
          e: string;
          d: unknown;
        };
        for (const s of [...subscribers.values()]) if (s.path === p) s.handlers[e]?.(d);
      });
      opened.onerror = () => {
        // The ticket is spent: never let EventSource retry by itself.
        if (mine !== generation) return;
        opened.close();
        source = null;
        later(2000);
      };
    } catch {
      if (mine === generation) later(2000);
    }
  };
  /** (Re)connects after `ms`, once (calls in between are merged). */
  const later = (ms: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void connect();
    }, ms);
  };

  return {
    subscribe(path: string, handlers: Record<string, (data: unknown) => void>): () => void {
      const id = nextId++;
      subscribers.set(id, { path, handlers });
      later(20);
      return () => {
        subscribers.delete(id);
        if (subscribers.size === 0) disconnect();
      };
    },
  };
})();

let transport: ApiTransport = httpTransport;

/** Replaces the transport (once, at start-up, before any page): the phone's Worker. */
export function setApiTransport(next: ApiTransport): void {
  transport = next;
}

/**
 * True inside the phone app only (its transport says so). For the few
 * screen behaviours that must differ there (e.g. no keyboard opened on
 * arrival); always false on the PC.
 */
export function onPhone(): boolean {
  return transport.device === 'phone';
}

/**
 * Calls the module code through the transport (on the PC: the local backend).
 * JSON bodies must be passed already stringified. Throws ApiError with the
 * server's French message on failure.
 */
async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (typeof init.body === 'string') headers.set('content-type', 'application/json');

  const response = await transport.request(path, { ...init, headers });
  if (!response.ok) {
    let message = `Erreur ${response.status}`;
    try {
      const body = (await response.json()) as { error?: string; message?: string };
      message = body.error ?? body.message ?? message;
    } catch {
      // Non-JSON error body: keep the generic message.
    }
    throw new ApiError(response.status, message);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Shorthand for JSON requests: api.post('/api/...', { a: 1 }). */
export const api = {
  get: <T,>(path: string) => apiFetch<T>(path),
  post: <T,>(path: string, body?: unknown) =>
    apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  put: <T,>(path: string, body?: unknown) =>
    apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(body ?? {}) }),
  patch: <T,>(path: string, body?: unknown) =>
    apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) }),
  delete: <T,>(path: string) => apiFetch<T>(path, { method: 'DELETE' }),
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Opens an event stream on a route declared with `streamTicket: true` (on the
 * PC: SSE, see httpTransport). Returns a function that closes the stream.
 */
export function openEventStream(
  path: string,
  handlers: Record<string, (data: unknown) => void>,
): () => void {
  return transport.openEventStream(path, handlers);
}

// ---------------------------------------------------------------------------
// Local files (drag & drop, file pickers, clipboard)
// ---------------------------------------------------------------------------

/**
 * Real path of a file dropped onto the window or chosen with <input type=file>.
 * Only available inside the desktop app (null in a regular browser): send the
 * path to your backend, which copies the file into ctx.files.dataDir.
 */
export function getFilePath(file: File): string | null {
  try {
    return window.toolbox?.getPathForFile?.(file) || null;
  } catch {
    return null;
  }
}

/**
 * Starts dragging a file out of the window (to a browser tab, the Explorer…).
 * Call it from onDragStart with the file's media URL (ctx.files.mediaUrl) and
 * call event.preventDefault() when it returns true. Returns false outside the
 * desktop app (dev browser), where nothing can be dragged out.
 */
export function startFileDrag(mediaUrl: string): boolean {
  if (!window.toolbox?.startDrag) return false;
  window.toolbox.startDrag(mediaUrl);
  return true;
}

/** Opens the native file picker (works in the app and in the dev browser). */
export async function pickFiles(options: {
  title: string;
  filters?: { name: string; extensions: string[] }[];
  multiple?: boolean;
}): Promise<string[]> {
  const { files } = await api.post<{ files: string[] }>('/api/core/dialogs/select-files', options);
  return files;
}

/** Opens the native folder picker; null when cancelled. */
export async function pickFolder(options: {
  title: string;
  defaultPath?: string;
}): Promise<string | null> {
  const { folder } = await api.post<{ folder: string | null }>(
    '/api/core/dialogs/select-folder',
    options,
  );
  return folder;
}

/** Copies text to the clipboard; resolves to false if the browser refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * v0.44.0: copies an image (PNG bytes) to the system's clipboard, to paste it
 * in a chat (Ctrl+V). In the desktop app through the shell (Electron's
 * clipboard); in a browser through its clipboard (when it allows it).
 * Resolves to false when it could not be copied. Nothing is written on disk.
 */
export async function copyImage(png: Uint8Array): Promise<boolean> {
  try {
    if (window.toolbox?.copyImage) return (await window.toolbox.copyImage(png)) !== null;
    const blob = new Blob([png as BlobPart], { type: 'image/png' });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

/** 185.4 → "3:05". */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

/** 1_234_567_890 → "1,1 Go" (French units, powers of 1024). */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits).replace('.', ',')} ${units[unit]}`;
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** GETs a path on mount (and when it changes); `reload()` fetches again. */
/** Screens told that data changed outside them (the phone's synchronisation). */
const dataListeners = new Set<(scopes: string[] | null) => void>();

/**
 * Data changed outside the screens (on the phone: a synchronisation received
 * them, ADR 0044): the open screens reading these modules' API read it again.
 * `scopes` null: every screen. Never called on the PC.
 */
export function notifyDataChanged(scopes: string[] | null = null): void {
  for (const listener of dataListeners) listener(scopes);
}

/** Whether an API path reads one of these modules (or the core settings). */
function readsScopes(path: string, scopes: string[] | null): boolean {
  if (scopes === null) return true;
  return scopes.some((scope) =>
    scope === 'core'
      ? path.startsWith('/api/core/settings')
      : path.startsWith(`/api/modules/${scope}/`) || path === `/api/modules/${scope}`,
  );
}

export function useApi<T>(path: string | null): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [version, setVersion] = useState(0);

  // Read again (silently: the data shown stay until the new ones come) when told.
  useEffect(() => {
    if (path === null) return;
    const listener = (scopes: string[] | null) => {
      if (readsScopes(path, scopes)) setVersion((v) => v + 1);
    };
    dataListeners.add(listener);
    return () => {
      dataListeners.delete(listener);
    };
  }, [path]);

  useEffect(() => {
    if (path === null) return;
    let cancelled = false;
    apiFetch<T>(path)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, version]);

  const reload = useCallback(() => {
    setLoading(true);
    setVersion((v) => v + 1);
  }, []);

  return { data, error, loading, reload };
}

/**
 * v0.50.0: ONE event stream of the tasks for the whole page, shared by every
 * listener (useJobs, waitForJob…). A browser keeps at most 6 connections to
 * the local server: one stream per listener (the sidebar, a module's panel, a
 * dialog waiting for its task) could take them all, and every other request
 * then waited forever (the page looked frozen). Opened with the first
 * listener, closed with the last.
 */
const jobListeners = new Set<(job: JobInfo) => void>();
let closeJobStream: (() => void) | null = null;

export function subscribeJobs(listener: (job: JobInfo) => void): () => void {
  jobListeners.add(listener);
  closeJobStream ??= openEventStream('/api/core/jobs/stream', {
    job: (data) => {
      for (const l of [...jobListeners]) l(data as JobInfo);
    },
  });
  return () => {
    jobListeners.delete(listener);
    if (jobListeners.size === 0 && closeJobStream) {
      closeJobStream();
      closeJobStream = null;
    }
  };
}

/** Live list of jobs (optionally of one module), updated through SSE. */
export function useJobs(moduleId?: string): {
  jobs: JobInfo[];
  cancel: (id: string) => Promise<void>;
} {
  const [jobs, setJobs] = useState<JobInfo[]>([]);

  useEffect(() => {
    let active = true;
    const query = moduleId ? `?module=${encodeURIComponent(moduleId)}` : '';
    const read = () =>
      void apiFetch<JobInfo[]>(`/api/core/jobs${query}`).then((list) => {
        if (active) setJobs(list);
      });
    read();
    // v0.50.0: a task just started on a page — read the list now (announceJobs).
    window.addEventListener('toolbox:jobs-changed', read);
    const close = subscribeJobs((job) => {
      if (moduleId && job.moduleId !== moduleId) return;
      setJobs((current) => {
        const index = current.findIndex((j) => j.id === job.id);
        if (index === -1) return [job, ...current];
        const next = [...current];
        next[index] = job;
        return next;
      });
    });
    return () => {
      active = false;
      window.removeEventListener('toolbox:jobs-changed', read);
      close();
    };
  }, [moduleId]);

  const cancel = useCallback(async (id: string) => {
    await api.post(`/api/core/jobs/${id}/cancel`);
  }, []);

  return { jobs, cancel };
}

// ---------------------------------------------------------------------------
// Module context (provided by the shell around every module page and widget)
// ---------------------------------------------------------------------------

interface ModuleContextValue {
  id: string;
  manifest: ModuleManifest;
  /** Calls this module's own routes: moduleApi.get('/notes') → GET /api/modules/<id>/notes. */
  api: typeof api;
  /** Absolute URL of a module API route, for links and EventSource. */
  url(path: string): string;
  /** Router path of a module page, for <Link to> / navigate(): path('tracks/3'). */
  path(page?: string): string;
}

const ModuleReactContext = createContext<ModuleContextValue | null>(null);

export function ModuleProvider(props: { manifest: ModuleManifest; children: ReactNode }) {
  const { manifest } = props;
  const base = `/api/modules/${manifest.id}`;
  const value: ModuleContextValue = {
    id: manifest.id,
    manifest,
    url: (path) => base + path,
    path: (page = '') => `/m/${manifest.id}${page ? `/${page.replace(/^\//, '')}` : ''}`,
    api: {
      get: <T,>(path: string) => api.get<T>(base + path),
      post: <T,>(path: string, body?: unknown) => api.post<T>(base + path, body),
      put: <T,>(path: string, body?: unknown) => api.put<T>(base + path, body),
      patch: <T,>(path: string, body?: unknown) => api.patch<T>(base + path, body),
      delete: <T,>(path: string) => api.delete<T>(base + path),
    },
  };
  return <ModuleReactContext.Provider value={value}>{props.children}</ModuleReactContext.Provider>;
}

/** The current module (id, manifest, API scoped to /api/modules/<id>). */
export function useModule(): ModuleContextValue {
  const value = useContext(ModuleReactContext);
  if (!value) throw new Error('useModule() doit être utilisé dans une page ou un widget de module');
  return value;
}

// ---------------------------------------------------------------------------
// Between modules (v0.36.0, ADR 0046): lent components and quick-add
// destinations, from the modules PRESENT (the shell gives the list)
// ---------------------------------------------------------------------------

export interface PresentModule {
  manifest: ModuleManifest;
  frontend: FrontendModule;
}

const PresentModulesContext = createContext<PresentModule[]>([]);

/** The shell (PC and phone) wraps everything with the modules loaded right now. */
export function PresentModulesProvider(props: { modules: PresentModule[]; children: ReactNode }) {
  return (
    <PresentModulesContext.Provider value={props.modules}>
      {props.children}
    </PresentModulesContext.Provider>
  );
}

/** The API of a module, scoped to /api/modules/<id> (the shell's quick-add bar). */
export function moduleApi(id: string): ModuleContextValue['api'] {
  const base = `/api/modules/${id}`;
  return {
    get: <T,>(path: string) => api.get<T>(base + path),
    post: <T,>(path: string, body?: unknown) => api.post<T>(base + path, body),
    put: <T,>(path: string, body?: unknown) => api.put<T>(base + path, body),
    patch: <T,>(path: string, body?: unknown) => api.patch<T>(base + path, body),
    delete: <T,>(path: string) => api.delete<T>(base + path),
  };
}

function useLender(name: string): PresentModule | null {
  const modules = useContext(PresentModulesContext);
  return modules.find((m) => m.frontend.provides?.[name]) ?? null;
}

/** True when a present module lends this component (show the button that uses it). */
export function useLentAvailable(name: string): boolean {
  return useLender(name) !== null;
}

/**
 * Renders a component lent by another module (« todo.taskEditor »), in its
 * lender's context (its useModule() and API); `fallback` when no present
 * module lends it. Its props are typed in the lender's contract.ts.
 */
export function Lent<P extends object>(props: { name: string; props: P; fallback?: ReactNode }) {
  const lender = useLender(props.name);
  const Borrowed = lender?.frontend.provides?.[props.name] as ComponentType<P> | undefined;
  if (!lender || !Borrowed) return <>{props.fallback ?? null}</>;
  return (
    <ModuleProvider manifest={lender.manifest}>
      <Borrowed {...props.props} />
    </ModuleProvider>
  );
}

/** v0.37.0: the settings panel of a present module (its section of Réglages), in its context. */
export function ModuleSettingsPanel(props: { moduleId: string }) {
  const modules = useContext(PresentModulesContext);
  const m = modules.find((x) => x.manifest.id === props.moduleId);
  const Panel = m?.frontend.settingsPanel?.component;
  if (!m || !Panel) return null;
  return (
    <ModuleProvider manifest={m.manifest}>
      <Panel />
    </ModuleProvider>
  );
}

/**
 * v0.41.0: the readable name of a present module (« Sport », « Courses »), or
 * null when it is not there: to say where something of another tool comes from.
 */
export function useModuleNames(): (moduleId: string) => string | null {
  const modules = useContext(PresentModulesContext);
  return useCallback(
    (id: string) => modules.find((x) => x.manifest.id === id)?.manifest.name ?? null,
    [modules],
  );
}

/** v0.37.0: the label of a present module's settings panel (for the settings search), or null. */
export function useSettingsPanelLabel(): (moduleId: string) => string | null {
  const modules = useContext(PresentModulesContext);
  return (id) => modules.find((x) => x.manifest.id === id)?.frontend.settingsPanel?.label ?? null;
}

/** The quick-add destinations of the present modules, in their order (the default first). */
export function useQuickAddDestinations(): (QuickAddDestination & { moduleId: string })[] {
  const modules = useContext(PresentModulesContext);
  return useMemo(() => quickAddDestinationsOf(modules), [modules]);
}

/** Pure: the destinations of these modules, in their order (absent module = no destination). */
export function quickAddDestinationsOf(
  modules: readonly PresentModule[],
): (QuickAddDestination & { moduleId: string })[] {
  return modules
    .filter((m) => m.frontend.quickAdd)
    .map((m) => ({ ...m.frontend.quickAdd!, moduleId: m.manifest.id }))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.label.localeCompare(b.label));
}

// ---------------------------------------------------------------------------
// UI components (styles: frontend/src/styles/)
// ---------------------------------------------------------------------------

export function Page(props: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const module = useContext(ModuleReactContext);
  return (
    <div className="page">
      <header className="page__header">
        <div>
          <h1>
            {props.title}
            {module?.manifest.experimental && (
              <span
                className="badge badge--warning page__experimental"
                title="Pas encore validé à l’usage"
              >
                Expérimental
              </span>
            )}
          </h1>
          {props.subtitle && <p className="muted">{props.subtitle}</p>}
        </div>
        {(props.actions || module) && (
          <div className="page__actions">
            {props.actions}
            {module && (
              <a
                className="button button--secondary page__settings-link"
                href={`#/settings?s=${encodeURIComponent(module.id)}`}
                title={`Réglages de ${module.manifest.name}`}
                aria-label={`Réglages de ${module.manifest.name}`}
              >
                <Icon name="settings" />
              </a>
            )}
          </div>
        )}
      </header>
      {props.children}
    </div>
  );
}

export function Card(props: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(props.title || props.actions) && (
        <div className="card__header">
          {props.title && <h2>{props.title}</h2>}
          {props.actions}
        </div>
      )}
      {props.children}
    </section>
  );
}

export function Button(
  props: {
    variant?: 'primary' | 'secondary' | 'danger';
    small?: boolean;
  } & ButtonHTMLAttributes<HTMLButtonElement>,
) {
  const { variant = 'primary', small, className, ...rest } = props;
  const classes = ['button', `button--${variant}`, small ? 'button--small' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return <button type="button" className={classes} {...rest} />;
}

export function EmptyState(props: { title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <p>{props.title}</p>
      {props.children && <div className="muted">{props.children}</div>}
    </div>
  );
}

export function ErrorMessage(props: { children: ReactNode }) {
  return <p className="error">{props.children}</p>;
}

export function ProgressBar(props: { value: number | null }) {
  const percent = props.value === null ? null : Math.round(props.value * 100);
  return (
    <div className={`progress${percent === null ? ' progress--indeterminate' : ''}`}>
      <div
        className="progress__bar"
        style={{ width: percent === null ? undefined : `${percent}%` }}
      />
    </div>
  );
}

/** Catches rendering errors of a module so the rest of the shell keeps working. */
export class ErrorBoundary extends Component<
  /**
   * `silent`: render nothing on error (invisible components: Background, Overlay).
   * `retryMs`: try again after that long (the floating window has no « Réessayer »).
   */
  { label: string; silent?: boolean; retryMs?: number; children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };
  private retry: ReturnType<typeof setTimeout> | null = null;

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.label}]`, error, info.componentStack);
    if (this.props.retryMs && !this.retry)
      this.retry = setTimeout(() => {
        this.retry = null;
        this.setState({ error: null });
      }, this.props.retryMs);
  }

  override componentWillUnmount() {
    if (this.retry) clearTimeout(this.retry);
  }

  override render() {
    if (this.state.error) {
      if (this.props.silent) return null;
      return (
        <div className="card card--error">
          <strong>« {this.props.label} » a rencontré une erreur d’affichage.</strong>
          <p className="muted">{this.state.error.message}</p>
          <Button variant="secondary" small onClick={() => this.setState({ error: null })}>
            Réessayer
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ---------------------------------------------------------------------------
// Generated files (ctx.outputs): deletion, selection, missing files
// ---------------------------------------------------------------------------

/** Generic client of the core registry of generated files. */
export const outputs = {
  list: (filter: { module?: string; subject?: string; missing?: boolean } = {}) => {
    const query = new URLSearchParams();
    if (filter.module) query.set('module', filter.module);
    if (filter.subject) query.set('subject', filter.subject);
    if (filter.missing) query.set('missing', '1');
    return apiFetch<OutputRecord[]>(`/api/core/outputs?${query}`);
  },
  /** Files to the Recycle Bin + records forgotten (each owner module cleans its data). */
  delete: (ids: number[]) => api.post<{ deleted: number }>('/api/core/outputs/delete', { ids }),
  /** « Retirer de la liste »: forgets the records, the files are not touched. */
  forget: (ids: number[]) => api.post<{ forgotten: number }>('/api/core/outputs/forget', { ids }),
  cleanMissing: (module?: string) =>
    api.post<{ forgotten: number }>('/api/core/outputs/clean-missing', { module }),
  open: (id: number) => api.post(`/api/core/outputs/${id}/open`),
  reveal: (id: number) => api.post(`/api/core/outputs/${id}/reveal`),
};

/**
 * Confirmation before deleting generated files. `what`: « la vidéo
 * “Night Drive - YouTube.mp4” », « 3 fichiers », « le pack de “Night Drive” »…
 */
export function confirmDelete(what: string): boolean {
  return window.confirm(
    `Supprimer ${what} ?\n\nLes fichiers partent dans la Corbeille et les informations liées sont effacées de ToolBox.`,
  );
}

/** Multiple selection in a list (checkboxes + grouped actions). */
export function useSelection<K extends string | number>() {
  const [selected, setSelected] = useState<Set<K>>(() => new Set());
  const toggle = useCallback((key: K, on?: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (on ?? !next.has(key)) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const clear = useCallback(() => setSelected(new Set()), []);
  const setAll = useCallback((keys: K[]) => setSelected(new Set(keys)), []);
  return { selected, has: (key: K) => selected.has(key), toggle, clear, setAll };
}

/** Bar shown above a list: select all, count, « Supprimer la sélection ». */
export function SelectionBar(props: {
  total: number;
  count: number;
  onSelectAll: () => void;
  onClear: () => void;
  onDelete: () => void;
  children?: ReactNode;
}) {
  if (props.total === 0) return null;
  const all = props.count === props.total;
  return (
    <div className="selection-bar">
      <label className="selection-bar__all">
        <input
          type="checkbox"
          checked={all}
          ref={(input) => {
            if (input) input.indeterminate = props.count > 0 && !all;
          }}
          onChange={() => (all ? props.onClear() : props.onSelectAll())}
        />
        {props.count > 0 ? `${props.count} sélectionné(s)` : 'Tout sélectionner'}
      </label>
      {props.children}
      {props.count > 0 && (
        <Button variant="danger" small onClick={props.onDelete}>
          Supprimer la sélection
        </Button>
      )}
    </div>
  );
}

/** « Fichier introuvable » with its two ways out. */
export function MissingFile(props: { onForget: () => void; onRegenerate?: () => void }) {
  return (
    <span className="missing-file">
      <span className="badge badge--warning">Fichier introuvable</span>
      <Button variant="secondary" small onClick={props.onForget}>
        Retirer de la liste
      </Button>
      {props.onRegenerate && (
        <Button variant="secondary" small onClick={props.onRegenerate}>
          Régénérer
        </Button>
      )}
    </span>
  );
}

/**
 * Ready-made list of generated files (from ctx.outputs) with every action:
 * open, show in folder, delete (one or a selection), missing files. Any module
 * can use it; the « Fichiers générés » page of the shell does.
 */
export function OutputList(props: {
  module?: string;
  subject?: string;
  /** Change it to reload the list (e.g. after a render). */
  version?: number;
  /** Show the module name on each line (lists mixing several modules). */
  moduleNames?: Record<string, string>;
  onRegenerate?: (record: OutputRecord) => void;
  onChange?: () => void;
  emptyText?: string;
}) {
  const query = new URLSearchParams();
  if (props.module) query.set('module', props.module);
  if (props.subject) query.set('subject', props.subject);
  const list = useApi<OutputRecord[]>(`/api/core/outputs?${query}&v=${props.version ?? 0}`);
  const selection = useSelection<number>();
  const [error, setError] = useState<string | null>(null);
  const records = list.data ?? [];
  const missing = records.filter((r) => !r.exists);

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    }
    selection.clear();
    list.reload();
    props.onChange?.();
  };
  const remove = (ids: number[], what: string) => {
    if (confirmDelete(what)) void run(() => outputs.delete(ids));
  };

  if (list.error) return <ErrorMessage>{list.error}</ErrorMessage>;
  if (!list.data) return null;
  if (records.length === 0) return <p className="muted">{props.emptyText ?? 'Aucun fichier.'}</p>;
  return (
    <div className="output-list">
      <SelectionBar
        total={records.length}
        count={selection.selected.size}
        onSelectAll={() => selection.setAll(records.map((r) => r.id))}
        onClear={selection.clear}
        onDelete={() =>
          remove([...selection.selected], `les ${selection.selected.size} fichiers sélectionnés`)
        }
      >
        {missing.length > 0 && (
          <Button
            variant="secondary"
            small
            onClick={() => void run(() => outputs.forget(missing.map((r) => r.id)))}
          >
            Nettoyer les éléments introuvables ({missing.length})
          </Button>
        )}
      </SelectionBar>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <ul className="list">
        {records.map((record) => (
          <li key={record.id} className="list__item output-list__item">
            <input
              type="checkbox"
              aria-label={`Sélectionner ${record.fileName}`}
              checked={selection.has(record.id)}
              onChange={() => selection.toggle(record.id)}
            />
            <div className="output-list__text">
              <strong>{record.label}</strong>
              <span className="muted"> · {new Date(record.createdAt).toLocaleString('fr-FR')}</span>
              {props.moduleNames && (
                <span className="muted">
                  {' '}
                  · {props.moduleNames[record.moduleId] ?? record.moduleId}
                </span>
              )}
              <div className="muted small">{record.fileName}</div>
            </div>
            {record.exists ? (
              <span className="inline-form">
                <Button
                  variant="secondary"
                  small
                  onClick={() => void run(() => outputs.open(record.id))}
                >
                  Ouvrir
                </Button>
                <Button
                  variant="secondary"
                  small
                  onClick={() => void run(() => outputs.reveal(record.id))}
                >
                  Dossier
                </Button>
                <Button
                  variant="danger"
                  small
                  onClick={() => remove([record.id], `« ${record.fileName} »`)}
                >
                  Supprimer
                </Button>
              </span>
            ) : (
              <MissingFile
                onForget={() => void run(() => outputs.forget([record.id]))}
                onRegenerate={props.onRegenerate ? () => props.onRegenerate!(record) : undefined}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export * from './components';
export * from './icons';
export * from './context-menu';
export * from './jobs-ui';
export { formatTags } from './texts';
