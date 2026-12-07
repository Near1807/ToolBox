// v0.53.5: the « Favoris » row at the top of the page (one pill per favorite,
// in Thomas's order, never folded into a « +N »: the row scrolls sideways when
// it is too long) and the two lists of Réglages › Fichiers — « Favoris »
// (Monter / Descendre / Retirer) and « Discrets » (Retirer). Nothing here
// changes a file: the marks live in ToolBox's base.
import { useCallback, useState } from 'react';
import {
  Button,
  ErrorMessage,
  errorMessage,
  Icon,
  UndoToast,
  useApi,
  useModule,
} from '@hub/sdk/frontend';
import type { FavoriteDto, QuietDto } from '../shared/scan-types';
import { iconOfEntry } from './Explorer';

/** A favorite's icon: a folder, or its file's kind. */
const iconOf = (f: Pick<FavoriteDto, 'name' | 'ext' | 'dir'>) =>
  iconOfEntry({ name: f.name, ext: f.ext, dir: f.dir, link: false, project: null });

/**
 * The row. A click on a folder opens it in the page's explorer; on a file, its
 * folder with the file selected and its preview. A favorite « Introuvable » is
 * greyed, with « Retirer » (and « Annuler »).
 */
export function FavoritesBar(props: {
  list: readonly FavoriteDto[];
  onOpen: (f: FavoriteDto) => void;
  onChanged: () => void;
}) {
  const module = useModule();
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<FavoriteDto | null>(null);
  const dismiss = useCallback(() => setRemoved(null), []);
  const run = async (task: () => Promise<unknown>) => {
    try {
      setError(null);
      await task();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      props.onChanged();
    }
  };
  if (!props.list.length && !removed) return null;
  return (
    <>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <nav className="fichiers-favs" aria-label="Favoris">
        <span className="fichiers-favs__title">
          <Icon name="star" /> Favoris
        </span>
        <ul className="fichiers-favs__list">
          {props.list.map((f) => (
            <li key={f.id}>
              {f.missing ? (
                <span
                  className="fichiers-fav is-missing"
                  title={`Introuvable : « ${f.path} » a été déplacé hors de ToolBox ou supprimé`}
                >
                  <Icon name={iconOf(f)} />
                  <span className="fichiers-fav__name">{f.name}</span>
                  <span className="fichiers-kind">Introuvable</span>
                  <button
                    type="button"
                    className="fichiers-fav__remove"
                    onClick={() =>
                      void run(async () => {
                        await module.api.delete(`/favorites/${f.id}`);
                        setRemoved(f);
                      })
                    }
                  >
                    Retirer
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="fichiers-fav"
                  title={f.path}
                  onClick={() => props.onOpen(f)}
                >
                  <Icon name={iconOf(f)} />
                  <span className="fichiers-fav__name">{f.name}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      </nav>
      {removed && (
        <UndoToast
          message={`« ${removed.name} » retiré des favoris.`}
          onUndo={() => void run(() => module.api.post(`/favorites/${removed.id}/restore`))}
          onDismiss={dismiss}
        />
      )}
    </>
  );
}

/** Réglages › Fichiers › Favoris: the row's order (Monter / Descendre), Retirer. */
export function FavoritesSettings() {
  const module = useModule();
  const favs = useApi<FavoriteDto[]>(module.url('/favorites'));
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<FavoriteDto | null>(null);
  const dismiss = useCallback(() => setRemoved(null), []);
  const list = favs.data ?? [];
  const run = async (task: () => Promise<unknown>) => {
    try {
      setError(null);
      await task();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      favs.reload();
    }
  };
  const move = (index: number, by: -1 | 1) => {
    const ids = list.map((f) => f.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + by, 0, id!);
    void run(() => module.api.post('/favorites/order', { ids }));
  };
  return (
    <div className="fichiers-roots">
      <h3 className="fichiers-h2">Favoris</h3>
      <p className="muted">
        La rangée « Favoris » en haut de la page Fichiers, dans cet ordre. On met un dossier ou un
        fichier en favori par son étoile ou par le clic droit. Un dossier favori n’est jamais
        regroupé dans « +N autres » sur la carte. Rien n’est écrit dans tes dossiers.
      </p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {!list.length && !favs.loading && <p className="muted">Aucun.</p>}
      <ul className="fichiers-roots__list">
        {list.map((f, i) => (
          <li key={f.id} className={`fichiers-root${f.missing ? ' is-missing' : ''}`}>
            <div className="fichiers-root__main">
              <strong>
                <Icon name={iconOf(f)} /> {f.name}
              </strong>
              <code className="fichiers-root__path">{f.path}</code>
              {f.missing && (
                <span className="fichiers-kind">
                  Introuvable : déplacé hors de ToolBox ou supprimé
                </span>
              )}
            </div>
            <div className="fichiers-legacy__actions">
              <Button
                variant="secondary"
                small
                disabled={i === 0}
                aria-label={`Monter ${f.name}`}
                onClick={() => move(i, -1)}
              >
                Monter
              </Button>
              <Button
                variant="secondary"
                small
                disabled={i === list.length - 1}
                aria-label={`Descendre ${f.name}`}
                onClick={() => move(i, 1)}
              >
                Descendre
              </Button>
              <Button
                variant="secondary"
                small
                onClick={() =>
                  void run(async () => {
                    await module.api.delete(`/favorites/${f.id}`);
                    setRemoved(f);
                  })
                }
              >
                Retirer
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {removed && (
        <UndoToast
          message={`« ${removed.name} » retiré des favoris.`}
          onUndo={() => void run(() => module.api.post(`/favorites/${removed.id}/restore`))}
          onDismiss={dismiss}
        />
      )}
    </div>
  );
}

/** Réglages › Fichiers › Discrets: shown normally again by « Retirer » (Annuler). */
export function QuietSettings() {
  const module = useModule();
  const quiet = useApi<QuietDto[]>(module.url('/quiet'));
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<QuietDto | null>(null);
  const dismiss = useCallback(() => setRemoved(null), []);
  const list = quiet.data ?? [];
  const run = async (task: () => Promise<unknown>) => {
    try {
      setError(null);
      await task();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      quiet.reload();
    }
  };
  return (
    <div className="fichiers-roots">
      <h3 className="fichiers-h2">Discrets</h3>
      <p className="muted">
        Toujours scannés et trouvés par la recherche, comptés dans les totaux, mais grisés et placés
        après les autres dans l’arbre et la liste, et absents de la carte. « Afficher les dossiers
        cachés » les montre comme les autres. À la différence de « Ne pas afficher ni scanner »,
        rien n’est retiré du scan.
      </p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {!list.length && !quiet.loading && <p className="muted">Aucun.</p>}
      <ul className="fichiers-roots__list">
        {list.map((q) => (
          <li key={q.id} className={`fichiers-root${q.missing ? ' is-missing' : ''}`}>
            <div className="fichiers-root__main">
              <code className="fichiers-root__path">{q.path}</code>
              {q.missing && <span className="fichiers-kind">Introuvable</span>}
            </div>
            <Button
              variant="secondary"
              small
              onClick={() =>
                void run(async () => {
                  await module.api.delete(`/marks/quiet/${q.id}`);
                  setRemoved(q);
                })
              }
            >
              Retirer
            </Button>
          </li>
        ))}
      </ul>
      {removed && (
        <UndoToast
          message={`« ${removed.name} » n’est plus discret.`}
          onUndo={() => void run(() => module.api.post(`/marks/quiet/${removed.id}/restore`))}
          onDismiss={dismiss}
        />
      )}
    </div>
  );
}
