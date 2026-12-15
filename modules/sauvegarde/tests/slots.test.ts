// v0.54.0: two elements of the same name never share a folder on the disk.
import { describe, expect, it } from 'vitest';
import { baseNameOf, slotKey, slotName } from '../shared/slots';

describe('slotName', () => {
  it('keeps the name when it is free, then the parent folder, then a number', () => {
    const taken = new Set<string>();
    const a = slotName('Projet', 'Documents', false, taken);
    taken.add(slotKey(a));
    const b = slotName('Projet', 'Bureau', false, taken);
    taken.add(slotKey(b));
    const c = slotName('Projet', 'Bureau', false, taken);
    expect([a, b, c]).toEqual(['Projet', 'Projet (Bureau)', 'Projet (2)']);
  });

  it('puts the difference before the extension of a file, and ignores case', () => {
    const taken = new Set([slotKey('RAPPORT.pdf')]);
    expect(slotName('Rapport.pdf', 'Cours', true, taken)).toBe('Rapport (Cours).pdf');
  });

  it('names a drive and a path', () => {
    expect(baseNameOf('C:\\Users\\Thomas\\Documents\\Projet')).toBe('Projet');
    expect(baseNameOf('/home/t/Projet/')).toBe('Projet');
    expect(baseNameOf('E:\\')).toBe('E');
  });
});
