// v0.52.3: the scan's problems sorted by kind, then by folder.
import { describe, expect, it } from 'vitest';
import { groupProblems, problemCount, type ProblemItem } from '../shared/problems';

const ROOT = 'C:\\Users\\T\\Documents';
const item = (kind: ProblemItem['kind'], folder: string, name: string): ProblemItem => ({
  id: `${folder}/${name}`,
  path: `${folder}\\${name}`,
  folder,
  root: ROOT,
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

    // The packs under Stickz (3 levels down each): one group, Stickz.
    const packs = [1, 2, 3].flatMap((p) =>
      [1, 2, 3, 4].map((i) => item('long-path', `${stickz}\\Pack ${p}\\Long\\Long`, `k${i}.wav`)),
    );
    const cours = item('long-path', `${ROOT}\\Cours\\Thermo`, 'x.pdf');
    const merged = groupProblems([...packs, cours])[0]!;
    expect(merged.folders.map((f) => [f.folder, f.count])).toEqual([
      [stickz, 12],
      [`${ROOT}\\Cours\\Thermo`, 1],
    ]);
    // Never above the scanned folder: two scanned folders side by side stay apart.
    const other = { ...item('name', 'C:\\Users\\T\\Desktop', 'a'), root: 'C:\\Users\\T\\Desktop' };
    const desk = { ...item('name', ROOT, 'b') };
    expect(
      groupProblems([other, desk])[0]!
        .folders.map((f) => f.folder)
        .sort(),
    ).toEqual(['C:\\Users\\T\\Desktop', ROOT]);
    expect(problemCount('link', 1)).toBe('1 lien ou jonction');
    expect(groupProblems([])).toEqual([]);
  });
});
