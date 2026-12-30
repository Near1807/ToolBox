import http from 'node:http';
import type { AddressInfo } from 'node:net';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { openEventStream } from '../../packages/sdk/backend';
import { mountStreamMux, muxChunk } from '../../backend/core/stream-mux';

/** Reads the shared stream until `count` messages came; returns them. */
function readMessages(url: string, count: number): Promise<{ p: string; e: string; d: unknown }[]> {
  return new Promise((resolve, reject) => {
    const got: { p: string; e: string; d: unknown }[] = [];
    const req = http.get(url, (res) => {
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buffer += chunk;
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = /^data: (.*)$/m.exec(frame)?.[1];
          if (/^event: m$/m.test(frame) && data) got.push(JSON.parse(data));
          if (got.length >= count) {
            req.destroy();
            resolve(got);
          }
        }
      });
    });
    req.on('error', (e) => (got.length >= count ? undefined : reject(e)));
  });
}

describe('one shared connection for every stream (ADR 0080)', () => {
  const app = Fastify();
  afterEach(async () => undefined);

  it('carries what each stream route sends, with its path; closes them with the connection', async () => {
    const closed: string[] = [];
    mountStreamMux(app, () => undefined);
    for (const name of ['a', 'b']) {
      app.get(`/api/s/${name}`, { config: { streamTicket: true } }, async (request, reply) => {
        const stream = openEventStream(request, reply);
        stream.onClose(() => closed.push(name));
        stream.send('state', { name });
        setTimeout(() => stream.send('tick', 1), 10);
      });
    }
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as AddressInfo).port;
    const messages = await readMessages(
      `http://127.0.0.1:${port}/api/core/streams?p=/api/s/a&p=/api/s/b&p=/api/nope`,
      5,
    );
    expect(messages).toEqual(
      expect.arrayContaining([
        { p: '/api/s/a', e: 'state', d: { name: 'a' } },
        { p: '/api/s/b', e: 'state', d: { name: 'b' } },
        { p: '/api/nope', e: '_error', d: 'Flux inconnu' },
        { p: '/api/s/a', e: 'tick', d: 1 },
        { p: '/api/s/b', e: 'tick', d: 1 },
      ]),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(closed.sort()).toEqual(['a', 'b']);
    await app.close();
  });

  it('a comment (heartbeat) is not forwarded', () => {
    expect(muxChunk('/x', ': ping\n\n')).toBeNull();
    expect(muxChunk('/x', 'event: e\ndata: {"a":1}\n\n')).toBe('{"p":"/x","e":"e","d":{"a":1}}');
  });
});
