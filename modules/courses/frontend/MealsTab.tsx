// « Repas »: the library of meals and the editor of a meal.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  confirmDelete,
  EmptyState,
  ErrorMessage,
  errorMessage,
  Icon,
  useModule,
  onPhone,
} from '@hub/sdk/frontend';
import { fold } from '../shared/quantities';
import { filterMeals, NO_FILTER, type MealFilter } from '../shared/meal-filter';
import type { MealDto, StateDto } from '../shared/types';
import { MealFilters } from './MealFilters';
import { Suggest } from './Suggest';
import { Preps } from './Preps';
import {
  IngredientRow,
  KeepFields,
  keepBody,
  keepState,
  linesBody,
  newKey,
  parseQty,
  prepLineText,
  qtyText,
  type EditLine,
  type PrepEditLine,
} from './RecipeLines';
import {
  CostText,
  FactsText,
  KeepText,
  MealItems,
  MealThumb,
  uploadImage,
  type Run,
} from './common';

/**
 * Picture of a recipe in its editor: drop a file or choose one; replaced
 * or removed at once for a saved recipe (removal confirmed: the file goes
 * to the Recycle Bin), kept until the first save for a new one.
 */
function MealImageField(props: {
  meal: MealDto | null;
  pending: File | null;
  onPending: (file: File | null) => void;
  run: Run;
}) {
  const module = useModule();
  const input = useRef<HTMLInputElement>(null);
  // The phone's camera (the gallery is the other button).
  const camera = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const pendingUrl = useMemo(
    () => (props.pending ? URL.createObjectURL(props.pending) : null),
    [props.pending],
  );
  useEffect(() => () => void (pendingUrl && URL.revokeObjectURL(pendingUrl)), [pendingUrl]);
  const take = (file: File | undefined) => {
    if (!file) return;
    if (!props.meal) return props.onPending(file);
    setBusy(true);
    void props
      .run(() => uploadImage(module.api, props.meal!.id, file))
      .finally(() => setBusy(false));
  };
  const shown = pendingUrl ?? props.meal?.image?.url ?? null;
  return (
    <div
      className={`cs-image-field${over ? ' cs-image-field--over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files[0]);
      }}
    >
      <span className="cs-image-field__preview">
        {shown ? <img src={shown} alt="" /> : <Icon name="image-plus" size={28} />}
      </span>
      <span className="cs-image-field__actions">
        <span className="small muted">
          {busy
            ? 'Image en cours…'
            : onPhone()
              ? 'Une photo de la galerie ou prise maintenant :'
              : 'Glisse une image ici (JPEG, PNG, WebP), ou :'}
        </span>
        <span className="ui-actions">
          <Button small variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
            {shown ? 'Remplacer l’image…' : 'Choisir une image…'}
          </Button>
          {onPhone() && (
            <Button
              small
              variant="secondary"
              disabled={busy}
              onClick={() => camera.current?.click()}
            >
              Prendre une photo…
            </Button>
          )}
          {props.pending && (
            <Button small variant="secondary" onClick={() => props.onPending(null)}>
              Retirer
            </Button>
          )}
          {!props.pending && props.meal?.image && (
            <Button
              small
              variant="danger"
              disabled={busy}
              onClick={() =>
                window.confirm(
                  `Retirer l’image de « ${props.meal!.name} » ?\n\n${onPhone() ? 'Elle est supprimée du téléphone.' : 'Le fichier part dans la Corbeille.'}`,
                ) && void props.run(() => module.api.delete(`/meals/${props.meal!.id}/image`))
              }
            >
              Retirer l’image
            </Button>
          )}
        </span>
        <span className="small muted">
          Copiée dans ToolBox et réduite (1 200 px, JPEG) : {onPhone() ? 'la photo' : 'le fichier'}{' '}
          d’origine ne bouge pas.
        </span>
      </span>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="cs-file"
        onChange={(e) => {
          take(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {onPhone() && (
        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          className="cs-file"
          onChange={(e) => {
            take(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      )}
    </div>
  );
}

function MealEditor(props: {
  meal: MealDto | null;
  state: StateDto;
  run: Run;
  onDone: () => void;
}) {
  const module = useModule();
  const names = new Map(props.state.ingredients.map((i) => [i.id, i.name]));
  const prepsById = new Map(props.state.preps.map((p) => [p.id, p]));
  const [name, setName] = useState(props.meal?.name ?? '');
  const [servings, setServings] = useState(String(props.meal?.servings ?? 2));
  const [tags, setTags] = useState((props.meal?.tags ?? []).join(', '));
  const [note, setNote] = useState(props.meal?.note ?? '');
  // Keeping (batch cooking): empty by default, never suggested.
  const [keep, setKeep] = useState(
    keepState(props.meal ?? { fridgeDays: null, freezable: false, freezerDays: null }),
  );
  const [pendingImage, setPendingImage] = useState<File | null>(null);
  const current = props.meal
    ? (props.state.meals.find((m) => m.id === props.meal!.id) ?? props.meal)
    : null;
  // The lines as written (ingredients and preparations): the editor is one of the two raw readers.
  const initial = (): EditLine[] =>
    props.meal?.lines.map((l): EditLine =>
      l.kind === 'prep'
        ? {
            kind: 'prep',
            key: l.id,
            prepId: l.prepId,
            name: prepsById.get(l.prepId)?.name ?? 'Préparation supprimée',
            qty: String(l.qty).replace('.', ','),
            exact: l.qty,
          }
        : {
            kind: 'ingredient',
            key: l.id,
            ingredientId: l.ingredientId,
            name: names.get(l.ingredientId) ?? '',
            qty: String(l.qty),
            unit: l.unit,
            exact: l.qty,
          },
    ) ?? [];
  const [lines, setLines] = useState<EditLine[]>(initial);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const split = lines.some((l) => l.kind === 'prep');
  const dirty =
    JSON.stringify(linesBody(lines)) !== JSON.stringify(linesBody(initial())) ||
    name !== (props.meal?.name ?? '') ||
    servings !== String(props.meal?.servings ?? 2);
  const set = (index: number, line: EditLine) =>
    setLines(lines.map((l, i) => (i === index ? line : l)));
  const save = () =>
    void props
      .run(() => {
        const body = {
          name,
          servings: Number(servings),
          tags: tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          note,
          ...keepBody(keep),
          items: linesBody(lines),
        };
        if (props.meal) return module.api.put(`/meals/${props.meal.id}`, body);
        return module.api
          .post<{ id: string }>('/meals', body)
          .then((r) => (pendingImage ? uploadImage(module.api, r.id, pendingImage) : r));
      })
      .then((ok) => ok && props.onDone());
  /** « Remplacer par ses ingrédients »: on the saved recipe, confirmed (same expansion). */
  const inline = (l: PrepEditLine) =>
    window.confirm(
      `Remplacer « ${l.name} » par ses ingrédients dans cette recette ? Elle garde exactement les mêmes ingrédients.`,
    ) &&
    void props.run(() => module.api.post(`/meals/${props.meal!.id}/inline`, { lineId: l.key }));
  return (
    <Card title={props.meal ? `Modifier « ${props.meal.name} »` : 'Nouveau repas'}>
      <div className="cs-form">
        <MealImageField
          meal={current}
          pending={pendingImage}
          onPending={setPendingImage}
          run={props.run}
        />
        <div className="cs-row">
          <input
            className="input cs-grow"
            value={name}
            placeholder="Nom du repas (ex. Risotto aux champignons)"
            aria-label="Nom du repas"
            onChange={(e) => setName(e.target.value)}
          />
          <label className="small">
            Pour{' '}
            <input
              className="input input--short num"
              type="number"
              min={1}
              max={50}
              value={servings}
              onChange={(e) => setServings(e.target.value)}
              aria-label="Portions de la recette"
            />{' '}
            portion(s)
          </label>
        </div>
        <input
          className="input"
          value={tags}
          placeholder="Tags séparés par des virgules (ex. VG, protéiné)"
          aria-label="Tags"
          onChange={(e) => setTags(e.target.value)}
        />
        <KeepFields
          value={keep}
          onChange={setKeep}
          legend="Conservation une fois cuisiné (facultatif, pour le batch cooking) — c’est toi qui la renseignes, l’app ne la vérifie pas"
          note={
            split
              ? 'Recette découpée en préparations : le batch utilise la conservation de chaque préparation. Ces champs restent enregistrés mais n’ont plus d’effet.'
              : undefined
          }
        />
        <h4>Ingrédients</h4>
        {split && (
          <p className="small muted">
            Les lignes d’ingrédients directes se font au moment du repas (le batch prépare à
            l’avance les préparations).
          </p>
        )}
        {lines.map((l, i) =>
          l.kind === 'prep' ? (
            <div key={l.key} className="cs-row cs-prep-line">
              <Suggest
                className="cs-grow"
                value={l.name}
                options={props.state.preps.map((p) => p.name)}
                placeholder="Préparation"
                ariaLabel="Préparation"
                onChange={(value) => {
                  const found = props.state.preps.find((p) => fold(p.name) === fold(value));
                  set(i, { ...l, name: value, prepId: found?.id ?? '' });
                }}
              />
              <span className="small">×</span>
              <input
                className="input input--short num"
                value={l.qty}
                placeholder="portions"
                aria-label="Portions de la préparation pour toute la recette"
                onChange={(e) => set(i, { ...l, qty: e.target.value })}
              />
              <span className="small">portion(s)</span>
              {l.name.trim() && !l.prepId && (
                <span className="small cs-batch-warning">préparation inconnue</span>
              )}
              {props.meal && props.meal.lines.some((x) => x.id === l.key) && !dirty && (
                <button type="button" className="cs-link small" onClick={() => inline(l)}>
                  Remplacer par ses ingrédients
                </button>
              )}
              <button
                type="button"
                className="cs-x"
                aria-label="Retirer la ligne"
                onClick={() => setLines(lines.filter((_, j) => j !== i))}
              >
                <Icon name="close" />
              </button>
              <span className="small muted cs-prep-line__what">
                = {prepLineText(prepsById.get(l.prepId), parseQty(l.qty), names)}
              </span>
            </div>
          ) : (
            <IngredientRow
              key={l.key}
              line={l}
              ingredients={props.state.ingredients}
              onChange={(next) => set(i, next)}
              onRemove={() => setLines(lines.filter((_, j) => j !== i))}
              note={split ? 'au moment du repas' : undefined}
              select={
                picked
                  ? {
                      checked: picked.has(l.key),
                      onToggle: () => {
                        const next = new Set(picked);
                        if (next.has(l.key)) next.delete(l.key);
                        else next.add(l.key);
                        setPicked(next);
                      },
                    }
                  : undefined
              }
            />
          ),
        )}
        <div className="cs-row">
          <button
            type="button"
            className="cs-link small"
            onClick={() =>
              setLines([
                ...lines,
                {
                  kind: 'ingredient',
                  key: newKey(),
                  ingredientId: '',
                  name: '',
                  qty: '',
                  unit: 'g',
                },
              ])
            }
          >
            + Ajouter un ingrédient
          </button>
          <button
            type="button"
            className="cs-link small"
            disabled={!props.state.preps.length}
            title={
              props.state.preps.length
                ? undefined
                : 'Aucune préparation (onglet Repas › Préparations)'
            }
            onClick={() =>
              setLines([...lines, { kind: 'prep', key: newKey(), prepId: '', name: '', qty: '' }])
            }
          >
            + Ajouter une préparation
          </button>
          {props.meal && !picked && (
            <button
              type="button"
              className="cs-link small"
              disabled={dirty}
              title={dirty ? 'Enregistre d’abord tes changements' : undefined}
              onClick={() => setPicked(new Set())}
            >
              Extraire en préparation…
            </button>
          )}
        </div>
        {picked && props.meal && (
          <ExtractPanel
            meal={props.meal}
            lineIds={[...picked]}
            state={props.state}
            run={props.run}
            onClose={() => setPicked(null)}
          />
        )}
        <textarea
          className="input"
          rows={2}
          value={note}
          placeholder="Note (facultatif)"
          aria-label="Note"
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="ui-actions">
          <Button
            disabled={
              !name.trim() ||
              lines.some(
                (l) =>
                  l.name.trim() && (!(parseQty(l.qty) > 0) || (l.kind === 'prep' && !l.prepId)),
              )
            }
            onClick={save}
          >
            Enregistrer
          </Button>
          <Button variant="secondary" onClick={props.onDone}>
            Annuler
          </Button>
        </div>
      </div>
    </Card>
  );
}

/**
 * « Extraire en préparation »: the lines ticked become a preparation (a new
 * one, or an existing one with the same proportions) and one line; preview
 * first, the recipe expands exactly as before (checked by the server).
 */
function ExtractPanel(props: {
  meal: MealDto;
  lineIds: string[];
  state: StateDto;
  run: Run;
  onClose: () => void;
}) {
  const module = useModule();
  const names = new Map(props.state.ingredients.map((i) => [i.id, i.name]));
  const [prepName, setPrepName] = useState('');
  const [portions, setPortions] = useState(String(props.meal.servings));
  const [preview, setPreview] = useState<{
    name: string;
    portions: number;
    items: { ingredientId: string; qty: number; unit: string }[];
    existing: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const existing = props.state.preps.find((p) => fold(p.name) === fold(prepName));
  const body = () => ({
    lineIds: props.lineIds,
    ...(existing ? { prepId: existing.id } : { name: prepName, portions: parseQty(portions) }),
  });
  const ask = () => {
    setError(null);
    setPreview(null);
    module.api
      .post<{ preview: NonNullable<typeof preview> }>(`/meals/${props.meal.id}/extract`, body())
      .then((r) => setPreview(r.preview))
      .catch((err: unknown) => setError(errorMessage(err)));
  };
  return (
    <div className="cs-extract">
      <p className="small">
        Coche les lignes à mettre dans la préparation ({props.lineIds.length} cochée
        {props.lineIds.length > 1 ? 's' : ''}).
      </p>
      <div className="cs-row">
        <Suggest
          className="cs-grow"
          value={prepName}
          options={props.state.preps.map((p) => p.name)}
          placeholder="Nom de la préparation (nouvelle, ou une existante)"
          ariaLabel="Nom de la préparation"
          onChange={(v) => (setPrepName(v), setPreview(null))}
        />
        {!existing && (
          <label className="small">
            pour{' '}
            <input
              className="input input--short num"
              value={portions}
              aria-label="Portions de préparation pour toute la recette"
              onChange={(e) => (setPortions(e.target.value), setPreview(null))}
            />{' '}
            portion(s) de la recette
          </label>
        )}
        <Button small disabled={!props.lineIds.length || !prepName.trim()} onClick={ask}>
          Aperçu
        </Button>
        <Button small variant="secondary" onClick={props.onClose}>
          Annuler
        </Button>
      </div>
      {existing && (
        <p className="small muted">
          Préparation existante : ses proportions doivent être les mêmes que celles des lignes
          cochées.
        </p>
      )}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {preview && (
        <div className="small">
          <p>
            {preview.existing ? 'Utiliser' : 'Créer'} « {preview.name} », composition pour une
            portion :{' '}
            {preview.items
              .map((i) => `${names.get(i.ingredientId) ?? '?'} ${qtyText(i.qty)} ${i.unit}`)
              .join(' · ')}
            . Les lignes cochées deviennent « {preview.name} × {qtyText(preview.portions)} portion
            {preview.portions > 1 ? 's' : ''} ». La recette garde exactement les mêmes ingrédients.
          </p>
          <Button
            small
            onClick={() =>
              void props
                .run(() =>
                  module.api.post(`/meals/${props.meal.id}/extract`, { ...body(), apply: true }),
                )
                .then((ok) => ok && props.onClose())
            }
          >
            Confirmer l’extraction
          </Button>
        </div>
      )}
    </div>
  );
}

export function Meals(props: {
  state: StateDto;
  run: Run;
  onDeleted: (m: MealDto) => void;
  onPrepDeleted: (p: StateDto['preps'][number]) => void;
  /** Opened directly (« compléter la fiche » of the batch tab). */
  editMealId?: string | null;
  editPrepId?: string | null;
  /** Sub-tab: the recipes, or the preparations. */
  view: 'meals' | 'preps';
  onView: (view: 'meals' | 'preps') => void;
}) {
  const sub = (
    <nav className="cs-tabs cs-subtabs" role="tablist" aria-label="Recettes ou préparations">
      {(
        [
          ['meals', 'Recettes'],
          ['preps', 'Préparations'],
        ] as const
      ).map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={props.view === v}
          onClick={() => props.onView(v)}
        >
          {label}
          {v === 'preps' && props.state.preps.length > 0 && (
            <span className="small muted"> ({props.state.preps.length})</span>
          )}
        </button>
      ))}
    </nav>
  );
  if (props.view === 'preps')
    return (
      <>
        {sub}
        <Preps
          state={props.state}
          run={props.run}
          editPrepId={props.editPrepId}
          onDeleted={props.onPrepDeleted}
        />
      </>
    );
  return (
    <>
      {sub}
      <MealsList {...props} />
    </>
  );
}

function MealsList(props: {
  state: StateDto;
  run: Run;
  onDeleted: (m: MealDto) => void;
  editMealId?: string | null;
}) {
  const module = useModule();
  const [filter, setFilter] = useState<MealFilter>(NO_FILTER);
  const [editingId, setEditing] = useState<string | 'new' | null>(
    () => props.state.meals.find((m) => m.id === props.editMealId)?.id ?? null,
  );
  const editing =
    editingId === 'new' ? 'new' : (props.state.meals.find((m) => m.id === editingId) ?? null);
  const [view, setView] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem('toolbox.courses.mealsView') === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const chooseView = (v: 'grid' | 'list') => {
    setView(v);
    try {
      localStorage.setItem('toolbox.courses.mealsView', v);
    } catch {
      // Not remembered: the choice still applies now.
    }
  };
  const names = new Map(props.state.ingredients.map((i) => [i.id, i.name]));
  const tags = [...new Set(props.state.meals.flatMap((m) => m.tags))].sort();
  const shown = filterMeals(props.state.meals, names, filter);
  if (editing)
    return (
      <MealEditor
        // A recipe changed by « Extraire » or « Remplacer »: the editor starts again from it.
        key={editing === 'new' ? 'new' : `${editing.id}|${editing.lines.map((l) => l.id).join()}`}
        meal={editing === 'new' ? null : editing}
        state={props.state}
        run={props.run}
        onDone={() => setEditing(null)}
      />
    );
  return (
    <>
      <MealFilters filter={filter} onChange={setFilter} tags={tags}>
        <span className="cs-view" role="group" aria-label="Affichage">
          <button
            type="button"
            className="icon-button"
            aria-pressed={view === 'grid'}
            title="Grille (avec les images)"
            onClick={() => chooseView('grid')}
          >
            <Icon name="grid" label="Grille" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-pressed={view === 'list'}
            title="Liste"
            onClick={() => chooseView('list')}
          >
            <Icon name="list" label="Liste" />
          </button>
        </span>
        <Button onClick={() => setEditing('new')}>Nouveau repas</Button>
      </MealFilters>
      {shown.length === 0 ? (
        <EmptyState
          title={
            props.state.meals.length ? 'Aucun repas ne correspond.' : 'Aucun repas pour l’instant.'
          }
        />
      ) : (
        <div className={view === 'grid' ? 'cs-meals cs-meals--grid' : 'cs-meals-list'}>
          {shown.map((m) => {
            const actions = (
              <span className="ui-actions">
                <Button variant="secondary" small onClick={() => setEditing(m.id)}>
                  Modifier
                </Button>
                <Button
                  variant="danger"
                  small
                  onClick={() =>
                    confirmDelete(`le repas « ${m.name} »`) &&
                    void props
                      .run(() => module.api.delete(`/meals/${m.id}`))
                      .then((ok) => ok && props.onDeleted(m))
                  }
                >
                  Supprimer
                </Button>
              </span>
            );
            if (view === 'list')
              return (
                <div key={m.id} className="cs-meal-row">
                  <MealThumb meal={m} />
                  <span className="cs-meal-row__text">
                    <strong>{m.name}</strong>
                    <span className="small muted">
                      {' '}
                      · {m.servings} portion{m.servings > 1 ? 's' : ''}
                      {m.tags.length ? ` · ${m.tags.map((t) => `#${t}`).join(' ')}` : ''} ·{' '}
                      <KeepText meal={m} />
                    </span>
                    <br />
                    <span className="small">
                      Par portion : <CostText cost={m.perServing.cost} /> ·{' '}
                      <FactsText facts={m.perServing.nutrition} />
                    </span>
                  </span>
                  {actions}
                </div>
              );
            return (
              <div key={m.id} className="card cs-meal-card">
                <MealThumb meal={m} size="large" />
                <div className="cs-meal-card__body">
                  <div className="cs-meal-card__head">
                    <h2>{m.name}</h2>
                    {actions}
                  </div>
                  <p className="small muted">
                    Pour {m.servings} portion{m.servings > 1 ? 's' : ''}
                    {m.tags.length ? ` · ${m.tags.map((t) => `#${t}`).join(' ')}` : ''}
                    <br />
                    <KeepText meal={m} />
                  </p>
                  <p className="small cs-facts">
                    Par portion : <CostText cost={m.perServing.cost} /> ·{' '}
                    <FactsText facts={m.perServing.nutrition} />
                  </p>
                  <MealItems meal={m} names={names} preps={props.state.preps} />
                  {m.note && <p className="small muted">{m.note}</p>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
