// « Planning des repas »: the period, its days and moments, the meals planned.
import { useEffect, useRef, useState } from 'react';
import { Button, Card, EmptyState, Icon, useModule } from '@hub/sdk/frontend';
import { addDays, currentWeek, daysBetween, mondayOf } from '../shared/dates';
import type { ListDto, MealDto, MomentDto, StateDto, SummaryDto } from '../shared/types';
import { MealPicker } from './MealPicker';
import { CostText, FactsText, MealItems, Run, dayLabel } from './common';

export function PeriodPicker(props: { list: ListDto; run: Run }) {
  const module = useModule();
  const set = (from: string, to: string) =>
    void props.run(() => module.api.put('/list', { from, to }));
  const monday = mondayOf(props.list.from);
  return (
    <div className="cs-row cs-period">
      <span className="small muted">Période</span>
      <input
        className="input input--short"
        type="date"
        value={props.list.from}
        aria-label="Du"
        onChange={(e) =>
          e.target.value &&
          set(e.target.value, props.list.to < e.target.value ? e.target.value : props.list.to)
        }
      />
      <span className="small muted">au</span>
      <input
        className="input input--short"
        type="date"
        value={props.list.to}
        aria-label="Au"
        onChange={(e) => e.target.value && set(props.list.from, e.target.value)}
      />
      {/* v0.42.0: one group (a single line on the phone; « display: contents » on the PC). */}
      <span className="cs-period__weeks">
        <Button
          variant="secondary"
          small
          onClick={() => set(addDays(monday, -7), addDays(monday, -1))}
        >
          ‹ Semaine
        </Button>
        <Button variant="secondary" small onClick={() => set(...currentWeek())}>
          Cette semaine
        </Button>
        <Button
          variant="secondary"
          small
          onClick={() => set(addDays(monday, 7), addDays(monday, 13))}
        >
          Semaine ›
        </Button>
      </span>
    </div>
  );
}

/** A planned meal opened from the planning: picture, portions, ingredients, per portion. */
function MealPreview(props: { meal: MealDto; state: StateDto; onClose: () => void }) {
  const names = new Map(props.state.ingredients.map((i) => [i.id, i.name]));
  const m = props.meal;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Recent Chromium returns a promise here: never hand it to React as a cleanup.
    void ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [m.id]);
  return (
    <div ref={ref}>
      <Card
        title={m.name}
        actions={
          <Button small variant="secondary" onClick={props.onClose}>
            Fermer
          </Button>
        }
      >
        <div className="cs-preview-meal">
          <div>
            <p className="small muted">
              Pour {m.servings} portion{m.servings > 1 ? 's' : ''}
              {m.tags.length ? ` · ${m.tags.map((t) => `#${t}`).join(' ')}` : ''}
            </p>
            <p className="small cs-facts">
              Par portion : <CostText cost={m.perServing.cost} /> ·{' '}
              <FactsText facts={m.perServing.nutrition} />
            </p>
            <MealItems meal={m} names={names} preps={props.state.preps} />
            {m.note && <p className="small muted">{m.note}</p>}
          </div>
        </div>
      </Card>
    </div>
  );
}

function PlanSlot(props: {
  date: string;
  moment: MomentDto;
  state: StateDto;
  run: Run;
  onPreview: (mealId: string) => void;
  onPick: () => void;
}) {
  const module = useModule();
  const entries = props.state.plan.filter(
    (p) => p.date === props.date && p.momentId === props.moment.id,
  );
  const names = new Map(props.state.meals.map((m) => [m.id, m.name]));
  return (
    <td className="cs-slot" data-label={props.moment.name}>
      {entries.map((p) => (
        <span key={p.id} className="cs-entry">
          <button
            type="button"
            className="cs-entry__name cs-link"
            title="Voir le repas"
            onClick={() => props.onPreview(p.mealId)}
          >
            {names.get(p.mealId) ?? '?'}
          </button>
          <input
            className="cs-entry__servings num"
            type="number"
            min={0.5}
            max={50}
            step={0.5}
            defaultValue={p.servings}
            aria-label="Portions"
            title="Portions"
            onBlur={(e) =>
              Number(e.target.value) !== p.servings &&
              void props.run(() =>
                module.api.patch(`/plan/${p.id}`, { servings: Number(e.target.value) }),
              )
            }
          />
          <button
            type="button"
            className="cs-x"
            aria-label={`Retirer ${names.get(p.mealId)}`}
            onClick={() => void props.run(() => module.api.delete(`/plan/${p.id}`))}
          >
            <Icon name="close" />
          </button>
          {(props.state.doubles ?? [])
            .filter((d) => d.entryId === p.id)
            .map((d) => (
              <span key={`${d.name}`} className="cs-thaw small">
                Double dose : {d.name.toLowerCase()} (aussi{' '}
                {d.also
                  .map(
                    (a) =>
                      `${new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${a.date}T00:00:00Z`))} ${(props.state.moments.find((m) => m.id === a.momentId)?.name ?? '').toLowerCase()}`,
                  )
                  .join(', ')}
                )
              </span>
            ))}
        </span>
      ))}
      <button
        type="button"
        className="cs-slot__add"
        aria-label={`Ajouter un repas : ${dayLabel(props.date)} · ${props.moment.name}`}
        onClick={props.onPick}
      >
        <Icon name="plus" /> repas
      </button>
    </td>
  );
}

export function Planning(props: { state: StateDto; summary: SummaryDto | null; run: Run }) {
  const module = useModule();
  const [preview, setPreview] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ date: string; moment: MomentDto } | null>(null);
  const { state, summary } = props;
  const dayFacts = new Map((summary?.days ?? []).map((d) => [d.date, d]));
  const days = daysBetween(state.list.from, state.list.to);
  if (!state.meals.length)
    return (
      <EmptyState title="Pas encore de repas.">
        Crée-en dans l’onglet « Repas », puis planifie-les ici.
      </EmptyState>
    );
  return (
    <>
      <div className="cs-plan-wrap">
        <table className="cs-plan">
          <thead>
            <tr>
              <th />
              {state.moments.map((m) => (
                <th key={m.id}>
                  {m.name} <span className="small muted">{m.time}</span>
                </th>
              ))}
              <th className="small">Jour (estimé)</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d} className={d === state.today ? 'cs-plan__today' : undefined}>
                <th scope="row">
                  {dayLabel(d)}
                  {state.thaw
                    .filter((t) => t.date === d)
                    .map((t) => (
                      <span key={t.date} className="cs-thaw">
                        <Icon name="warning" /> À décongeler : {t.names.join(', ').toLowerCase()}
                      </span>
                    ))}
                </th>
                {state.moments.map((m) => (
                  <PlanSlot
                    key={m.id}
                    date={d}
                    moment={m}
                    state={state}
                    run={props.run}
                    onPreview={setPreview}
                    onPick={() => setPicking({ date: d, moment: m })}
                  />
                ))}
                <td className="cs-plan__facts small">
                  {dayFacts.get(d)?.meals ? (
                    <>
                      <FactsText facts={dayFacts.get(d)!.nutrition} />
                      <br />
                      <CostText cost={dayFacts.get(d)!.cost} />
                    </>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {picking && (
        <MealPicker
          state={state}
          slotLabel={`${dayLabel(picking.date)} · ${picking.moment.name}`}
          onClose={() => setPicking(null)}
          onChoose={(mealId, servings) =>
            props.run(() =>
              module.api.post('/plan', {
                date: picking.date,
                momentId: picking.moment.id,
                mealId,
                servings,
              }),
            )
          }
        />
      )}
      {preview && state.meals.find((m) => m.id === preview) && (
        <MealPreview
          meal={state.meals.find((m) => m.id === preview)!}
          state={state}
          onClose={() => setPreview(null)}
        />
      )}
      <p className="small muted">
        Les portions de chaque repas planifié ajustent les quantités de la liste (la recette est
        écrite pour son propre nombre de portions).
        {summary && (
          <>
            {' '}
            Période : <CostText cost={summary.total.cost} /> estimés (quantités utilisées, pas les
            paquets).
          </>
        )}
      </p>
    </>
  );
}
