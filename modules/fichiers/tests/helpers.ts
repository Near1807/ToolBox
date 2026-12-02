// v0.52.0: what the tests of « Fichiers » share — a hub with the module loaded
// (its own data folder), a module database for the moved classes.
import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { ModuleContext } from '@hub/sdk/core';
import { createTestHub, loadModuleFolder, type TestHub } from '@hub/sdk/testing';

export const API = '/api/modules/fichiers';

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
      transaction: (fn: () => void) => db.transaction(fn)(),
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
      const s = statSync(full);
      out.push(`${path.relative(dir, full)}|${e.isDirectory() ? 'd' : s.size}|${s.mtimeMs}`);
      if (e.isDirectory()) walk(full);
    }
  };
  walk(dir);
  return out.sort();
}
