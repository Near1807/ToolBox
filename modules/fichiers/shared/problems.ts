// v0.52.3: the scan's problems sorted — by kind, then by folder
// (« 12 chemins trop longs dans …\Stickz »). Pure, shared by the route and its tests.
import type { ProblemKind } from './scan-types';

/** One problem as the screen shows it. */
export interface ProblemItem {
  id: string;
  /** The full path of the file or folder concerned. */
  path: string;
  /** The full path of the folder that contains it. */
  folder: string;
  /** The full path of its scanned folder (groups never go above it). */
  root: string;
  kind: ProblemKind;
  label: string;
  reason: string;
  at: string;
}

/** The problems of one kind in one folder. */
export interface ProblemFolderGroup {
  folder: string;
  count: number;
  /** The first ones only (`perFolder`); `count` is the true number. */
  items: ProblemItem[];
}

/** The problems of one kind, folder by folder (the largest group first). */
export interface ProblemGroup {
  kind: ProblemKind;
  label: string;
  count: number;
  folders: ProblemFolderGroup[];
}

/** The order in which kinds are shown: what blocks reading first, then what the backup will meet. */
export const PROBLEM_ORDER: readonly ProblemKind[] = [
  'access',
  'timeout',
  'error',
  'long-path',
  'name',
  'link',
];

/** How many levels a folder's problems may climb to join others (Stickz › pack › sous-dossier › …). */
export const GROUP_LEVELS = 4;

/** The parent of a full path (Windows or POSIX separators). */
const up = (p: string) => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')));

/**
 * Where a folder's problems are listed: the deepest folder, at most
 * {@link GROUP_LEVELS} levels above it and never above its scanned folder,
 * that another folder with problems of the same kind has at the same distance
 * (the packs under « Stickz », each « Pack N\\…\\… », are listed together
 * under Stickz; « Autre » and « …\\Stickz » are not merged into Documents);
 * itself otherwise.
 */
function meetingPoints(folders: { folder: string; root: string }[]): Map<string, string> {
  const ancestors = (f: { folder: string; root: string }) => {
    const out = [f.folder];
    for (let a = f.folder, k = 0; k < GROUP_LEVELS; k++) {
      const next = up(a);
      if (!next || next.length < f.root.length || next === a) break;
      out.push((a = next));
    }
    return out;
  };
  const lists = folders.map((f) => ({ folder: f.folder, up: ancestors(f) }));
  // An ancestor and its distance: two folders meet there when both are as deep below it.
  const key = (a: string, k: number) => `${k}\u0000${a}`;
  const seen = new Map<string, number>();
  for (const l of lists)
    l.up.forEach((a, k) => seen.set(key(a, k), (seen.get(key(a, k)) ?? 0) + 1));
  const out = new Map<string, string>();
  for (const l of lists)
    out.set(l.folder, l.up.find((a, k) => k > 0 && (seen.get(key(a, k)) ?? 0) >= 2) ?? l.folder);
  return out;
}

/**
 * Groups problems by kind (in {@link PROBLEM_ORDER}), then by folder: the
 * containing folder, or the nearest folder it shares with others (see
 * `meetingPoints`). The most problems first, then by path. Each folder keeps
 * at most `perFolder` items, its `count` stays exact.
 */
export function groupProblems(items: readonly ProblemItem[], perFolder = 200): ProblemGroup[] {
  const byKind = new Map<ProblemKind, Map<string, ProblemFolderGroup>>();
  const labels = new Map<ProblemKind, string>();
  const kinds = new Map<ProblemKind, ProblemItem[]>();
  for (const p of items) {
    labels.set(p.kind, p.label);
    const list = kinds.get(p.kind);
    if (list) list.push(p);
    else kinds.set(p.kind, [p]);
  }
  for (const [kind, list] of kinds) {
    const distinct = new Map(list.map((p) => [p.folder, { folder: p.folder, root: p.root }]));
    const meet = meetingPoints([...distinct.values()]);
    const folders = new Map<string, ProblemFolderGroup>();
    byKind.set(kind, folders);
    for (const p of list) {
      const at = meet.get(p.folder) ?? p.folder;
      let g = folders.get(at);
      if (!g) folders.set(at, (g = { folder: at, count: 0, items: [] }));
      g.count++;
      if (g.items.length < perFolder) g.items.push(p);
    }
  }
  const rank = (k: ProblemKind) => {
    const i = PROBLEM_ORDER.indexOf(k);
    return i < 0 ? PROBLEM_ORDER.length : i;
  };
  return [...byKind.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([kind, folders]) => {
      const list = [...folders.values()].sort(
        (a, b) => b.count - a.count || a.folder.localeCompare(b.folder),
      );
      for (const f of list) f.items.sort((a, b) => a.path.localeCompare(b.path));
      return {
        kind,
        label: labels.get(kind) ?? kind,
        count: list.reduce((n, f) => n + f.count, 0),
        folders: list,
      };
    });
}

/** « 12 chemins trop longs » — the count and the kind, in words (French). */
export function problemCount(kind: ProblemKind, n: number): string {
  const words: Record<ProblemKind, [string, string]> = {
    'long-path': ['chemin trop long', 'chemins trop longs'],
    name: ['nom refusé par Windows', 'noms refusés par Windows'],
    access: ['accès refusé', 'accès refusés'],
    link: ['lien ou jonction', 'liens ou jonctions'],
    timeout: ['dossier qui ne répond pas', 'dossiers qui ne répondent pas'],
    error: ['erreur de lecture', 'erreurs de lecture'],
  };
  const [one, many] = words[kind] ?? [kind, kind];
  return `${n} ${n > 1 ? many : one}`;
}
