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

/**
 * Groups problems by kind (in {@link PROBLEM_ORDER}), then by containing folder
 * (the most problems first, then by path). Each folder keeps at most `perFolder`
 * items, its `count` stays exact.
 */
export function groupProblems(items: readonly ProblemItem[], perFolder = 200): ProblemGroup[] {
  const byKind = new Map<ProblemKind, Map<string, ProblemFolderGroup>>();
  const labels = new Map<ProblemKind, string>();
  for (const p of items) {
    labels.set(p.kind, p.label);
    let folders = byKind.get(p.kind);
    if (!folders) byKind.set(p.kind, (folders = new Map()));
    let g = folders.get(p.folder);
    if (!g) folders.set(p.folder, (g = { folder: p.folder, count: 0, items: [] }));
    g.count++;
    if (g.items.length < perFolder) g.items.push(p);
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
