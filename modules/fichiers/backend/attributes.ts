// v0.52.1 (ADR 0070): the Windows attributes of the entries of a folder, read
// from the DIRECTORY ENUMERATION itself — never by opening a file. Only for
// folders inside OneDrive: there, a file « en ligne uniquement » is a
// placeholder whose content Windows downloads as soon as a program reads it
// (RECALL_ON_DATA_ACCESS) or even opens it (RECALL_ON_OPEN). Knowing that
// BEFORE touching a file is the whole point.
//
// Method: one PowerShell process kept open during the scan, asked one folder
// at a time on its standard input. It lists the folder with
// DirectoryInfo.EnumerateFileSystemInfos() — .NET fills Name, Attributes,
// Length and LastWriteTime from the enumeration data (FindFirstFile /
// FindNextFile), without opening any entry — and answers one line per entry.
// No new dependency, nothing native, nothing installed.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';

/** FILE_ATTRIBUTE_* that matter here. */
export const ATTR = {
  READONLY: 0x1,
  HIDDEN: 0x2,
  SYSTEM: 0x4,
  DIRECTORY: 0x10,
  REPARSE_POINT: 0x400,
  OFFLINE: 0x1000,
  RECALL_ON_OPEN: 0x40000,
  PINNED: 0x80000,
  UNPINNED: 0x100000,
  RECALL_ON_DATA_ACCESS: 0x400000,
} as const;

/** The content is not on this PC: reading (or opening) it would download it. */
export const isOnlineOnly = (attrs: number | null | undefined) =>
  attrs !== null &&
  attrs !== undefined &&
  (attrs & (ATTR.RECALL_ON_DATA_ACCESS | ATTR.RECALL_ON_OPEN | ATTR.OFFLINE)) !== 0;

/**
 * v0.52.3: one of Windows' compatibility junctions of the profile (« Ma
 * musique », « Mes images », « Application Data », « Local Settings »…):
 * a folder that is a reparse point AND hidden AND system. Normal: never
 * followed (like every link), but not a problem. Known by its attributes,
 * never by its name alone (a name can be given to anything).
 */
export const isCompatJunction = (attrs: number | null | undefined): boolean => {
  if (attrs === null || attrs === undefined) return false;
  const all = ATTR.DIRECTORY | ATTR.REPARSE_POINT | ATTR.HIDDEN | ATTR.SYSTEM;
  return (attrs & all) === all;
};

/** One entry as the enumeration tells it (nothing opened). */
export interface EnumEntry {
  name: string;
  attrs: number;
  dir: boolean;
  size: number;
  mtimeMs: number;
}

/** Lists a folder with its entries' attributes, without opening any of them. */
export interface AttributeReader {
  list(dir: string, timeoutMs: number): Promise<EnumEntry[]>;
  close(): void;
}

/** 100 ns intervals between 1601-01-01 and 1970-01-01. */
const FILETIME_EPOCH_MS = 11_644_473_600_000;

const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$enc = New-Object System.Text.UTF8Encoding $false',
  '$in = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $enc)',
  '$out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $enc)',
  '$out.NewLine = [string][char]10',
  '$t = [string][char]9',
  'while ($null -ne ($line = $in.ReadLine())) {',
  '  try {',
  '    $d = New-Object System.IO.DirectoryInfo($line)',
  '    foreach ($i in $d.EnumerateFileSystemInfos()) {',
  '      $len = 0',
  '      if ($i -is [System.IO.FileInfo]) { $len = $i.Length }',
  "      $out.WriteLine('E' + $t + $i.Name + $t + $i.Attributes.value__ + $t + $len + $t + $i.LastWriteTimeUtc.ToFileTimeUtc())",
  '    }',
  '  } catch {',
  "    $out.WriteLine('X' + $t + ($_.Exception.Message -replace '[\\r\\n]+', ' '))",
  '  }',
  "  $out.WriteLine('.')",
  '  $out.Flush()',
  '}',
].join('\n');

/** The path given to .NET: long paths with the \\?\ prefix (.NET Framework 4.6.2+). */
export function dotNetPath(dir: string): string {
  const abs = path.win32.resolve(dir);
  if (abs.length < 240 || abs.startsWith('\\\\?\\')) return abs;
  return abs.startsWith('\\\\') ? `\\\\?\\UNC\\${abs.slice(2)}` : `\\\\?\\${abs}`;
}

/** Parses the answer for one folder (lines « E\tname\tattrs\tlength\tfiletime », or « X\tmessage »). */
export function parseListing(lines: readonly string[]): EnumEntry[] {
  const out: EnumEntry[] = [];
  for (const line of lines) {
    if (line.startsWith('X\t')) throw new Error(line.slice(2) || 'Lecture du dossier impossible');
    if (!line.startsWith('E\t')) continue;
    // Windows forbids control characters (tab included) in a name: the split is safe.
    const [, name, attrs, length, filetime] = line.split('\t');
    if (!name) continue;
    const a = Number(attrs);
    out.push({
      name,
      attrs: a,
      dir: (a & ATTR.DIRECTORY) !== 0,
      size: Number(length) || 0,
      mtimeMs: Math.round(Number(filetime) / 10_000 - FILETIME_EPOCH_MS),
    });
  }
  return out;
}

/**
 * The PowerShell reader (Windows): one process, started at the first folder,
 * closed after `idleMs` without a question (or by close()). A folder that does
 * not answer in time kills the process (the next question starts another).
 */
export class PowerShellReader implements AttributeReader {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private lines: string[] = [];
  private waiting: { resolve: (lines: string[]) => void; reject: (e: Error) => void } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: NodeJS.Timeout | null = null;

  constructor(private readonly idleMs = 30_000) {}

  private start(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child;
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true },
    );
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let at: number;
      while ((at = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, at).replace(/\r$/, '');
        this.buffer = this.buffer.slice(at + 1);
        if (line === '.') {
          const done = this.lines;
          this.lines = [];
          const w = this.waiting;
          this.waiting = null;
          w?.resolve(done);
        } else this.lines.push(line);
      }
    });
    const fail = (error: Error) => {
      if (this.child === child) this.child = null;
      const w = this.waiting;
      this.waiting = null;
      w?.reject(error);
    };
    child.on('error', fail);
    child.on('exit', () => fail(new Error('PowerShell s’est arrêté')));
    this.child = child;
    return child;
  }

  list(dir: string, timeoutMs: number): Promise<EnumEntry[]> {
    const run = async () => {
      if (this.idle) clearTimeout(this.idle);
      const child = this.start();
      this.buffer = '';
      this.lines = [];
      const lines = await new Promise<string[]>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.waiting = null;
          this.kill();
          reject(new Error('Dossier qui ne répond pas (OneDrive)'));
        }, timeoutMs);
        this.waiting = {
          resolve: (l) => {
            clearTimeout(timer);
            resolve(l);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
        };
        child.stdin.write(`${dotNetPath(dir)}\n`);
      });
      this.idle = setTimeout(() => this.kill(), this.idleMs);
      this.idle.unref?.();
      return parseListing(lines);
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private kill(): void {
    const child = this.child;
    this.child = null;
    if (!child) return;
    child.stdin.end();
    child.kill();
  }

  close(): void {
    if (this.idle) clearTimeout(this.idle);
    this.kill();
  }
}

/**
 * Tests only (TOOLBOX_FICHIERS_FAKE_ONLINE = a regular expression on the
 * name): a reader that lists with Node and marks the matching files « en
 * ligne uniquement » (RECALL_ON_DATA_ACCESS | OFFLINE). It reads the folder
 * itself only (names), the sizes and dates through lstat of the OTHER files —
 * the scanner must never touch the marked ones.
 */
export class FakeOnlineReader implements AttributeReader {
  constructor(
    private readonly online: RegExp,
    private readonly fs: {
      readdir(dir: string): Promise<{ name: string; isDirectory(): boolean }[]>;
    },
    /** Names simulated as Windows' compatibility junctions (hidden, system, reparse point). */
    private readonly compat?: RegExp,
  ) {}

  async list(dir: string): Promise<EnumEntry[]> {
    const entries = await this.fs.readdir(dir);
    return entries.map((e) => {
      const dirFlag = e.isDirectory() ? ATTR.DIRECTORY : 0;
      const online = !e.isDirectory() && this.online.test(e.name);
      // Tests (v0.52.3): Windows' compatibility junctions, by name.
      const compat = this.compat?.test(e.name) === true;
      return {
        name: e.name,
        attrs: compat
          ? ATTR.DIRECTORY | ATTR.REPARSE_POINT | ATTR.HIDDEN | ATTR.SYSTEM
          : dirFlag | (online ? ATTR.REPARSE_POINT | ATTR.RECALL_ON_DATA_ACCESS | ATTR.OFFLINE : 0),
        dir: e.isDirectory(),
        // What the enumeration of a placeholder tells: its size and date in the cloud.
        size: online ? 4242 : 0,
        mtimeMs: online ? Date.UTC(2026, 0, 1) : 0,
      };
    });
  }

  close(): void {}
}
