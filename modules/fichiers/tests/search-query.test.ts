// v0.52.2: the query string the page sends (the server reads it with filtersOf).
import { describe, expect, it } from 'vitest';
import { filtersOf } from '../backend/searching';
import { searchQuery } from '../shared/search';

describe('Fichiers : paramètres de la recherche', () => {
  it('aller-retour page → serveur', () => {
    const f = {
      kind: 'document',
      rootId: 'r1',
      from: '2026-01-01',
      to: '2026-12-31',
      minSize: 1024,
      maxSize: 2048,
      hidden: true,
    };
    const qs = searchQuery('thermo cours', f);
    const back = filtersOf(Object.fromEntries(new URLSearchParams(qs)));
    expect(back).toEqual(f);
    expect(new URLSearchParams(qs).get('q')).toBe('thermo cours');
    expect(filtersOf(Object.fromEntries(new URLSearchParams(searchQuery('x', {}))))).toEqual({
      kind: undefined,
      rootId: undefined,
      from: undefined,
      to: undefined,
      minSize: undefined,
      maxSize: undefined,
      hidden: false,
    });
  });
});
