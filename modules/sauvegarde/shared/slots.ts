// v0.54.0 (ADR 0076): the name an element of the list gets on the disk, at
// the root of « Sauvegarde ToolBox » — its own name, readable in the
// Explorer. Two elements of the same name never share one: the second gets
// « Projet (Documents) » (its parent folder's name), then « Projet (2) »…
// A name once given on a disk stays its element's for good (even removed from
// the list): it is never given to another one. Pure (tested).

/** A name compared as Windows does (case and accents as typed, case ignored). */
export const slotKey = (name: string) => name.normalize('NFC').toLowerCase();

/** « Rapport.pdf » → [« Rapport », « .pdf »]; a folder or « .profile » keeps its whole name. */
function split(name: string, isFile: boolean): [string, string] {
  if (!isFile) return [name, ''];
  const at = name.lastIndexOf('.');
  return at > 0 ? [name.slice(0, at), name.slice(at)] : [name, ''];
}

/**
 * A free name for an element named `name` whose parent folder is `parent`:
 * `taken` holds the keys (slotKey) of the names already used on that disk
 * (by ToolBox's records AND by what is already in the folder).
 */
export function slotName(
  name: string,
  parent: string,
  isFile: boolean,
  taken: ReadonlySet<string>,
): string {
  const [stem, ext] = split(name, isFile);
  const candidates = [name];
  if (parent && slotKey(parent) !== slotKey(stem)) candidates.push(`${stem} (${parent})${ext}`);
  for (const c of candidates) if (!taken.has(slotKey(c))) return c;
  for (let n = 2; ; n++) {
    const c = `${stem} (${n})${ext}`;
    if (!taken.has(slotKey(c))) return c;
  }
}

/** The name an element shows (the last part of its path; a drive: « E »). */
export function baseNameOf(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  const last = parts[parts.length - 1] ?? p;
  return last.replace(/:$/, '') || p;
}
