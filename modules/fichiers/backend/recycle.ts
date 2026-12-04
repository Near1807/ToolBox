// v0.53.0 (ADR 0073): « Annuler » a « Mettre à la Corbeille » — the element
// comes back from Windows' Recycle Bin to where it was, by Windows itself
// (the Shell's « Restaurer » verb on that item), never by a copy. Found by
// its original path, read in the Recycle Bin's own « $I » record (not a file
// of Thomas's); the most recent deletion since the action. When Windows does
// not do it, nothing else is tried: « Annuler » opens the Recycle Bin, with
// the element named.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import path from 'node:path';

/** What a restoration gave. */
export type RestoreOutcome = 'restored' | 'not-found' | 'taken' | 'failed' | 'unavailable';

export interface RecycleBin {
  /** Puts `target` back from the Recycle Bin (deleted at `since` or after). */
  restore(target: string, since: Date): Promise<RestoreOutcome>;
  /** Opens Windows' Recycle Bin (« Annuler » not possible automatically). */
  open(): boolean;
}

/** PowerShell, the original path given in base64 (never pasted in the script). */
function restoreScript(target: string, since: Date): string {
  const b64 = Buffer.from(target, 'utf8').toString('base64');
  // FILETIME: 100 ns since 1601-01-01.
  const fileTime = (BigInt(since.getTime()) + 11644473600000n) * 10000n;
  return `
$ErrorActionPreference = 'Stop'
$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
$since = [DateTime]::FromFileTimeUtc(${fileTime.toString()})
$sh = New-Object -ComObject Shell.Application
$bin = $sh.Namespace(10)
$best = $null; $bestTime = [DateTime]::MinValue
foreach ($i in $bin.Items()) {
  try {
    $r = $i.Path
    $leaf = Split-Path $r -Leaf
    if (-not $leaf.StartsWith('$R')) { continue }
    $ifile = Join-Path (Split-Path $r -Parent) ('$I' + $leaf.Substring(2))
    if (-not (Test-Path -LiteralPath $ifile)) { continue }
    $b = [IO.File]::ReadAllBytes($ifile)
    $ver = [BitConverter]::ToInt64($b, 0)
    $time = [DateTime]::FromFileTimeUtc([BitConverter]::ToInt64($b, 16))
    if ($ver -eq 2) {
      $n = [BitConverter]::ToInt32($b, 24)
      $orig = [Text.Encoding]::Unicode.GetString($b, 28, [Math]::Max(0, ($n - 1) * 2))
    } else {
      $orig = [Text.Encoding]::Unicode.GetString($b, 24, 520).TrimEnd([char]0)
    }
    if ($orig -ieq $target -and $time -ge $since -and $time -gt $bestTime) { $best = $i; $bestTime = $time }
  } catch { continue }
}
if ($null -eq $best) { 'not-found'; exit }
if (Test-Path -LiteralPath $target) { 'taken'; exit }
try { $best.InvokeVerb('undelete') } catch { }
for ($k = 0; $k -lt 20 -and -not (Test-Path -LiteralPath $target); $k++) { Start-Sleep -Milliseconds 250 }
if (-not (Test-Path -LiteralPath $target)) {
  foreach ($v in $best.Verbs()) {
    if (($v.Name -replace '&', '') -match '^(Restore|Restaurer)$') { $v.DoIt(); break }
  }
  for ($k = 0; $k -lt 20 -and -not (Test-Path -LiteralPath $target); $k++) { Start-Sleep -Milliseconds 250 }
}
if (Test-Path -LiteralPath $target) { 'restored' } else { 'failed' }
`;
}

function powershell(script: string, timeoutMs = 30_000): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      { windowsHide: true },
    );
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(out.trim().split(/\r?\n/).pop() ?? null);
    });
  });
}

/** Windows' Recycle Bin (the Shell, through PowerShell 5.1). */
export const windowsRecycleBin: RecycleBin = {
  async restore(target, since) {
    // The Recycle Bin keeps the LONG path (« C:\\Users\\runneradmin\\… »): a short
    // 8.3 form (« RUNNER~1 ») of the folder is made long first (the folder exists).
    const dir = await realpath(path.dirname(target)).catch(() => path.dirname(target));
    const answer = await powershell(restoreScript(path.join(dir, path.basename(target)), since));
    if (answer === 'restored' || answer === 'not-found' || answer === 'taken') return answer;
    return answer === null ? 'unavailable' : 'failed';
  },
  open() {
    spawn('explorer.exe', ['shell:RecycleBinFolder'], { detached: true, stdio: 'ignore' }).unref();
    return true;
  },
};

/**
 * Tests (TOOLBOX_FICHIERS_FAKE_BIN): the test host's « Recycle Bin » moves an
 * element into this folder with a « <n>.json » record { orig, at }; this puts
 * it back the same way (rename), the most recent one first.
 */
export function fakeRecycleBin(dir: string): RecycleBin {
  return {
    restore(target, since) {
      if (!existsSync(dir)) return Promise.resolve('not-found');
      const records = readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => ({
          file: f,
          ...(JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { orig: string; at: number }),
        }))
        .filter((r) => r.orig === target && r.at >= since.getTime() && !r.file.startsWith('done-'))
        .sort((a, b) => b.at - a.at);
      const best = records[0];
      if (!best) return Promise.resolve('not-found');
      if (existsSync(target)) return Promise.resolve('taken');
      const item = path.join(dir, best.file.replace(/\.json$/, ''));
      renameSync(item, target);
      renameSync(path.join(dir, best.file), path.join(dir, `done-${best.file}`));
      return Promise.resolve('restored');
    },
    open: () => false,
  };
}

/** The Recycle Bin of this PC: Windows', a test's, or none (« Annuler » then explains). */
export function recycleBin(): RecycleBin {
  const fake = process.env.TOOLBOX_FICHIERS_FAKE_BIN;
  if (fake) return fakeRecycleBin(fake);
  if (process.platform === 'win32') return windowsRecycleBin;
  return { restore: () => Promise.resolve('unavailable'), open: () => false };
}
