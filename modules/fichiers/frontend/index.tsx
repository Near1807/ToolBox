// « Fichiers » (v0.52.0, Expérimental, ADR 0069): the page and Réglages ›
// Fichiers — the list of scanned folders, what the retired Coffre left (never
// touched without a click and a confirmation), the files Windows sends (shown,
// nothing done). v0.52.1 (ADR 0070): the scan's state and the explorer (tree,
// map, folder view, previews), the folders hidden (Réglages). Read only.
// v0.52.2 (ADR 0071): « Chercher » at the top of the page (also its page
// « chercher », opened by Ctrl+K) and « Lire aussi le contenu » per folder.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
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
  useJobs,
  useModule,
} from '@hub/sdk/frontend';
import type { HiddenDto, ScanStateDto } from '../shared/scan-types';
import { ActionsHistory, ActionsSwitch, useActionsEnabled } from './Actions';
import { Explorer, type ExplorerFocus } from './Explorer';
import { LabelsPage } from './Labels';
import { ContentPanel, SearchPanel } from './Search';
import { ScanPanel } from './ScanPanel';
import './fichiers.css';

/** A scanned folder (GET /roots). */
interface Root {
  id: string;
  path: string;
  source: string;
  exists: boolean;
  oneDrive: string | null;
  /** v0.52.2: « Lire aussi le contenu » (off by default). */
  readContent: boolean;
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
        Les dossiers de ce PC que Fichiers parcourt, là où ils sont : rien n’est déplacé ni copié,
        rien n’y est écrit sans les actions que tu autorises plus bas. Le scan lit les noms,
        tailles, dates et attributs, jamais le contenu. Un disque amovible (clé USB, disque externe)
        n’est pas scanné ; dans un dossier géré par OneDrive, les fichiers « en ligne uniquement »
        ne sont jamais téléchargés.
      </p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {list.length === 0 && !roots.loading && <EmptyState title="Aucun dossier dans la liste." />}
      <ul className="fichiers-roots__list">
        {list.map((r, i) => (
          <RootLine key={r.id} root={r}>
            <label className="fichiers-content__switch small">
              <input
                type="checkbox"
                checked={r.readContent}
                onChange={(e) =>
                  void run(() => module.api.put(`/roots/${r.id}/content`, { on: e.target.checked }))
                }
              />
              Lire aussi le contenu
            </label>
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
      <HiddenList />
      <ActionsSwitch />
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

/** v0.52.1: the folders « Ne pas afficher ni scanner », shown again from here. */
function HiddenList() {
  const module = useModule();
  const hidden = useApi<HiddenDto[]>(module.url('/hidden'));
  const [error, setError] = useState<string | null>(null);
  const list = hidden.data ?? [];
  return (
    <div className="fichiers-roots">
      <h3 className="fichiers-h2">Dossiers masqués</h3>
      <p className="muted">
        Ni affichés ni scannés (« Ne pas afficher ni scanner », clic droit sur un dossier). Les
        dossiers recréables (node_modules, .git, caches…) sont écartés d’office ; « Afficher les
        dossiers cachés » les montre sur la page.
      </p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {!list.length && !hidden.loading && <p className="muted">Aucun.</p>}
      <ul className="fichiers-roots__list">
        {list.map((h) => (
          <li key={h.id} className="fichiers-root">
            <div className="fichiers-root__main">
              <code className="fichiers-root__path">{h.path}</code>
            </div>
            <div className="fichiers-root__actions">
              <Button
                variant="secondary"
                small
                onClick={() =>
                  void module.api
                    .delete(`/hidden/${h.id}`)
                    .then(() => hidden.reload())
                    .catch((err: unknown) => setError(errorMessage(err)))
                }
              >
                Afficher et scanner de nouveau
              </Button>
            </div>
          </li>
        ))}
      </ul>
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
  const scan = useApi<ScanStateDto>(module.url('/scan'));
  const { jobs, cancel } = useJobs(module.manifest.id);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  // The scan's tasks: their state read again as they move; the explorer as they run and end.
  const signature = useMemo(
    () => jobs.map((j) => `${j.id}:${j.status}:${j.details?.done ?? ''}`).join('|'),
    [jobs],
  );
  const running = jobs.some((j) => j.status === 'running' || j.status === 'queued');
  const finished = jobs.filter((j) => j.status !== 'running' && j.status !== 'queued').length;
  const reloadScan = scan.reload;
  useEffect(() => {
    reloadScan();
  }, [signature, reloadScan]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((k) => k + 1), 3000);
    return () => clearInterval(t);
  }, [running]);
  const refreshKey = finished * 1_000_000 + tick;

  // The search: its words and the result to open live in the address (Ctrl+K opens it).
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const query = params.get('q') ?? '';
  const openId = params.get('open');
  const openPage = Number(params.get('page')) || undefined;
  const initial = useMemo(
    () => (openId ? { id: openId, page: openPage } : null),
    [openId, openPage],
  );
  const onQuery = useCallback(
    (q: string) =>
      navigate(
        q ? `/m/fichiers/chercher?${new URLSearchParams({ q }).toString()}` : '/m/fichiers',
        {
          replace: true,
        },
      ),
    [navigate],
  );
  const [focus, setFocus] = useState<ExplorerFocus | null>(null);
  // v0.52.4: « Afficher dans le dossier » from the « Étiquettes » page (root, rel, name in the address).
  const askedRoot = params.get('root');
  const askedRel = params.get('rel') ?? '';
  const askedName = params.get('name');
  const [askedKey, setAskedKey] = useState<string | null>(null);
  const asked = askedRoot && askedName ? `${askedRoot}/${askedRel}/${askedName}` : null;
  if (asked && asked !== askedKey) {
    setAskedKey(asked);
    setFocus({ rootId: askedRoot!, rel: askedRel, name: askedName!, key: (focus?.key ?? 0) + 1 });
  }
  const showInFolder = useCallback((f: Omit<ExplorerFocus, 'key'>) => {
    setFocus({ ...f, key: Date.now() });
    requestAnimationFrame(() =>
      document.querySelector('.fichiers-explorer')?.scrollIntoView({ behavior: 'smooth' }),
    );
  }, []);
  const roots = scan.data?.roots ?? [];
  const acting = useActionsEnabled();

  return (
    <Page
      title={module.manifest.name}
      subtitle="Tes vrais dossiers, là où ils sont."
      actions={
        roots.length > 0 && (
          <>
            {acting.enabled && (
              <Button variant="secondary" onClick={() => navigate('/m/fichiers/historique')}>
                Historique des actions
              </Button>
            )}
            <Button variant="secondary" onClick={() => navigate('/m/fichiers/etiquettes')}>
              Étiquettes
            </Button>
          </>
        )
      }
    >
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <LegacyCards onError={setError} />
      <ScanPanel
        state={scan.data}
        jobs={jobs}
        onCancel={(id) => void cancel(id)}
        onChanged={() => scan.reload()}
        acting={acting.enabled}
      />
      {roots.length > 0 && (
        <SearchPanel
          query={query}
          onQuery={onQuery}
          initial={initial}
          roots={roots}
          onShowInFolder={showInFolder}
        />
      )}
      {roots.length > 0 && <Explorer refreshKey={refreshKey} focus={focus} />}
      {roots.length > 0 && <ContentPanel refreshKey={refreshKey} />}
    </Page>
  );
}

/** v0.53.0: « Historique des actions » (each action, its « Annuler »). */
function HistoryPage() {
  const navigate = useNavigate();
  return (
    <Page
      title="Historique des actions"
      subtitle="Ce que ToolBox a changé dans tes dossiers, à ta demande."
      actions={
        <Button variant="secondary" onClick={() => navigate('/m/fichiers')}>
          Retour à Fichiers
        </Button>
      }
    >
      <ActionsHistory />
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
    { path: 'chercher', component: Home },
    { path: 'etiquettes', component: LabelsPage },
    { path: 'historique', component: HistoryPage },
    { path: 'recus/:batch', component: Received },
  ],
  settingsPanel: { label: 'Dossiers scannés', component: RootsPanel },
});
