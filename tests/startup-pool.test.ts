// v0.53.2: the black window of v0.53.1. When every thread of Node's pool
// (libuv: file reads, stat…) is stuck (a folder that never answers: OneDrive
// offline, a sleeping disk), the event loop still turns (logs, scheduled
// tasks) but a page served by reading the disk never comes: the window stays
// on an empty document. The page must come anyway: the interface is served
// from memory (backend/core/renderer-files.ts), never through the pool.
import { mkdtempSync, mkdirSync, openSync, closeSync, writeFileSync, constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHost } from '@hub/sdk/testing';
import { startServer, type RunningServer } from '../backend/server';

/**
 * Fills Node's pool with reads that wait forever: an open() of a named pipe
 * with no writer blocks one pool thread until someone opens it for writing.
 */
function stuckPool(dir: string, count: number) {
  const fifos = Array.from({ length: count }, (_, i) => {
    const f = path.join(dir, `bouchon-${i}`);
    execFileSync('mkfifo', [f]);
    return f;
  });
  const readers = fifos.map((f) => open(f, 'r').then((h) => h.close()));
  let released = 0;
  /** Unblocks every stuck thread (one writer per pipe, as each reader starts). */
  const release = async () => {
    const left = new Set(fifos);
    while (left.size) {
      for (const f of [...left]) {
        try {
          closeSync(openSync(f, constants.O_WRONLY | constants.O_NONBLOCK));
          left.delete(f);
          released++;
        } catch {
          // Its reader has not started yet (queued behind the others).
        }
      }
      await new Promise((r) => setTimeout(r, 5));
    }
    await Promise.all(readers);
    return released;
  };
  return { release };
}

const within = <T>(p: Promise<T>, ms: number) =>
  Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`pas de réponse en ${ms} ms`)), ms),
    ),
  ]);

describe.skipIf(process.platform === 'win32')('page principale, pool de Node bloqué', () => {
  let server: RunningServer;
  let work: string;

  beforeAll(async () => {
    work = mkdtempSync(path.join(tmpdir(), 'toolbox-pool-'));
    const renderer = path.join(work, 'renderer');
    mkdirSync(path.join(renderer, 'assets'), { recursive: true });
    writeFileSync(
      path.join(renderer, 'index.html'),
      '<!doctype html><html><head><title>ToolBox</title></head><body><div id="root"></div></body></html>',
    );
    writeFileSync(path.join(renderer, 'assets', 'index-abc.js'), 'console.log("ok")');
    server = await startServer({
      dataDir: path.join(work, 'data'),
      token: 'jeton',
      appVersion: '0.0.0-test',
      host: createTestHost(),
      modules: [],
      assetsRoot: path.resolve(import.meta.dirname, '../modules'),
      rendererDir: renderer,
    });
  });

  afterAll(async () => {
    await server?.close();
  });

  it('index.html et ses fichiers arrivent même quand tous les threads du pool attendent', async () => {
    // More stuck reads than any pool (4 by default, 16 in ToolBox).
    const pool = stuckPool(work, 64);
    try {
      const page = await within(fetch(`${server.url}/`), 3000);
      expect(page.status).toBe(200);
      expect(page.headers.get('content-type')).toMatch(/^text\/html/);
      expect(await page.text()).toContain('<div id="root">');
      const js = await within(fetch(`${server.url}/assets/index-abc.js`), 3000);
      expect(js.status).toBe(200);
      expect(js.headers.get('content-type')).toMatch(/javascript/);
      // An unknown file: 404, never index.html.
      expect((await within(fetch(`${server.url}/nope.js`), 3000)).status).toBe(404);
    } finally {
      expect(await pool.release()).toBe(64);
    }
  });
});
