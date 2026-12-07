// v0.53.3: the « Équilibré » rings — angles from what is drawn, never from the
// files or their size; every arc clickable and named; rings taken away before
// any « +N autres »; on a tree close to Thomas's Documents, the names of the
// first two rings readable.
import { describe, expect, it } from 'vitest';
import { buildRings, type RingArc, type RingNode } from '../shared/rings';
import {
  balancedLabel,
  buildBalancedRings,
  minDegOf,
  NOMINAL_SIZE,
  pruneForLayout,
  ringGeometry,
} from '../shared/rings-balanced';

/** A folder node with `own` files; its totals summed from its children. */
function dir(
  rel: string,
  own: number,
  children: RingNode[] = [],
  project: string | null = null,
): RingNode {
  const totalFiles = own + children.reduce((n, c) => n + c.totalFiles, 0);
  return {
    id: `id:${rel}`,
    rel,
    name: rel.split('/').pop() || 'racine',
    files: own,
    bytes: own * 10,
    totalFiles,
    totalBytes: totalFiles * 10,
    project,
    children,
  };
}
/** `names` as sub-folders of `parent`, each made by `make`. */
const under = (
  parent: string,
  names: string[],
  make: (rel: string, i: number) => RingNode = (rel) => dir(rel, 3),
) => names.map((n, i) => make(parent ? `${parent}/${n}` : n, i));
const range = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i));

const g = ringGeometry(NOMINAL_SIZE, 3);
const span = (a: RingArc) => a.end - a.start;
const ring = (arcs: RingArc[], d: number) => arcs.filter((a) => a.depth === d);
const sum = (arcs: RingArc[]) => arcs.reduce((n, a) => n + span(a), 0);

describe('anneaux « Équilibré » : la fonction des arcs', () => {
  it('le nombre de fichiers ne joue aucun rôle : 90 % des fichiers = le même angle que 3 fichiers', () => {
    const center = dir('', 0, [dir('Gros', 9000), dir('Petit', 3), dir('Moyen', 600)]);
    const arcs = buildBalancedRings(center, g);
    const of = (rel: string) => span(arcs.find((a) => a.rel === rel)!);
    expect(of('Gros')).toBeCloseTo(of('Petit'), 9);
    expect(of('Gros')).toBeCloseTo(120, 9);
    // The same files elsewhere: the same angles.
    center.children[0]!.totalFiles = 1;
    expect(span(buildBalancedRings(center, g).find((a) => a.rel === 'Gros')!)).toBeCloseTo(120, 9);
    // No arc for the files, nothing neutral.
    expect(arcs.every((a) => a.kind === 'dir')).toBe(true);
  });

  it('un dossier sans sous-dossier : le minimum ; ses voisins avec sous-dossiers prennent le reste', () => {
    const center = dir('', 0, [
      dir('Feuille', 900),
      dir('Branche', 1, under('Branche', ['a', 'b', 'c', 'd'])),
      dir(
        'Arbre',
        1,
        under('Arbre', ['x', 'y'], (rel) => dir(rel, 1, under(rel, ['1', '2']))),
      ),
    ]);
    const arcs = buildBalancedRings(center, g);
    const first = ring(arcs, 1);
    expect(span(first.find((a) => a.rel === 'Feuille')!)).toBeCloseTo(minDegOf(1, g), 9);
    // The rest in proportion to the arcs drawn under: 4 for Branche, 6 for Arbre.
    const rest = 360 - minDegOf(1, g);
    const b = span(first.find((a) => a.rel === 'Branche')!);
    const t = span(first.find((a) => a.rel === 'Arbre')!);
    expect(b + t).toBeCloseTo(rest, 9);
    expect(t).toBeGreaterThan(b);
    // Every arc at least its minimum; each ring 360°; children cover their parent.
    for (const a of arcs) expect(span(a)).toBeGreaterThanOrEqual(minDegOf(a.depth, g) - 1e-9);
    expect(sum(first)).toBeCloseTo(360, 9);
    for (const p of arcs.filter((a) => arcs.some((c) => c.parent === a.key))) {
      const kids = arcs.filter((c) => c.parent === p.key);
      expect(sum(kids)).toBeCloseTo(span(p), 9);
      expect(kids[0]!.start).toBeCloseTo(p.start, 9);
    }
    // Nothing drawn under: to the edge of the map.
    expect(first.find((a) => a.rel === 'Feuille')!.outer).toBe(true);
    expect(first.find((a) => a.rel === 'Branche')!.outer).toBe(false);
  });

  it('ordre alphabétique (français, comme l’arbre), le même à chaque visite', () => {
    const names = ['zèbre', 'Été', 'abricot', 'École', 'Banane', 'éclair'];
    const center = dir('', 0, under('', names));
    const order = (c: RingNode) => ring(buildBalancedRings(c, g), 1).map((a) => a.name);
    const expected = [...names].sort((a, b) => a.localeCompare(b, 'fr'));
    expect(order(center)).toEqual(expected);
    center.children.reverse();
    expect(order(center)).toEqual(expected);
  });

  it('trop de dossiers : des anneaux en moins d’abord, « +N autres » seulement en dernier recours', () => {
    // 6 folders of 40 sub-folders: 240 arcs cannot fit on the second ring.
    const crowded = dir(
      '',
      0,
      under(
        '',
        range(6, (i) => `D${i}`),
        (rel) =>
          dir(
            rel,
            0,
            under(
              rel,
              range(40, (j) => `s${j}`),
            ),
          ),
      ),
    );
    let arcs = buildBalancedRings(crowded, g);
    expect(arcs.some((a) => a.kind === 'others')).toBe(false);
    expect(ring(arcs, 1)).toHaveLength(6);
    expect(ring(arcs, 1).some((a) => a.cut)).toBe(true);
    for (const a of arcs) expect(span(a)).toBeGreaterThanOrEqual(minDegOf(a.depth, g) - 1e-9);
    expect(sum(ring(arcs, 1))).toBeCloseTo(360, 9);
    // Only one branch too big: only its ring goes, its neighbours keep theirs.
    const one = dir('', 0, [
      dir(
        'Gros',
        0,
        under(
          'Gros',
          range(300, (j) => `p${j}`),
        ),
      ),
      dir('Petit', 0, under('Petit', ['a', 'b', 'c'])),
    ]);
    arcs = buildBalancedRings(one, g);
    expect(arcs.find((a) => a.rel === 'Gros')).toMatchObject({ cut: true, outer: true });
    expect(arcs.filter((a) => a.parent === 'Petit')).toHaveLength(3);
    // The first ring itself too full: « +N autres », with the list of what it holds.
    const flat = dir(
      '',
      0,
      under(
        '',
        range(80, (i) => `f${String(i).padStart(2, '0')}`),
      ),
    );
    arcs = buildBalancedRings(flat, g);
    const others = arcs.find((a) => a.kind === 'others')!;
    const fit = Math.floor(360 / minDegOf(1, g));
    expect(ring(arcs, 1)).toHaveLength(fit);
    expect(others.grouped).toBe(80 - (fit - 1));
    expect(others.members!.map((m) => m.rel)).toEqual(
      range(80, (i) => `f${String(i).padStart(2, '0')}`).slice(fit - 1),
    );
    for (const a of arcs) expect(span(a)).toBeGreaterThanOrEqual(minDegOf(1, g) - 1e-9);
    expect(sum(arcs)).toBeCloseTo(360, 9);
  });

  it('projet et « Fin de route » jamais découpés ; dossier vide : aucun arc', () => {
    const center = dir('', 0, [
      dir('site', 2, under('site', ['src', 'docs']), '.git'),
      dir('Vide', 0),
    ]);
    const arcs = buildBalancedRings(center, g);
    expect(arcs.map((a) => a.rel)).toEqual(['site', 'Vide']);
    expect(buildBalancedRings(dir('', 5), g)).toEqual([]);
  });

  it('« Nombre de fichiers » et « Taille » inchangés', () => {
    const heavy = dir('', 0, [dir('lourd', 1), dir('leger', 9)]);
    heavy.children[0]!.bytes = heavy.children[0]!.totalBytes = 9000;
    heavy.totalBytes = 9090;
    const one = (arcs: RingArc[], rel: string) => span(arcs.find((a) => a.rel === rel)!);
    expect(one(buildRings(heavy, { depth: 2, by: 'count' }), 'leger')).toBeCloseTo(324, 9);
    expect(one(buildRings(heavy, { depth: 2, by: 'size' }), 'lourd')).toBeCloseTo(
      (9000 / 9090) * 360,
      9,
    );
  });
});

/**
 * A tree close to Thomas's Documents: courses by year, Image-Line with deep
 * packs, Programmation with one folder holding nearly all the files.
 */
export function documentsTree(): RingNode {
  const courses = [
    'Analyse mathématique',
    'Physique générale',
    'Chimie organique',
    'Programmation orientée objet',
    'Statistiques',
    'Anglais scientifique',
    'Projet intégré',
  ];
  const course = (rel: string) => dir(rel, 2, under(rel, ['Cours', 'TP', 'Examens']));
  const year = (rel: string) => dir(rel, 1, under(rel, courses, course));
  const pack = (rel: string) =>
    dir(rel, 0, under(rel, ['Drums', 'Bass', 'Synths', 'FX', 'Vocals']));
  return dir('', 12, [
    dir('Administratif', 4, under('Administratif', ['Banque', 'Impôts', 'Assurances', 'Mutuelle'])),
    dir('Cours', 0, under('Cours', ['BAC1', 'BAC2', 'BAC3', 'Master 1'], year)),
    dir('CV et lettres', 9),
    dir('Divers', 30),
    dir('Image-Line', 0, [
      dir('Image-Line/Downloads', 20),
      dir('Image-Line/FL Studio', 0, [
        dir(
          'Image-Line/FL Studio/Data',
          0,
          under('Image-Line/FL Studio/Data', ['Patches', 'Projects', 'Templates'], (rel) =>
            dir(
              rel,
              0,
              under(
                rel,
                range(40, (i) => `Pack ${i + 1}`),
                pack,
              ),
            ),
          ),
        ),
        dir(
          'Image-Line/FL Studio/Presets',
          0,
          under(
            'Image-Line/FL Studio/Presets',
            range(25, (i) => `Plugin ${i + 1}`),
          ),
        ),
        dir('Image-Line/FL Studio/Settings', 3),
      ]),
      dir(
        'Image-Line/Projets',
        0,
        under(
          'Image-Line/Projets',
          range(25, (i) => `Morceau ${i + 1}`),
        ),
      ),
    ]),
    dir('Jeux', 0, under('Jeux', ['Sauvegardes', 'Mods'])),
    dir('Livres', 40),
    dir('Musique', 0, under('Musique', ['Masters', 'Stems', 'Covers', 'Paroles'])),
    dir(
      'Photos',
      0,
      under(
        'Photos',
        range(7, (i) => `${2019 + i}`),
        (rel) =>
          dir(
            rel,
            0,
            under(
              rel,
              range(12, (m) => `${String(m + 1).padStart(2, '0')}`),
              (r) => dir(r, 40),
            ),
          ),
      ),
    ),
    dir('Programmation', 0, [
      dir('Programmation/Arduino', 0, under('Programmation/Arduino', ['Capteurs', 'Robot'])),
      dir('Programmation/C', 10),
      dir(
        'Programmation/JavaScript',
        0,
        under('Programmation/JavaScript', ['Site perso', 'Jeux web']),
      ),
      dir(
        'Programmation/Python files',
        50,
        under(
          'Programmation/Python files',
          range(300, (i) => `script_${i + 1}`),
          (rel) => dir(rel, 300),
        ),
      ),
      dir('Programmation/Web', 0, under('Programmation/Web', ['Portfolio'])),
    ]),
    dir('Recettes', 15),
    dir('Scans', 60),
    dir('Voyages', 0, under('Voyages', ['Italie 2023', 'Japon 2024', 'Écosse 2025'])),
  ]);
}

/** The arcs of rings 1 and 2 whose name is cut to fewer than 8 characters (before « … »), or not written. */
function unreadable(arcs: RingArc[], geo = g) {
  return arcs
    .filter((a) => a.depth <= 2)
    .filter((a) => {
      const { text } = balancedLabel(a, geo);
      return !text || (text !== a.name && text.length - 1 < Math.min(8, a.name.length));
    })
    .map((a) => a.rel);
}

describe('anneaux « Équilibré » : une arborescence réaliste (Documents)', () => {
  const docs = documentsTree();
  const report: string[] = [];

  it('Documents : tout le premier anneau lisible et cliquable, aucun « +N »', () => {
    for (const depth of [2, 3, 4]) {
      const geo = ringGeometry(NOMINAL_SIZE, depth);
      const arcs = buildBalancedRings(docs, geo);
      expect(ring(arcs, 1)).toHaveLength(docs.children.length);
      for (const a of arcs) expect(span(a)).toBeGreaterThanOrEqual(minDegOf(a.depth, geo) - 1e-9);
      expect(unreadable(arcs, geo)).toEqual([]);
      const plus = arcs.filter((a) => a.kind === 'others').length;
      report.push(
        `Documents, ${depth} anneaux : ${arcs.length} arcs, ${plus} « +N », ${arcs.filter((a) => a.cut).length} réduits`,
      );
      expect(plus).toBe(0);
    }
  });

  it('entrer dans Programmation : « Python files » n’écrase plus les autres', () => {
    const prog = docs.children.find((c) => c.name === 'Programmation')!;
    const arcs = buildBalancedRings(prog, g);
    const first = ring(arcs, 1);
    const python = first.find((a) => a.name === 'Python files')!;
    // Python files: its 300 sub-folders do not fit, so its ring goes: the minimum, like C.
    expect(python.cut).toBe(true);
    expect(span(python)).toBeCloseTo(span(first.find((a) => a.name === 'C')!), 9);
    expect(span(python)).toBeLessThan(90);
    expect(unreadable(arcs)).toEqual([]);
    // Entered, Python files lists its 300 folders: the first ring is full, « +N autres » lists the rest.
    const inside = buildBalancedRings(
      prog.children.find((c) => c.name === 'Python files')!,
      g,
    );
    const others = inside.filter((a) => a.kind === 'others');
    expect(others).toHaveLength(1);
    report.push(
      `Python files (300 sous-dossiers) : ${ring(inside, 1).length - 1} arcs + 1 « +${others[0]!.grouped} autres »`,
    );
    expect(unreadable(inside)).toEqual([]);
  });

  it('Cours et Image-Line : sous-dossiers écrits vers l’extérieur, lisibles', () => {
    for (const name of ['Cours', 'Image-Line']) {
      const node = docs.children.find((c) => c.name === name)!;
      const arcs = buildBalancedRings(node, g);
      expect(unreadable(arcs)).toEqual([]);
      const plus = arcs.filter((a) => a.kind === 'others').length;
      report.push(`${name} : ${arcs.length} arcs, ${plus} « +N »`);
      expect(plus).toBe(0);
    }
    // The report of the session quotes these lines.
    console.log(report.join('\n'));
  });
});

describe('v0.53.5 : l’arbre envoyé par la route, sans ce qui ne peut jamais être dessiné', () => {
  it('même dessin avec et sans les sous-dossiers écartés, à toutes les tailles', () => {
    // An archive of 3 000 folders under one folder, and the Documents-like tree.
    const archive = dir('', 0, [
      dir(
        'Archives',
        0,
        under(
          'Archives',
          range(3000, (i) => `lot${i}`),
        ),
      ),
      ...documentsTree().children,
    ]);
    let nodes = 0;
    const count = (n: RingNode) => {
      nodes++;
      n.children.forEach(count);
    };
    for (const depth of [2, 3, 4]) {
      const pruned = pruneForLayout(archive, depth);
      nodes = 0;
      count(pruned);
      const sent = nodes;
      nodes = 0;
      count(archive);
      expect(sent).toBeLessThan(nodes);
      for (const size of [360, 430, 640, 1000, 1400]) {
        const geo = ringGeometry(size, depth);
        const strip = (arcs: RingArc[]) => arcs.map((a) => [a.key, a.start, a.end, a.outer]);
        expect(strip(buildBalancedRings(pruned, geo))).toEqual(
          strip(buildBalancedRings(archive, geo)),
        );
      }
    }
    // The center's own sub-folders are always all there (the « +N autres » list).
    const wide = dir(
      '',
      0,
      under(
        '',
        range(800, (i) => `d${i}`),
      ),
    );
    expect(pruneForLayout(wide, 3).children).toHaveLength(800);
  });
});
