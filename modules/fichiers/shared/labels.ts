// v0.52.4 (ADR 0072): the labels of the real files and folders — pure rules
// shared by the server and the screen (tested). A label lives in ToolBox's
// base, never in the file. A folder's label is the default label of what is
// under it (« héritée de Cours › Thermo »), with no copy in the base; a file
// or a sub-folder may take it off for itself (an exclusion row).
import { fold } from './deduce';
import { LABEL_FAMILIES, type LabelDto, type LabelFamily, type LabelValue } from './types';

/** A row of fichiers__labels: Thomas's label, his exclusion of an inherited one, or a refused proposal. */
export type LabelMode = 'set' | 'exclude' | 'refuse';

export interface LabelRowLite {
  family: LabelFamily;
  value: string;
  mode: LabelMode;
}

/** One step of the chain from the scanned folder down to the element itself. */
export interface ChainNode {
  /** How the screen names it (« Cours › Thermo »). */
  where: string;
  labels: readonly LabelRowLite[];
}

/** The key of a label: its family and its value without accents nor capitals. */
export const labelKey = (l: Pick<LabelValue, 'family' | 'value'>) => `${l.family}:${fold(l.value)}`;

export const isFamily = (v: unknown): v is LabelFamily =>
  typeof v === 'string' && (LABEL_FAMILIES as readonly string[]).includes(v);

/** A value as typed (spaces trimmed and folded, 60 characters at most), or null when empty. */
export function cleanValue(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim().slice(0, 60);
  return s || null;
}

/**
 * The labels an element carries: walked from the top (the scanned folder)
 * down to the element (last). A folder's « set » is inherited by everything
 * under it; an « exclude » takes it off from there down (a file: for itself
 * only). The element's own labels are « choisi », the others « héritée de … ».
 */
export function effectiveLabels(chain: readonly ChainNode[]): LabelDto[] {
  const held = new Map<string, LabelDto>();
  chain.forEach((node, i) => {
    const own = i === chain.length - 1;
    for (const l of node.labels) {
      const key = labelKey(l);
      if (l.mode === 'exclude') held.delete(key);
      else if (l.mode === 'set')
        held.set(key, {
          family: l.family,
          value: l.value,
          origin: own ? 'chosen' : 'default',
          reason: own ? null : `héritée de ${node.where}`,
        });
    }
  });
  return [...held.values()].sort(
    (a, b) =>
      LABEL_FAMILIES.indexOf(a.family) - LABEL_FAMILIES.indexOf(b.family) ||
      a.value.localeCompare(b.value, 'fr'),
  );
}

/** The proposals still to show: never one Thomas refused, nor one already carried. */
export function openProposals(
  guesses: readonly LabelDto[],
  carried: readonly LabelDto[],
  own: readonly LabelRowLite[],
): LabelDto[] {
  const refused = new Set(own.filter((l) => l.mode === 'refuse').map(labelKey));
  const has = new Set(carried.map(labelKey));
  // A family already chosen (or inherited) receives no proposal: a choice is never replaced.
  const families = new Set(carried.map((l) => l.family));
  return guesses.filter(
    (g) => !refused.has(labelKey(g)) && !has.has(labelKey(g)) && !families.has(g.family),
  );
}

/** A low-level change of the labels (the server answers with the ones that undo it). */
export interface LabelOp {
  entryId: string;
  family: LabelFamily;
  value: string;
  /** set / unset: its own label; exclude / unexclude: an inherited one taken off; refuse / unrefuse: a proposal. */
  op: 'set' | 'unset' | 'exclude' | 'unexclude' | 'refuse' | 'unrefuse';
}

/** The inverse of a change (what « Annuler » sends). */
export const inverseOf = (o: LabelOp): LabelOp => ({
  ...o,
  op: (
    {
      set: 'unset',
      unset: 'set',
      exclude: 'unexclude',
      unexclude: 'exclude',
      refuse: 'unrefuse',
      unrefuse: 'refuse',
    } as const
  )[o.op],
});

/** What a label takes on a file whose current labels are `carried` (« Ajouter »). */
export function addOps(entryId: string, label: LabelValue): LabelOp[] {
  return [
    { entryId, ...label, op: 'unexclude' },
    { entryId, ...label, op: 'set' },
  ];
}

/** « Retirer »: its own label is unset; an inherited one is taken off for it only. */
export function removeOps(entryId: string, label: LabelDto): LabelOp[] {
  return [
    {
      entryId,
      family: label.family,
      value: label.value,
      op: label.origin === 'default' ? 'exclude' : 'unset',
    },
  ];
}

/** The families' names on the screen. */
export const FAMILY_LABEL: Record<LabelFamily, string> = {
  nature: 'Nature',
  language: 'Langage',
  year: 'Année',
  origin: 'Origine',
  site: 'Site',
  course: 'Cours',
  prof: 'Prof',
  free: 'Étiquette',
};

/** The families Thomas sets by hand in Fichiers (origin and site come from the Coffre's downloads). */
export const EDITABLE_FAMILIES: LabelFamily[] = [
  'nature',
  'language',
  'year',
  'course',
  'prof',
  'free',
];

/**
 * How many files carry a label, from its rows (sets and exclusions) on
 * folders and files: each « set » counts the files under it, minus those
 * under its nearest rows below (they count for themselves, or not at all).
 * `filesUnder(i)`: the files under node i (1 for a file).
 */
export function countCarriers(
  nodes: readonly { rootId: string; rel: string; mode: 'set' | 'exclude' }[],
  filesUnder: (i: number) => number,
): number {
  const under = (a: { rootId: string; rel: string }, b: { rootId: string; rel: string }) =>
    a.rootId === b.rootId && a.rel !== b.rel && (a.rel === '' || b.rel.startsWith(`${a.rel}/`));
  let total = 0;
  nodes.forEach((n, i) => {
    if (n.mode !== 'set') return;
    const below = nodes
      .map((d, j) => ({ d, j }))
      .filter(({ d }) => under(n, d))
      // The nearest only: no other row between them.
      .filter(({ d }) => !nodes.some((m) => under(n, m) && under(m, d)));
    total += filesUnder(i) - below.reduce((s, { j }) => s + filesUnder(j), 0);
  });
  return total;
}
