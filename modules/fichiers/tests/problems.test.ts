// v0.52.3: the scan's problems sorted by kind, then by folder.
import { describe, expect, it } from 'vitest';
import { groupProblems, problemCount, type ProblemItem } from '../shared/problems';

const item = (kind: ProblemItem['kind'], folder: string, name: string): ProblemItem => ({
  id: `${folder}/${name}`,
  path: `${folder}\\${name}`,
  folder,
  kind,
  label: kind,
  reason: 'r',
  at: '2026-12-03T00:00:00Z',
});

describe('problèmes triés', () => {
  it('par type (ordre fixe), puis par dossier (le plus gros d’abord), compte exact au-delà de la limite', () => {
    const stickz = 'C:\\Users\\T\\Documents\\Image-Line\\Personal_Data\\Stickz';
    const items = [
      item('link', 'C:\\Users\\T\\Documents', 'Ma musique'),
      ...Array.from({ length: 12 }, (_, i) => item('long-path', stickz, `pack-${i}.wav`)),
      item('long-path', 'C:\\Users\\T\\Documents\\Autre', 'x.txt'),
      item('access', 'C:\\Users\\T\\Documents', 'Privé'),
    ];
    const groups = groupProblems(items, 5);
    expect(groups.map((g) => g.kind)).toEqual(['access', 'long-path', 'link']);
    const long = groups[1]!;
    expect(long.count).toBe(13);
    expect(long.folders.map((f) => [f.folder, f.count])).toEqual([
      [stickz, 12],
      ['C:\\Users\\T\\Documents\\Autre', 1],
    ]);
    expect(long.folders[0]!.items).toHaveLength(5);
    expect(problemCount('long-path', 12)).toBe('12 chemins trop longs');
    expect(problemCount('link', 1)).toBe('1 lien ou jonction');
    expect(groupProblems([])).toEqual([]);
  });
});
