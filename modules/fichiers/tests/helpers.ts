// v0.52.0: what the tests of « Fichiers » share — a hub with the module loaded
// (its own data folder), a module database for the moved classes.
import { lstatSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { MigrationDatabase, ModuleContext } from '@hub/sdk/core';
import { createTestHub, loadModuleFolder, type TestHub } from '@hub/sdk/testing';
import { MIGRATIONS } from '../backend/migrations';

export const API = '/api/modules/fichiers';

// v0.52.1: no automatic scan nor change tracking in the tests (a test turns it on).
process.env.TOOLBOX_FICHIERS_NO_AUTO ??= '1';

export interface FichiersHub {
  hub: TestHub;
  dataDir: string;
  close(): Promise<void>;
}

/** A hub with « Fichiers » (and the modules named in `others`), in `dataDir` or a new folder. */
export async function fichiersHub(
  options: {
    dataDir?: string;
    others?: string[];
    host?: Parameters<typeof createTestHub>[0]['host'];
  } = {},
): Promise<FichiersHub> {
  const dataDir = options.dataDir ?? mkdtempSync(path.join(tmpdir(), 'fichiers-'));
  const root = path.resolve(import.meta.dirname, '../..');
  const modules = [
    await loadModuleFolder(path.join(root, 'fichiers')),
    ...(await Promise.all((options.others ?? []).map((m) => loadModuleFolder(path.join(root, m))))),
  ];
  const hub = await createTestHub({ modules, dataDir, host: options.host, loadExamples: false });
  return { hub, dataDir, close: () => hub.close({ keepData: true }) };
}

/** Calls the API and fails on an error status. */
export async function ok<T>(
  w: FichiersHub,
  method: string,
  url: string,
  body?: unknown,
): Promise<T> {
  const r = await w.hub.request<T>(method, url, body);
  if (r.status >= 400) throw new Error(`${method} ${url} → ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

/**
 * A module context with only a database (in memory) and its prefix: enough
 * for the moved classes that keep an index (inner.ts), tested on their own.
 */
export function memoryContext(prefix = 'fichiers__'): {
  ctx: ModuleContext;
  db: Database.Database;
} {
  const db = new Database(':memory:');
  const ctx = {
    db: {
      prefix,
      table: (name: string) => `${prefix}${name}`,
      prepare: (sql: string) => db.prepare(sql),
      transaction: <T>(fn: () => T): T => db.transaction(fn)(),
    },
  } as unknown as ModuleContext;
  return { ctx, db };
}

/**
 * Every file and folder under `dir`, with its size and modification time:
 * two equal snapshots = nothing written, renamed nor deleted there.
 */
export function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      // lstat: a link (or a junction) is told, never followed.
      const s = lstatSync(full);
      const kind = s.isSymbolicLink() ? 'l' : s.isDirectory() ? 'd' : s.size;
      out.push(`${path.relative(dir, full)}|${kind}|${s.mtimeMs}|${s.mode}`);
      if (s.isDirectory() && !s.isSymbolicLink()) walk(full);
    }
  };
  walk(dir);
  return out.sort();
}

/** Waits until no job of « Fichiers » is queued or running. */
export async function idle(w: FichiersHub, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    const jobs = (
      await w.hub.request<{ status: string }[]>('GET', '/api/core/jobs?module=fichiers')
    ).body;
    if (!jobs.some((j) => j.status === 'queued' || j.status === 'running')) return;
    if (Date.now() > end) throw new Error('Tâches toujours en cours');
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** Every table of « Fichiers » (all its migrations) in an in-memory base: the scan and the search tested on their own. */
export function scanContext(): { ctx: ModuleContext; db: Database.Database } {
  const m = memoryContext();
  const mdb: MigrationDatabase = {
    exec: (sql) => m.db.exec(sql),
    prepare: (sql) => m.db.prepare(sql) as unknown as ReturnType<MigrationDatabase['prepare']>,
    table: (name) => `fichiers__${name}`,
    legacyId: () => {
      throw new Error('non utilisé');
    },
  };
  for (const migration of MIGRATIONS)
    if (typeof migration.up === 'string') m.db.exec(migration.up);
    else migration.up(mdb);
  return m;
}
