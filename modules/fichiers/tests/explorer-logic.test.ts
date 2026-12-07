// v0.52.1: the folder view's order (sub-folders first, then the key chosen) and « il y a ».
import { describe, expect, it } from 'vitest';
import { ago, sortEntries } from '../frontend/explorer-logic';
import type { EntryDto } from '../shared/scan-types';

const e = (name: string, more: Partial<EntryDto> = {}): EntryDto => ({
  id: name,
  name,
  ext: name.includes('.') ? name.split('.').pop()! : '',
  dir: false,
  size: 0,
  mtime: null,
  onlineOnly: false,
  link: false,
  project: null,
  setAside: false,
  hidden: false,
  userHidden: false,
  readonly: false,
  labels: [],
  endOfRoute: false,
  favorite: false,
  quiet: false,
  ...more,
});

describe('vue d’un dossier', () => {
  const list = [
    e('b.txt', { size: 10, mtime: '2026-01-02T00:00:00Z' }),
    e('Zèbre', { dir: true }),
    e('a10.pdf', { size: 5, mtime: '2026-01-03T00:00:00Z' }),
    e('a9.pdf', { size: 50, mtime: '2026-01-01T00:00:00Z' }),
    e('éte', { dir: true }),
  ];
  it('dossiers d’abord, noms en français (accents, nombres)', () => {
    expect(sortEntries(list, 'name', false).map((x) => x.name)).toEqual([
      'éte',
      'Zèbre',
      'a9.pdf',
      'a10.pdf',
      'b.txt',
    ]);
  });
  it('par taille, date, type, et à l’envers', () => {
    expect(
      sortEntries(list, 'size', true)
        .map((x) => x.name)
        .slice(2),
    ).toEqual(['a9.pdf', 'b.txt', 'a10.pdf']);
    expect(
      sortEntries(list, 'date', false)
        .map((x) => x.name)
        .slice(2),
    ).toEqual(['a9.pdf', 'b.txt', 'a10.pdf']);
    expect(
      sortEntries(list, 'type', false)
        .map((x) => x.name)
        .slice(2),
    ).toEqual(['a9.pdf', 'a10.pdf', 'b.txt']);
  });
  it('10 000 fichiers triés vite', () => {
    const many = Array.from({ length: 10_000 }, (_, i) => e(`fichier-${i}.txt`, { size: i }));
    const t = performance.now();
    sortEntries(many, 'name', false);
    expect(performance.now() - t).toBeLessThan(500);
  });
  it('il y a…', () => {
    const now = Date.parse('2026-12-02T12:00:00Z');
    expect(ago(null, now)).toBe('jamais');
    expect(ago('2026-12-02T11:59:30Z', now)).toBe('à l’instant');
    expect(ago('2026-12-02T11:57:00Z', now)).toBe('il y a 3 min');
    expect(ago('2026-12-02T09:00:00Z', now)).toBe('il y a 3 h');
    expect(ago('2026-12-01T12:00:00Z', now)).toBe('hier');
  });

  it('v0.53.5 : les éléments « Discret » viennent après tous les autres (dossiers puis fichiers)', () => {
    const list = [
      e('a.txt'),
      e('Setup', { dir: true, quiet: true }),
      e('b.txt', { quiet: true }),
      e('Cours', { dir: true }),
    ];
    expect(sortEntries(list, 'name', false).map((x) => x.name)).toEqual([
      'Cours',
      'a.txt',
      'Setup',
      'b.txt',
    ]);
    expect(sortEntries(list, 'name', true).map((x) => x.name)).toEqual([
      'Cours',
      'a.txt',
      'Setup',
      'b.txt',
    ]);
  });
});
