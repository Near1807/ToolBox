// « Résumé de la semaine »: facts only (nutrition, cost), day by day.
import { useState } from 'react';
import { Button, Card, EmptyState, useModule } from '@hub/sdk/frontend';
import { formatEuros } from '../shared/nutrition';
import type { SummaryDto } from '../shared/types';
import { dayLabel, n0, n1, type Run } from './common';

/** Bars for one value per day (one series: no legend, the title names it), with an optional goal line. */
function DayBars(props: {
  title: string;
  unit: string;
  days: SummaryDto['days'];
  value: (d: SummaryDto['days'][number]) => number;
  goal: number;
  format: (v: number) => string;
}) {
  const values = props.days.map(props.value);
  const max = Math.max(1, props.goal * 1.15, ...values);
  return (
    <figure className="cs-bars" aria-label={props.title}>
      <figcaption className="small">
        <strong>{props.title}</strong>
        {props.goal > 0 && (
          <span className="muted">
            {' '}
            · objectif {props.format(props.goal)} {props.unit} (trait)
          </span>
        )}
      </figcaption>
      <div className="cs-bars__plot">
        {props.goal > 0 && (
          <span className="cs-bars__goal" style={{ bottom: `${(props.goal / max) * 100}%` }} />
        )}
        {props.days.map((d, i) => (
          <div
            key={d.date}
            className="cs-bars__col"
            title={`${dayLabel(d.date)} : ${props.format(values[i]!)} ${props.unit}`}
          >
            <span className="cs-bars__value small num">
              {d.meals ? props.format(values[i]!) : ''}
            </span>
            <span
              className={`cs-bars__bar${props.goal > 0 && values[i]! >= props.goal ? ' cs-bars__bar--over' : ''}`}
              style={{ height: `${(values[i]! / max) * 100}%` }}
            />
            <span className="cs-bars__label small muted">
              {dayLabel(d.date).split(' ')[0]!.slice(0, 3)}
            </span>
          </div>
        ))}
      </div>
    </figure>
  );
}

/** The period in figures: per day, totals, averages, meals by protein, goals. Facts only, no advice. */
export function Summary(props: { summary: SummaryDto | null; run: Run }) {
  const module = useModule();
  const s = props.summary;
  const [goals, setGoals] = useState<Record<string, string> | null>(null);
  if (!s) return <p className="muted">Chargement…</p>;
  const filled = s.days.filter((d) => d.meals > 0);
  if (!filled.length)
    return (
      <EmptyState title="Rien de planifié sur la période.">
        Planifie des repas dans « Planning des repas » : le résumé se calcule tout seul.
      </EmptyState>
    );
  const nDays = s.days.length;
  const budget = s.goals.budgetPerWeek > 0 ? (s.goals.budgetPerWeek * nDays) / 7 : 0;
  const best = s.meals.slice(0, 3);
  const least = s.meals.length > 3 ? s.meals.slice(-3).reverse() : [];
  const missingNutrition = s.total.nutrition.missing;
  const vs = (value: number, goal: number) =>
    goal > 0 ? (value >= goal ? 'au-dessus' : 'en dessous') : null;
  const g = goals ?? {
    proteinPerDay: s.goals.proteinPerDay ? String(s.goals.proteinPerDay) : '',
    kcalPerDay: s.goals.kcalPerDay ? String(s.goals.kcalPerDay) : '',
    budgetPerWeek: s.goals.budgetPerWeek ? String(s.goals.budgetPerWeek).replace('.', ',') : '',
  };
  return (
    <>
      <p className="small muted">
        Du {dayLabel(s.from)} au {dayLabel(s.to)} · {filled.length} jour
        {filled.length > 1 ? 's' : ''} avec des repas planifiés (les moyennes portent sur ces
        jours). Des chiffres calculés depuis tes recettes et tes ingrédients, sans aucun conseil.
        {missingNutrition.length > 0 && (
          <> Incomplet : {missingNutrition.join(', ')} sans (toutes les) valeurs nutritionnelles.</>
        )}
      </p>
      <div className="cs-kpis">
        <div>
          <span className="cs-kpis__value num">{n0(s.average.nutrition.kcal)}</span>
          <span className="small muted">kcal / jour en moyenne</span>
        </div>
        <div>
          <span className="cs-kpis__value num">{n1(s.average.nutrition.protein)} g</span>
          <span className="small muted">protéines / jour en moyenne</span>
        </div>
        <div>
          <span className="cs-kpis__value num">{formatEuros(s.total.cost.euros)}</span>
          <span className="small muted">
            coût estimé de la période
            {budget > 0 &&
              ` (budget ${formatEuros(budget)} : ${vs(budget, s.total.cost.euros) === 'au-dessus' ? 'en dessous du budget' : 'au-dessus du budget'})`}
          </span>
        </div>
        <div>
          <span className="cs-kpis__value num">{formatEuros(s.average.cost)}</span>
          <span className="small muted">par jour en moyenne</span>
        </div>
      </div>
      {s.total.cost.missing.length > 0 && (
        <p className="small muted">
          Coût incomplet : {s.total.cost.missing.join(', ')} sans prix (ou unité qui ne se convertit
          pas). Estimation sur les quantités utilisées, pas sur les paquets.
        </p>
      )}
      <div className="cs-charts">
        <DayBars
          title="Protéines par jour"
          unit="g"
          days={s.days}
          value={(d) => d.nutrition.values.protein}
          goal={s.goals.proteinPerDay}
          format={n1}
        />
        <DayBars
          title="Calories par jour"
          unit="kcal"
          days={s.days}
          value={(d) => d.nutrition.values.kcal}
          goal={s.goals.kcalPerDay}
          format={n0}
        />
      </div>
      <div className="cs-plan-wrap">
        <table className="cs-table cs-summary">
          <thead>
            <tr>
              <th>Jour</th>
              <th className="num">Repas</th>
              <th className="num">kcal</th>
              <th className="num">Protéines</th>
              <th className="num">Glucides</th>
              <th className="num">Lipides</th>
              <th className="num">Fibres</th>
              <th className="num">Coût</th>
            </tr>
          </thead>
          <tbody>
            {s.days.map((d) => {
              const v = d.nutrition.values;
              const p = d.meals ? vs(v.protein, s.goals.proteinPerDay) : null;
              const k = d.meals ? vs(v.kcal, s.goals.kcalPerDay) : null;
              return (
                <tr key={d.date} className={d.meals ? undefined : 'muted'}>
                  <th scope="row">{dayLabel(d.date)}</th>
                  <td className="num">{d.meals}</td>
                  <td className="num">
                    {d.meals ? n0(v.kcal) : '—'}
                    {k && (
                      <span className={`cs-vs cs-vs--${k === 'au-dessus' ? 'over' : 'under'}`}>
                        {' '}
                        {k === 'au-dessus' ? '▲' : '▼'}
                      </span>
                    )}
                  </td>
                  <td className="num">
                    {d.meals ? `${n1(v.protein)} g` : '—'}
                    {p && (
                      <span className={`cs-vs cs-vs--${p === 'au-dessus' ? 'over' : 'under'}`}>
                        {' '}
                        {p === 'au-dessus' ? '▲' : '▼'}
                      </span>
                    )}
                  </td>
                  <td className="num">{d.meals ? `${n1(v.carbs)} g` : '—'}</td>
                  <td className="num">{d.meals ? `${n1(v.fat)} g` : '—'}</td>
                  <td className="num">{d.meals ? `${n1(v.fiber)} g` : '—'}</td>
                  <td className="num">{d.meals ? formatEuros(d.cost.euros) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td className="num">{s.days.reduce((n, d) => n + d.meals, 0)}</td>
              <td className="num">{n0(s.total.nutrition.values.kcal)}</td>
              <td className="num">{n1(s.total.nutrition.values.protein)} g</td>
              <td className="num">{n1(s.total.nutrition.values.carbs)} g</td>
              <td className="num">{n1(s.total.nutrition.values.fat)} g</td>
              <td className="num">{n1(s.total.nutrition.values.fiber)} g</td>
              <td className="num">{formatEuros(s.total.cost.euros)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {(s.goals.proteinPerDay > 0 || s.goals.kcalPerDay > 0) && (
        <p className="small muted">
          ▲ au-dessus de l’objectif · ▼ en dessous (jours avec des repas).
        </p>
      )}
      <div className="cs-meals">
        <Card title="Repas planifiés les plus protéinés (par portion)">
          <ol className="cs-items small">
            {best.map((m) => (
              <li key={m.id}>
                {m.name} — <span className="num">{n1(m.proteinPerServing)} g</span>
                {m.missing && <span className="muted"> (incomplet)</span>}
              </li>
            ))}
          </ol>
        </Card>
        {least.length > 0 && (
          <Card title="Les moins protéinés (par portion)">
            <ol className="cs-items small">
              {least.map((m) => (
                <li key={m.id}>
                  {m.name} — <span className="num">{n1(m.proteinPerServing)} g</span>
                  {m.missing && <span className="muted"> (incomplet)</span>}
                </li>
              ))}
            </ol>
          </Card>
        )}
        <Card title="Mes objectifs (facultatifs)">
          <form
            className="cs-goals"
            onSubmit={(e) => {
              e.preventDefault();
              const num = (v: string | undefined) => Number((v ?? '').replace(',', '.')) || 0;
              void props
                .run(() =>
                  module.api.put('/goals', {
                    proteinPerDay: num(g.proteinPerDay),
                    kcalPerDay: num(g.kcalPerDay),
                    budgetPerWeek: num(g.budgetPerWeek),
                  }),
                )
                .then((ok) => ok && setGoals(null));
            }}
          >
            <label className="small">
              Protéines par jour{' '}
              <input
                className="input input--tiny num"
                value={g.proteinPerDay}
                placeholder="g"
                aria-label="Objectif protéines par jour"
                onChange={(e) => setGoals({ ...g, proteinPerDay: e.target.value })}
              />{' '}
              g
            </label>
            <label className="small">
              Calories par jour{' '}
              <input
                className="input input--tiny num"
                value={g.kcalPerDay}
                placeholder="kcal"
                aria-label="Objectif calories par jour"
                onChange={(e) => setGoals({ ...g, kcalPerDay: e.target.value })}
              />{' '}
              kcal
            </label>
            <label className="small">
              Budget par semaine{' '}
              <input
                className="input input--tiny num"
                value={g.budgetPerWeek}
                placeholder="€"
                aria-label="Budget par semaine"
                onChange={(e) => setGoals({ ...g, budgetPerWeek: e.target.value })}
              />{' '}
              €
            </label>
            <Button small type="submit" disabled={!goals}>
              Enregistrer
            </Button>
            <span className="small muted">
              Vide = pas d’objectif. Aussi dans Réglages &gt; Courses.
            </span>
          </form>
        </Card>
      </div>
    </>
  );
}
