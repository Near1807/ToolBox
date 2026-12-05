// v0.52.1 (ADR 0070): one door to a file's content. The code of the scan and
// of the screen's routes never reads a file nor hands one to a program
// itself: everything goes through content.ts (contentReadable first).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const backend = path.resolve(import.meta.dirname, '../backend');
const read = (f: string) => readFileSync(path.join(backend, f), 'utf8');

/** What reads a content, or lets a program read it. */
const CONTENT = [
  /\bmediaUrl\s*\(/,
  /\breadFile(Sync)?\s*\(/,
  /\bcreateReadStream\s*\(/,
  /\bfiles\.open\s*\(/,
  /\bopenInVsCode\s*\(/,
  /\bnew ExtractPool\b/,
  /\bhashFiles?\s*\(/,
  /\bopen\s*\(\s*[^)]*,\s*['"]r/,
];

describe('une seule porte vers le contenu des fichiers', () => {
  it.each([
    'scan.ts',
    'scanning.ts',
    'watch.ts',
    'attributes.ts',
    'search-names.ts',
    'text-index.ts',
    'actions.ts',
    'acting.ts',
    'downloads.ts',
    'tidy.ts',
  ])('%s ne lit aucun contenu lui-même', (file) => {
    const code = read(file);
    for (const re of CONTENT) expect(code, `${file} : ${re}`).not.toMatch(re);
  });

  it('index.ts : seul l’ancien dossier du Coffre (données de ToolBox, pas un dossier scanné) est ouvert directement', () => {
    const lines = read('index.ts')
      .split('\n')
      .filter((l) => CONTENT.some((re) => re.test(l)));
    expect(lines.map((l) => l.trim())).toEqual(['await ctx.files.open(dir);']);
    expect(read('index.ts')).toMatch(/const dir = legacy\.folder\(/);
  });

  it('le scan n’importe de walk.ts que des règles sur les noms (rien qui lise un contenu)', () => {
    const imports = /import \{([^}]*)\} from '\.\/walk'/.exec(read('scan.ts'))![1]!;
    expect(
      imports
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .sort(),
    ).toEqual(['isHiddenName', 'isIgnoredFile', 'projectMarker']);
  });

  it('les routes de lecture passent par contentReadable', () => {
    const content = read('content.ts');
    for (const fn of ['previewUrl', 'openFile'])
      expect(content).toMatch(
        new RegExp(`export async function ${fn}[\\s\\S]*?guard\\.contentReadable\\(`),
      );
  });

  it('v0.52.2 : la lecture du contenu passe par contentReadable juste avant chaque lecture', () => {
    const index = read('text-index.ts');
    // One reading only, in readOne, after contentReadable on the same file.
    expect(index.match(/this\.d\.extract\(/g)).toHaveLength(1);
    expect(index).toMatch(
      /async readOne\([\s\S]*?await this\.d\.guard\.contentReadable\(abs\)[\s\S]*?if \(!check\.ok\)[\s\S]*?this\.d\.extract\(abs/,
    );
    // The worker pool is handed to the index only (searching.ts never reads itself).
    const searching = read('searching.ts');
    expect(searching.match(/pool\.run\(/g)).toHaveLength(1);
    expect(searching).toMatch(/extract: \(file, ext\) => pool\.run\(file, ext\)/);
  });

  it('v0.52.4 : empreintes, README et Git lus seulement après contentReadable', () => {
    const labels = read('labels.ts');
    // One read: the fingerprint, after contentReadable on the same file.
    expect(labels.match(/this\.hash\(/g)).toHaveLength(1);
    expect(labels).toMatch(
      /private async fingerprint\([\s\S]*?await this\.d\.guard\.contentReadable\(abs\)[\s\S]*?if \(!check\.ok\)[\s\S]*?this\.hash\(abs\)/,
    );
    for (const re of CONTENT) expect(labels).not.toMatch(re);
    const inside = read('inside.ts');
    expect(inside.match(/readFile\(/g)).toHaveLength(1);
    expect(inside).toMatch(
      /guard\.contentReadable\(file\)[\s\S]*?if \(!check\.ok\)[\s\S]*?readFile\(file\)/,
    );
    // Git: its files checked first (HEAD, logs/HEAD), then each one gitChanges reads.
    expect(inside).toMatch(
      /guard\.contentReadable\(f\)\)\);[\s\S]*?online-only[\s\S]*?readGit\(abs\)/,
    );
    expect(inside).toMatch(
      /gitChanges\(\s*abs,\s*saved,\s*async \(f\) => \(await guard\.contentReadable\(f\)\)\.ok,?\s*\)/,
    );
    const git = read('git.ts');
    expect(git).toMatch(
      /await canRead\(path\.join\(dir, 'index'\)\)[\s\S]*?readFile\(path\.join\(dir, 'index'\)\)/,
    );
    expect(git).toMatch(/await canRead\(file\)[\s\S]*?gitBlobSha\(await readFile\(file\)\)/);
  });
});
