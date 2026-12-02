// v0.52.0 (moved from index.ts, ADR 0069): opening in VS Code.
// A file of code is never handed to Windows' associated application (which may
// RUN it, v0.47.1): VS Code, at its project and at its line (v0.51.0).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { HttpError } from '@hub/sdk/core';

/** VS Code's program, when it is installed (Windows' usual places), else null. */
export function findVsCode(env: NodeJS.ProcessEnv = process.env): string | null {
  const candidates = [
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'Microsoft VS Code', 'Code.exe'),
    env['ProgramFiles(x86)'] &&
      path.join(env['ProgramFiles(x86)'], 'Microsoft VS Code', 'Code.exe'),
  ].filter((p): p is string => Boolean(p));
  return candidates.find((p) => existsSync(p)) ?? null;
}

/**
 * The arguments for VS Code: `target` alone, or — a file inside a project —
 * the project's folder, then `-g file:line` (positioned on its line).
 */
export function vsCodeArgs(
  target: string,
  at?: { folder: string; line?: number | null },
): string[] {
  return at && at.folder !== target
    ? [at.folder, '-g', at.line ? `${target}:${at.line}` : target]
    : [target];
}

/**
 * Starts VS Code on `target` (never waits for it). A program that cannot
 * start never stops ToolBox: an error thrown at once (Windows: « spawn
 * UNKNOWN ») is a clear refusal (409), a later one is only given to `warn`.
 */
export function openInVsCode(
  target: string,
  at: { folder: string; line?: number | null } | undefined,
  warn: (message: string) => void,
  exe: string | null = findVsCode(),
): { ok: true; args: string[] } {
  if (!exe) throw new HttpError(404, 'VS Code n’est pas installé');
  const args = vsCodeArgs(target, at);
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(exe, args, { detached: true, stdio: 'ignore' });
  } catch (error) {
    throw new HttpError(409, `VS Code n’a pas pu démarrer (${(error as Error).message})`);
  }
  child.on('error', (error) => warn(`VS Code : ${String(error)}`));
  child.unref();
  return { ok: true, args };
}
