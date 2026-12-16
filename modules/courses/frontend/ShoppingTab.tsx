// « Liste de courses »: the list of the period, by aisle, and the earlier lists.
import { useState } from 'react';
import { Button, Card, copyText, EmptyState, Icon, useApi, useModule } from '@hub/sdk/frontend';
import { fold } from '../shared/quantities';
import { formatEuros } from '../shared/nutrition';
import type { ListDto, PastListDto } from '../shared/types';
import { CostText, Run, dayLabel } from './common';

function PastLists(props: { run: Run; list: ListDto }) {
  const module = useModule();
  const data = useApi<{ lists: PastListDto[] }>(module.url(`/lists/history?l=${props.list.id}`));
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lists = data.data?.lists ?? [];
  if (!lists.length) return null;
  return (
    <Card title="Listes précédentes">
      <p className="small muted">
        Une liste par période : changer de période en donne une propre ; revenir sur une période
        rouvre sa liste. « Reprendre comme base » ajoute ses articles (ceux qui manquent) en extras
        de la liste en cours.
      </p>
      {notice && <p className="small muted">{notice}</p>}
      <ul className="cs-history">
        {lists.map((l) => (
          <li key={l.id}>
            <div className="cs-row">
              <button
                type="button"
                className="cs-link"
                aria-expanded={open === l.id}
                onClick={() => setOpen(open === l.id ? null : l.id)}
              >
                Du {dayLabel(l.from)} au {dayLabel(l.to)}
              </button>
              <span className="small muted">
                {l.groups.reduce((n, g) => n + g.items.length, 0)} articles
                {l.cost ? ` · ${formatEuros(l.cost.euros)} estimés` : ''}
              </span>
              <Button
                small
                variant="secondary"
                onClick={() =>
                  void props.run(async () => {
                    const r = await module.api.post<{ added: number }>(`/lists/${l.id}/reuse`);
                    setNotice(
                      r.added
                        ? `${r.added} article${r.added > 1 ? 's' : ''} ajouté${r.added > 1 ? 's' : ''} à la liste en cours.`
                        : 'Rien à ajouter : tout y est déjà.',
                    );
                  })
                }
              >
                Reprendre comme base
              </Button>
            </div>
            {open === l.id && (
              <ul className="cs-items small">
                {l.groups.flatMap((g) =>
                  g.items.map((i) => (
                    <li key={i.key} className={i.checked ? 'cs-list__done' : undefined}>
                      <Icon
                        name={i.checked ? 'square-check' : 'square'}
                        label={i.checked ? 'pris' : 'pas pris'}
                      />{' '}
                      {i.name}
                      {i.amount && <span className="muted"> — {i.amount}</span>}
                      <span className="muted"> · {g.aisle}</span>
                    </li>
                  )),
                )}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ShoppingList(props: { list: ListDto; run: Run }) {
  const module = useModule();
  const { list } = props;
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  // Ticks shown at once (optimistic): a click wins until the list from the
  // server changes for that article (its answer); undone on error.
  const [ticks, setTicks] = useState<Record<string, { checked: boolean; server: boolean }>>({});
  const isChecked = (key: string, server: boolean) => {
    const t = ticks[key];
    return t && t.server === server ? t.checked : server;
  };
  const check = (key: string, server: boolean, checked: boolean) => {
    setTicks((t) => ({ ...t, [key]: { checked, server } }));
    void props
      .run(() => module.api.post('/list/check', { key, checked }))
      .then((ok) => {
        if (!ok)
          setTicks((t) => {
            const next = { ...t };
            delete next[key];
            return next;
          });
      });
  };
  const [price, setPrice] = useState('');
  const inList = new Set(
    list.groups.flatMap((g) =>
      g.items.filter((i) => i.source === 'extra').map((i) => fold(i.name)),
    ),
  );
  const count = list.groups.reduce((n, g) => n + g.items.length, 0);
  const left = list.groups.reduce(
    (n, g) => n + g.items.filter((i) => !isChecked(i.key, i.checked)).length,
    0,
  );
  return (
    <>
      <div className="cs-row">
        <span className="small muted">
          {list.mealsPlanned} repas planifié{list.mealsPlanned > 1 ? 's' : ''} · {left} / {count}{' '}
          article{count > 1 ? 's' : ''} à prendre
        </span>
        <Button
          variant="secondary"
          small
          onClick={() =>
            void module.api
              .get<{ text: string }>('/list/text')
              .then(async ({ text }) =>
                setNotice((await copyText(text)) ? 'Liste copiée.' : 'Copie refusée.'),
              )
          }
        >
          Copier
        </Button>
        <Button
          variant="secondary"
          small
          onClick={() =>
            void props.run(async () => {
              const r = await module.api.post<{ path?: string }>('/list/export');
              setNotice(r.path ? `Enregistrée : ${r.path}` : 'Export annulé.');
            })
          }
        >
          Exporter (Markdown)…
        </Button>
        <Button
          variant="secondary"
          small
          onClick={() => void props.run(() => module.api.post('/list/uncheck-all'))}
        >
          Tout décocher
        </Button>
        {notice && <span className="small muted">{notice}</span>}
      </div>
      {count > 0 && (
        <p className="small">
          Coût estimé : <CostText cost={list.cost} />{' '}
          <span className="muted">
            (repas {formatEuros(list.mealsCost.euros)}, extras {formatEuros(list.extrasCost.euros)})
            — sur les quantités utilisées, pas sur les paquets achetés ; un extra sans prix n’est
            pas compté.
          </span>
        </p>
      )}
      {list.habitual.length > 0 && (
        <div className="cs-row cs-habitual">
          <span className="small muted">Extras habituels :</span>
          {list.habitual.map((e) => (
            <button
              key={e.id}
              type="button"
              className={`cs-chip${inList.has(fold(e.name)) ? ' cs-chip--on' : ''}`}
              disabled={inList.has(fold(e.name))}
              onClick={() =>
                void props.run(() =>
                  module.api.post('/list/extras', { name: e.name, aisle: e.aisle }),
                )
              }
            >
              <Icon name={inList.has(fold(e.name)) ? 'check' : 'plus'} size={14} />
              {e.name}
              {e.price !== null && <span className="small muted"> · {formatEuros(e.price)}</span>}
            </button>
          ))}
        </div>
      )}
      <form
        className="cs-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          void props
            .run(() => module.api.post('/list/extras', { name, qty, price }))
            .then((ok) => {
              if (ok) {
                setName('');
                setQty('');
                setPrice('');
              }
            });
        }}
      >
        <input
          className="input cs-grow"
          value={name}
          placeholder="Ajouter un article à la main"
          aria-label="Article"
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="input input--short"
          value={qty}
          placeholder="quantité"
          aria-label="Quantité"
          onChange={(e) => setQty(e.target.value)}
        />
        <input
          className="input num cs-price-field"
          value={price}
          placeholder="prix €"
          aria-label="Prix estimé en euros (facultatif)"
          onChange={(e) => setPrice(e.target.value)}
        />
        <Button small type="submit" disabled={!name.trim()}>
          Ajouter
        </Button>
      </form>
      {count === 0 ? (
        <EmptyState title="Liste vide.">
          Planifie des repas sur la période, ou ajoute des articles.
        </EmptyState>
      ) : (
        list.groups.map((g) => (
          <Card key={g.aisle} title={g.aisle}>
            <ul className="cs-list">
              {g.items.map((i) => (
                <li
                  key={i.key}
                  className={isChecked(i.key, i.checked) ? 'cs-list__done' : undefined}
                >
                  <label>
                    <input
                      type="checkbox"
                      checked={isChecked(i.key, i.checked)}
                      onChange={(e) => check(i.key, i.checked, e.target.checked)}
                    />{' '}
                    <span className="cs-list__name">{i.name}</span>
                    {i.amount && <span className="cs-list__qty num">{i.amount}</span>}
                    {i.source === 'extra' && <span className="small muted">extra</span>}
                  </label>
                  {i.id && (
                    <input
                      className="input num cs-price"
                      defaultValue={
                        i.price === null || i.price === undefined
                          ? ''
                          : String(i.price).replace('.', ',')
                      }
                      placeholder="€"
                      aria-label={`Prix de ${i.name} (€)`}
                      title="Prix estimé (facultatif)"
                      onBlur={(e) => {
                        const value = e.target.value.trim();
                        const before =
                          i.price === null || i.price === undefined
                            ? ''
                            : String(i.price).replace('.', ',');
                        if (value !== before)
                          void props.run(() =>
                            module.api.patch(`/list/extras/${i.id}`, { price: value }),
                          );
                      }}
                    />
                  )}
                  {i.id && (
                    <button
                      type="button"
                      className="cs-x"
                      aria-label={`Retirer ${i.name}`}
                      onClick={() =>
                        void props.run(() => module.api.delete(`/list/extras/${i.id}`))
                      }
                    >
                      <Icon name="close" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        ))
      )}
      <PastLists run={props.run} list={list} />
    </>
  );
}
