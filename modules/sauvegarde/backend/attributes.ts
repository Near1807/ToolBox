// v0.54.0, from the retired Fichiers' attributes.ts (ADR 0070): the Windows
// attributes of a folder's entries, read from the DIRECTORY ENUMERATION
// itself — never by opening a file. Only for folders inside OneDrive: there, a
// file « en ligne uniquement » is a placeholder whose content Windows
// downloads as soon as a program reads it. The backup never reads one.
//
// One PowerShell process kept open during a check or a backup, asked one
// folder at a time; .NET's EnumerateFileSystemInfos() fills the attributes
// from FindFirstFile / FindNextFile, without opening any entry.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

const ATTR = {
  DIRECTORY: 0x10,
  REPARSE_POINT: 0x400,
  OFFLINE: 0x1000,
  RECALL_ON_OPEN: 0x40000,
  RECALL_ON_DATA_ACCESS: 0x400000,
} as const;

/** The content is not on this PC: reading (or opening) it would download it. */
export const isOnlineOnly = (attrs: number) =>
  (attrs & (ATTR.RECALL_ON_DATA_ACCESS | ATTR.RECALL_ON_OPEN | ATTR.OFFLINE)) !== 0;

/** Lists a folder's entries' attributes (by name), without opening any of them. */
export interface AttributeReader {
  list(dir: string, timeoutMs: number): Promise<Map<string, number>>;
  close(): void;
}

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
  "      $out.WriteLine('E' + $t + $i.Name + $t + $i.Attributes.value__)",
  '    }',
  '  } catch {',
  "    $out.WriteLine('X' + $t + ($_.Exception.Message -replace '[\\r\\n]+', ' '))",
  '  }',
  "  $out.WriteLine('.')",
  '  $out.Flush()',
  '}',
].join('\n');

/** The path given to .NET: long paths with the \\?\ prefix. */
export function dotNetPath(dir: string): string {
  const abs = path.win32.resolve(dir);
  if (abs.length < 240 || abs.startsWith('\\\\?\\')) return abs;
  return abs.startsWith('\\\\') ? `\\\\?\\UNC\\${abs.slice(2)}` : `\\\\?\\${abs}`;
}

/** Parses the answer for one folder (« E\tname\tattrs » lines, or « X\tmessage »). */
export function parseListing(lines: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of lines) {
    if (line.startsWith('X\t')) throw new Error(line.slice(2) || 'Lecture du dossier impossible');
    if (!line.startsWith('E\t')) continue;
    // Windows forbids control characters (tab included) in a name: the split is safe.
    const [, name, attrs] = line.split('\t');
    if (name) out.set(name, Number(attrs) || 0);
  }
  return out;
}

/** The PowerShell reader (Windows): one process, closed after `idleMs` or by close(). */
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

  list(dir: string, timeoutMs: number): Promise<Map<string, number>> {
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
 * Tests only (TOOLBOX_SAUVEGARDE_FAKE_ONLINE = a regular expression on the
 * name): files whose name matches are « en ligne uniquement ». It reads the
 * folder's names only.
 */
export class FakeOnlineReader implements AttributeReader {
  constructor(private readonly online: RegExp) {}

  async list(dir: string): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const e of await readdir(dir, { withFileTypes: true }))
      out.set(
        e.name,
        e.isDirectory()
          ? ATTR.DIRECTORY
          : this.online.test(e.name)
            ? ATTR.REPARSE_POINT | ATTR.RECALL_ON_DATA_ACCESS | ATTR.OFFLINE
            : 0,
      );
    return out;
  }

  close(): void {}
}
