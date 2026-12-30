// v0.56.0: ctx.files.list and ctx.files.rename (docs/MODULES.md §5.2): inside
// the module's data folder only, no overwrite unless asked.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createModuleFiles } from '../backend/core/files';
import { createNullHost } from '../backend/core/host';

const setup = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'toolbox-files-'));
  return createModuleFiles({
    moduleId: 'kept',
    modulesDataDir: path.join(root, 'modules'),
    assetsDir: path.join(root, 'assets'),
    getOutputRoot: () => path.join(root, 'out'),
    host: createNullHost(),
    mediaUrl: (p) => `media:${p}`,
  });
};

describe('ctx.files.list / rename', () => {
  it('list: the files of a folder, sorted, without sub-folders; a missing folder is empty', () => {
    const files = setup();
    files.writeFile(files.dataPath('b.json'), '{}');
    files.writeFile(files.dataPath('a.json'), '{}');
    files.writeFile(files.dataPath('sous', 'c.json'), '{}');
    expect(files.list(files.dataDir)).toEqual(['a.json', 'b.json']);
    expect(files.list(files.dataPath('sous'))).toEqual(['c.json']);
    expect(files.list(files.dataPath('absent'))).toEqual([]);
  });

  it('rename: moves inside the folder, refuses to overwrite unless asked, never leaves it', () => {
    const files = setup();
    files.writeFile(files.dataPath('a.json'), 'A');
    files.writeFile(files.dataPath('b.json'), 'B');
    files.rename(files.dataPath('a.json'), files.dataPath('plus', 'a.json'));
    expect(existsSync(files.dataPath('a.json'))).toBe(false);
    expect(readFileSync(files.dataPath('plus', 'a.json'), 'utf8')).toBe('A');
    expect(() =>
      files.rename(files.dataPath('plus', 'a.json'), files.dataPath('b.json')),
    ).toThrow();
    expect(readFileSync(files.dataPath('b.json'), 'utf8')).toBe('B');
    files.rename(files.dataPath('plus', 'a.json'), files.dataPath('b.json'), { replace: true });
    expect(readFileSync(files.dataPath('b.json'), 'utf8')).toBe('A');
    expect(() =>
      files.rename(files.dataPath('b.json'), path.join(files.dataDir, '..', 'x.json')),
    ).toThrow();
    expect(() => files.list(path.join(files.dataDir, '..'))).toThrow();
  });
});
