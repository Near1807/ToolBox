// v0.47.0 (ADR 0060), wired in v0.53.1 (ADR 0074): « Proposer de ranger mes
// téléchargements » — DÉSACTIVÉ par défaut. Reads Windows' « Téléchargements »
// folder (where Windows says it is, redirection included: knownFolder), top
// level only; never writes there itself (tidying is an action of actions.ts,
// on Thomas's click). Off: the folder is never read (a test spies on it).
// - Only files arrived AFTER the activation count (a snapshot of what is there
//   is taken when it is switched on).
// - A file being downloaded (.crdownload, .part, .tmp…) is ignored.
// - A file counts once its size and date have stayed the same for a few
//   seconds; its fingerprint is read only through the door of content.ts
//   (looseReadable: never a file « en ligne uniquement »).
// - Nothing is put away alone: the page « À ranger », its counter, then
//   « Ranger » or « Ignorer ». A Windows notification only when its own
//   setting is on (off by default).
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ModuleContext } from '@hub/sdk/core';
import type { ContentGuard } from './content';

/** Files still being downloaded (browsers' temporary names), and Windows' own files. */
const PARTIAL = /\.(crdownload|part|partial|tmp|download|opdownload|!ut)$/i;
const SYSTEM = /^(desktop\.ini|thumbs\.db|\.ds_store)$|^~\$|^\.|:/i;

/** How long a new file must keep its size and date before it is proposed (tests: 0). */
const stableMs = () => Number(process.env.TOOLBOX_FICHIERS_STABLE_MS ?? 3000);
const POLL_MS = 3000;

/** The settings (Réglages › Fichiers), both OFF by default. */
export const WATCH_SETTING = 'watchDownloads';
export const NOTIFY_SETTING = 'notifyDownloads';

/** Tests: every reading of the Downloads folder (the spy « off = never read »). */
export const downloadReads: string[] = [];

export type DownloadStatus =
  /** There when the watching was switched on: never proposed. */
  | 'baseline'
  /** New, still changing (or just seen). */
  | 'waiting'
  /** New and stable: proposed in « À ranger ». */
  | 'pending'
  | 'ignored'
  | 'ranged';

export interface DownloadRow {
  path: string;
  name: string;
  size: number;
  mtime_ms: number;
  status: DownloadStatus;
  stable_since: number;
  sha256: string | null;
}

export class DownloadWatcher {
  private readonly table: string;
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling: Promise<void> | null = null;
  private stopped = false;
  private readonly listeners: (() => void)[] = [];

  constructor(
    private readonly ctx: ModuleContext,
    private readonly guard: ContentGuard,
  ) {
    this.table = ctx.db.table('downloads');
  }

  /** « Proposer de ranger mes téléchargements » (off by default). */
  enabled(): boolean {
    return this.ctx.settings.get<boolean>(WATCH_SETTING) === true;
  }

  /** Windows' « Téléchargements », where Windows says it is (null: unknown). */
  folder(): string | null {
    const dir = this.ctx.files.knownFolder('downloads');
    return dir ? path.resolve(dir) : null;
  }

  /** Called when the list changed (the sidebar's counter). */
  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  /** The switch (Réglages › Fichiers): on, what is there now is « before » (never proposed). */
  setEnabled(on: boolean): void {
    this.ctx.settings.set(WATCH_SETTING, on);
    if (on) this.snapshot();
    this.start();
    this.emit();
  }

  /** The files directly in the folder (no sub-folder), what they are now. Never when off. */
  private list(): { path: string; name: string; size: number; mtime: number }[] {
    const dir = this.folder();
    if (!dir || !this.enabled()) return [];
    downloadReads.push(dir);
    if (downloadReads.length > 1000) downloadReads.splice(0, 500);
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return [];
    }
    const out: { path: string; name: string; size: number; mtime: number }[] = [];
    for (const name of names) {
      if (SYSTEM.test(name)) continue;
      const full = path.join(dir, name);
      try {
        const s = statSync(full);
        if (s.isFile()) out.push({ path: full, name, size: s.size, mtime: Math.round(s.mtimeMs) });
      } catch {
        // Gone meanwhile.
      }
    }
    return out;
  }

  private rows(): Map<string, DownloadRow> {
    const list = this.ctx.db.prepare(`SELECT * FROM ${this.table}`).all() as DownloadRow[];
    return new Map(list.map((r) => [r.path, r]));
  }

  private put(r: DownloadRow): void {
    this.ctx.db
      .prepare(
        `INSERT INTO ${this.table} (path, name, size, mtime_ms, status, stable_since, sha256, changed_at)
         VALUES (@path, @name, @size, @mtime_ms, @status, @stable_since, @sha256, @changed_at)
         ON CONFLICT (path) DO UPDATE SET name = excluded.name, size = excluded.size, mtime_ms = excluded.mtime_ms,
           status = excluded.status, stable_since = excluded.stable_since, sha256 = excluded.sha256, changed_at = excluded.changed_at`,
      )
      .run({ ...r, changed_at: new Date().toISOString() });
  }

  /** What is in the folder now becomes « before » (files already followed keep their state). */
  private snapshot(): void {
    const rows = this.rows();
    const now = Date.now();
    const files = this.list();
    this.ctx.db.transaction(() => {
      for (const f of files)
        if (!rows.has(f.path) || rows.get(f.path)!.status === 'ranged')
          this.put({
            path: f.path,
            name: f.name,
            size: f.size,
            mtime_ms: f.mtime,
            status: 'baseline',
            stable_since: now,
            sha256: null,
          });
    });
  }

  /** Starts (or stops) following the setting. */
  start(): void {
    this.stopTimer();
    if (this.stopped || !this.enabled() || process.env.TOOLBOX_FICHIERS_NO_AUTO === '1') return;
    this.timer = setInterval(() => void this.poll(), POLL_MS);
    this.timer.unref?.();
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.stopTimer();
    await this.polling?.catch(() => undefined);
  }

  /** One look at the folder (read only). Concurrent calls share it. Off: nothing read. */
  poll(): Promise<void> {
    if (!this.enabled()) return Promise.resolve();
    this.polling ??= this.pollOnce().finally(() => {
      this.polling = null;
    });
    return this.polling;
  }

  private async pollOnce(): Promise<void> {
    const rows = this.rows();
    const files = this.list();
    const now = Date.now();
    const present = new Set(files.map((f) => f.path));
    let proposed = 0;
    let changed = false;
    for (const f of files) {
      if (this.stopped) return;
      if (PARTIAL.test(f.name)) continue;
      const r = rows.get(f.path);
      if (!r) {
        this.put({
          path: f.path,
          name: f.name,
          size: f.size,
          mtime_ms: f.mtime,
          status: 'waiting',
          stable_since: now,
          sha256: null,
        });
        continue;
      }
      const moved = r.size !== f.size || r.mtime_ms !== f.mtime;
      if (r.status !== 'waiting') {
        // Replaced by a new download of the same name: a new arrival.
        if (moved && r.status !== 'baseline') {
          this.put({
            ...r,
            size: f.size,
            mtime_ms: f.mtime,
            status: 'waiting',
            stable_since: now,
            sha256: null,
          });
          changed = true;
        }
        continue;
      }
      if (moved) {
        this.put({ ...r, size: f.size, mtime_ms: f.mtime, stable_since: now });
        continue;
      }
      if (now - r.stable_since < stableMs()) continue;
      // Its fingerprint through the door (never a file « en ligne uniquement »).
      const sha = await this.guard.fingerprintLoose(f.path);
      if (sha === null) continue; // Still locked by the browser (or refused): next time.
      this.put({ ...r, status: 'pending', sha256: sha });
      proposed++;
      changed = true;
    }
    // Gone from the folder (moved, deleted by Thomas): forgotten (the row of a file put away too).
    this.ctx.db.transaction(() => {
      for (const r of rows.values())
        if (!present.has(r.path) && r.status !== 'baseline' && r.status !== 'ranged') {
          this.ctx.db.prepare(`DELETE FROM ${this.table} WHERE path = ?`).run(r.path);
          changed = true;
        }
    });
    if (changed) this.emit();
    if (proposed && this.ctx.settings.get<boolean>(NOTIFY_SETTING) === true) {
      const n = this.pending().length;
      this.ctx.notifications.notify({
        title: 'Fichiers',
        body:
          n > 1 ? `${n} nouveaux téléchargements à ranger` : '1 nouveau téléchargement à ranger',
        path: 'a-ranger',
      });
    }
  }

  /** The downloads proposed in « À ranger » (none when off). */
  pending(): DownloadRow[] {
    if (!this.enabled()) return [];
    return this.ctx.db
      .prepare(`SELECT * FROM ${this.table} WHERE status = 'pending' ORDER BY mtime_ms DESC`)
      .all() as DownloadRow[];
  }

  /** Still changing (being downloaded, or not stable yet). */
  waiting(): number {
    if (!this.enabled()) return 0;
    return (
      this.ctx.db
        .prepare(`SELECT COUNT(*) AS n FROM ${this.table} WHERE status = 'waiting'`)
        .get() as { n: number }
    ).n;
  }

  /** A pending download by its path, or undefined. */
  row(p: string): DownloadRow | undefined {
    return this.ctx.db.prepare(`SELECT * FROM ${this.table} WHERE path = ?`).get(p) as
      DownloadRow | undefined;
  }

  private setStatus(paths: readonly string[], status: DownloadStatus, only?: DownloadStatus): void {
    this.ctx.db.transaction(() => {
      for (const p of paths)
        this.ctx.db
          .prepare(
            `UPDATE ${this.table} SET status = ?, changed_at = ? WHERE path = ?${only ? ' AND status = ?' : ''}`,
          )
          .run(status, new Date().toISOString(), p, ...(only ? [only] : []));
    });
    this.emit();
  }

  /** « Ignorer »: no longer proposed (the file is not touched). */
  ignore(paths: readonly string[]): void {
    this.setStatus(paths, 'ignored', 'pending');
  }

  /** Put away (or sent to the Recycle Bin) by Thomas: no longer proposed. */
  ranged(paths: readonly string[]): void {
    this.setStatus(paths, 'ranged');
  }

  /** « Annuler »: the file is back in Téléchargements (perhaps « nom (2) »): proposed again. */
  back(p: string, size: number, mtimeMs: number, sha256: string | null): void {
    this.put({
      path: p,
      name: path.basename(p),
      size,
      mtime_ms: Math.round(mtimeMs),
      status: 'pending',
      stable_since: Date.now(),
      sha256,
    });
    this.emit();
  }
}
