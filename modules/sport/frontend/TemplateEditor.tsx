// « Semaine type »: the template of a week.
import { useState } from 'react';
import { Button, Card, useModule } from '@hub/sdk/frontend';
import { type Exercise, type ExerciseLineInput } from '../shared/exercises';
import { WEEKDAYS, type TemplateItem, type Weekday } from '../shared/plan';
import { ExerciseLinesEditor, Run, linesToSend } from './common';

export function TemplateEditor(props: { template: TemplateItem[]; library: Exercise[]; run: Run }) {
  const module = useModule();
  const [items, setItems] = useState<
    (Omit<TemplateItem, 'exercises'> & { exercises: ExerciseLineInput[] })[]
  >(props.template);
  const [open, setOpen] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (index: number, patch: Partial<(typeof items)[number]>) => {
    setSaved(false);
    setItems(items.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  };
  return (
    <Card title="Semaine type">
      <p className="muted small">
        Tes séances de chaque jour. Elle remplit les semaines à venir ; une modification vaut à
        partir de demain et ne touche ni le passé, ni les séances validées ou changées à la main.
      </p>
      {WEEKDAYS.map((day, d) => (
        <div key={day} className="sp-template__day">
          <strong className="sp-template__label">{day}</strong>
          <div className="sp-template__items">
            {items.map(
              (it, i) =>
                it.weekday === d + 1 && (
                  <div key={it.id || i} className="sp-template__item">
                    <div className="sp-row">
                      <input
                        className="input"
                        value={it.name}
                        placeholder="Nom (ex. Dos + abdos)"
                        aria-label={`Nom de la séance du ${day}`}
                        onChange={(e) => set(i, { name: e.target.value })}
                      />
                      <input
                        className="input input--short"
                        type="time"
                        value={it.start}
                        aria-label="Début"
                        onChange={(e) => set(i, { start: e.target.value })}
                      />
                      <input
                        className="input input--short num"
                        type="number"
                        min={5}
                        max={600}
                        step={5}
                        value={it.durationMin}
                        aria-label="Durée en minutes"
                        onChange={(e) => set(i, { durationMin: Number(e.target.value) })}
                      />
                      <span className="small muted">min</span>
                      <Button
                        variant="secondary"
                        small
                        aria-expanded={open === i}
                        onClick={() => setOpen(open === i ? null : i)}
                      >
                        Exercices ({linesToSend(it.exercises).length})
                      </Button>
                      <Button
                        variant="secondary"
                        small
                        onClick={() => {
                          setOpen(null);
                          setItems(items.filter((_, j) => j !== i));
                        }}
                      >
                        Retirer
                      </Button>
                    </div>
                    {open === i && (
                      <ExerciseLinesEditor
                        lines={it.exercises}
                        library={props.library}
                        onChange={(exercises) => set(i, { exercises })}
                      />
                    )}
                  </div>
                ),
            )}
            <button
              type="button"
              className="sp-link small"
              onClick={() =>
                setItems([
                  ...items,
                  {
                    id: '',
                    weekday: (d + 1) as Weekday,
                    name: '',
                    start: '18:00',
                    durationMin: 60,
                    exercises: [],
                  },
                ])
              }
            >
              + Ajouter une séance le {day.toLowerCase()}
            </button>
          </div>
        </div>
      ))}
      <div className="ui-actions">
        <Button
          disabled={items.some((it) => !it.name.trim())}
          onClick={() =>
            void props
              .run(() =>
                module.api.put('/template', {
                  items: items.map((it) => ({
                    ...it,
                    id: it.id || undefined,
                    exercises: linesToSend(it.exercises),
                  })),
                }),
              )
              .then((ok) => setSaved(ok))
          }
        >
          Enregistrer la semaine type
        </Button>
        {saved && <span className="small muted">Enregistrée : appliquée à partir de demain.</span>}
      </div>
    </Card>
  );
}
