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
    const total = measure(node);
    if (total <= 0) return;
    const span = end - start;
    const sorted = [...node.children].sort(
      (a, b) => measure(b) - measure(a) || a.name.localeCompare(b.name),
    );
    const small = sorted.filter((c) => (measure(c) / total) * span < minDeg);
    const grouped = small.length >= 2 || small.some((c) => measure(c) <= 0) ? small : [];
    const kept = sorted.filter((c) => !grouped.includes(c));
    const own = options.by === 'size' ? node.bytes : node.files;

    const pieces: { arc: Omit<RingArc, 'start' | 'end'>; value: number; node?: RingNode }[] = [];
    kept.forEach((c, i) => {
      if (measure(c) <= 0) return;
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

    let at = start;
    pieces.forEach((p, i) => {
      if (p.value <= 0) return;
      // The last piece ends exactly at `end`: the angles always add up.
      const to = i === pieces.length - 1 ? end : at + (p.value / total) * span;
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
