// v0.52.0 (moved from tracked.ts, ADR 0069): « Le retrouver… » —
// a folder compared with the files known of it (read only), to tell whether
// it is the same project, renamed or moved. The scan of real folders
// (v0.52.1) uses it when a followed folder is no longer where it was.
import path from 'node:path';
import { hashFileChecked } from './copy';
import { walkProject, type ExclusionChoices } from './exclusions';

/** A file as the index knew it. */
export interface KnownFile {
  rel: string;
  size: number;
  sha256: string;
}

/** What a candidate folder holds compared with the known files. */
export interface FolderComparison {
  path: string;
  /** Files found identical (same path, same fingerprint). */
  same: number;
  changed: string[];
  added: string[];
  missing: string[];
  /** How many files were known. */
  known: number;
  /** At least half of the known files found the same: it is the same folder. */
  looksLike: boolean;
}

/** At most this many names listed per kind of difference. */
export const MAX_LISTED = 50;

/**
 * Compares `candidate` with the `known` files (its exclusions apart): read
 * only, never writes. A file of the same size is read for its fingerprint.
 */
export async function compareFolder(
  known: readonly KnownFile[],
  candidate: string,
  choices: ExclusionChoices,
  signal?: AbortSignal,
): Promise<FolderComparison> {
  const index = new Map(known.map((f) => [f.rel, f]));
  const w = await walkProject(candidate, choices, { signal });
  const out: FolderComparison = {
    path: candidate,
    same: 0,
    changed: [],
    added: [],
    missing: [],
    known: index.size,
    looksLike: false,
  };
  for (const f of w.files) {
    const k = index.get(f.rel);
    index.delete(f.rel);
    if (!k) {
      out.added.push(f.rel);
      continue;
    }
    const sha =
      k.size === f.size
        ? await hashFileChecked(path.join(candidate, ...f.rel.split('/')), { signal })
        : null;
    if (sha === k.sha256) out.same++;
    else out.changed.push(f.rel);
  }
  out.missing = [...index.keys()];
  out.looksLike = out.known === 0 ? w.files.length === 0 : out.same * 2 >= out.known;
  out.changed = out.changed.slice(0, MAX_LISTED);
  out.added = out.added.slice(0, MAX_LISTED);
  out.missing = out.missing.slice(0, MAX_LISTED);
  return out;
}
