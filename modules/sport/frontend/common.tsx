// Pieces shared by the views of the Sport page.
import { Icon } from '@hub/sdk/frontend';
import {
  formatLine,
  fold,
  type Exercise,
  type ExerciseLineDto,
  type ExerciseLineInput,
} from '../shared/exercises';
import { type Session } from '../shared/plan';

export const dayLabel = (date: string, long = false) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(
    'fr-FR',
    long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' },
  );
export const STATUS: Record<
  Session['status'],
  { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }
> = {
  planned: { label: 'prévue', tone: 'neutral' },
  done: { label: 'faite', tone: 'success' },
  missed: { label: 'pas faite', tone: 'danger' },
  cancelled: { label: 'annulée', tone: 'neutral' },
};

export type Run = (action: () => Promise<unknown>) => Promise<boolean>;

/** The exercises of a session, read only (the quick view). */
export function ExerciseLines(props: { lines: ExerciseLineDto[]; empty?: string }) {
  if (!props.lines.length)
    return <p className="small muted">{props.empty ?? 'Pas d’exercice noté.'}</p>;
  return (
    <ol className="sp-exercises">
      {props.lines.map((l, i) => (
        <li key={i}>
          <strong>{l.name}</strong>
          {formatLine(l) && <span className="muted"> · {formatLine(l)}</span>}
        </li>
      ))}
    </ol>
  );
}

const LIBRARY_LIST = 'sport-exercise-library';

/** Names of the library, offered while typing (autocompletion). */
export function LibraryOptions(props: { library: Exercise[] }) {
  return (
    <datalist id={LIBRARY_LIST}>
      {props.library.map((e) => (
        <option key={e.id} value={e.name} />
      ))}
    </datalist>
  );
}

/**
 * An ordered list of exercises, edited: a name from the library (or a new
 * one, added to the library when saved), sets × reps, load, rest, note.
 */
export function ExerciseLinesEditor(props: {
  lines: ExerciseLineInput[];
  library: Exercise[];
  onChange: (lines: ExerciseLineInput[]) => void;
}) {
  const { lines } = props;
  const set = (i: number, patch: Partial<ExerciseLineInput>) =>
    props.onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const swap = (i: number, j: number) => {
    const next = [...lines];
    [next[i], next[j]] = [next[j]!, next[i]!];
    props.onChange(next);
  };
  return (
    <div className="sp-lines">
      {lines.map((l, i) => {
        const known = props.library.some((e) => fold(e.name) === fold(l.name ?? ''));
        return (
          <div key={i} className="sp-line">
            <span className="small muted num">{i + 1}.</span>
            <input
              className="input sp-line__name"
              list={LIBRARY_LIST}
              value={l.name ?? ''}
              placeholder="Exercice (ex. Squat)"
              aria-label={`Exercice ${i + 1}`}
              onChange={(e) => {
                const found = props.library.find((x) => fold(x.name) === fold(e.target.value));
                set(i, { name: e.target.value, exerciseId: found?.id });
              }}
            />
            <input
              className="input input--tiny num"
              type="number"
              min={1}
              max={50}
              value={l.sets ?? ''}
              placeholder="séries"
              aria-label="Séries"
              onChange={(e) => set(i, { sets: e.target.value ? Number(e.target.value) : null })}
            />
            <span className="small muted">×</span>
            <input
              className="input input--tiny"
              value={l.reps ?? ''}
              placeholder="répét."
              aria-label="Répétitions"
              onChange={(e) => set(i, { reps: e.target.value })}
            />
            <input
              className="input input--short"
              value={l.load ?? ''}
              placeholder="charge"
              aria-label="Charge"
              onChange={(e) => set(i, { load: e.target.value })}
            />
            <input
              className="input input--tiny num"
              type="number"
              min={0}
              max={3600}
              step={15}
              value={l.restSec ?? ''}
              placeholder="repos s"
              aria-label="Repos en secondes"
              onChange={(e) => set(i, { restSec: e.target.value ? Number(e.target.value) : null })}
            />
            <input
              className="input sp-line__note"
              value={l.note ?? ''}
              placeholder="note"
              aria-label="Note"
              onChange={(e) => set(i, { note: e.target.value })}
            />
            <span className="sp-line__tools">
              <button
                type="button"
                className="icon-button"
                aria-label="Monter"
                disabled={i === 0}
                onClick={() => swap(i, i - 1)}
              >
                <Icon name="arrow-up" />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Descendre"
                disabled={i === lines.length - 1}
                onClick={() => swap(i, i + 1)}
              >
                <Icon name="arrow-down" />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Retirer l’exercice"
                onClick={() => props.onChange(lines.filter((_, j) => j !== i))}
              >
                <Icon name="close" />
              </button>
            </span>
            {l.name?.trim() && !known && (
              <span className="small muted sp-line__new">
                nouvel exercice (ajouté à la bibliothèque)
              </span>
            )}
          </div>
        );
      })}
      <button
        type="button"
        className="sp-link small"
        onClick={() => props.onChange([...lines, { name: '', reps: '', load: '', note: '' }])}
      >
        + Exercice
      </button>
    </div>
  );
}

/** Lines ready to send: empty ones dropped. */
export const linesToSend = (lines: ExerciseLineInput[]) => lines.filter((l) => l.name?.trim());
