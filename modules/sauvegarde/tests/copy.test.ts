// v0.54.0: the copy of one file — temporary name, read back, compared, then in
// place; an old copy replaced only after the check; a file that hangs, is
// locked or changes while it is read is skipped and the target left as it was.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Cancelled, copyFile, diskProblem, Skip, sourceProblem } from '../backend/copy';

const setup = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sauvegarde-copy-'));
  const pc = path.join(dir, 'pc');
  const disk = path.join(dir, 'disk');
  const temp = path.join(disk, 'tmp');
  mkdirSync(pc, { recursive: true });
  mkdirSync(temp, { recursive: true });
  return { pc, disk, temp };
};

describe('copyFile', () => {
  it('copies through a temporary name, then puts the checked copy in place', async () => {
    const { pc, disk, temp } = setup();
    const source = path.join(pc, 'a.txt');
    writeFileSync(source, 'bonjour'.repeat(100_000));
    const target = path.join(disk, 'Projet', 'a.txt');
    const r = await copyFile(source, path.join(temp, '1.tmp'), target);
    expect(readFileSync(target, 'utf8')).toBe(readFileSync(source, 'utf8'));
    expect(r.size).toBe(700_000);
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(readdirSync(temp)).toEqual([]);
  });

  it('replaces an old copy only once the new one is checked', async () => {
    const { pc, disk, temp } = setup();
    const source = path.join(pc, 'a.txt');
    const target = path.join(disk, 'a.txt');
    writeFileSync(target, 'ancienne copie');
    writeFileSync(source, 'version 2');
    // A failure during the read: the old copy is untouched.
    await expect(
      copyFile(source, path.join(temp, '1.tmp'), target, {
        beforeRead: () => {
          throw Object.assign(new Error('EIO'), { code: 'EIO' });
        },
      }),
    ).rejects.toThrow(/Illisible/);
    expect(readFileSync(target, 'utf8')).toBe('ancienne copie');
    expect(readdirSync(temp)).toEqual([]);
    await copyFile(source, path.join(temp, '2.tmp'), target);
    expect(readFileSync(target, 'utf8')).toBe('version 2');
  });

  it('skips a file that does not move any more (no freeze), the target left alone', async () => {
    const { pc, disk, temp } = setup();
    const source = path.join(pc, 'gel.bin');
    writeFileSync(source, 'x');
    const target = path.join(disk, 'gel.bin');
    const started = Date.now();
    const error = await copyFile(source, path.join(temp, '1.tmp'), target, {
      stallMs: 200,
      beforeRead: () => new Promise(() => {}), // never answers
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Skip);
    expect((error as Skip).message).toMatch(/n’avance plus/);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(existsSync(target)).toBe(false);
  });

  it('reports a locked file, never forces it', async () => {
    const { pc, disk, temp } = setup();
    const source = path.join(pc, 'ouvert.docx');
    writeFileSync(source, 'x');
    const error = await copyFile(source, path.join(temp, '1.tmp'), path.join(disk, 'o.docx'), {
      beforeRead: () => {
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      },
    }).catch((e: unknown) => e);
    expect((error as Skip).message).toMatch(/Verrouillé/);
    expect(existsSync(path.join(disk, 'o.docx'))).toBe(false);
  });

  it('refuses a file changed while it was read', async () => {
    const { pc, disk, temp } = setup();
    const source = path.join(pc, 'vivant.txt');
    writeFileSync(source, 'avant');
    let once = true;
    const error = await copyFile(source, path.join(temp, '1.tmp'), path.join(disk, 'v.txt'), {
      beforeRead: () => {
        if (once) writeFileSync(source, 'pendant la copie, plus long');
        once = false;
      },
    }).catch((e: unknown) => e);
    expect((error as Skip).message).toMatch(/Modifié pendant la copie/);
    expect(existsSync(path.join(disk, 'v.txt'))).toBe(false);
  });

  it('stops on « Annuler » and leaves nothing half written', async () => {
    const { pc, disk, temp } = setup();
    const source = path.join(pc, 'a.txt');
    writeFileSync(source, 'x');
    const controller = new AbortController();
    controller.abort();
    await expect(
      copyFile(source, path.join(temp, '1.tmp'), path.join(disk, 'a.txt'), {
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(Cancelled);
    expect(readdirSync(temp)).toEqual([]);
  });

  it('handles paths longer than 260 characters', async () => {
    const { pc, disk, temp } = setup();
    const deep = path.join(pc, ...Array.from({ length: 12 }, (_, i) => `dossier-assez-long-${i}`));
    mkdirSync(deep, { recursive: true });
    const source = path.join(deep, 'fichier au nom lui aussi plutôt long.txt');
    writeFileSync(source, 'profond');
    const target = path.join(disk, ...path.relative(pc, source).split(path.sep));
    expect(target.length).toBeGreaterThan(260);
    await copyFile(source, path.join(temp, '1.tmp'), target);
    expect(readFileSync(target, 'utf8')).toBe('profond');
  });

  it('says what an error means', () => {
    expect(sourceProblem({ code: 'EACCES' })).toMatch(/Verrouillé ou accès refusé/);
    expect(sourceProblem({ code: 'ENOENT' })).toMatch(/Disparu/);
    expect(diskProblem({ code: 'ENOSPC' })).toMatch(/Plus de place/);
    expect(diskProblem({ code: 'EFBIG' })).toMatch(/FAT32/);
  });
});
