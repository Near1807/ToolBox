// v0.45.0: names ToolBox writes on a disk (moved in v0.52.0) — always valid on Windows, so
// that the folder stays readable without ToolBox (règle 2 du cahier des
// charges). Pure (tested).

/** Characters Windows refuses in a name (and every control character, below). */
const FORBIDDEN = /[<>:"/\\|?*]/g;
const controlsOut = (text: string) =>
  [...text].map((c) => (c.charCodeAt(0) < 32 ? '_' : c)).join('');
/** Names Windows reserves, with or without an extension (« CON », « nul.txt »). */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** The longest name kept (the whole path must stay under Windows' 260 characters). */
export const MAX_NAME = 100;
/** A folder's name: shorter. */
export const MAX_FOLDER = 60;

/** Splits « rapport.final.pdf » into « rapport.final » and « .pdf » (a leading dot is not an extension). */
export function splitExtension(name: string): { base: string; ext: string } {
  const at = name.lastIndexOf('.');
  if (at <= 0 || at === name.length - 1) return { base: name, ext: '' };
  const ext = name.slice(at);
  // « .tar.gz », not « .gz » alone, when the base also ends with « .tar ».
  if (/^\.(gz|bz2|xz|zst)$/i.test(ext) && /\.tar$/i.test(name.slice(0, at)))
    return { base: name.slice(0, at - 4), ext: name.slice(at - 4) };
  return /^\.[\w-]{1,12}$/.test(ext) ? { base: name.slice(0, at), ext } : { base: name, ext: '' };
}

/**
 * A name Windows accepts: forbidden characters replaced, no trailing dot or
 * space, not a reserved name, at most `max` characters (the extension kept).
 */
export function safeName(name: string, max = MAX_NAME): string {
  let clean = controlsOut(name.normalize('NFC'))
    .replace(FORBIDDEN, '_')
    .replace(/\s+/g, ' ')
    .trim();
  clean = clean.replace(/[. ]+$/, '');
  if (!clean || /^_+$/.test(clean)) clean = 'Sans nom';
  if (RESERVED.test(clean)) clean = `_${clean}`;
  if (clean.length > max) {
    const { base, ext } = splitExtension(clean);
    const room = Math.max(1, max - ext.length);
    clean = `${base.slice(0, room).trimEnd()}${ext}`;
  }
  return clean;
}

/**
 * v0.53.0 (ADR 0073): why Windows (or ToolBox) refuses a name Thomas typed —
 * never corrected in silence — or null when it is valid: empty, too long,
 * « . » or « .. », a forbidden character (< > : " / \ | ? * or a control
 * character), a reserved name (CON, nul.txt…), a trailing space or dot.
 */
export function nameRefusal(name: string): string | null {
  if (name.trim() === '') return 'Le nom est vide.';
  if (name === '.' || name === '..') return '« . » et « .. » ne sont pas des noms.';
  if ([...name].some((c) => c.charCodeAt(0) < 32))
    return 'Le nom contient un caractère invisible (retour à la ligne, tabulation…).';
  const bad = [...new Set(name.match(FORBIDDEN) ?? [])];
  if (bad.length) return `Windows refuse ces caractères dans un nom : ${bad.join(' ')}`;
  if (/[. ]$/.test(name)) return 'Windows refuse un nom qui finit par un espace ou un point.';
  if (/^ /.test(name)) return 'Le nom commence par un espace.';
  if (RESERVED.test(name)) return `« ${name.split('.')[0]} » est un nom réservé par Windows.`;
  if (name.length > 255) return 'Le nom est trop long (255 caractères au plus).';
  return null;
}

/** « rapport.pdf », 2 → « rapport (2).pdf ». */
export function withNumber(name: string, n: number): string {
  if (n <= 1) return name;
  const { base, ext } = splitExtension(name);
  return `${base} (${n})${ext}`;
}

/**
 * The first free name among « name », « name (2) », « name (3) »… — a
 * collision never replaces a file. `taken` is case-insensitive (Windows).
 */
export function freeName(name: string, taken: (candidate: string) => boolean): string {
  for (let n = 1; n < 10_000; n++) {
    const candidate = withNumber(name, n);
    if (!taken(candidate)) return candidate;
  }
  throw new Error(`Aucun nom libre pour « ${name} »`);
}

/** ToolBox's own folders (never a folder of Thomas's: folderName). v0.50.0: « À ranger ». */
export const PENDING_FOLDER = '_À ranger';
/** v0.50.0: the folder of the old « Arrivée », removed at the start when it is empty. */
export const OLD_ARRIVAL_FOLDER = '_Arrivée';
export const TRASH_FOLDER = '_Corbeille';
/** v0.46.0: ToolBox's own folder on the disk (history, disk Recycle Bin, database copy). */
export const DISK_SYSTEM_FOLDER = '_ToolBox';
const RESERVED_FOLDERS = new Set(
  [PENDING_FOLDER, OLD_ARRIVAL_FOLDER, TRASH_FOLDER, DISK_SYSTEM_FOLDER].map((n) =>
    n.toLowerCase(),
  ),
);

/** A folder's name on the disk: valid on Windows, never one of ToolBox's own folders. */
export function folderName(name: string): string {
  const safe = safeName(name, MAX_FOLDER);
  return RESERVED_FOLDERS.has(safe.toLowerCase()) ? `${safe}_` : safe;
}

/**
 * v0.48.0: why a name typed for a folder is not a valid Windows folder name
 * (the folder on the disk carries exactly that name), or null when it is.
 */
export function invalidName(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Nom vide';
  const bad = [...new Set(n.match(/[<>:"|?*]/g) ?? [])];
  if (bad.length) return `« ${n} » : caractère interdit par Windows (${bad.join(' ')})`;
  if ([...n].some((c) => c.charCodeAt(0) < 32)) return `« ${n} » : caractère invisible interdit`;
  if (/[. ]$/.test(n)) return `« ${n} » : un nom ne finit pas par un point sur Windows`;
  if (RESERVED.test(n)) return `« ${n} » : nom réservé par Windows`;
  if (n.length > MAX_FOLDER)
    return `« ${n.slice(0, 20)}… » : trop long (${MAX_FOLDER} caractères au plus)`;
  if (RESERVED_FOLDERS.has(n.toLowerCase())) return `« ${n} » : nom réservé à ToolBox`;
  return null;
}
