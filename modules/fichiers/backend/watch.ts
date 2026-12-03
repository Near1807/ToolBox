// v0.52.1 (ADR 0070): keeping the index up to date while ToolBox is open —
// one recursive watcher per scanned folder (fs.watch: ReadDirectoryChangesW
// on Windows), its events gathered for a moment (debounce), then only the
// FOLDERS concerned are listed again. A lost signal (Windows' buffer
// overflowed: a name-less event) or a watcher in error → a quick rescan of
// the whole folder. Paused by the setting « Mettre le suivi en pause ».
// Nothing is ever written in the watched folders.
import { watch as fsWatch } from 'node:fs';
import { isHiddenName } from './walk';

export interface WatchedRoot {
  id: string;
  path: string;
}

type WatchFn = (
  dir: string,
  options: { recursive: boolean; persistent: boolean },
  listener: (event: string, filename: string | Buffer | null) => void,
) => { close(): void; on(event: 'error', listener: (error: Error) => void): unknown };

const parentOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

/** Changes inside a recreatable or hidden folder (node_modules, .git…) are not followed. */
export function followed(rel: string): boolean {
  const parts = rel.split('/');
  parts.pop();
  return !parts.some((p) => isHiddenName(p, false));
}

export class ChangeTracker {
  private readonly watchers = new Map<string, { path: string; close(): void }>();
  private readonly pending = new Map<string, Set<string>>();
  private timer: NodeJS.Timeout | null = null;
  private readonly restarts = new Set<NodeJS.Timeout>();
  private roots: WatchedRoot[] = [];
  private paused = false;

  constructor(
    private readonly options: {
      debounceMs?: number;
      /** These folders (relative, « / ») changed: list them again. */
      onDirs: (rootId: string, rels: string[]) => void;
      /** Changes may have been missed: rescan the whole folder. */
      onLost: (rootId: string, reason: string) => void;
      warn: (message: string) => void;
      watch?: WatchFn;
    },
  ) {}

  /** Watching now (folders followed). */
  get watching(): number {
    return this.watchers.size;
  }

  /** Follows exactly these folders (none while paused). */
  sync(roots: readonly WatchedRoot[], paused: boolean): void {
    this.roots = [...roots];
    this.paused = paused;
    const wanted = paused ? [] : roots;
    for (const [id, w] of this.watchers)
      if (!wanted.some((r) => r.id === id && r.path === w.path)) {
        w.close();
        this.watchers.delete(id);
      }
    for (const r of wanted) if (!this.watchers.has(r.id)) this.start(r);
  }

  private start(root: WatchedRoot): void {
    const watch = this.options.watch ?? (fsWatch as unknown as WatchFn);
    try {
      const w = watch(root.path, { recursive: true, persistent: false }, (_event, filename) => {
        if (filename === null || filename === undefined) {
          this.options.onLost(root.id, 'signal perdu (trop de changements à la fois)');
          return;
        }
        const rel = String(filename)
          .split(/[\\/]+/)
          .filter(Boolean)
          .join('/');
        if (!rel || !followed(rel)) return;
        this.add(root.id, parentOf(rel));
        // A folder itself changed (created, renamed): its content too.
        this.add(root.id, rel);
      });
      w.on('error', (error) => {
        this.options.warn(`Suivi de « ${root.path} » interrompu : ${error.message}`);
        w.close();
        this.watchers.delete(root.id);
        this.options.onLost(root.id, 'suivi interrompu');
        const t = setTimeout(() => {
          this.restarts.delete(t);
          const still = this.roots.find((r) => r.id === root.id);
          if (still && !this.paused && !this.watchers.has(root.id)) this.start(still);
        }, 5000);
        t.unref?.();
        this.restarts.add(t);
      });
      this.watchers.set(root.id, { path: root.path, close: () => w.close() });
    } catch (error) {
      this.options.warn(`Suivi de « ${root.path} » impossible : ${(error as Error).message}`);
    }
  }

  private add(rootId: string, rel: string): void {
    const set = this.pending.get(rootId) ?? new Set<string>();
    set.add(rel);
    this.pending.set(rootId, set);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.options.debounceMs ?? 1500);
    this.timer.unref?.();
  }

  /** Hands the gathered folders over now. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const pending = [...this.pending];
    this.pending.clear();
    for (const [rootId, rels] of pending) this.options.onDirs(rootId, [...rels].sort());
  }

  close(): void {
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
    for (const t of this.restarts) clearTimeout(t);
    this.restarts.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
  }
}
