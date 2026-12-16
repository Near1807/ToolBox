// « Ingrédients »: unit, aisle, merge, piece weight, nutrition, price.
import { Fragment, useMemo, useState } from 'react';
import { Button, useModule } from '@hub/sdk/frontend';
import { fold, UNITS } from '../shared/quantities';
import { defaultNutritionPer, formatEuros, NUTRIENTS, PRICE_PER } from '../shared/nutrition';
import type { IngredientDto, StateDto } from '../shared/types';
import { Suggest } from './Suggest';
import { n1, type Run } from './common';

/** Piece weight, nutrition (for 100 g or 100 ml) and reference price of an ingredient: all optional. */
function IngredientFacts(props: { ingredient: IngredientDto; run: Run; onDone: () => void }) {
  const module = useModule();
  const i = props.ingredient;
  const str = (v: number | null | undefined) =>
    v === null || v === undefined ? '' : String(v).replace('.', ',');
  const [pieceG, setPieceG] = useState(str(i.pieceG));
  const [per, setPer] = useState(i.nutritionPer);
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(NUTRIENTS.map((n) => [n.key, str(i.nutrition[n.key])])),
  );
  const [price, setPrice] = useState(str(i.price));
  const [pricePer, setPricePer] = useState<string>(
    i.pricePer ??
      (defaultNutritionPer(i.unit) === '100ml'
        ? 'l'
        : i.unit === 'g' || i.unit === 'kg'
          ? 'kg'
          : 'pièce'),
  );
  const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
  const bad = [pieceG, price, ...Object.values(values)].some(
    (v) => v.trim() !== '' && !(Number(v.replace(',', '.')) >= 0),
  );
  return (
    <div className="cs-facts-editor">
      <div className="cs-row">
        <label className="small">
          Poids d’une pièce
          {i.unit !== 'pièce' && !['g', 'kg', 'ml', 'cl', 'l'].includes(i.unit)
            ? ` (d’un·e ${i.unit})`
            : ''}{' '}
          <input
            className="input input--tiny num"
            value={pieceG}
            placeholder="g"
            aria-label="Poids d’une pièce en grammes"
            onChange={(e) => setPieceG(e.target.value)}
          />{' '}
          g
        </label>
        <span className="small muted">
          pour convertir entre pièces et poids (liste, nutrition, prix)
        </span>
      </div>
      <fieldset className="cs-nutrition">
        <legend className="small">
          Valeurs nutritionnelles pour{' '}
          <select
            className="input input--short"
            value={per}
            aria-label="Valeurs pour"
            onChange={(e) => setPer(e.target.value as typeof per)}
          >
            <option value="100g">100 g</option>
            <option value="100ml">100 ml</option>
          </select>{' '}
          <span className="muted">(toutes facultatives)</span>
        </legend>
        {NUTRIENTS.map((n) => (
          <label key={n.key} className="small">
            {n.label}
            <input
              className="input num"
              value={values[n.key] ?? ''}
              placeholder={n.unit}
              aria-label={`${n.label} (${n.unit})`}
              onChange={(e) => setValues({ ...values, [n.key]: e.target.value })}
            />
          </label>
        ))}
      </fieldset>
      <div className="cs-row">
        <label className="small">
          Prix de référence{' '}
          <input
            className="input input--tiny num"
            value={price}
            placeholder="€"
            aria-label="Prix de référence en euros"
            onChange={(e) => setPrice(e.target.value)}
          />{' '}
          € par{' '}
          <select
            className="input input--short"
            value={pricePer}
            aria-label="Prix par"
            onChange={(e) => setPricePer(e.target.value)}
          >
            {PRICE_PER.map((p) => (
              <option key={p} value={p}>
                {p === 'l' ? 'litre' : p}
              </option>
            ))}
          </select>
        </label>
        <span className="small muted">
          sert au coût estimé (quantités utilisées, pas les paquets)
        </span>
      </div>
      <div className="ui-actions">
        <Button
          small
          disabled={bad}
          onClick={() =>
            void props
              .run(() =>
                module.api.patch(`/ingredients/${i.id}`, {
                  pieceG: numOrNull(pieceG),
                  nutritionPer: per,
                  nutrition: Object.fromEntries(
                    Object.entries(values).map(([k, v]) => [k, numOrNull(v)]),
                  ),
                  price: numOrNull(price),
                  pricePer,
                }),
              )
              .then((ok) => ok && props.onDone())
          }
        >
          Enregistrer
        </Button>
        <Button small variant="secondary" onClick={props.onDone}>
          Fermer
        </Button>
      </div>
    </div>
  );
}

/** The aisle of an ingredient: suggestions from the other aisles, saved when the field is left. */
function AisleField(props: { aisle: string; aisles: string[]; onCommit: (aisle: string) => void }) {
  const [value, setValue] = useState(props.aisle);
  return (
    <Suggest
      value={value}
      onChange={setValue}
      options={props.aisles}
      placeholder="ex. Frais"
      ariaLabel="Rayon"
      onCommit={props.onCommit}
    />
  );
}

export function Ingredients(props: { state: StateDto; run: Run }) {
  const module = useModule();
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('g');
  const [merge, setMerge] = useState<{ from: string; into: string } | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const uses = useMemo(() => {
    const n = new Map<string, number>();
    for (const m of props.state.meals)
      for (const i of m.items) n.set(i.ingredientId, (n.get(i.ingredientId) ?? 0) + 1);
    return n;
  }, [props.state.meals]);
  /** Where an ingredient is used: recipes (through their preparations too) and preparations. */
  const usedIn = useMemo(() => {
    const out = new Map<string, { recipes: Set<string>; preps: Set<string> }>();
    const at = (id: string) => {
      const x = out.get(id) ?? { recipes: new Set<string>(), preps: new Set<string>() };
      out.set(id, x);
      return x;
    };
    for (const m of props.state.meals)
      for (const i of m.items) at(i.ingredientId).recipes.add(m.name);
    for (const p of props.state.preps)
      for (const i of p.items) at(i.ingredientId).preps.add(p.name);
    return out;
  }, [props.state.meals, props.state.preps]);
  const usedText = (id: string) => {
    const u = usedIn.get(id);
    if (!u) return 'Utilisé nulle part';
    return [
      u.recipes.size ? `Recettes : ${[...u.recipes].join(', ')}` : '',
      u.preps.size ? `Préparations : ${[...u.preps].join(', ')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  };
  const aisles = [...new Set(props.state.ingredients.map((i) => i.aisle).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b, 'fr'),
  );
  const similar = props.state.ingredients.filter(
    (i) => name.trim() && fold(i.name).includes(fold(name)),
  );
  const patch = (i: IngredientDto, body: object) =>
    void props.run(() => module.api.patch(`/ingredients/${i.id}`, body));
  return (
    <>
      <form
        className="cs-row"
        onSubmit={(e) => {
          e.preventDefault();
          void props
            .run(() => module.api.post('/ingredients', { name, unit }))
            .then((ok) => ok && setName(''));
        }}
      >
        <input
          className="input cs-grow"
          value={name}
          placeholder="Nouvel ingrédient"
          aria-label="Nouvel ingrédient"
          onChange={(e) => setName(e.target.value)}
        />
        <select
          className="input input--short"
          value={unit}
          aria-label="Unité par défaut"
          onChange={(e) => setUnit(e.target.value)}
        >
          {UNITS.map((u) => (
            <option key={u}>{u}</option>
          ))}
        </select>
        <Button
          small
          type="submit"
          disabled={!name.trim() || similar.some((s) => fold(s.name) === fold(name))}
        >
          Ajouter
        </Button>
        {similar.length > 0 && (
          <span className="small muted">
            Déjà :{' '}
            {similar
              .slice(0, 4)
              .map((s) => s.name)
              .join(', ')}
          </span>
        )}
      </form>
      <input
        className="input"
        type="search"
        value={q}
        placeholder="Filtrer"
        aria-label="Filtrer les ingrédients"
        onChange={(e) => setQ(e.target.value)}
      />
      <table className="cs-table">
        <thead>
          <tr>
            <th>Ingrédient</th>
            <th>Unité</th>
            <th>Rayon</th>
            <th className="num">Repas</th>
            <th>Pièce · nutrition · prix</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {props.state.ingredients
            .filter((i) => fold(i.name).includes(fold(q)))
            .map((i) => (
              <Fragment key={i.id}>
                <tr>
                  <td>
                    <input
                      className="input"
                      defaultValue={i.name}
                      aria-label="Nom"
                      onBlur={(e) =>
                        e.target.value !== i.name && patch(i, { name: e.target.value })
                      }
                    />
                  </td>
                  <td>
                    <select
                      className="input input--short"
                      value={i.unit}
                      aria-label="Unité"
                      onChange={(e) => patch(i, { unit: e.target.value })}
                    >
                      {[...new Set([...UNITS, i.unit])].map((u) => (
                        <option key={u}>{u}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <AisleField
                      aisle={i.aisle}
                      aisles={aisles}
                      onCommit={(aisle) => aisle !== i.aisle && patch(i, { aisle })}
                    />
                  </td>
                  <td className="num" title={usedText(i.id)}>
                    {uses.get(i.id) ?? 0}
                    {(usedIn.get(i.id)?.preps.size ?? 0) > 0 && (
                      <span className="small muted">
                        {' '}
                        (dont prép. : {usedIn.get(i.id)!.preps.size})
                      </span>
                    )}
                  </td>
                  <td className="small">
                    <button
                      type="button"
                      className="cs-link"
                      aria-expanded={details === i.id}
                      onClick={() => setDetails(details === i.id ? null : i.id)}
                    >
                      {[
                        i.pieceG ? `${n1(i.pieceG)} g / pièce` : null,
                        Object.keys(i.nutrition).length
                          ? `nutrition ${Object.keys(i.nutrition).length}/8`
                          : null,
                        i.price !== null && i.pricePer
                          ? `${formatEuros(i.price)} / ${i.pricePer === 'l' ? 'litre' : i.pricePer}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Ajouter…'}
                    </button>
                  </td>
                  <td>
                    {merge?.from === i.id ? (
                      <span className="cs-row">
                        <select
                          className="input input--short"
                          value={merge.into}
                          aria-label="Fusionner dans"
                          onChange={(e) => setMerge({ from: i.id, into: e.target.value })}
                        >
                          <option value="">dans…</option>
                          {props.state.ingredients
                            .filter((x) => x.id !== i.id)
                            .map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.name}
                              </option>
                            ))}
                        </select>
                        <Button
                          small
                          disabled={!merge.into}
                          onClick={() => {
                            const into = props.state.ingredients.find((x) => x.id === merge.into)!;
                            if (
                              window.confirm(
                                `Fusionner « ${i.name} » dans « ${into.name} » ? Ses lignes de repas et de préparations passent à « ${into.name} ».\n\n${usedText(i.id)}`,
                              )
                            )
                              void props
                                .run(() => module.api.post('/ingredients/merge', merge))
                                .then(() => setMerge(null));
                          }}
                        >
                          Fusionner
                        </Button>
                      </span>
                    ) : (
                      <Button
                        variant="secondary"
                        small
                        onClick={() => setMerge({ from: i.id, into: '' })}
                      >
                        Fusionner…
                      </Button>
                    )}
                  </td>
                </tr>
                {details === i.id && (
                  <tr>
                    <td colSpan={6}>
                      <IngredientFacts
                        key={JSON.stringify(i)}
                        ingredient={i}
                        run={props.run}
                        onDone={() => setDetails(null)}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
        </tbody>
      </table>
    </>
  );
}
