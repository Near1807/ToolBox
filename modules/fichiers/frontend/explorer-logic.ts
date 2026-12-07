// v0.52.1: the explorer's pure rules (tested): the order of a folder's
// entries, « il y a … ».
import type { EntryDto } from '../shared/scan-types';

const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

export type SortKey = 'name' | 'date' | 'size' | 'type';

/** Sub-folders first, then files, by the key chosen; v0.53.5: the « Discret » ones after all the others (pure: tested). */
export function sortEntries(list: readonly EntryDto[], key: SortKey, desc: boolean): EntryDto[] {
  const sign = desc ? -1 : 1;
  const by = (a: EntryDto, b: EntryDto): number => {
    switch (key) {
      case 'date':
        return (a.mtime ?? '').localeCompare(b.mtime ?? '');
      case 'size':
        return a.size - b.size;
      case 'type':
        return collator.compare(a.ext, b.ext);
      default:
        return 0;
    }
  };
  return [...list].sort(
    (a, b) =>
      Number(a.quiet === true) - Number(b.quiet === true) ||
      Number(b.dir) - Number(a.dir) ||
      sign * by(a, b) ||
      sign * collator.compare(a.name, b.name),
  );
}

/** « il y a 3 min », « il y a 2 h », « hier »… */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return 'jamais';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86_400) return `il y a ${Math.round(s / 3600)} h`;
  const d = Math.round(s / 86_400);
  return d === 1 ? 'hier' : `il y a ${d} jours`;
}
