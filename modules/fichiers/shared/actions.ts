// v0.53.0 (ADR 0073): the actions on Thomas's files — the FIRST version of
// « Fichiers » that changes his folders. Each one starts from a click, on an
// element he sees; each one is written in a journal with its « Annuler ».
// What the server and the screen share (types, the extensions offered).

/** What an action did. */
export type ActionKind = 'rename' | 'move' | 'create' | 'trash' | 'tidy';

/** Where an action stands: done, undone (« Annuler »), failed (nothing changed). */
export type ActionState = 'done' | 'undone' | 'failed';

/** The extensions offered by « Nouveau fichier » (an empty file). */
export const EMPTY_FILE_EXTS = [
  'txt',
  'md',
  'py',
  'js',
  'ts',
  'html',
  'css',
  'json',
  'tex',
  'c',
  'cpp',
  'h',
  'java',
  'csv',
] as const;

/**
 * Office documents: never an empty file (Word, Excel and PowerPoint refuse a
 * file of 0 byte) — a valid empty document shipped with ToolBox
 * (assets/modeles), checked by a test with a reader.
 */
export const OFFICE_EXTS = ['docx', 'xlsx', 'pptx'] as const;

export type NewFileExt = (typeof EMPTY_FILE_EXTS)[number] | (typeof OFFICE_EXTS)[number];

export const isNewFileExt = (v: unknown): v is NewFileExt =>
  typeof v === 'string' &&
  ((EMPTY_FILE_EXTS as readonly string[]).includes(v) ||
    (OFFICE_EXTS as readonly string[]).includes(v));

/** How the menu names an extension. */
export const NEW_FILE_LABEL: Partial<Record<NewFileExt, string>> = {
  txt: 'Texte (.txt)',
  md: 'Markdown (.md)',
  docx: 'Document Word (.docx)',
  xlsx: 'Classeur Excel (.xlsx)',
  pptx: 'Présentation PowerPoint (.pptx)',
};

/** One element of an action, as the history shows it. */
export interface ActionItemDto {
  entryId: string;
  name: string;
  isDir: boolean;
  /** The path before (« Documents › Cours › a.pdf »), null for a creation. */
  from: string | null;
  /** The path after, null for the Recycle Bin. */
  to: string | null;
}

/** An action (one click: one or several elements), as the history shows it. */
export interface ActionDto {
  groupId: string;
  kind: ActionKind;
  at: string;
  state: ActionState;
  /** Why it failed, or why « Annuler » is not possible any more. */
  reason: string | null;
  undoneAt: string | null;
  items: ActionItemDto[];
  /** What the screen says (« « a.pdf » renommé en « b.pdf » »). */
  summary: string;
}

/** The answer of an action. */
export type ActionResult =
  | {
      ok: true;
      groupId: string;
      summary: string;
      /** The element created or the elements moved (to select them). */
      entryIds: string[];
      /** « Projet Git : le changement apparaîtra dans git status ». */
      note: string | null;
    }
  | {
      ok: false;
      /** The name is taken there: nothing done; `suggestion` is the free « nom (2) ». */
      conflict?: { name: string; suggestion: string }[];
      /** The extension would change: nothing done until Thomas confirms it. */
      extensionChange?: { from: string; to: string };
      message: string;
    };

/** What a confirmation names (« Mettre « Cours » et ses 12 fichiers à la Corbeille ? »). */
export interface DescribedDto {
  id: string;
  name: string;
  isDir: boolean;
  /** Files under a folder (from the index), 1 for a file. */
  files: number;
  /** The path shown (« Documents › Cours »). */
  where: string;
}

/** « Annuler »: done, refused (with the reason), or the Recycle Bin to open by hand. */
export type UndoResult =
  | { ok: true; summary: string }
  | {
      ok: false;
      message: string;
      openBin?: boolean;
      /** v0.53.1: the original name is taken there; `suggestion`, the free « nom (2) » (after a confirmation). */
      conflict?: { name: string; suggestion: string }[];
    };

/** The extension of a name, lower case, without its dot (« » for none). */
export function extensionOf(name: string): string {
  const at = name.lastIndexOf('.');
  return at > 0 && at < name.length - 1 ? name.slice(at + 1).toLowerCase() : '';
}
