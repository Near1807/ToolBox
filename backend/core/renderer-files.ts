// v0.53.2: the interface (build/renderer, a few MB) served from memory.
// Read once, synchronously, when the server is built; then every request for
// the page or one of its files is answered without touching the disk. Why:
// in v0.53.1, when Node's pool of threads (file reads, stat…) was full of
// calls that never came back (a folder that does not answer), the page,
// served by @fastify/static through that pool, never came — a black window
// while the engine kept running. Never again: the page does not depend on
// the pool. Media files (reply.sendFile) still go through @fastify/static.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';

/** One file of the interface, ready to send. */
export interface RendererFile {
  body: Buffer;
  type: string;
  /** index.html: never kept by the browser (a new version must show at once). */
  cache: string;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
};

/** Beyond this, a file is not kept in memory (none is that big in the interface). */
const MAX_FILE = 32 * 1024 * 1024;

/**
 * Every file of the built interface, by its URL path (« / » for index.html).
 * Synchronous on purpose: done once at start, before the server listens.
 */
export function loadRendererFiles(dir: string): Map<string, RendererFile> {
  const files = new Map<string, RendererFile>();
  const walk = (abs: string, rel: string) => {
    for (const name of readdirSync(abs)) {
      const full = path.join(abs, name);
      const url = `${rel}/${name}`;
      const st = statSync(full);
      if (st.isDirectory()) walk(full, url);
      else if (st.isFile() && st.size <= MAX_FILE) {
        const ext = path.extname(name).toLowerCase();
        files.set(url, {
          body: readFileSync(full),
          type: TYPES[ext] ?? 'application/octet-stream',
          cache: ext === '.html' ? 'no-cache' : 'public, max-age=0',
        });
      }
    }
  };
  walk(dir, '');
  const index = files.get('/index.html');
  if (index) files.set('/', index);
  return files;
}

/**
 * Serves the interface from memory: GET / and GET /<file>; anything else
 * outside /api answers 404 (never index.html in place of a missing file).
 * `onPage` is told each time the page itself (index.html) is sent.
 */
export function registerRendererFiles(
  app: FastifyInstance,
  files: Map<string, RendererFile>,
  onPage?: () => void,
): void {
  const send = (url: string) => {
    const file = files.get(url);
    if (!file) return null;
    if (url === '/' || url === '/index.html') onPage?.();
    return file;
  };
  app.get('/', (_request, reply) => {
    const file = send('/');
    if (!file) return reply.code(404).send({ error: 'Interface introuvable' });
    return reply.type(file.type).header('cache-control', file.cache).send(file.body);
  });
  app.get('/*', (request, reply) => {
    const url = decodeURIComponent((request.url.split('?')[0] ?? '').replace(/\/+$/, ''));
    const file = url.startsWith('/api/') ? null : send(url);
    if (!file) return reply.code(404).send({ error: 'Fichier introuvable' });
    return reply.type(file.type).header('cache-control', file.cache).send(file.body);
  });
}
