// v0.56.2 (ADR 0080): ONE connection per window for every live stream.
// A browser keeps at most 6 connections to the local server; each SSE stream
// holds one for as long as the page is open. With the Timer, the Assistant,
// the tasks and the synchronisation (and the floating window, which shares
// the same 6), they could take them all: every other request then waited,
// and a page only showed a change once left (its streams closed).
//
// Every route declared `streamTicket: true` (module or core) is also kept
// here, by its full path. `GET /api/core/streams?p=<path>&p=<path>` runs each
// of them with a virtual request / reply and forwards what they send on the
// one real connection, as `event: m` / `data: {"p": path, "e": event, "d": data}`.
// The routes themselves do not change; they stay reachable on their own.
import { EventEmitter } from 'node:events';
import type { FastifyInstance } from 'fastify';
import {
  openEventStream,
  type RouteHandler,
  type RouteReply,
  type RouteRequest,
} from '../../packages/sdk/backend';

/** The live streams of the hub, by full path (« /api/modules/timer/events »). */
export class StreamRegistry {
  private readonly handlers = new Map<string, RouteHandler>();

  /** Keeps a stream route (declared `streamTicket: true`) under its full path. */
  add(path: string, handler: RouteHandler): void {
    this.handlers.set(path, handler);
  }

  /** The handler of a stream, or undefined when `path` is not a stream route. */
  get(path: string): RouteHandler | undefined {
    return this.handlers.get(path);
  }
}

/**
 * Turns one SSE chunk written by `openEventStream` (« event: x\ndata: {…}\n\n »)
 * into the message carried on the shared connection; comments (« : ping ») give
 * null: the shared connection has its own.
 */
export function muxChunk(path: string, chunk: string): string | null {
  const event = /^event: (.*)$/m.exec(chunk)?.[1];
  const data = /^data: (.*)$/m.exec(chunk)?.[1];
  if (event === undefined || data === undefined) return null;
  return `{"p":${JSON.stringify(path)},"e":${JSON.stringify(event)},"d":${data}}`;
}

/**
 * Keeps every stream route declared from now on (call it before the other
 * routes) and mounts `GET /api/core/streams` (ticket, like every stream).
 */
export function mountStreamMux(
  app: FastifyInstance,
  onError: (path: string, error: unknown) => void,
): StreamRegistry {
  const registry = new StreamRegistry();
  app.addHook('onRoute', (route) => {
    const config = route.config as { streamTicket?: boolean } | undefined;
    if (
      config?.streamTicket === true &&
      route.method === 'GET' &&
      route.url !== '/api/core/streams'
    )
      registry.add(route.url, route.handler as unknown as RouteHandler);
  });
  app.get<{ Querystring: { p?: string | string[] } }>(
    '/api/core/streams',
    { config: { streamTicket: true } },
    async (request, reply) => {
      const asked = request.query.p;
      const paths = [...new Set(Array.isArray(asked) ? asked : asked ? [asked] : [])];
      const shared = openEventStream(request, reply);
      const closing = new EventEmitter();
      shared.onClose(() => closing.emit('close'));
      for (const path of paths) {
        const handler = registry.get(path);
        if (!handler) {
          shared.send('m', { p: path, e: '_error', d: 'Flux inconnu' });
          continue;
        }
        // Each stream sees its own request and reply; they end with the shared connection.
        const virtualRequest: RouteRequest = {
          params: {},
          query: {},
          body: undefined,
          raw: { on: (_event: 'close', listener: () => void) => closing.on('close', listener) },
        };
        const virtualReply: RouteReply = {
          hijack: () => undefined,
          raw: {
            writeHead: () => undefined,
            write: (chunk: string) => {
              const message = muxChunk(path, chunk);
              if (message !== null) reply.raw.write(`event: m\ndata: ${message}\n\n`);
              return true;
            },
            // A stream that ends on its own: the others go on.
            end: () => undefined,
          },
        };
        try {
          await handler(virtualRequest, virtualReply);
        } catch (error) {
          onError(path, error);
          shared.send('m', { p: path, e: '_error', d: 'Flux indisponible' });
        }
      }
    },
  );
  return registry;
}
