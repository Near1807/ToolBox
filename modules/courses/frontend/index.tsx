// Courses: plan meals over a period (per day and moment, with portions), the
// shopping list generated from them (by aisle, ticked while shopping, extras
// and articles by hand, copy / export), the library of meals (search, tags,
// ingredient lines with autocompletion, cost and nutrition per portion) and
// the ingredients (unit, aisle, merge, piece weight, nutrition, price), the
// week's summary (facts only), the lists of earlier periods, import / export
// in JSON (preview first). Home card: today's meals.
import './courses.css';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  defineFrontendModule,
  ErrorMessage,
  errorMessage,
  Page,
  UndoToast,
  useApi,
  useModule,
  onPhone,
} from '@hub/sdk/frontend';
import type { StateDto, SummaryDto } from '../shared/types';
import { BatchTab } from './BatchTab';
import { Exchange } from './ExchangeTab';
import { Ingredients } from './IngredientsTab';
import { Meals } from './MealsTab';
import { MomentsAndExtras } from './MomentsTab';
import { PeriodPicker, Planning } from './PlanningTab';
import { ShoppingList } from './ShoppingTab';
import { Summary } from './SummaryTab';
import type { Run } from './common';

type Tab = 'plan' | 'list' | 'summary' | 'batch' | 'meals' | 'ingredients' | 'moments' | 'exchange';
const TABS: [Tab, string][] = [
  ['plan', 'Planning des repas'],
  ['list', 'Liste de courses'],
  ['summary', 'Résumé de la semaine'],
  ['batch', 'Batch'],
  ['meals', 'Repas'],
  ['ingredients', 'Ingrédients'],
  ['moments', 'Moments et extras'],
  ['exchange', 'Importer / exporter'],
];

function CoursesPage() {
  const module = useModule();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some(([t]) => t === params.get('tab')) ? params.get('tab') : 'plan') as Tab;
  const data = useApi<StateDto>(module.url('/state'));
  const summary = useApi<SummaryDto>(
    tab === 'plan' || tab === 'summary' ? module.url('/summary') : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ kind: 'meal' | 'prep'; id: string; name: string } | null>(
    null,
  );
  const run: Run = async (action) => {
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      data.reload();
      summary.reload();
    }
  };
  // Another tab: fresh figures (the assistant or the planning may have changed them).
  const { reload } = data;
  useEffect(() => reload(), [tab, reload]);
  const s = data.data;
  return (
    <Page title="Courses" subtitle="Choisis des repas, la liste se fait toute seule.">
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {data.error && <ErrorMessage>{data.error}</ErrorMessage>}
      <nav className="cs-tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setParams({ tab: id })}
          >
            {id === 'exchange' && onPhone() ? 'Exporter' : label}
          </button>
        ))}
      </nav>
      {s && (
        <>
          {(tab === 'plan' || tab === 'list' || tab === 'summary' || tab === 'batch') && (
            <PeriodPicker list={s.list} run={run} />
          )}
          {tab === 'plan' && <Planning state={s} summary={summary.data ?? null} run={run} />}
          {tab === 'summary' && <Summary summary={summary.data ?? null} run={run} />}
          {tab === 'exchange' && <Exchange run={run} />}
          {tab === 'list' && <ShoppingList list={s.list} run={run} />}
          {tab === 'batch' && (
            <BatchTab
              from={s.list.from}
              to={s.list.to}
              run={run}
              onEditMeal={(id) => setParams({ tab: 'meals', edit: id })}
              onEditPrep={(id) => setParams({ tab: 'meals', view: 'preps', prep: id })}
            />
          )}
          {tab === 'meals' && (
            <Meals
              key={`${params.get('edit') ?? ''}|${params.get('prep') ?? ''}`}
              state={s}
              run={run}
              onDeleted={(m) => setUndo({ kind: 'meal', id: m.id, name: m.name })}
              onPrepDeleted={(p) => setUndo({ kind: 'prep', id: p.id, name: p.name })}
              editMealId={params.get('edit')}
              editPrepId={params.get('prep')}
              view={params.get('view') === 'preps' ? 'preps' : 'meals'}
              onView={(view) => setParams({ tab: 'meals', ...(view === 'preps' ? { view } : {}) })}
            />
          )}
          {tab === 'ingredients' && <Ingredients state={s} run={run} />}
          {tab === 'moments' && (
            <MomentsAndExtras key={s.moments.map((m) => m.id).join()} state={s} run={run} />
          )}
        </>
      )}
      {undo && (
        <UndoToast
          message={`${undo.kind === 'prep' ? 'Préparation supprimée' : 'Repas supprimé'} : « ${undo.name} »`}
          onUndo={() =>
            void run(() =>
              module.api.post(`/${undo.kind === 'prep' ? 'preps' : 'meals'}/${undo.id}/restore`),
            )
          }
          onDismiss={() => setUndo(null)}
        />
      )}
    </Page>
  );
}

function HomeWidget() {
  const module = useModule();
  const { data } = useApi<{ meals: { moment: string; name: string; servings: number }[] }>(
    module.url('/home'),
  );
  if (!data) return null;
  if (!data.meals.length) return <p className="small muted">Aucun repas planifié aujourd’hui.</p>;
  return (
    <ul className="cs-home small">
      {data.meals.map((m, i) => (
        <li key={i}>
          <span className="muted">{m.moment} :</span> {m.name}
        </li>
      ))}
    </ul>
  );
}

export default defineFrontendModule({
  pages: [{ path: '', component: CoursesPage }],
  HomeWidget,
});
