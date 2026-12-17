// Sessions: the summary, a session's card and editor, adding a session.
import { useState } from 'react';
import { Button, Card, StateBadge, useModule, Icon, Lent } from '@hub/sdk/frontend';
import type { TimerLaunchProps } from '../../timer/contract';
import { type Exercise, type ExerciseLineInput } from '../shared/exercises';
import { endTime, MOOD_LABELS, WEEKDAYS, type Session, type Summary } from '../shared/plan';
import type { WeekDto } from '../shared/types';
import { ExerciseLines, ExerciseLinesEditor, Run, STATUS, dayLabel, linesToSend } from './common';

export function SummaryCard(props: { week: Summary; month: Summary; streak: number }) {
  const ratio = (s: Summary) => `${s.done} / ${s.planned}`;
  return (
    <div className="sp-summary">
      <div>
        <span className="sp-summary__value num">{ratio(props.week)}</span>
        <span className="small muted">séances cette semaine</span>
      </div>
      <div>
        <span className="sp-summary__value num">{ratio(props.month)}</span>
        <span className="small muted">ce mois-ci</span>
      </div>
      <div>
        <span className="sp-summary__value num">{props.streak}</span>
        <span className="small muted">
          semaine{props.streak > 1 ? 's' : ''} complète{props.streak > 1 ? 's' : ''} d’affilée
        </span>
      </div>
      <div>
        <span className="sp-summary__value">
          {props.week.mood !== null ? (
            <>
              <Icon
                name={`mood-${Math.round(props.week.mood)}`}
                label={MOOD_LABELS[Math.round(props.week.mood) - 1]}
              />{' '}
              {String(props.week.mood).replace('.', ',')}
            </>
          ) : (
            '—'
          )}
        </span>
        <span className="small muted">humeur moyenne (semaine)</span>
      </div>
      {props.week.toValidate > 0 && (
        <div className="sp-summary__late">
          <span className="sp-summary__value num">{props.week.toValidate}</span>
          <span className="small">à valider (passées)</span>
        </div>
      )}
    </div>
  );
}

export function SessionCard(props: {
  session: Session;
  today: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const { session: s } = props;
  const late = s.status === 'planned' && s.date < props.today;
  return (
    <button
      type="button"
      draggable={s.status !== 'cancelled'}
      onDragStart={(e) => e.dataTransfer.setData('text/sport-session', s.id)}
      className={`sp-session sp-session--${s.status}${late ? ' sp-session--late' : ''}${props.selected ? ' sp-session--selected' : ''}`}
      onClick={props.onSelect}
      title="Cliquer pour valider ou modifier ; glisser vers un autre jour de la semaine"
    >
      <span className="sp-session__name">{s.name}</span>
      <span className="small muted num">
        {s.start}–{endTime(s.start, s.durationMin)}
      </span>
      <span className="sp-session__state">
        {late ? (
          <StateBadge tone="warning">à valider</StateBadge>
        ) : (
          <StateBadge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</StateBadge>
        )}
        {s.mood && <Icon name={`mood-${s.mood}`} label={`Humeur : ${MOOD_LABELS[s.mood - 1]}`} />}
      </span>
    </button>
  );
}

export function SessionEditor(props: {
  session: Session;
  week: WeekDto;
  library: Exercise[];
  run: Run;
  onClose: () => void;
  onDeleted: (s: Session) => void;
}) {
  const module = useModule();
  const { session: s } = props;
  const [lines, setLines] = useState<ExerciseLineInput[] | null>(null);
  const [comment, setComment] = useState(s.comment);
  const [start, setStart] = useState(s.start);
  const [duration, setDuration] = useState(String(s.durationMin));
  const patch = (body: object) => props.run(() => module.api.patch(`/sessions/${s.id}`, body));
  return (
    <Card
      title={`${s.name} · ${dayLabel(s.date, true)}`}
      actions={
        <Button variant="secondary" small onClick={props.onClose}>
          Fermer
        </Button>
      }
    >
      <div className="sp-editor">
        <section className="sp-editor__exercises" aria-label="Exercices">
          {lines === null ? (
            <>
              <ExerciseLines lines={s.exercises} />
              <Button small variant="secondary" onClick={() => setLines(s.exercises)}>
                {s.exercises.length ? 'Modifier les exercices' : 'Ajouter des exercices'} de cette
                séance
              </Button>
            </>
          ) : (
            <>
              <ExerciseLinesEditor lines={lines} library={props.library} onChange={setLines} />
              <div className="ui-actions">
                <Button
                  small
                  onClick={() =>
                    void patch({ exercises: linesToSend(lines) }).then((ok) => ok && setLines(null))
                  }
                >
                  Enregistrer pour cette séance
                </Button>
                <Button small variant="secondary" onClick={() => setLines(null)}>
                  Annuler
                </Button>
              </div>
              <p className="small muted">
                Vaut pour cette séance seulement : la semaine type ne change pas.
              </p>
            </>
          )}
        </section>
        <div className="ui-actions">
          <Button
            small
            variant={s.status === 'done' ? 'primary' : 'secondary'}
            onClick={() => void patch({ status: 'done' })}
          >
            Fait
          </Button>
          <Button
            small
            variant={s.status === 'missed' ? 'primary' : 'secondary'}
            onClick={() => void patch({ status: 'missed' })}
          >
            Pas fait
          </Button>
          {s.status !== 'planned' && (
            <Button small variant="secondary" onClick={() => void patch({ status: 'planned' })}>
              {s.status === 'cancelled' ? 'Rétablir' : 'Remettre à « prévue »'}
            </Button>
          )}
          {s.status !== 'cancelled' && (
            <Button small variant="danger" onClick={() => void patch({ status: 'cancelled' })}>
              Annuler la séance
            </Button>
          )}
          {s.templateId === null && (
            <Button
              small
              variant="danger"
              onClick={() => {
                if (
                  !window.confirm(
                    `Supprimer la séance « ${s.name} » du ${dayLabel(s.date, true)} ?\n\nTu pourras l’annuler juste après.`,
                  )
                )
                  return;
                void props
                  .run(() => module.api.delete(`/sessions/${s.id}`))
                  .then((ok) => ok && props.onDeleted(s));
              }}
            >
              Supprimer (ajoutée à la main)
            </Button>
          )}
        </div>
        <div className="sp-moods" role="group" aria-label="Humeur">
          {MOOD_LABELS.map((label, i) => (
            <button
              key={label}
              type="button"
              className={`sp-mood${s.mood === i + 1 ? ' sp-mood--on' : ''}`}
              aria-pressed={s.mood === i + 1}
              aria-label={`Humeur : ${label}`}
              title={label}
              onClick={() => void patch({ mood: s.mood === i + 1 ? null : i + 1 })}
            >
              <Icon name={`mood-${i + 1}`} size={22} />
            </button>
          ))}
        </div>
        <textarea
          className="input"
          rows={3}
          value={comment}
          placeholder="Commentaire libre (sensations, charges, douleurs…)"
          aria-label="Commentaire"
          onChange={(e) => setComment(e.target.value)}
          onBlur={() => comment !== s.comment && void patch({ comment })}
        />
        <div className="sp-row">
          <label className="small">
            Début{' '}
            <input
              className="input input--short"
              type="time"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label className="small">
            Durée{' '}
            <input
              className="input input--short num"
              type="number"
              min={5}
              max={600}
              step={5}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />{' '}
            min
          </label>
          <Button
            small
            variant="secondary"
            disabled={start === s.start && Number(duration) === s.durationMin}
            onClick={() => void patch({ start, durationMin: Number(duration) })}
          >
            Enregistrer pour cette séance
          </Button>
          <label className="small">
            Déplacer au{' '}
            <select
              className="input input--short"
              value={s.date}
              onChange={(e) => void patch({ date: e.target.value })}
            >
              {props.week.days.map((d, i) => (
                <option key={d.date} value={d.date}>
                  {WEEKDAYS[i]} {dayLabel(d.date)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="small muted">
          Heure, durée et jour changés ici valent pour cette séance seulement ; la semaine type n’y
          touche plus.
        </p>
        {/* v0.36.0: the Timer's own button, when the Timer is there. */}
        <Lent<TimerLaunchProps>
          name="timer.launch"
          props={{
            title: s.name,
            blockMin: s.durationMin,
            subject: `sport:session:${s.id}`,
          }}
        />
      </div>
    </Card>
  );
}

export function AddSession(props: { date: string; run: Run; onDone: () => void }) {
  const module = useModule();
  const [name, setName] = useState('');
  const [start, setStart] = useState('18:00');
  const [duration, setDuration] = useState('60');
  return (
    <form
      className="sp-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        void props
          .run(() =>
            module.api.post('/sessions', {
              date: props.date,
              name,
              start,
              durationMin: Number(duration),
            }),
          )
          .then((ok) => ok && props.onDone());
      }}
    >
      <input
        className="input"
        autoFocus
        placeholder="Nom (ex. Course)"
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-label="Nom de la séance"
      />
      <input
        className="input"
        type="time"
        value={start}
        onChange={(e) => setStart(e.target.value)}
        aria-label="Début"
      />
      <input
        className="input num"
        type="number"
        min={5}
        max={600}
        step={5}
        value={duration}
        onChange={(e) => setDuration(e.target.value)}
        aria-label="Durée en minutes"
      />
      <div className="ui-actions">
        <Button small type="submit" disabled={!name.trim()}>
          Ajouter
        </Button>
        <Button small variant="secondary" type="button" onClick={props.onDone}>
          Annuler
        </Button>
      </div>
    </form>
  );
}
