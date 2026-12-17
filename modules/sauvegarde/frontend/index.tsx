// Page of « Sauvegarde » (v0.54.0, Expérimental, ADR 0076): one screen —
// the disk, Thomas's list, « Sauvegarder » (summary, confirmation, progress,
// report) and « Éjecter ». Nothing is ever copied without his click.
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Card,
  cancelJob,
  defineFrontendModule,
  EmptyState,
  ErrorMessage,
  errorMessage,
  formatBytes,
  JobCard,
  Page,
  pickFiles,
  pickFolder,
  StateBadge,
  UndoToast,
  useApi,
  useModule,
  useTaskFollow,
  type StateTone,
} from '@hub/sdk/frontend';
import type { BackupResult, ItemDto, StateDto, VolumeDto } from '../shared/types';
import { BACKUP_FOLDER } from '../shared/types';
import './sauvegarde.css';

const STATE_TEXT: Record<ItemDto['state'], [string, StateTone]> = {
  never: ['Jamais sauvegardé', 'warning'],
  'up-to-date': ['À jour', 'success'],
  changed: ['Modifié depuis', 'accent'],
  missing: ['Introuvable sur le PC', 'danger'],
  unknown: ['Pas encore vérifié', 'neutral'],
};

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

function dateText(iso: string): string {
  return new Date(iso).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
}

function DiskCard(props: { state: StateDto; onChange: () => void; busy: boolean }) {
  const module = useModule();
  const { disk } = props.state;
  const [choosing, setChoosing] = useState(false);
  const [volumes, setVolumes] = useState<VolumeDto[] | null>(null);
  const [picked, setPicked] = useState<VolumeDto | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openChooser = async () => {
    setChoosing(true);
    setPicked(null);
    setError(null);
    setVolumes(null);
    try {
      setVolumes(await module.api.get<VolumeDto[]>('/volumes'));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const confirm = async () => {
    if (!picked) return;
    try {
      await module.api.post('/disk', { root: picked.root });
      setChoosing(false);
      setPicked(null);
      setMessage(null);
      props.onChange();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const eject = async () => {
    setError(null);
    try {
      const r = await module.api.post<{ ok: boolean; message: string }>('/eject');
      setMessage(r.message);
      props.onChange();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const open = async () => {
    try {
      await module.api.post('/disk/open');
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Card
      title="Le disque"
      actions={
        !choosing && (
          <Button variant="secondary" small onClick={openChooser} disabled={props.busy}>
            {disk ? 'Changer de disque…' : 'Choisir le disque…'}
          </Button>
        )
      }
    >
      {!disk && !choosing && (
        <EmptyState title="Aucun disque choisi.">
          Branche ton disque externe, puis « Choisir le disque… ». ToolBox n’écrira que dans un
          dossier « {BACKUP_FOLDER} » à sa racine.
        </EmptyState>
      )}
      {disk && !choosing && (
        <div className="sauvegarde-disk">
          <div>
            <strong>{disk.name}</strong>{' '}
            {disk.root ? (
              <StateBadge tone="success">Branché ({disk.root})</StateBadge>
            ) : (
              <StateBadge tone="neutral">Non branché</StateBadge>
            )}
            {disk.root && disk.free !== null && (
              <p className="muted small">
                {formatBytes(disk.free)} libres
                {disk.total !== null ? ` sur ${formatBytes(disk.total)}` : ''}
              </p>
            )}
            {!disk.root && (
              <p className="muted small">
                Reconnu par son identité, quelle que soit sa lettre : branche-le pour sauvegarder.
              </p>
            )}
          </div>
          {disk.root && (
            <div className="ui-actions">
              <Button variant="secondary" small onClick={open}>
                Ouvrir sur le disque
              </Button>
              <Button variant="secondary" small onClick={eject} disabled={props.busy}>
                Éjecter
              </Button>
            </div>
          )}
        </div>
      )}
      {choosing && (
        <div className="sauvegarde-choose">
          {!volumes && !error && <p className="muted">Recherche des disques…</p>}
          {volumes?.length === 0 && (
            <EmptyState title="Aucun disque externe trouvé.">
              Branche le disque, puis réessaie.
            </EmptyState>
          )}
          {volumes && volumes.length > 0 && !picked && (
            <ul className="list">
              {volumes.map((v) => (
                <li key={v.root} className="list__item">
                  <span>
                    <strong>{v.label || v.root}</strong> <span className="muted">{v.root}</span>
                    {v.known && <span className="muted small"> · déjà utilisé par ToolBox</span>}
                    {v.free !== null && (
                      <span className="muted small"> · {formatBytes(v.free)} libres</span>
                    )}
                  </span>
                  <Button small onClick={() => setPicked(v)}>
                    Utiliser ce disque
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {picked && (
            <div className="sauvegarde-confirm">
              <p>
                ToolBox va {picked.known ? 'reprendre' : 'créer'} le dossier «&nbsp;{BACKUP_FOLDER}
                &nbsp;» à la racine de <strong>{picked.label || picked.root}</strong> ({picked.root}
                ). Rien d’autre sur ce disque n’est lu, modifié ni supprimé.
              </p>
              <div className="ui-actions">
                <Button onClick={confirm}>Confirmer</Button>
                <Button variant="secondary" onClick={() => setPicked(null)}>
                  Retour
                </Button>
              </div>
            </div>
          )}
          {!picked && (
            <Button variant="secondary" small onClick={() => setChoosing(false)}>
              Annuler
            </Button>
          )}
        </div>
      )}
      {message && <p className="small">{message}</p>}
      {error && <ErrorMessage>{error}</ErrorMessage>}
    </Card>
  );
}

function ItemRow(props: { item: ItemDto; onRemove: (item: ItemDto) => void; busy: boolean }) {
  const { item } = props;
  const [text, tone] = STATE_TEXT[item.state];
  const todo = item.newFiles + item.changedFiles;
  return (
    <li className="list__item list__item--top" data-item={item.id}>
      <div className="sauvegarde-item">
        <div>
          <strong>{item.name}</strong> <StateBadge tone={tone}>{text}</StateBadge>
        </div>
        <p className="muted small sauvegarde-path">{item.path}</p>
        <p className="small">
          {item.lastBackupAt
            ? `Dernière sauvegarde : ${dateText(item.lastBackupAt)}`
            : 'Jamais sauvegardé sur ce disque'}
          {item.onDisk && <span className="muted"> · {item.onDisk}</span>}
        </p>
        {item.state === 'changed' && todo > 0 && (
          <p className="small">
            À copier :{' '}
            {[
              item.newFiles ? plural(item.newFiles, 'nouveau', 'nouveaux') : null,
              item.changedFiles ? plural(item.changedFiles, 'modifié', 'modifiés') : null,
            ]
              .filter(Boolean)
              .join(', ')}{' '}
            ({formatBytes(item.bytes)})
          </p>
        )}
        {item.skipped > 0 && (
          <p className="small sauvegarde-warn">
            {plural(
              item.skipped,
              'fichier ne peut pas être pris',
              'fichiers ne peuvent pas être pris',
            )}{' '}
            (verrouillé, OneDrive « en ligne uniquement » ou illisible) : détail dans le rapport.
          </p>
        )}
      </div>
      <Button variant="secondary" small onClick={() => props.onRemove(item)} disabled={props.busy}>
        Retirer
      </Button>
    </li>
  );
}

function SauvegardePage() {
  const module = useModule();
  const state = useApi<StateDto>(module.url('/state'));
  const check = useTaskFollow();
  const backup = useTaskFollow();
  /** Thomas clicked « Sauvegarder »: show the summary when the check ends. */
  const [wantSummary, setWantSummary] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ path: string; reason: string }[]>([]);
  const [removed, setRemoved] = useState<ItemDto | null>(null);
  const started = useRef(false);
  /** The backup whose report was closed. */
  const [dismissed, setDismissed] = useState<string | null>(null);

  const data = state.data;
  const checking = check.phase === 'starting' || check.phase === 'active';
  const backingUp = backup.phase === 'starting' || backup.phase === 'active';
  const busy = checking || backingUp;

  // On opening: follow a task already running, else check the states (read only).
  useEffect(() => {
    if (!data || started.current) return;
    started.current = true;
    if (data.running?.type === 'backup') backup.follow(data.running.jobId);
    else if (data.running) check.follow(data.running.jobId);
    else if (data.items.length) check.start(() => module.api.post('/check'));
  }, [data, backup, check, module.api]);

  // A task ended: read the states again.
  const reload = state.reload;
  useEffect(() => {
    if (check.phase === 'ended') reload();
  }, [check.phase, reload]);
  // A backup ended: what the disk holds changed, check again (read only).
  const recheck = check.start;
  const api = module.api;
  useEffect(() => {
    if (backup.phase !== 'ended') return;
    reload();
    recheck(() => api.post('/check'));
  }, [backup.phase, reload, recheck, api]);

  const runCheck = () => check.start(() => module.api.post('/check'));

  const add = async (paths: string[]) => {
    if (!paths.length) return;
    setListError(null);
    try {
      const r = await module.api.post<{ added: string[]; refused: typeof refused }>('/items', {
        paths,
      });
      setRefused(r.refused);
      if (r.added.length) runCheck();
      state.reload();
    } catch (e) {
      setListError(errorMessage(e));
    }
  };

  const remove = async (item: ItemDto) => {
    setListError(null);
    try {
      await module.api.delete(`/items/${item.id}`);
      setRemoved(item);
      state.reload();
    } catch (e) {
      setListError(errorMessage(e));
    }
  };

  const undoRemove = async () => {
    const item = removed;
    setRemoved(null);
    if (!item) return;
    try {
      await module.api.post(`/items/${item.id}/restore`);
      runCheck();
      state.reload();
    } catch (e) {
      setListError(errorMessage(e));
    }
  };

  const askBackup = () => {
    setWantSummary(true);
    runCheck();
  };

  const launch = () => {
    setWantSummary(false);
    backup.start(() => module.api.post('/backup'));
  };

  if (state.error && !data)
    return (
      <Page title="Sauvegarde">
        <ErrorMessage>{state.error}</ErrorMessage>
      </Page>
    );
  if (!data) return <Page title="Sauvegarde">{null}</Page>;

  const disk = data.disk;
  const summary = data.check;
  const canBackup = Boolean(disk?.root) && data.items.length > 0 && !busy;
  const showSummary = wantSummary && check.phase === 'ended' && summary;
  const toCopy = summary ? summary.newFiles + summary.changedFiles : 0;
  const tooBig = Boolean(
    summary && disk?.free !== null && disk?.free !== undefined && summary.bytes > disk.free,
  );
  const reportOpen = Boolean(backup.job && backup.job.id !== dismissed);
  const result = backup.job?.result as BackupResult | null | undefined;

  return (
    <Page
      title="Sauvegarde"
      subtitle="Tes fichiers importants copiés sur ton disque externe, seulement quand tu cliques."
    >
      <DiskCard state={data} onChange={state.reload} busy={busy} />

      <Card
        title="Ma liste"
        actions={
          <div className="ui-actions">
            <Button
              variant="secondary"
              small
              disabled={busy}
              onClick={async () =>
                add(await pickFiles({ title: 'Fichiers à sauvegarder', multiple: true }))
              }
            >
              Ajouter des fichiers…
            </Button>
            <Button
              variant="secondary"
              small
              disabled={busy}
              onClick={async () => {
                const folder = await pickFolder({ title: 'Dossier à sauvegarder' });
                if (folder) await add([folder]);
              }}
            >
              Ajouter un dossier…
            </Button>
          </div>
        }
      >
        {data.items.length === 0 ? (
          <EmptyState title="Ta liste est vide.">
            Ajoute les fichiers et dossiers importants. Les retirer de la liste n’efface rien, ni
            sur le PC ni sur le disque.
          </EmptyState>
        ) : (
          <ul className="list">
            {data.items.map((item) => (
              <ItemRow key={item.id} item={item} onRemove={remove} busy={busy} />
            ))}
          </ul>
        )}
        {refused.map((r) => (
          <p key={r.path} className="small sauvegarde-warn">
            {r.reason}
          </p>
        ))}
        {listError && <ErrorMessage>{listError}</ErrorMessage>}
      </Card>

      <Card title="Sauvegarder">
        {!backingUp && !(backup.phase === 'ended' && reportOpen) && !showSummary && (
          <div className="sauvegarde-go">
            <Button onClick={askBackup} disabled={!canBackup}>
              Sauvegarder
            </Button>
            <span className="muted small">
              {!disk
                ? 'Choisis d’abord le disque.'
                : !disk.root
                  ? 'Branche le disque pour sauvegarder.'
                  : data.items.length === 0
                    ? 'Ajoute des éléments à ta liste.'
                    : checking
                      ? 'Vérification de ce qui a changé…'
                      : 'Tu verras d’abord ce qui sera copié, puis tu confirmeras.'}
            </span>
          </div>
        )}
        {check.error && <ErrorMessage>{check.error}</ErrorMessage>}
        {check.phase === 'ended' && check.job?.status === 'failed' && (
          <ErrorMessage>{check.job.error ?? 'La vérification a échoué'}</ErrorMessage>
        )}

        {showSummary && summary && (
          <div className="sauvegarde-summary" data-summary>
            {toCopy === 0 ? (
              <p>Tout est déjà à jour sur le disque : rien à copier.</p>
            ) : (
              <>
                <p>
                  <strong>
                    {[
                      summary.newFiles
                        ? plural(summary.newFiles, 'nouveau fichier', 'nouveaux fichiers')
                        : null,
                      summary.changedFiles
                        ? plural(summary.changedFiles, 'fichier remplacé', 'fichiers remplacés')
                        : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </strong>
                  , soit <strong>{formatBytes(summary.bytes)}</strong>.
                  {summary.changedFiles > 0 &&
                    ' L’ancienne copie n’est remplacée qu’une fois la nouvelle relue et vérifiée.'}
                </p>
                {disk?.free !== null && disk?.free !== undefined && (
                  <p className="muted small">
                    Place libre sur le disque : {formatBytes(disk.free)}.
                  </p>
                )}
              </>
            )}
            {summary.skipped > 0 && (
              <p className="small sauvegarde-warn">
                {plural(summary.skipped, 'fichier sera sauté', 'fichiers seront sautés')}{' '}
                (verrouillé, OneDrive « en ligne uniquement » ou illisible) : il
                {summary.skipped > 1 ? 's' : ''} ser{summary.skipped > 1 ? 'ont' : 'a'} listé
                {summary.skipped > 1 ? 's' : ''} dans le rapport.
              </p>
            )}
            {summary.ignoredNodeModules > 0 && (
              <p className="muted small" data-ignored-node-modules>
                {plural(
                  summary.ignoredNodeModules,
                  'dossier node_modules ignoré',
                  'dossiers node_modules ignorés',
                )}{' '}
                (recréables avec npm install, jamais copiés).
              </p>
            )}
            {tooBig && <ErrorMessage>Pas assez de place sur le disque.</ErrorMessage>}
            <p className="muted small">Rien n’est jamais supprimé du disque.</p>
            <div className="ui-actions">
              {toCopy > 0 && (
                <Button onClick={launch} disabled={tooBig || !disk?.root}>
                  Lancer la sauvegarde
                </Button>
              )}
              <Button variant="secondary" onClick={() => setWantSummary(false)}>
                {toCopy > 0 ? 'Pas maintenant' : 'Fermer'}
              </Button>
            </div>
          </div>
        )}

        {backup.error && <ErrorMessage>{backup.error}</ErrorMessage>}
        {reportOpen && backup.job && (
          <JobCard job={backup.job} onCancel={(id) => void cancelJob(id)} />
        )}
        {backup.phase === 'ended' && reportOpen && (
          <div className="sauvegarde-report" data-report>
            {result && (
              <p>
                {[
                  plural(result.copied, 'nouveau fichier copié', 'nouveaux fichiers copiés'),
                  result.replaced ? plural(result.replaced, 'remplacé', 'remplacés') : null,
                  result.upToDate ? `${result.upToDate} déjà à jour` : null,
                  result.skipped ? plural(result.skipped, 'sauté', 'sautés') : null,
                ]
                  .filter(Boolean)
                  .join(', ')}{' '}
                ({formatBytes(result.bytes)} écrits et vérifiés).
              </p>
            )}
            {backup.job?.status === 'cancelled' && (
              <p className="small">
                Sauvegarde arrêtée : ce qui est copié est vérifié et gardé. « Sauvegarder » reprend
                là où elle s’est arrêtée.
              </p>
            )}
            <Button variant="secondary" onClick={() => setDismissed(backup.job?.id ?? null)}>
              Fermer le rapport
            </Button>
          </div>
        )}
      </Card>

      {removed && (
        <UndoToast
          message={`« ${removed.name} » retiré de la liste (rien n’est effacé)`}
          onUndo={undoRemove}
          onDismiss={() => setRemoved(null)}
        />
      )}
    </Page>
  );
}

export default defineFrontendModule({
  pages: [{ path: '', component: SauvegardePage }],
});
