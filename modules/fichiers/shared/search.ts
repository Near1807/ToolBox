// v0.52.2 (ADR 0071): the search of « Fichiers » — the folded names (without
// accents nor capitals), the words of a query, and what the routes answer.
// Shared by the server and the screen. Pure.

/** Ligatures a name may hold, written as two letters. */
const LIGATURES: Record<string, string> = { œ: 'oe', æ: 'ae', ß: 'ss', ﬁ: 'fi', ﬂ: 'fl' };

/**
 * A name as the search compares it: lowercase, without accents (NFD, the
 * combining marks dropped), ligatures written out. « Synthèse_Thermo.PDF » →
 * « synthese_thermo.pdf ». Stored in `fichiers__entries.name_key`.
 */
export function nameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[œæßﬁﬂ]/g, (c) => LIGATURES[c] ?? c);
}

/** The words of a query, folded like the names (at most 12; every word must be found). */
export function queryWords(query: string): string[] {
  return nameKey(query)
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, 12);
}

/** The filters of the search (all optional). */
export interface SearchFilters {
  /** A family of kinds.ts (« document », « code »…). */
  kind?: string;
  /** One scanned folder. */
  rootId?: string;
  /** Modified on or after this date (YYYY-MM-DD). */
  from?: string;
  /** Modified on or before this date (YYYY-MM-DD). */
  to?: string;
  /** Size in bytes, at least / at most. */
  minSize?: number;
  maxSize?: number;
  /** Recreatable and hidden folders and files too (« Afficher les dossiers cachés »). */
  hidden?: boolean;
  /** v0.52.4: labels « famille:valeur » (AND between families, OR inside one). */
  labels?: string[];
}

/** One entry found by its name. */
export interface NameHitDto {
  id: string;
  rootId: string;
  /** The folder holding it (relative, « / »), for « Afficher dans le dossier ». */
  parentRel: string;
  rel: string;
  name: string;
  ext: string;
  dir: boolean;
  size: number;
  mtime: string | null;
  onlineOnly: boolean;
  /** « Documents › Cours › Thermo » (the scanned folder's name first). */
  where: string;
}

/** One file found in its content: its parts (a PDF's pages) with an extract. */
export interface ContentHitDto extends NameHitDto {
  /** The extracts, the words between U+0001 and U+0002 (MarkedText). */
  hits: { part: string; snippet: string }[];
  /** Parts holding the words (a PDF: pages). */
  partCount: number;
}

export interface NameSearchDto {
  query: string;
  results: NameHitDto[];
  /** More than shown (the limit was reached). */
  more: boolean;
  ms: number;
}

export interface ContentSearchDto {
  query: string;
  results: ContentHitDto[];
  ms: number;
  /** Is the content read in at least one scanned folder? */
  enabled: boolean;
}

/** Why a file was not read (its state's status). */
export type ReadStatus =
  'ok' | 'notext' | 'online-only' | 'toobig' | 'toolong' | 'password' | 'error' | 'unsupported';

export const READ_STATUS_LABEL: Record<ReadStatus, string> = {
  ok: 'Lu',
  notext: 'Pas de texte (image ou scan : pas de reconnaissance de texte)',
  'online-only': 'Seulement sur OneDrive : jamais lu (il le sera quand il sera sur le PC)',
  toobig: 'Trop gros',
  toolong: 'Délai dépassé',
  password: 'Protégé par mot de passe',
  error: 'Illisible',
  unsupported: 'Type non lu',
};

/** The content reading's state, per scanned folder and in all (GET /content). */
export interface ContentStateDto {
  paused: boolean;
  /** Waiting for a scan to end. */
  waitingForScan: boolean;
  jobId: string | null;
  roots: {
    id: string;
    name: string;
    enabled: boolean;
    /** Readable files (by type and size) in this folder. */
    total: number;
    /** Files read (their state matches their size and date), whatever the result. */
    done: number;
    withText: number;
    unread: number;
  }[];
}

/** A file not read, with its reason (GET /content/unread). */
export interface UnreadDto {
  id: string;
  path: string;
  status: ReadStatus;
  label: string;
  reason: string | null;
  at: string;
}

/** The query string of a search (q and the filters set). */
export function searchQuery(query: string, f: SearchFilters): string {
  const p = new URLSearchParams({ q: query });
  if (f.kind) p.set('kind', f.kind);
  if (f.rootId) p.set('root', f.rootId);
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (f.minSize !== undefined) p.set('min', String(f.minSize));
  if (f.maxSize !== undefined) p.set('max', String(f.maxSize));
  if (f.hidden) p.set('hidden', '1');
  for (const l of f.labels ?? []) p.append('l', l);
  return p.toString();
}
