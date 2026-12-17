// The library of exercises.
import { useState } from 'react';
import { Button, Card, useModule } from '@hub/sdk/frontend';
import { fold, type Exercise } from '../shared/exercises';
import { Run } from './common';

/** The exercise library: add, rename, note, merge two duplicates, delete one no session uses. */
export function Library(props: {
  library: Exercise[];
  run: Run;
  onDeleted: (e: Exercise) => void;
}) {
  const module = useModule();
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string; note: string } | null>(null);
  const [merge, setMerge] = useState<{ from: string; into: string } | null>(null);
  const similar = props.library.filter((e) => name.trim() && fold(e.name).includes(fold(name)));
  const shown = props.library.filter((e) => fold(e.name).includes(fold(query)));
  return (
    <Card title="Bibliothèque d’exercices">
      <form
        className="sp-row"
        onSubmit={(e) => {
          e.preventDefault();
          void props
            .run(() => module.api.post('/exercises', { name }))
            .then((ok) => ok && setName(''));
        }}
      >
        <input
          className="input"
          value={name}
          placeholder="Nouvel exercice (ex. Tractions)"
          aria-label="Nouvel exercice"
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          small
          type="submit"
          disabled={!name.trim() || similar.some((x) => fold(x.name) === fold(name))}
        >
          Ajouter
        </Button>
        {similar.length > 0 && (
          <span className="small muted">Déjà là : {similar.map((x) => x.name).join(', ')}</span>
        )}
      </form>
      <p className="small muted">
        Les exercices tapés dans une séance arrivent ici tout seuls. Deux noms pour le même exercice
        : « Fusionner » remplace l’un par l’autre partout (semaine type et séances, passées
        comprises).
      </p>
      {props.library.length > 6 && (
        <input
          className="input"
          type="search"
          value={query}
          placeholder="Chercher un exercice"
          aria-label="Chercher un exercice"
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {!props.library.length && <p className="muted">Pas encore d’exercice.</p>}
      <ul className="sp-library">
        {shown.map((e) => (
          <li key={e.id}>
            {editing?.id === e.id ? (
              <form
                className="sp-row"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  void props
                    .run(() =>
                      module.api.patch(`/exercises/${e.id}`, {
                        name: editing.name,
                        note: editing.note,
                      }),
                    )
                    .then((ok) => ok && setEditing(null));
                }}
              >
                <input
                  className="input"
                  value={editing.name}
                  aria-label="Nom"
                  onChange={(ev) => setEditing({ ...editing, name: ev.target.value })}
                />
                <input
                  className="input sp-line__note"
                  value={editing.note}
                  placeholder="Note (réglage de la machine, consigne…)"
                  aria-label="Note"
                  onChange={(ev) => setEditing({ ...editing, note: ev.target.value })}
                />
                <Button small type="submit">
                  Enregistrer
                </Button>
                <Button small variant="secondary" type="button" onClick={() => setEditing(null)}>
                  Annuler
                </Button>
              </form>
            ) : merge?.from === e.id ? (
              <div className="sp-row">
                <span>
                  Remplacer <strong>{e.name}</strong> partout par
                </span>
                <select
                  className="input input--short"
                  value={merge.into}
                  aria-label="Exercice gardé"
                  onChange={(ev) => setMerge({ ...merge, into: ev.target.value })}
                >
                  <option value="">choisir…</option>
                  {props.library
                    .filter((x) => x.id !== e.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
                <Button
                  small
                  disabled={!merge.into}
                  onClick={() =>
                    void props
                      .run(() => module.api.post('/exercises/merge', merge))
                      .then((ok) => ok && setMerge(null))
                  }
                >
                  Fusionner
                </Button>
                <Button small variant="secondary" onClick={() => setMerge(null)}>
                  Annuler
                </Button>
              </div>
            ) : (
              <div className="sp-row">
                <strong>{e.name}</strong>
                {e.note && <span className="small muted">{e.note}</span>}
                <span className="small muted">
                  {e.uses ? `utilisé ${e.uses} fois` : 'inutilisé'}
                </span>
                <span className="sp-library__tools">
                  <Button
                    small
                    variant="secondary"
                    onClick={() => setEditing({ id: e.id, name: e.name, note: e.note })}
                  >
                    Modifier
                  </Button>
                  {props.library.length > 1 && (
                    <Button
                      small
                      variant="secondary"
                      onClick={() => setMerge({ from: e.id, into: '' })}
                    >
                      Fusionner…
                    </Button>
                  )}
                  {e.uses === 0 && (
                    <Button
                      small
                      variant="danger"
                      onClick={() =>
                        void props
                          .run(() => module.api.delete(`/exercises/${e.id}`))
                          .then((ok) => ok && props.onDeleted(e))
                      }
                    >
                      Supprimer
                    </Button>
                  )}
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
