// The week and the month of the Sport page.
import { useState, type DragEvent } from 'react';
import { Button, Card, useApi, useModule } from '@hub/sdk/frontend';
import { mondayOf, WEEKDAYS } from '../shared/plan';
import type { MonthDto, WeekDto } from '../shared/types';
import { AddSession, SessionCard } from './Sessions';
import { ExerciseLines, Run, STATUS, dayLabel } from './common';

export function WeekView(props: {
  week: WeekDto;
  run: Run;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const module = useModule();
  const [adding, setAdding] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const drop = (event: DragEvent, date: string) => {
    event.preventDefault();
    setOver(null);
    const id = event.dataTransfer.getData('text/sport-session');
    const s = props.week.days.flatMap((d) => d.sessions).find((x) => x.id === id);
    if (s && s.date !== date) void props.run(() => module.api.patch(`/sessions/${id}`, { date }));
  };
  return (
    <div className="sp-week">
      {props.week.days.map((day, i) => (
        <section
          key={day.date}
          className={`sp-day${day.date === props.week.today ? ' sp-day--today' : ''}${over === day.date ? ' sp-day--over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(day.date);
          }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => drop(e, day.date)}
          aria-label={`${WEEKDAYS[i]} ${dayLabel(day.date)}`}
        >
          <header className="sp-day__head">
            <strong>{WEEKDAYS[i]}</strong>
            <span className="small muted">{dayLabel(day.date)}</span>
          </header>
          {day.sessions.map((s) => (
            <SessionCard
              key={s.id}
              session={s}
              today={props.week.today}
              selected={props.selected === s.id}
              onSelect={() => props.onSelect(props.selected === s.id ? null : s.id)}
            />
          ))}
          {adding === day.date ? (
            <AddSession date={day.date} run={props.run} onDone={() => setAdding(null)} />
          ) : (
            <button
              type="button"
              className="sp-day__add"
              onClick={() => setAdding(day.date)}
              aria-label={`Ajouter une séance ${WEEKDAYS[i]}`}
            >
              + Séance
            </button>
          )}
        </section>
      ))}
    </div>
  );
}

export function MonthView(props: { month: string; onWeek: (monday: string) => void }) {
  const module = useModule();
  const data = useApi<MonthDto>(module.url(`/month?month=${props.month}`));
  const [peek, setPeek] = useState<string | null>(null);
  if (!data.data) return <p className="muted">Chargement…</p>;
  const m = data.data;
  const peeked = m.weeks
    .flatMap((w) => w.days.flatMap((d) => d.sessions))
    .find((s) => s.id === peek);
  return (
    <div className="sp-month">
      <div className="sp-month__head">
        {WEEKDAYS.map((d) => (
          <span key={d} className="small muted">
            {d.slice(0, 3)}
          </span>
        ))}
      </div>
      {m.weeks.map((w) => (
        <div key={w.week} className="sp-month__week">
          {w.days.map((d) => (
            <span
              key={d.date}
              className={`sp-month__day${d.date.slice(0, 7) !== m.month ? ' sp-month__day--out' : ''}${d.date === m.today ? ' sp-month__day--today' : ''}`}
            >
              <span className="small muted num">{Number(d.date.slice(8))}</span>
              {d.sessions.map((s) => (
                <button
                  type="button"
                  key={s.id}
                  className={`sp-dot sp-dot--${s.status === 'planned' && s.date < m.today ? 'late' : s.status}${peek === s.id ? ' sp-dot--on' : ''}`}
                  title={`${s.name} · ${STATUS[s.status].label} (cliquer : exercices)`}
                  onClick={() => setPeek(peek === s.id ? null : s.id)}
                >
                  {s.name}
                </button>
              ))}
            </span>
          ))}
          <button
            type="button"
            className="sp-month__open icon-button"
            onClick={() => props.onWeek(w.week)}
            title="Ouvrir la semaine"
            aria-label={`Ouvrir la semaine du ${dayLabel(w.week)}`}
          >
            ›
          </button>
        </div>
      ))}
      {peeked && (
        <Card
          title={`${peeked.name} · ${dayLabel(peeked.date, true)} · ${peeked.start}`}
          actions={
            <Button small variant="secondary" onClick={() => props.onWeek(mondayOf(peeked.date))}>
              Ouvrir la semaine
            </Button>
          }
        >
          <ExerciseLines lines={peeked.exercises} />
          {peeked.comment && <p className="small">Commentaire : {peeked.comment}</p>}
        </Card>
      )}
      <p className="small muted">
        Ce mois-ci : {m.summary.done} / {m.summary.planned} séances faites
        {m.summary.toValidate ? ` · ${m.summary.toValidate} à valider` : ''}
      </p>
    </div>
  );
}
