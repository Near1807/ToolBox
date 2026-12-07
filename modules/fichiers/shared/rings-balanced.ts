// v0.53.3: the « Équilibré » layout of the rings map — every folder reachable in
// one click, its name readable; the number of files and their size play no part.
// Pure functions shared by the page (with the real size of the map), the route
// (with a nominal size) and their tests.
import { clampDepth, isKept, RING_HUES, type RingArc, type RingNode } from './rings';

/** The text size of the map's names in « Équilibré » (px), the same everywhere. */
export const RING_FONT = 12;
/** The smallest width of a clickable arc (px, at its middle radius): the 24 px target recommended for a mouse (WCAG 2.5.8). */
export const RING_CLICK_PX = 24;
/**
 * v0.53.5: the smallest width of a favorite's arc (px, at its middle radius):
 * the 24 px target and a third more, for the star in front of its name.
 */
export const FAVORITE_PX = 32;
/** The width an arc needs for its name written along the radius: the text and a margin each side. */
const RADIAL_PX = RING_FONT + 10;
/** The page and the route measure a name the same way: about 0.58 em a character. */
const CHAR_EM = 0.58;
/** The size the route lays the arcs out for (the page lays them out again for its own). */
export const NOMINAL_SIZE = 640;

/** The map's circles, in px: outer radius, center's radius, one ring's thickness. */
export interface RingGeometry {
  R: number;
  r0: number;
  ring: number;
  depth: number;
}

/** The circles of a map `size` px wide showing `depth` rings (the same as before v0.53.3). */
export function ringGeometry(size: number, depth: number): RingGeometry {
  const d = clampDepth(depth);
  const R = size / 2 - 4;
  const r0 = R * (d === 2 ? 0.32 : 0.27);
  return { R, r0, ring: (R - r0) / d, depth: d };
}

/** The smallest angle (degrees) of an arc on ring `level`: clickable and its name readable along the radius. */
export function minDegOf(level: number, g: RingGeometry): number {
  const px = Math.max(RING_CLICK_PX, RADIAL_PX);
  return ((px / (g.r0 + (level - 0.5) * g.ring)) * 180) / Math.PI;
}

/** v0.53.5: the smallest angle (degrees) of a favorite's arc on ring `level` ({@link FAVORITE_PX}). */
export function favoriteDegOf(level: number, g: RingGeometry): number {
  return ((FAVORITE_PX / (g.r0 + (level - 0.5) * g.ring)) * 180) / Math.PI;
}

/** The angle (degrees) the whole name needs along an arc of ring `level` (with a margin). */
export function nameDegOf(name: string, level: number, g: RingGeometry): number {
  const px = name.length * RING_FONT * CHAR_EM + 12;
  return ((px / (g.r0 + (level - 0.5) * g.ring)) * 180) / Math.PI;
}

/** The inner and outer radius of an arc (an `outer` arc goes to the edge of the map). */
export function arcRadii(arc: Pick<RingArc, 'depth' | 'outer'>, g: RingGeometry): [number, number] {
  const ri = g.r0 + (arc.depth - 1) * g.ring + 1;
  return [ri, arc.outer ? g.R : g.r0 + arc.depth * g.ring];
}

/** The name as it fits in `room` px (« … » when shortened), or null when not even 4 characters fit. */
export function fitLabel(name: string, room: number, font: number): string | null {
  const max = Math.floor(room / (font * CHAR_EM));
  if (max < 4) return null;
  return name.length <= max ? name : `${name.slice(0, max - 1)}…`;
}

/**
 * Where an arc's name goes in « Équilibré »: along the arc when the whole name
 * fits there, otherwise along the radius (from the center outward), which holds
 * in a much thinner arc. `tangent` says which.
 */
export function balancedLabel(
  arc: Pick<RingArc, 'depth' | 'outer' | 'start' | 'end' | 'name'>,
  g: RingGeometry,
): { text: string | null; tangent: boolean } {
  const [ri, ro] = arcRadii(arc, g);
  const rm = (ri + ro) / 2;
  const along = ((arc.end - arc.start) * Math.PI * rm) / 180 - 10;
  const across = ro - ri - 10;
  const whole = arc.name.length * RING_FONT * CHAR_EM;
  if (whole <= along && ro - ri >= RING_FONT + 6) return { text: arc.name, tangent: true };
  if (along + 10 >= RING_FONT + 3)
    return { text: fitLabel(arc.name, across, RING_FONT), tangent: false };
  return { text: fitLabel(arc.name, along, RING_FONT), tangent: true };
}

/** A folder as the layout handles it: its drawn sub-folders, and the angle its sector needs. */
interface Item {
  node: RingNode;
  level: number;
  kids: Item[];
  /** Some of its sub-folders were not drawn (rings reduced): they appear once it is entered. */
  cut: boolean;
  need: number;
  /** Arcs drawn under it (all its drawn descendants). */
  below: number;
}

const byName = (a: RingNode, b: RingNode) =>
  a.name.localeCompare(b.name, 'fr') || a.rel.localeCompare(b.rel);

/**
 * The arcs of the « Équilibré » layout, ring by ring.
 *
 * 1. Each arc first gets its minimal angle ({@link minDegOf}: clickable, its
 *    name along the radius, to the edge of the map). An arc with drawn
 *    sub-folders has only its ring's thickness along the radius: it needs the
 *    angle of its whole name along the arc ({@link nameDegOf}), and at least the
 *    sum of its drawn children's needs.
 * 2. When the first ring needs more than 360°, rings are taken away first: the
 *    deepest drawn level of the heaviest branch goes, again and again (its
 *    sub-folders appear when the folder is entered). Only when every folder of
 *    the first ring is alone on its sector and they still do not fit, the last
 *    ones (alphabetically) become one « +N autres » arc that lists them.
 * 3. What is left of an angle goes to the arcs with drawn sub-folders, in
 *    proportion to how many arcs are drawn under them; a folder without drawn
 *    sub-folders keeps its minimum (when all siblings are such, they share it
 *    equally). Children always cover their parent's angle exactly.
 *
 * Order: alphabetical (French), as the tree. A project and a « Fin de route »
 * are never split. No arc for the files: they are told in the center. An arc
 * with nothing drawn under it goes to the edge of the map (`outer`).
 */
export function buildBalancedRings(center: RingNode, g: RingGeometry): RingArc[] {
  const depth = clampDepth(g.depth);
  const minDeg = (level: number) => minDegOf(level, g);
  // v0.53.5: a favorite's own minimum is wider (its star).
  const ownMin = (it: Item) =>
    it.node.favorite ? Math.max(minDeg(it.level), favoriteDegOf(it.level, g)) : minDeg(it.level);
  const splittable = (n: RingNode) => !n.project && !n.endOfRoute;
  const measure = (it: Item) => {
    const kids = it.kids.reduce((n, k) => n + k.need, 0);
    // With sub-folders drawn, only the ring's thickness is left along the radius:
    // the whole name goes along the arc, so the arc needs that angle too.
    it.need = it.kids.length
      ? Math.max(ownMin(it), kids, nameDegOf(it.node.name, it.level, g))
      : ownMin(it);
    it.below = it.kids.reduce((n, k) => n + 1 + k.below, 0);
  };
  const build = (node: RingNode, level: number): Item => {
    const it: Item = { node, level, kids: [], cut: node.cut === true, need: 0, below: 0 };
    if (level < depth && splittable(node))
      it.kids = node.children
        .filter((c) => !c.quiet)
        .sort(byName)
        .map((c) => build(c, level + 1));
    measure(it);
    return it;
  };
  // v0.53.5: a « Discret » folder has no arc and is never in « +N autres ».
  const top = center.children
    .filter((c) => !c.quiet)
    .sort(byName)
    .map((c) => build(c, 1));
  /** The heaviest of `list`, a branch without a favorite first (its rings go first). */
  const heaviest = (list: Item[]) =>
    list.reduce((a, b) => {
      const ka = isKept(a.node);
      const kb = isKept(b.node);
      if (ka !== kb) return ka ? b : a;
      return b.need > a.need ? b : a;
    });

  /** Takes one level away in the heaviest branch of `it`; false when nothing is left to take. */
  const shrink = (it: Item): boolean => {
    if (!it.kids.length) return false;
    const withKids = it.kids.filter((k) => k.kids.length);
    if (!withKids.length) {
      it.kids = [];
      it.cut = true;
    } else {
      shrink(heaviest(withKids));
    }
    measure(it);
    return true;
  };
  const total = () => top.reduce((n, it) => n + it.need, 0);
  while (total() > 360 + 1e-9) {
    const candidates = top.filter((it) => it.kids.length);
    if (!candidates.length) break;
    shrink(heaviest(candidates));
  }

  // Last resort: the first ring holds `fit` arcs, the last of them « +N autres ».
  let kept = top;
  let grouped: Item[] = [];
  const fit = Math.floor(360 / minDeg(1) + 1e-9);
  if (top.length > fit) {
    // v0.53.5: a favorite (or the way to one) is never grouped; the others fill
    // the places left, alphabetically.
    const room = Math.max(0, fit - 1 - top.filter((it) => isKept(it.node)).length);
    const free = top.filter((it) => !isKept(it.node));
    const keep = new Set([...top.filter((it) => isKept(it.node)), ...free.slice(0, room)]);
    kept = top.filter((it) => keep.has(it));
    grouped = top.filter((it) => !keep.has(it));
  }

  const out: RingArc[] = [];
  const arcOf = (
    it: Item,
    hue: number | null,
    parent: string | null,
  ): Omit<RingArc, 'start' | 'end'> => ({
    key: it.node.rel,
    kind: 'dir',
    id: it.node.id,
    rel: it.node.rel,
    depth: it.level,
    name: it.node.name,
    files: it.node.totalFiles,
    bytes: it.node.totalBytes,
    hue,
    project: it.node.project,
    endOfRoute: it.node.endOfRoute === true,
    ...(it.node.favorite ? { favorite: true } : {}),
    grouped: 0,
    parent,
    outer: it.kids.length === 0,
    cut: it.cut,
  });
  const lay = (
    items: Item[],
    start: number,
    end: number,
    hue: number | null,
    parent: string | null,
    extra?: Omit<RingArc, 'start' | 'end'>,
  ) => {
    const span = end - start;
    const n = items.length + (extra ? 1 : 0);
    if (!n) return;
    const extraNeed = extra ? minDeg(1) : 0;
    const needs = items.reduce((s, it) => s + it.need, 0) + extraNeed;
    const rest = Math.max(0, span - needs);
    // v0.53.5: more favorites than room (they are never grouped): each gets its share.
    const fold = needs > span ? span / needs : 1;
    const weights = items.reduce((s, it) => s + it.below, 0);
    let at = start;
    items.forEach((it, i) => {
      const share = weights > 0 ? (rest * it.below) / weights : rest / n;
      const last = i === items.length - 1 && !extra;
      const to = last ? end : at + it.need * fold + share;
      const arc: RingArc = {
        ...arcOf(it, hue ?? i % RING_HUES.length, parent),
        start: at,
        end: to,
      };
      out.push(arc);
      lay(it.kids, at, to, arc.hue, arc.key);
      at = to;
    });
    if (extra) out.push({ ...extra, start: at, end });
  };
  const others: Omit<RingArc, 'start' | 'end'> | undefined = grouped.length
    ? {
        key: `${center.rel}#others`,
        kind: 'others',
        id: null,
        rel: center.rel,
        depth: 1,
        name: `+${grouped.length} autres`,
        files: grouped.reduce((s, it) => s + it.node.totalFiles, 0),
        bytes: grouped.reduce((s, it) => s + it.node.totalBytes, 0),
        hue: null,
        project: null,
        grouped: grouped.length,
        parent: null,
        outer: true,
        members: grouped.map((it) => ({ id: it.node.id, rel: it.node.rel, name: it.node.name })),
      }
    : undefined;
  // With « +N autres », every kept arc is alone on its sector: they share 360° equally with it.
  lay(kept, 0, 360, null, null, others);
  return out;
}

/** v0.53.5: the widest map the page draws is well under this (px): the bound of {@link pruneForLayout}. */
const PRUNE_SIZE = 2400;

/**
 * v0.53.5: the tree the route sends for « Équilibré », without the sub-folders
 * that can never be drawn: a folder (not the center) with more sub-folders
 * than its ring could hold whole, even on a {@link PRUNE_SIZE} px map, always
 * ends up « cut » by {@link buildBalancedRings}; they are left out (`cut`).
 * The center's own sub-folders are all kept (the « +N autres » list). Measured
 * on 51 645 folders: 10 MB and 4.5 s for the whole Documents map before.
 */
export function pruneForLayout(center: RingNode, depth: number): RingNode {
  const g = ringGeometry(PRUNE_SIZE, depth);
  const fit = (level: number) => Math.floor(360 / minDegOf(level, g));
  const copy = (n: RingNode, level: number): RingNode => {
    if (level >= 1 && n.children.length > fit(level + 1)) return { ...n, children: [], cut: true };
    return { ...n, children: n.children.map((c) => copy(c, level + 1)) };
  };
  return copy(center, 0);
}
