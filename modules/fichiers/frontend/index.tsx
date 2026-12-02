// « Fichiers » (v0.52.0, Expérimental, ADR 0069): the page and Réglages ›
// Fichiers. This version: the list of scanned folders (no scan yet), what the
// retired Coffre left (never touched without a click and a confirmation) and
// the files Windows sends (shown, nothing done).
import { useCallback, useState } from 'react';
import { useParams } from 'react-router';
import {
  Button,
  Card,
  defineFrontendModule,
  EmptyState,
  ErrorMessage,
  errorMessage,
  formatBytes,
  Page,
  pickFolder,
  UndoToast,
  useApi,
  useModule,
} from '@hub/sdk/frontend';
import './fichiers.css';

/** A scanned folder (GET /roots). */
interface Root {
  id: string;
  path: string;
  source: string;
  exists: boolean;
  oneDrive: string | null;
}

interface Legacy {
  folders: { path: string; name: string; bytes: number | null; files: number | null }[];
  disks: { id: string; name: string; path: string; renameTo: string }[];
  renamed: { name: string; path: string; at: string }[];
}

const SOURCE: Record<string, string> = {
  documents: 'Documents (Windows)',
  desktop: 'Bureau (Windows)',
};

/** One line of the list: the path, where it comes from, what to know. */
function RootLine(props: { root: Root; children?: React.ReactNode }) {
  const r = props.root;
  return (
    <li className="fichiers-root">
      <div className="fichiers-root__main">
        <code className="fichiers-root__path">{r.path}</code>
        <span className="muted">{SOURCE[r.source] ?? 'Choisi'}</span>
        {!r.exists && <span className="badge badge--danger">Introuvable sur ce PC</span>}
        {r.oneDrive && (
          <span
            className="badge badge--warning"
            title={`Géré par OneDrive (${r.oneDrive}) : les fichiers « en ligne uniquement » ne seront jamais téléchargés par ToolBox.`}
          >
            OneDrive
          </span>
        )}
      </div>
      {props.children && <div className="fichiers-root__actions">{props.children}</div>}
    </li>
  );
}

/** Réglages › Fichiers › « Dossiers scannés »: add, remove (« Annuler »), reorder. */
function RootsPanel() {
  const module = useModule();
  const roots = useApi<Root[]>(module.url('/roots'));
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<Root | null>(null);
  const list = roots.data ?? [];

  const run = async (task: () => Promise<unknown>) => {
    try {
      setError(null);
      await task();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      roots.reload();
    }
  };

  const add = () =>
    run(async () => {
      const dir = await pickFolder({ title: 'Ajouter un dossier à scanner' });
      if (dir) await module.api.post('/roots', { path: dir });
    });
  const move = (index: number, by: -1 | 1) => {
    const ids = list.map((r) => r.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + by, 0, id!);
    void run(() => module.api.post('/roots/order', { ids }));
  };
  const dismiss = useCallback(() => setUndo(null), []);

  return (
    <div className="fichiers-roots">
      <p className="muted">
        Les dossiers de ce PC que Fichiers parcourra, là où ils sont : rien n’est déplacé ni copié.
        Le scan arrive dans la prochaine version. Un disque amovible (clé USB, disque externe) n’est
        pas scanné ; un dossier géré par OneDrive est signalé, et ses fichiers « en ligne uniquement
        » ne seront jamais téléchargés.
      </p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {list.length === 0 && !roots.loading && <EmptyState title="Aucun dossier dans la liste." />}
      <ul className="fichiers-roots__list">
        {list.map((r, i) => (
          <RootLine key={r.id} root={r}>
            <Button
              variant="secondary"
              small
              disabled={i === 0}
              aria-label={`Monter ${r.path}`}
              onClick={() => move(i, -1)}
            >
              Monter
            </Button>
            <Button
              variant="secondary"
              small
              disabled={i === list.length - 1}
              aria-label={`Descendre ${r.path}`}
              onClick={() => move(i, 1)}
            >
              Descendre
            </Button>
            <Button
              variant="secondary"
              small
              onClick={() =>
                void run(async () => {
                  await module.api.delete(`/roots/${r.id}`);
                  setUndo(r);
                })
              }
            >
              Retirer
            </Button>
          </RootLine>
        ))}
      </ul>
      <Button onClick={() => void add()}>Ajouter…</Button>
      {undo && (
        <UndoToast
          message={`« ${undo.path} » retiré de la liste (rien n’est touché sur le disque).`}
          onUndo={() => void run(() => module.api.post(`/roots/${undo.id}/restore`))}
          onDismiss={dismiss}
        />
      )}
    </div>
  );
}

/** « Ancien Coffre gardé ici » and the old disks: never touched without a confirmation. */
function LegacyCards(props: { onError: (message: string | null) => void }) {
  const module = useModule();
  const legacy = useApi<Legacy>(module.url('/legacy'));
  const data = legacy.data;
  if (!data || (!data.folders.length && !data.disks.length)) return null;

  const run = async (task: () => Promise<unknown>) => {
    try {
      props.onError(null);
      await task();
    } catch (err) {
      props.onError(errorMessage(err));
    } finally {
      legacy.reload();
    }
  };

  return (
    <>
      {data.folders.length > 0 && (
        <Card title="Ancien Coffre gardé ici">
          <p>
            Les copies de l’ancien Coffre n’ont pas été effacées : elles sont gardées ci-dessous,
            lisibles sans ToolBox. ToolBox n’y touche plus.
          </p>
          <ul className="fichiers-roots__list">
            {data.folders.map((f) => {
              const internal = /[\\/]modules[\\/][^\\/]+$/.test(f.path);
              const size =
                f.bytes === null
                  ? 'taille en cours de calcul'
                  : `${formatBytes(f.bytes)}, ${f.files} fichier(s)`;
              return (
                <li key={f.path} className="fichiers-root">
                  <div className="fichiers-root__main">
                    <code className="fichiers-root__path">{f.path}</code>
                    <span className="muted">
                      {internal ? 'données internes' : 'tes fichiers copiés'} · {size}
                    </span>
                  </div>
                  <div className="fichiers-legacy__actions">
                    <Button
                      variant="secondary"
                      small
                      onClick={() =>
                        void run(() => module.api.post('/legacy/folders/open', { path: f.path }))
                      }
                    >
                      Ouvrir le dossier
                    </Button>
                    <Button
                      variant="danger"
                      small
                      disabled={f.bytes === null}
                      onClick={() => {
                        if (
                          !window.confirm(
                            `Envoyer « ${f.path} » (${formatBytes(f.bytes)}, ${f.files} fichier(s)) à la Corbeille de Windows ?\n\nVérifie d’abord que tes fichiers sont bien ailleurs (tes dossiers, ta sauvegarde). Tu pourras encore le récupérer depuis la Corbeille tant qu’elle n’est pas vidée.`,
                          )
                        )
                          return;
                        void run(() =>
                          module.api.post('/legacy/folders/trash', { path: f.path, confirm: true }),
                        );
                      }}
                    >
                      Supprimer définitivement…
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {data.disks.map((d) => (
        <Card key={d.id} title={`Ancien disque du Coffre branché : ${d.name}`}>
          <p>
            Ce disque contient le dossier <code>{d.path}</code> de l’ancien Coffre. Rien n’y a été
            touché. Pour le distinguer de la future sauvegarde, tu peux le renommer en{' '}
            <code>{d.renameTo}</code> (un seul renommage, aucun fichier modifié ni supprimé).
          </p>
          <Button
            variant="secondary"
            onClick={() => {
              if (!window.confirm(`Renommer « ${d.path} » en « ${d.renameTo} » ?`)) return;
              void run(() => module.api.post(`/legacy/disks/${d.id}/rename`, { confirm: true }));
            }}
          >
            Renommer en {d.renameTo}…
          </Button>
        </Card>
      ))}
    </>
  );
}

function Home() {
  const module = useModule();
  const roots = useApi<Root[]>(module.url('/roots'));
  const [error, setError] = useState<string | null>(null);
  return (
    <Page title={module.manifest.name} subtitle="Tes vrais dossiers, là où ils sont.">
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <LegacyCards onError={setError} />
      <Card
        title="Dossiers scannés"
        actions={
          <a className="button button--secondary button--small" href="#/settings?s=fichiers">
            Modifier dans les Réglages
          </a>
        }
      >
        <p className="muted">Le scan arrive dans la prochaine version.</p>
        {roots.data?.length === 0 && <EmptyState title="Aucun dossier dans la liste." />}
        <ul className="fichiers-roots__list">
          {(roots.data ?? []).map((r) => (
            <RootLine key={r.id} root={r} />
          ))}
        </ul>
      </Card>
    </Page>
  );
}

/** Files sent by Windows (clic droit « Ranger dans ToolBox »): shown, nothing done. */
function Received() {
  const module = useModule();
  const { batch } = useParams();
  const got = useApi<{ paths: string[]; missing: number }>(
    batch ? module.url(`/received/${batch}`) : null,
  );
  return (
    <Page title="Fichiers reçus de Windows">
      <Card>
        <p>
          Le rangement depuis l’Explorateur revient dans une prochaine version de Fichiers. Rien n’a
          été fait : ces fichiers sont toujours là où ils étaient.
        </p>
        {got.error && <ErrorMessage>{got.error}</ErrorMessage>}
        <ul className="fichiers-roots__list">
          {(got.data?.paths ?? []).map((p) => (
            <li key={p}>
              <code>{p}</code>
            </li>
          ))}
        </ul>
      </Card>
    </Page>
  );
}

export default defineFrontendModule({
  pages: [
    { path: '', component: Home },
    { path: 'recus/:batch', component: Received },
  ],
  settingsPanel: { label: 'Dossiers scannés', component: RootsPanel },
});
