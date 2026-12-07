// v0.52.3: the rings map (sunburst) — the arcs of the displayed levels, as a
// pure function shared by the route (which answers them) and its tests.

/** A folder as the rings need it: its own files, its totals (descendants included). */
export interface RingNode {
  /** The entry's id (null for nothing). */
  id: string | null;
  rel: string;
  name: string;
  /** Files directly in this folder. */
  files: number;
  bytes: number;
  /** Files of this folder and all its sub-folders (visible ones only). */
  totalFiles: number;
  totalBytes: number;
  /** The project's marker (« .git », « contient du code »…), or null. */
  project: string | null;
  /** v0.52.4: « Fin de route » (Thomas's mark): never split, like a project. */
  endOfRoute?: boolean;
  /** v0.53.5: a favorite: never in « +N autres », at least {@link FAVORITE_MIN_DEG}. */
  favorite?: boolean;
  /**
   * v0.53.5: a favorite is inside (deeper than the levels drawn, or inside this
   * project): never grouped either, so the way to the favorite stays on the map.
   */
  holdsFavorite?: boolean;
  /** v0.53.5: « Discret »: no arc and not in « +N autres », its files still in the totals. */
  quiet?: boolean;
  /**
   * v0.53.5: its sub-folders were left out of the route's answer: more than
   * could ever be drawn on their ring (see `pruneForLayout`); shown as « cut ».
   */
  cut?: boolean;
  /** Visible sub-folders. Not filled inside a project (a project is never split). */
  children: RingNode[];
}

/** What an arc stands for: a folder, the files directly in a folder, or small folders grouped. */
export type ArcKind = 'dir' | 'files' | 'others';

/** One arc of the map. Angles in degrees, clockwise from the top. */
export interface RingArc {
  /** Stable and unique in the map (the folder's rel, or `rel#files` / `rel#others`). */
  key: string;
  kind: ArcKind;
  /** The entry's id for a folder; null otherwise. */
  id: string | null;
  /** The folder itself (`dir`), or the folder whose files or small folders these are. */
  rel: string;
  /** 1 = the ring next to the center. */
  depth: number;
  start: number;
  end: number;
  name: string;
  files: number;
  bytes: number;
  /** Index in {@link RING_HUES} of the center's direct child it descends from; null = neutral. */
  hue: number | null;
  project: string | null;
  /** v0.52.4: « Fin de route » (a folder arc). */
  endOfRoute?: boolean;
  /** v0.53.5: a favorite (the star is drawn on its arc). */
  favorite?: boolean;
  /** For `others`: how many folders are grouped. */
  grouped: number;
  /** The key of the arc it sits on (null on the first ring). */
  parent: string | null;
  /** v0.53.3 (« Équilibré »): nothing is drawn under it, so it goes to the edge of the map. */
  outer?: boolean;
  /** v0.53.3 (« Équilibré »): its sub-folders were not drawn (no room); they appear once it is entered. */
  cut?: boolean;
  /** v0.53.3 (« Équilibré »), for `others`: the grouped folders, listed when the arc is clicked. */
  members?: { id: string | null; rel: string; name: string }[];
}

/** How the angles are shared: « Équilibré » (v0.53.3, by what is drawn), by number of files, by size. */
export type RingsBy = 'balanced' | 'count' | 'size';

/**
 * The hues of the center's direct children, in order — neighbours far apart on
 * the colour wheel. `--hue-ardoise` is kept for what is neutral.
 */
export const RING_HUES = [
  'bleu',
  'orange',
  'emeraude',
  'mauve',
  'ambre',
  'cyan',
  'rouge',
  'violet',
  'olive',
  'rose',
  'turquoise',
  'indigo',
  'corail',
  'vert',
  'jaune',
] as const;

/** What GET /rings answers. */
export interface RingsDto {
  rootId: string;
  rel: string;
  /** The center's name, its files (descendants included) and their size. */
  name: string;
  files: number;
  /** v0.53.3: the files directly in the center (« 12 fichiers ici »). */
  ownFiles: number;
  bytes: number;
  project: string | null;
  /** The parent's rel, or null at the top of the scanned folder. */
  parentRel: string | null;
  crumbs: { rel: string; name: string }[];
  depth: number;
  by: RingsBy;
  /**
   * `balanced`: arcs laid out for a nominal size (640 px); the
   * page lays them out again for its own size from `tree` (NOMINAL_SIZE of rings-balanced.ts).
   */
  arcs: RingArc[];
  /** v0.53.3, `balanced` only: the center and its folders of the displayed levels. */
  tree?: RingNode;
  /** False when the folder is not (or no longer) in the index. */
  exists: boolean;
}

export interface RingOptions {
  /** Rings shown around the center (2 to 4). */
  depth: number;
  /** What the angle follows: the number of files, or their size. */
  by: 'count' | 'size';
  /** Sibling folders under this angle are grouped into one « +N autres » arc (2 or more). */
  minDeg?: number;
}

/**
 * v0.53.5: the smallest angle of a favorite's arc in « Nombre de fichiers » and
 * « Taille » (degrees, at most half its parent's angle shared by its favorites).
 * On the first ring of a 640 px map, 12° is about 26 px at the middle of the
 * ring: above the 24 px clickable target of « Équilibré » (WCAG 2.5.8), with
 * room for the star and a few letters of the name.
 */
export const FAVORITE_MIN_DEG = 12;

/** v0.53.5: never grouped in « +N autres »: a favorite, or the way to one. */
export const isKept = (n: Pick<RingNode, 'favorite' | 'holdsFavorite'>) =>
  n.favorite === true || n.holdsFavorite === true;

/**
 * v0.53.5: the angles of sibling pieces: proportional to their values, but a
 * kept piece ({@link isKept}) gets at least `floor`; the others share what is
 * left, in proportion (« water-filling »: a piece raised to the floor stays
 * there, the rest is scaled again until no kept piece is under it).
 */
export function shareAngles(
  pieces: readonly { value: number; kept: boolean }[],
  span: number,
  floor: number,
): number[] {
  const total = pieces.reduce((n, p) => n + Math.max(0, p.value), 0);
  const raw = pieces.map((p) => (total > 0 ? (Math.max(0, p.value) / total) * span : 0));
  const fixed = new Set<number>();
  let out = raw;
  for (let round = 0; round <= pieces.length; round++) {
    const fixedSpan = fixed.size * floor;
    const freeRaw = raw.reduce((n, a, i) => (fixed.has(i) ? n : n + a), 0);
    const scale = freeRaw > 0 ? Math.max(0, span - fixedSpan) / freeRaw : 0;
    out = raw.map((a, i) => (fixed.has(i) ? floor : a * scale));
    const under = pieces.flatMap((p, i) => (p.kept && !fixed.has(i) && out[i]! < floor ? [i] : []));
    if (!under.length) break;
    for (const i of under) fixed.add(i);
  }
  // Only kept pieces with nothing (an empty favorite) and nothing else: share equally.
  const sum = out.reduce((n, a) => n + a, 0);
  if (sum <= 0 && pieces.length) return pieces.map(() => span / pieces.length);
  return out;
}

/** The depth allowed on the page (the setting is clamped to it). */
export const clampDepth = (d: number) => Math.min(4, Math.max(2, Math.round(d) || 3));

/**
 * The arcs around `center`, ring by ring.
 *
 * - The first ring covers 360° (when the center holds anything); each arc's angle
 *   is proportional to its files (descendants included) or their size.
 * - The files directly in a folder are one neutral arc (`files`), after its folders.
 * - Sibling folders under `minDeg` (two or more) are one `others` arc; an empty
 *   folder always goes there. A single small folder keeps its own arc.
 * - A project, the files and the grouped folders are never split further.
 */
export function buildRings(center: RingNode, options: RingOptions): RingArc[] {
  const depth = clampDepth(options.depth);
  const minDeg = options.minDeg ?? 2;
  const measure = (n: { totalFiles: number; totalBytes: number }) =>
    options.by === 'size' ? n.totalBytes : n.totalFiles;
  const out: RingArc[] = [];

  const place = (
    node: RingNode,
    start: number,
    end: number,
    level: number,
    hue: number | null,
    parent: string | null,
  ) => {
    if (level > depth || end - start <= 0) return;
    // v0.53.5: a « Discret » folder has no arc and is not grouped; its files stay
    // in the totals shown, but not in the angles drawn.
    const shown = node.children.filter((c) => !c.quiet);
    const quiet = node.children.reduce((n, c) => (c.quiet ? n + measure(c) : n), 0);
    const total = measure(node) - quiet;
    const protectedKids = shown.filter(isKept);
    if (total <= 0 && !protectedKids.length) return;
    const span = end - start;
    const sorted = [...shown].sort(
      (a, b) => measure(b) - measure(a) || a.name.localeCompare(b.name),
    );
    const small = sorted.filter(
      (c) => !isKept(c) && (total <= 0 || (measure(c) / total) * span < minDeg),
    );
    const grouped = small.length >= 2 || small.some((c) => measure(c) <= 0) ? small : [];
    const kept = sorted.filter((c) => !grouped.includes(c));
    const own = options.by === 'size' ? node.bytes : node.files;

    const pieces: { arc: Omit<RingArc, 'start' | 'end'>; value: number; node?: RingNode }[] = [];
    kept.forEach((c, i) => {
      if (measure(c) <= 0 && !isKept(c)) return;
      pieces.push({
        value: measure(c),
        node: c,
        arc: {
          key: c.rel,
          kind: 'dir',
          id: c.id,
          rel: c.rel,
          depth: level,
          name: c.name,
          files: c.totalFiles,
          bytes: c.totalBytes,
          hue: hue ?? i % RING_HUES.length,
          project: c.project,
          endOfRoute: c.endOfRoute === true,
          ...(c.favorite ? { favorite: true } : {}),
          grouped: 0,
          parent,
        },
      });
    });
    if (grouped.length) {
      const files = grouped.reduce((n, c) => n + c.totalFiles, 0);
      const bytes = grouped.reduce((n, c) => n + c.totalBytes, 0);
      pieces.push({
        value: options.by === 'size' ? bytes : files,
        arc: {
          key: `${node.rel}#others`,
          kind: 'others',
          id: null,
          rel: node.rel,
          depth: level,
          name: `+${grouped.length} autres`,
          files,
          bytes,
          hue,
          project: null,
          grouped: grouped.length,
          parent,
        },
      });
    }
    if (own > 0)
      pieces.push({
        value: own,
        arc: {
          key: `${node.rel}#files`,
          kind: 'files',
          id: null,
          rel: node.rel,
          depth: level,
          name: node.files > 1 ? `${node.files} fichiers` : `${node.files} fichier`,
          files: node.files,
          bytes: node.bytes,
          hue: null,
          project: null,
          grouped: 0,
          parent,
        },
      });

    // v0.53.5: a kept piece (favorite, or the way to one) has at least its floor.
    const drawn = pieces.filter((p) => p.value > 0 || (p.node !== undefined && isKept(p.node)));
    const keptCount = drawn.filter((p) => p.node && isKept(p.node)).length;
    const floor = keptCount ? Math.min(FAVORITE_MIN_DEG, (span * 0.5) / keptCount) : 0;
    const angles = shareAngles(
      drawn.map((p) => ({ value: p.value, kept: p.node !== undefined && isKept(p.node) })),
      span,
      floor,
    );
    let at = start;
    drawn.forEach((p, i) => {
      // The last piece ends exactly at `end`: the angles always add up.
      const to = i === drawn.length - 1 ? end : at + angles[i]!;
      const arc: RingArc = { ...p.arc, start: at, end: to };
      out.push(arc);
      if (p.node && !p.node.project && !p.node.endOfRoute)
        place(p.node, at, to, level + 1, arc.hue, arc.key);
      at = to;
    });
  };

  place(center, 0, 360, 1, null, null);
  return out;
}
