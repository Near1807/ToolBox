// « Moments et extras »: the moments of a day and the extras of every list.
import { useState } from 'react';
import { Button, Card, Icon, useModule } from '@hub/sdk/frontend';
import type { StateDto } from '../shared/types';
import type { Run } from './common';

export function MomentsAndExtras(props: { state: StateDto; run: Run }) {
  const module = useModule();
  const [moments, setMoments] = useState(props.state.moments);
  const [extra, setExtra] = useState('');
  const [aisle, setAisle] = useState('');
  const [extraPrice, setExtraPrice] = useState('');
  return (
    <>
      <Card title="Moments des repas">
        <p className="small muted">
          L’heure et la durée par défaut servent au futur calendrier général.
        </p>
        {moments.map((m, i) => (
          <div key={m.id || i} className="cs-row">
            <input
              className="input"
              value={m.name}
              aria-label="Nom du moment"
              onChange={(e) =>
                setMoments(moments.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
              }
            />
            <input
              className="input input--short"
              type="time"
              value={m.time}
              aria-label="Heure par défaut"
              onChange={(e) =>
                setMoments(moments.map((x, j) => (j === i ? { ...x, time: e.target.value } : x)))
              }
            />
            <input
              className="input input--short num"
              type="number"
              min={5}
              max={240}
              value={m.durationMin}
              aria-label="Durée par défaut"
              onChange={(e) =>
                setMoments(
                  moments.map((x, j) =>
                    j === i ? { ...x, durationMin: Number(e.target.value) } : x,
                  ),
                )
              }
            />
            <span className="small muted">min</span>
            <button
              type="button"
              className="cs-x"
              aria-label={`Retirer ${m.name}`}
              onClick={() => setMoments(moments.filter((_, j) => j !== i))}
            >
              <Icon name="close" />
            </button>
          </div>
        ))}
        <div className="ui-actions">
          <Button
            variant="secondary"
            small
            onClick={() =>
              setMoments([...moments, { id: '', name: '', time: '10:00', durationMin: 15 }])
            }
          >
            + Moment
          </Button>
          <Button
            small
            disabled={moments.some((m) => !m.name.trim())}
            onClick={() => void props.run(() => module.api.put('/moments', { moments }))}
          >
            Enregistrer les moments
          </Button>
        </div>
      </Card>
      <Card title="Extras habituels">
        <p className="small muted">
          Articles hors repas (café, filtres…) à cocher vite dans la liste.
        </p>
        <form
          className="cs-row"
          onSubmit={(e) => {
            e.preventDefault();
            void props
              .run(() => module.api.post('/extras', { name: extra, aisle, price: extraPrice }))
              .then((ok) => {
                if (ok) {
                  setExtra('');
                  setExtraPrice('');
                }
              });
          }}
        >
          <input
            className="input"
            value={extra}
            placeholder="ex. Café"
            aria-label="Extra"
            onChange={(e) => setExtra(e.target.value)}
          />
          <input
            className="input input--short"
            value={aisle}
            placeholder="rayon"
            aria-label="Rayon"
            onChange={(e) => setAisle(e.target.value)}
          />
          <input
            className="input input--tiny num"
            value={extraPrice}
            placeholder="prix €"
            aria-label="Prix estimé en euros (facultatif)"
            onChange={(e) => setExtraPrice(e.target.value)}
          />
          <Button small type="submit" disabled={!extra.trim()}>
            Ajouter
          </Button>
        </form>
        <div className="cs-row">
          {props.state.list.habitual.map((e) => (
            <span key={e.id} className="cs-chip">
              {e.name}
              {e.aisle && <span className="small muted"> · {e.aisle}</span>}
              <input
                className="input num cs-price"
                defaultValue={e.price === null ? '' : String(e.price).replace('.', ',')}
                placeholder="€"
                aria-label={`Prix de ${e.name} (€)`}
                title="Prix estimé (facultatif), repris quand l’extra va dans la liste"
                onBlur={(ev) => {
                  const value = ev.target.value.trim();
                  if (value !== (e.price === null ? '' : String(e.price).replace('.', ',')))
                    void props.run(() => module.api.patch(`/extras/${e.id}`, { price: value }));
                }}
              />
              <button
                type="button"
                className="cs-x"
                aria-label={`Retirer ${e.name}`}
                onClick={() => void props.run(() => module.api.delete(`/extras/${e.id}`))}
              >
                <Icon name="close" />
              </button>
            </span>
          ))}
        </div>
      </Card>
    </>
  );
}
