// v0.52.1 (ADR 0070): the PowerShell reader on a REAL Windows (the CI): names
// (accents, emoji), sizes, dates and attributes from the folder's enumeration,
// a long path, a folder refused, one process for several folders. And the
// Windows identity (NTFS file number + volume) kept across a rename and a move.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ATTR, isCompatJunction, isOnlineOnly, PowerShellReader } from '../backend/attributes';

describe.runIf(process.platform === 'win32')('Windows : attributs et identité', () => {
  it('PowerShell lit noms, tailles, dates et attributs par dossier, sans ouvrir les fichiers', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fichiers-attr-'));
    writeFileSync(path.join(dir, 'été 🎉.txt'), 'bonjour');
    writeFileSync(path.join(dir, 'caché.txt'), 'x');
    execFileSync('attrib', ['+h', path.join(dir, 'caché.txt')]);
    mkdirSync(path.join(dir, 'Sous-dossier'));
    const segment = 'dossier-au-nom-assez-long-pour-depasser-la-limite-0123456789';
    const long = path.join(dir, segment, segment, segment, segment, segment);
    mkdirSync(long, { recursive: true });
    writeFileSync(path.join(long, 'au-bout.txt'), 'au bout du chemin');

    const reader = new PowerShellReader();
    try {
      const entries = await reader.list(dir, 30_000);
      const byName = new Map(entries.map((e) => [e.name, e]));
      const ete = byName.get('été 🎉.txt')!;
      expect(ete.size).toBe(7);
      expect(Math.abs(ete.mtimeMs - statSync(path.join(dir, 'été 🎉.txt')).mtimeMs)).toBeLessThan(
        2,
      );
      expect(ete.dir).toBe(false);
      expect(isOnlineOnly(ete.attrs)).toBe(false);
      expect(byName.get('caché.txt')!.attrs & ATTR.HIDDEN).toBe(ATTR.HIDDEN);
      expect(byName.get('Sous-dossier')!.dir).toBe(true);
      // The same process, a second folder: a path over 260 characters.
      expect(long.length).toBeGreaterThan(260);
      const deep = await reader.list(long, 30_000);
      expect(deep.map((e) => [e.name, e.size])).toEqual([['au-bout.txt', 17]]);
      await expect(reader.list(path.join(dir, 'absent'), 30_000)).rejects.toThrow();
      // After an error, it still answers.
      expect((await reader.list(dir, 30_000)).length).toBe(entries.length);
    } finally {
      reader.close();
    }
  }, 60_000);

  it('identité Windows (numéro NTFS + volume) : la même après un renommage et un déplacement', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fichiers-id-'));
    mkdirSync(path.join(dir, 'A'));
    mkdirSync(path.join(dir, 'B'));
    const first = path.join(dir, 'A', 'rapport.txt');
    writeFileSync(first, 'r');
    const before = statSync(first, { bigint: true });
    expect(before.ino).toBeGreaterThan(0n);
    renameSync(first, path.join(dir, 'A', 'rapport final.txt'));
    renameSync(path.join(dir, 'A', 'rapport final.txt'), path.join(dir, 'B', 'rapport final.txt'));
    const after = statSync(path.join(dir, 'B', 'rapport final.txt'), { bigint: true });
    expect(after.ino).toBe(before.ino);
    expect(after.dev).toBe(before.dev);
  });

  it('jonction de compatibilité (v0.52.3) : cachée + système reconnue ; une jonction ordinaire ne l’est pas', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fichiers-compat-'));
    mkdirSync(path.join(dir, 'cible'));
    symlinkSync(path.join(dir, 'cible'), path.join(dir, 'Ma musique'), 'junction');
    symlinkSync(path.join(dir, 'cible'), path.join(dir, 'ordinaire'), 'junction');
    // The attributes Windows gives its own compatibility junctions (on the link, not the target).
    execFileSync('attrib', ['+h', '+s', '/L', path.join(dir, 'Ma musique')]);
    const reader = new PowerShellReader();
    try {
      const byName = new Map((await reader.list(dir, 30_000)).map((e) => [e.name, e.attrs]));
      expect(isCompatJunction(byName.get('Ma musique')!)).toBe(true);
      expect(isCompatJunction(byName.get('ordinaire')!)).toBe(false);
      expect(isCompatJunction(byName.get('cible')!)).toBe(false);
    } finally {
      reader.close();
    }
  }, 60_000);
});
