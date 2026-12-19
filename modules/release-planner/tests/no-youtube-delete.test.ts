// ToolBox never deletes anything on YouTube (ADR 0077): no module's backend may
// send a DELETE request, and the YouTube client has no delete function.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as client from '../backend/youtube';

const MODULES = path.resolve(import.meta.dirname, '../..');

/** Every .ts file under a module's backend folder. */
function* backendFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* backendFiles(full);
    else if (name.endsWith('.ts')) yield full;
  }
}

describe('no deletion on YouTube', () => {
  it('the YouTube client has no delete function', () => {
    expect(Object.keys(client).filter((name) => /delete/i.test(name))).toEqual([]);
  });

  it('no module backend sends a DELETE request or calls videos.delete', () => {
    const offenders: string[] = [];
    for (const module of readdirSync(MODULES)) {
      const backend = path.join(MODULES, module, 'backend');
      try {
        statSync(backend);
      } catch {
        continue;
      }
      for (const file of backendFiles(backend)) {
        const code = readFileSync(file, 'utf8');
        if (/method:\s*['"]DELETE['"]|deleteVideo|videos\.delete/.test(code)) {
          offenders.push(path.relative(MODULES, file));
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
