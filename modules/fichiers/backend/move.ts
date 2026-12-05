// v0.53.1 (ADR 0074): a move (or a rename) that NEVER replaces what is at the
// destination — the operation itself refuses, not only a check before it.
// Node's fs.rename replaces an existing file on Windows (MoveFileExW with
// MOVEFILE_REPLACE_EXISTING): between ToolBox's check « the name is free »
// and the rename, another program could create that name and lose it.
//
// Windows: MoveFileExW WITHOUT any flag, called from one PowerShell process
// kept open (P/Invoke through Add-Type: nothing native installed, no new
// dependency). Without MOVEFILE_REPLACE_EXISTING it fails when the
// destination exists (ERROR_ALREADY_EXISTS), for files AND folders; without
// MOVEFILE_COPY_ALLOWED it never copies (another volume: ERROR_NOT_SAME_DEVICE).
// A rename on the same volume keeps the element's identity (its file id) and
// only changes the directory entry: a OneDrive file « en ligne uniquement »
// is not downloaded. Paths are given with the \\?\ prefix (long paths).
// A change of capitals only (« cours.pdf » → « Cours.pdf ») is the same entry
// for Windows: done directly, or through a free temporary name if refused.
//
// Elsewhere (Linux: the tests, the development): a file by link() then
// unlink() (link refuses an existing destination, atomically); a folder
// after a check (ToolBox runs on Windows: documented limit, ADR 0074).
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { link, lstat, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

/** Moves `from` to `to` on the same volume; refuses (EEXIST) when `to` exists. */
export interface NoReplaceMover {
  move(from: string, to: string): Promise<void>;
  close(): void;
}

/**
 * Tests only: called just before the system's move (to create the
 * destination « at the same moment », as another program would).
 */
export const moveHooks: { before?: (from: string, to: string) => void | Promise<void> } = {};

/** An error shaped like Node's (`code`), for the messages of actions.ts. */
function systemError(code: string, message: string): NodeJS.ErrnoException {
  const e = new Error(message) as NodeJS.ErrnoException;
  e.code = code;
  return e;
}

/** Win32 error → the code the screen explains (actions.ts systemMessage). */
export function codeOfWin32(n: number): string {
  if (n === 80 || n === 183) return 'EEXIST';
  if (n === 17) return 'EXDEV';
  if (n === 32 || n === 33) return 'EBUSY';
  if (n === 5) return 'EPERM';
  if (n === 2 || n === 3) return 'ENOENT';
  if (n === 145) return 'ENOTEMPTY';
  return `WIN32_${n}`;
}

/** The path given to MoveFileExW: absolute, backslashes, \\?\ (long paths). */
export function longPath(p: string): string {
  const abs = path.win32.resolve(p);
  if (abs.startsWith('\\\\?\\')) return abs;
  return abs.startsWith('\\\\') ? `\\\\?\\UNC\\${abs.slice(2)}` : `\\\\?\\${abs}`;
}

const sameIgnoringCase = (a: string, b: string) =>
  path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -TypeDefinition @"',
  'using System; using System.Runtime.InteropServices;',
  'public static class ToolBoxMove {',
  '  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]',
  '  static extern bool MoveFileExW(string from, string to, int flags);',
  '  public static int Move(string from, string to) { return MoveFileExW(from, to, 0) ? 0 : Marshal.GetLastWin32Error(); }',
  '}',
  '"@',
  '$enc = New-Object System.Text.UTF8Encoding $false',
  '$in = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $enc)',
  '$out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $enc)',
  '$out.NewLine = [string][char]10',
  'while ($null -ne ($line = $in.ReadLine())) {',
  '  $p = $line.Split([char]9)',
  '  $out.WriteLine([string][ToolBoxMove]::Move($p[0], $p[1]))',
  '  $out.Flush()',
  '}',
].join('\n');

/** Windows: MoveFileExW without REPLACE_EXISTING, in one PowerShell kept open. */
export class WindowsMover implements NoReplaceMover {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private waiting: ((answer: string | Error) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: NodeJS.Timeout | null = null;

  constructor(private readonly idleMs = 60_000) {}

  private start(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child;
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        Buffer.from(SCRIPT, 'utf16le').toString('base64'),
      ],
      { windowsHide: true },
    );
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let at: number;
      while ((at = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, at).trim();
        this.buffer = this.buffer.slice(at + 1);
        const w = this.waiting;
        this.waiting = null;
        w?.(line);
      }
    });
    const fail = (error: Error) => {
      if (this.child === child) this.child = null;
      const w = this.waiting;
      this.waiting = null;
      w?.(error);
    };
    child.on('error', fail);
    child.on('exit', () => fail(new Error('PowerShell s’est arrêté')));
    this.child = child;
    return child;
  }

  /** One MoveFileExW(from, to, 0): 0, or the Win32 error. */
  private call(from: string, to: string): Promise<number> {
    const run = async () => {
      if (this.idle) clearTimeout(this.idle);
      const child = this.start();
      this.buffer = '';
      const answer = await new Promise<string | Error>((resolve) => {
        // The first call compiles the P/Invoke (a few seconds).
        const timer = setTimeout(() => {
          this.waiting = null;
          this.kill();
          resolve(new Error('Windows ne répond pas au déplacement'));
        }, 60_000);
        this.waiting = (a) => {
          clearTimeout(timer);
          resolve(a);
        };
        child.stdin.write(`${longPath(from)}\t${longPath(to)}\n`);
      });
      this.idle = setTimeout(() => this.kill(), this.idleMs);
      this.idle.unref?.();
      if (answer instanceof Error) throw answer;
      const n = Number(answer);
      if (!Number.isInteger(n)) throw new Error(`Réponse inattendue : ${answer}`);
      return n;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async move(from: string, to: string): Promise<void> {
    if (from.includes('\t') || to.includes('\t')) throw systemError('EINVAL', 'Nom invalide');
    await moveHooks.before?.(from, to);
    const n = await this.call(from, to);
    if (n === 0) return;
    // Capitals only, refused as « exists »: through a free temporary name, never replacing.
    if (codeOfWin32(n) === 'EEXIST' && sameIgnoringCase(from, to)) {
      const tmp = path.join(path.dirname(from), `.toolbox-renommage-${process.pid}-${Date.now()}`);
      const a = await this.call(from, tmp);
      if (a !== 0) throw systemError(codeOfWin32(a), `MoveFileEx ${a}`);
      const b = await this.call(tmp, to);
      if (b === 0) return;
      await this.call(tmp, from);
      throw systemError(codeOfWin32(b), `MoveFileEx ${b}`);
    }
    throw systemError(codeOfWin32(n), `MoveFileEx ${n}`);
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

/** Elsewhere than Windows: a file by link + unlink (atomic refusal), a folder after a check. */
export class PosixMover implements NoReplaceMover {
  async move(from: string, to: string): Promise<void> {
    await moveHooks.before?.(from, to);
    const st = await lstat(from);
    if (st.isDirectory()) {
      const taken = await lstat(to).then(
        () => true,
        () => false,
      );
      if (taken && !sameIgnoringCase(from, to)) throw systemError('EEXIST', 'Destination prise');
      await rename(from, to);
      return;
    }
    if (from === to) return;
    await link(from, to); // EEXIST when the destination exists: nothing replaced.
    try {
      await unlink(from);
    } catch (error) {
      await unlink(to).catch(() => undefined);
      throw error;
    }
  }

  close(): void {}
}

/** The mover of this PC. */
export function noReplaceMover(): NoReplaceMover {
  return process.platform === 'win32' ? new WindowsMover() : new PosixMover();
}
