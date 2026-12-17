// Pieces shared by the tabs of the Courses page.
import { getFilePath, Icon, StateBadge, type useModule } from '@hub/sdk/frontend';
import { WEEKDAYS, weekdayOf } from '../shared/dates';
import { formatEuros, type Cost, type Facts } from '../shared/nutrition';
import type { MealDto, StateDto } from '../shared/types';
import { keepText, qtyText } from './RecipeLines';

export const n0 = (v: number) => Math.round(v).toLocaleString('fr-FR');
export const n1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString('fr-FR');
/** Sends a picture for a recipe: the file of the PC (its path), or its content when there is no path. */
export async function uploadImage(
  api: ReturnType<typeof useModule>['api'],
  mealId: string,
  file: File,
): Promise<unknown> {
  const path = getFilePath(file);
  if (path) return api.put(`/meals/${mealId}/image`, { path });
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Fichier illisible'));
    reader.readAsDataURL(file);
  });
  return api.put(`/meals/${mealId}/image`, { data });
}

export type Run = (action: () => Promise<unknown>) => Promise<boolean>;
/** « incomplet » with the names of what could not be counted. */
function Incomplete(props: { missing: string[]; what: string }) {
  if (!props.missing.length) return null;
  return (
    <span title={`${props.what} : ${props.missing.join(', ')}`}>
      <StateBadge tone="warning">incomplet</StateBadge>
    </span>
  );
}
export function CostText(props: { cost: Cost }) {
  return (
    <>
      <span className="num">{formatEuros(props.cost.euros)}</span>{' '}
      <Incomplete
        missing={props.cost.missing}
        what="Sans prix (ou unité qui ne se convertit pas)"
      />
    </>
  );
}
export function FactsText(props: { facts: Facts }) {
  const v = props.facts.values;
  return (
    <>
      <span className="num">
        {n0(v.kcal)} kcal · {n1(v.protein)} g prot.
      </span>{' '}
      <Incomplete missing={props.facts.missing} what="Valeurs nutritionnelles manquantes" />
    </>
  );
}
export const dayLabel = (date: string) =>
  `${WEEKDAYS[weekdayOf(date) - 1]} ${new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`;

/** The picture of a recipe, or a neutral placeholder. */
/** « Frigo 3 j · congelable 60 j », or that it is missing (filled in by Thomas only). */
export function KeepText(props: { meal: MealDto }) {
  const m = props.meal;
  // A split recipe: its preparations' keeping (the recipe's own fields have no effect then).
  if (m.keeping.preps)
    return (
      <span>
        préparations : {m.keeping.preps.known} sur {m.keeping.preps.total} renseignée
        {m.keeping.preps.known > 1 ? 's' : ''}
      </span>
    );
  return <span>{keepText(m)}</span>;
}

/**
 * The ingredients of a recipe (its expansion): direct lines, then each
 * preparation's under its name. Computed quantities rounded on screen only.
 */
export function MealItems(props: {
  meal: MealDto;
  names: Map<string, string>;
  preps: StateDto['preps'];
}) {
  const m = props.meal;
  const prepName = new Map(
    m.lines.flatMap((l) =>
      l.kind === 'prep'
        ? [
            [
              l.id,
              `${props.preps.find((p) => p.id === l.prepId)?.name ?? 'Préparation'} × ${qtyText(l.qty)}`,
            ] as const,
          ]
        : [],
    ),
  );
  const item = (i: MealDto['items'][number]) => (
    <li key={i.id}>
      {props.names.get(i.ingredientId) ?? '?'} —{' '}
      <span className="num">
        {i.fromLine === null ? String(i.qty).replace('.', ',') : qtyText(i.qty)} {i.unit}
      </span>
    </li>
  );
  return (
    <ul className="cs-items small">
      {m.items.filter((i) => i.fromLine === null).map(item)}
      {[...prepName].map(([lineId, label]) => (
        <li key={lineId}>
          <span className="muted">{label} :</span>
          <ul>{m.items.filter((i) => i.fromLine === lineId).map(item)}</ul>
        </li>
      ))}
    </ul>
  );
}

export function MealThumb(props: { meal: MealDto; size?: 'small' | 'large' }) {
  return (
    <span className={`cs-thumb cs-thumb--${props.size ?? 'small'}`} aria-hidden>
      {props.meal.image ? (
        <img src={props.meal.image.url} alt="" loading="lazy" />
      ) : (
        <Icon name="utensils" />
      )}
    </span>
  );
}
