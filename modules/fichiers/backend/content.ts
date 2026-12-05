// v0.52.1 (ADR 0070): THE ONLY door to a file's content. Everything in
// « Fichiers » that reads a file, or hands it to a program that will (a
// preview's URL, Windows' application, VS Code, the text reader), goes through
// contentReadable() first — a test checks no other file of the module does.
//
// contentReadable() refuses a file « en ligne uniquement » (OneDrive): its
// attributes are read LIVE from its folder's enumeration (attributes.ts),
// never from the file, never from the base (it may have changed since the
// scan). « Ouvrir quand même » hands it to Windows only on Thomas's click:
// then Windows downloads it, not ToolBox.
import { tmpdir } from 'node:os';
import path from 'node:path';
import { HttpError, isRunnable, type FileProvenance, type ModuleContext } from '@hub/sdk/core';
import { languageOfExt, extOf } from '../shared/kinds';
import { isOnlineOnly, type AttributeReader, type EnumEntry } from './attributes';
import { ExtractPool } from './extract-pool';
import { hashFile } from './hash';
import { openInVsCode } from './open';
import { isInside } from './places';
import { DEFAULT_DIR_TIMEOUT_MS, nodeScanFs, type ScanFs, type ScanRoot } from './scan';

export type Unreadable = 'online-only' | 'missing' | 'outside' | 'link' | 'hidden' | 'not-file';

export type ContentCheck = { ok: true } | { ok: false; reason: Unreadable; message: string };

const MESSAGE: Record<Unreadable, string> = {
  'online-only': 'Ce fichier est seulement sur OneDrive. L’ouvrir le téléchargera.',
  missing: 'Fichier introuvable : il a été déplacé ou supprimé depuis le scan.',
  outside: 'Ce fichier n’est dans aucun dossier scanné.',
  link: 'Lien ou jonction : jamais suivi par ToolBox.',
  hidden: 'Ce dossier est masqué (« Ne pas afficher ni scanner »).',
  'not-file': 'Ce n’est pas un fichier.',
};

const refuse = (reason: Unreadable): ContentCheck => ({
  ok: false,
  reason,
  message: MESSAGE[reason],
});

const sameName = (a: string, b: string) =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

export class ContentGuard {
  /** Every check made (tests: the spy on content reads). */
  readonly checks: { path: string; ok: boolean }[] = [];
  private readonly fs: ScanFs;

  constructor(
    private readonly deps: {
      roots: () => ScanRoot[];
      hidden: (rootId: string) => string[];
      attributes: () => AttributeReader | null;
      fs?: ScanFs;
    },
  ) {
    this.fs = deps.fs ?? nodeScanFs;
  }

  /** May ToolBox read (or let a program read) this file's content without downloading anything? */
  async contentReadable(file: string): Promise<ContentCheck> {
    const result = await this.check(path.resolve(file));
    this.checks.push({ path: file, ok: result.ok });
    if (this.checks.length > 1000) this.checks.splice(0, 500);
    return result;
  }

  private async check(abs: string): Promise<ContentCheck> {
    const root = this.deps.roots().find((r) => isInside(abs, r.path));
    if (!root) return refuse('outside');
    const rel = path.relative(root.path, abs).split(path.sep).join('/');
    if (this.deps.hidden(root.id).some((h) => rel === h || rel.startsWith(`${h}/`)))
      return refuse('hidden');
    const reader = root.oneDrive ? this.deps.attributes() : null;
    if (reader) {
      // Its folder's enumeration: the file itself is not opened.
      let entries;
      try {
        entries = await reader.list(path.dirname(abs), DEFAULT_DIR_TIMEOUT_MS);
      } catch {
        return refuse('missing');
      }
      const entry = entries.find((e) => sameName(e.name, path.basename(abs)));
      if (!entry) return refuse('missing');
      if (entry.dir) return refuse('not-file');
      if (isOnlineOnly(entry.attrs)) return refuse('online-only');
    }
    try {
      const st = await this.fs.lstat(abs);
      if (st.isSymbolicLink()) return refuse('link');
      if (!st.isFile()) return refuse('not-file');
    } catch {
      return refuse('missing');
    }
    return { ok: true };
  }

  /**
   * v0.53.0 (ADR 0073): an entry as its folder's enumeration tells it LIVE,
   * for a scanned folder in OneDrive (nothing opened: never a download).
   * `undefined`: not in OneDrive (lstat tells it); `null`: not there.
   */
  async liveEntry(abs: string): Promise<EnumEntry | null | undefined> {
    const root = this.deps.roots().find((r) => isInside(abs, r.path));
    const reader = root?.oneDrive ? this.deps.attributes() : null;
    if (!reader) return undefined;
    const entries = await reader.list(path.dirname(abs), DEFAULT_DIR_TIMEOUT_MS);
    return entries.find((e) => sameName(e.name, path.basename(abs))) ?? null;
  }

  /**
   * v0.53.1 (ADR 0074): the door to a file OUTSIDE the scanned folders that
   * ToolBox may tidy (a download, a file sent by Windows). Same rules as
   * contentReadable: a real file (never a link), never « en ligne uniquement »
   * — read LIVE from its folder's enumeration, the file itself not opened.
   */
  async looseReadable(file: string): Promise<ContentCheck> {
    const abs = path.resolve(file);
    const result = await this.checkLoose(abs);
    this.checks.push({ path: file, ok: result.ok });
    if (this.checks.length > 1000) this.checks.splice(0, 500);
    return result;
  }

  private async checkLoose(abs: string): Promise<ContentCheck> {
    const reader = this.deps.attributes();
    if (reader) {
      let entries;
      try {
        entries = await reader.list(path.dirname(abs), DEFAULT_DIR_TIMEOUT_MS);
      } catch {
        return refuse('missing');
      }
      const entry = entries.find((e) => sameName(e.name, path.basename(abs)));
      if (!entry) return refuse('missing');
      if (entry.dir) return refuse('not-file');
      if (isOnlineOnly(entry.attrs)) return refuse('online-only');
    }
    try {
      const st = await this.fs.lstat(abs);
      if (st.isSymbolicLink()) return refuse('link');
      if (!st.isFile()) return refuse('not-file');
    } catch {
      return refuse('missing');
    }
    return { ok: true };
  }

  /** A loose file's fingerprint (sha256), after its door; null when refused or still locked. */
  async fingerprintLoose(file: string): Promise<string | null> {
    if (!(await this.looseReadable(file)).ok) return null;
    return hashFile(file).catch(() => null);
  }

  /** A scanned file's fingerprint (sha256), after contentReadable; null when refused. */
  async fingerprintScanned(file: string): Promise<string | null> {
    if (!(await this.contentReadable(file)).ok) return null;
    return hashFile(file).catch(() => null);
  }

  /**
   * Where a loose file was downloaded from (Windows' « Mark of the Web »,
   * metadata only), after its door: never for a file « en ligne uniquement ».
   */
  async provenanceLoose(
    file: string,
    read: (file: string) => FileProvenance | null,
  ): Promise<FileProvenance | null> {
    if (!(await this.looseReadable(file)).ok) return null;
    return read(file);
  }

  /** Throws the refusal (409, with its reason for the screen). */
  async require(file: string): Promise<void> {
    const c = await this.contentReadable(file);
    if (!c.ok) throw new HttpError(409, c.message);
  }
}

/** What the screen shows for a file: a reader's URL, or why not. */
export type PreviewDto =
  { ok: true; url: string } | { ok: false; reason: Unreadable; message: string };

/** A preview's URL (signed for this file only), only if its content is readable. */
export async function previewUrl(
  ctx: ModuleContext,
  guard: ContentGuard,
  file: string,
): Promise<PreviewDto> {
  const c = await guard.contentReadable(file);
  if (!c.ok) return c;
  return { ok: true, url: ctx.files.mediaUrl(file) };
}

/**
 * « Ouvrir »: a file of code goes to VS Code (never to Windows' application,
 * which may RUN it); a program only after the question that names it
 * (`runnable`); a file « en ligne uniquement » only after « Ouvrir quand même »
 * (`download`: Windows downloads it, never ToolBox).
 */
export async function openFile(
  ctx: ModuleContext,
  guard: ContentGuard,
  file: string,
  options: { runnable?: boolean; download?: boolean; vscode?: string | null },
): Promise<{ ok: true; with: 'app' | 'vscode' }> {
  const c = await guard.contentReadable(file);
  if (!c.ok && !(c.reason === 'online-only' && options.download === true))
    throw new HttpError(409, c.message);
  const name = path.basename(file);
  if (languageOfExt(extOf(name)) !== null) {
    if (!options.vscode)
      throw new HttpError(
        409,
        'Un fichier de code ne s’ouvre pas avec Windows (il pourrait s’exécuter) : utilise l’aperçu, ou installe VS Code.',
      );
    openInVsCode(file, undefined, (m) => ctx.logger.warn(m), options.vscode);
    return { ok: true, with: 'vscode' };
  }
  if (isRunnable(name) && options.runnable !== true)
    throw new HttpError(409, `« ${name} » est un programme : confirmation nécessaire`);
  await ctx.files.open(file, { runnable: options.runnable === true });
  return { ok: true, with: 'app' };
}

/** A folder in the Explorer: nothing of its files is read. */
export async function openFolder(
  ctx: ModuleContext,
  folder: string,
): Promise<{ ok: true; with: 'app' }> {
  await ctx.files.open(folder);
  return { ok: true, with: 'app' };
}

/** A project (a folder) in VS Code: its files are read by VS Code — never a OneDrive folder's. */
export function openFolderInVsCode(
  ctx: ModuleContext,
  folder: string,
  oneDrive: boolean,
  vscode: string | null,
): { ok: true } {
  if (oneDrive)
    throw new HttpError(
      409,
      'Ce projet est dans OneDrive : VS Code y lirait des fichiers peut-être « en ligne uniquement ». Ouvre-le depuis l’Explorateur.',
    );
  openInVsCode(folder, undefined, (m) => ctx.logger.warn(m), vscode);
  return { ok: true };
}

/**
 * The text reader (moved from the Coffre), checked by the packaged app's
 * smoke test: a file of the TEMPORARY folder only for now (the search, v0.52.2,
 * will read the scanned files through contentReadable).
 */
export class TextProbe {
  private pool: ExtractPool | null = null;

  run(file: unknown) {
    if (typeof file !== 'string' || !isInside(file, tmpdir()))
      throw new HttpError(400, 'Seul un fichier du dossier temporaire peut être lu ici');
    this.pool ??= new ExtractPool();
    return this.pool.run(file, path.extname(file).slice(1).toLowerCase());
  }

  async stop(): Promise<void> {
    await this.pool?.stop();
  }
}
