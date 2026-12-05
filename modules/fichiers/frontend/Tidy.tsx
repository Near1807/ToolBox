// v0.53.1 (Expérimental, ADR 0074): « À ranger » — the new downloads (only
// when « Proposer de ranger mes téléchargements » is on) or the files sent by
// Windows (clic droit « Ranger dans ToolBox », « Envoyer vers »: ?batch=).
// Each file shows the folder ToolBox proposes, its reason on hover, the labels
// it proposes (accepted one by one). Nothing moves without a click: « Ranger »,
// « Ranger dans… », « Ignorer », the selection and « Pour tous » (a
// confirmation that says how many and where). Actions switched off: the page
// says so and leads to Réglages.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  errorMessage,
  formatBytes,
  Page,
  UndoToast,
  useApi,
  useModule,
} from '@hub/sdk/frontend';
import type { ActionResult, UndoResult } from '../shared/actions';
import type { FolderNodeDto } from '../shared/scan-types';
import type { TidyItemDto, TidyListDto, TidyOrder, TidyStateDto } from '../shared/tidy';
import { DialogBox, Foot, PickTree } from './Actions';
import { mapFoldersOf } from './FolderTree';

const keyOf = (l: { family: string; value: string }) => `${l.family}:${l.value}`;

/** What is asked before a move of several (or a « nom (2) »). */
type Ask =
  | { kind: 'all'; orders: TidyOrder[]; where: string[] }
  | { kind: 'pick'; paths: string[]; chosen: string | null }
  | { kind: 'numbered'; orders: TidyOrder[]; message: string }
  | { kind: 'trash'; item: TidyItemDto };

export function TidyPage() {
  const module = useModule();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const batch = params.get('batch');
  const list = useApi<TidyListDto>(
    module.url(`/tidy/items${batch ? `?batch=${encodeURIComponent(batch)}` : ''}`),
  );
  const tree = useApi<FolderNodeDto[]>(module.url('/tree'));
  const folders = useMemo(() => mapFoldersOf(tree.data ?? []), [tree.data]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<Ask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ message: string; groupId: string } | null>(null);
  const { reload } = list;

  // New downloads appear while the page is open.
  useEffect(() => {
    if (batch) return;
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [batch, reload]);

  const data = list.data;
  const items = data?.items ?? [];
  const usable = items.filter((i) => !i.refusal);

  const orderOf = (i: TidyItemDto, entryId: string): TidyOrder => ({
    path: i.path,
    target: { entryId },
    labels: i.labels
      .filter((l) => accepted.has(`${i.path}|${keyOf(l)}`))
      .map((l) => ({ family: l.family, value: l.value })),
  });

  const send = async (orders: TidyOrder[], numbered = false) => {
    setBusy(true);
    setError(null);
    try {
      const r = await module.api.post<ActionResult>('/tidy/ranger', {
        items: orders,
        batch: batch ?? undefined,
        numbered,
      });
      if (!r.ok) {
        if (r.conflict?.length)
          setAsk({
            kind: 'numbered',
            orders,
            message: `${r.message} Ranger sous ${r.conflict.map((c) => `« ${c.suggestion} »`).join(', ')} ?`,
          });
        else setError(r.message);
        return;
      }
      setAsk(null);
      setPicked(new Set());
      setUndo({ message: r.note ? `${r.summary}. ${r.note}` : r.summary, groupId: r.groupId });
      reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const ignore = (paths: string[]) =>
    void module.api
      .post('/tidy/ignore', { paths, batch: batch ?? undefined })
      .then(() => {
        setPicked(new Set());
        reload();
      })
      .catch((err: unknown) => setError(errorMessage(err)));

  const runUndo = (groupId: string) =>
    void module.api
      .post<UndoResult>(`/actions/${groupId}/undo`, {})
      .then((r) => {
        if (!r.ok) setError(r.message);
        reload();
      })
      .catch((err: unknown) => setError(errorMessage(err)));

  const selected = usable.filter((i) => picked.has(i.path));
  const allProposed = selected.length > 0 && selected.every((i) => i.folder);
  const forAll = () => {
    const orders = selected.map((i) => orderOf(i, i.folder!.entryId));
    const where = [...new Set(selected.map((i) => i.folder!.path.join(' › ')))];
    setAsk({ kind: 'all', orders, where });
  };

  const title = batch ? 'Fichiers reçus de Windows' : 'À ranger';
  return (
    <Page
      title={title}
      subtitle={
        batch
          ? 'Envoyés par « Ranger dans ToolBox » ou « Envoyer vers ». Rien n’est fait sans ton clic.'
          : 'Tes nouveaux téléchargements. Rien n’est rangé sans ton clic.'
      }
      actions={
        <Button variant="secondary" onClick={() => navigate('/m/fichiers')}>
          Retour à Fichiers
        </Button>
      }
    >
      <p>
        <span className="badge badge--warning">Expérimental</span>
      </p>
      {list.error && <ErrorMessage>{list.error}</ErrorMessage>}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {data && !data.actions && (
        <Card title="Les actions sur les fichiers sont désactivées">
          <p>
            Ranger déplace le fichier dans un de tes dossiers scannés : il faut d’abord allumer «
            Autoriser les actions sur les fichiers ». Tu peux déjà voir les propositions ; rien ne
            bouge.
          </p>
          <Button onClick={() => navigate('/settings?s=fichiers')}>Aller aux Réglages</Button>
        </Card>
      )}
      {data && !batch && !data.watching && (
        <EmptyState title="La proposition de ranger tes téléchargements est éteinte.">
          Réglages › Fichiers › « Proposer de ranger mes téléchargements ».{' '}
          <Button small variant="secondary" onClick={() => navigate('/settings?s=fichiers')}>
            Aller aux Réglages
          </Button>
        </EmptyState>
      )}
      {data && (data.watching || batch) && (
        <Card title={items.length ? `${items.length} fichier${items.length > 1 ? 's' : ''}` : ''}>
          {!items.length && (
            <p className="muted">
              Rien à ranger.
              {data.waiting ? ` ${data.waiting} téléchargement(s) en cours…` : ''}
            </p>
          )}
          {selected.length > 0 && (
            <div className="fichiers-tidy__bar">
              <span>{selected.length} sélectionné(s)</span>
              <Button
                small
                disabled={!data.actions || !allProposed || busy}
                title={allProposed ? '' : 'Un des fichiers choisis n’a pas de dossier proposé'}
                onClick={forAll}
              >
                Pour tous : ranger dans le dossier proposé
              </Button>
              <Button
                small
                variant="secondary"
                disabled={!data.actions || busy}
                onClick={() =>
                  setAsk({ kind: 'pick', paths: selected.map((i) => i.path), chosen: null })
                }
              >
                Ranger tout dans…
              </Button>
              <Button small variant="secondary" onClick={() => ignore(selected.map((i) => i.path))}>
                Ignorer
              </Button>
            </div>
          )}
          <ul className="fichiers-tidy">
            {items.map((i) => (
              <li key={i.path} className={`fichiers-tidy__item${i.refusal ? ' is-refused' : ''}`}>
                <input
                  type="checkbox"
                  aria-label={`Choisir ${i.name}`}
                  disabled={Boolean(i.refusal)}
                  checked={picked.has(i.path)}
                  onChange={(e) => {
                    const next = new Set(picked);
                    if (e.target.checked) next.add(i.path);
                    else next.delete(i.path);
                    setPicked(next);
                  }}
                />
                <div className="fichiers-tidy__main">
                  <div className="fichiers-tidy__name">
                    <strong>{i.name}</strong>
                    <span className="muted small">
                      {' '}
                      {formatBytes(i.size)}
                      {i.site ? ` · ${i.site}` : ''}
                    </span>
                  </div>
                  {i.refusal ? (
                    <p className="muted small">{i.refusal}</p>
                  ) : i.folder ? (
                    <p className="small" title={i.folder.reason}>
                      Proposé : <strong>{i.folder.path.join(' › ')}</strong>{' '}
                      <span className="muted">({i.folder.reason})</span>
                    </p>
                  ) : (
                    <p className="muted small">Aucun indice : choisis le dossier.</p>
                  )}
                  {i.labels.length > 0 && (
                    <div className="fichiers-tidy__labels">
                      {i.labels.map((l) => {
                        const k = `${i.path}|${keyOf(l)}`;
                        const on = accepted.has(k);
                        return (
                          <button
                            key={k}
                            type="button"
                            className={`fichiers-tidy__label${on ? ' is-on' : ''}`}
                            title={`${on ? 'Acceptée' : 'Proposée'} : ${l.reason ?? ''} (clic pour ${on ? 'retirer' : 'accepter'})`}
                            aria-pressed={on}
                            onClick={() => {
                              const next = new Set(accepted);
                              if (on) next.delete(k);
                              else next.add(k);
                              setAccepted(next);
                            }}
                          >
                            {l.value}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {i.duplicate && (
                    <p className="fichiers-tidy__duplicate small">
                      Identique à « {i.duplicate.name} », déjà dans {i.duplicate.where}.{' '}
                      {i.canTrash && (
                        <Button
                          small
                          variant="secondary"
                          disabled={!data.actions || busy}
                          onClick={() => setAsk({ kind: 'trash', item: i })}
                        >
                          Mettre ce téléchargement à la Corbeille
                        </Button>
                      )}
                    </p>
                  )}
                </div>
                {!i.refusal && (
                  <div className="fichiers-tidy__actions">
                    <Button
                      small
                      disabled={!data.actions || !i.folder || busy}
                      title={
                        i.folder ? `Dans ${i.folder.path.join(' › ')}` : 'Aucun dossier proposé'
                      }
                      onClick={() => void send([orderOf(i, i.folder!.entryId)])}
                    >
                      Ranger
                    </Button>
                    <Button
                      small
                      variant="secondary"
                      disabled={!data.actions || busy}
                      onClick={() => setAsk({ kind: 'pick', paths: [i.path], chosen: null })}
                    >
                      Ranger dans…
                    </Button>
                  </div>
                )}
                <Button small variant="secondary" onClick={() => ignore([i.path])}>
                  Ignorer
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {ask?.kind === 'all' && (
        <DialogBox title="Ranger la sélection" error={null}>
          <p>
            Ranger {ask.orders.length} fichier{ask.orders.length > 1 ? 's' : ''}, chacun dans son
            dossier proposé :
          </p>
          <ul>
            {ask.where.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <p className="muted small">Tout ou rien : si un seul échoue, rien n’est rangé.</p>
          <Foot>
            <Button variant="secondary" onClick={() => setAsk(null)}>
              Ne rien faire
            </Button>
            <Button disabled={busy} onClick={() => void send(ask.orders)}>
              Ranger
            </Button>
          </Foot>
        </DialogBox>
      )}
      {ask?.kind === 'pick' && (
        <DialogBox title="Ranger dans…" error={null} wide>
          <p className="muted small">
            Choisis le dossier d’arrivée ({ask.paths.length} fichier
            {ask.paths.length > 1 ? 's' : ''}
            ).
          </p>
          <PickTree
            folders={folders}
            chosen={ask.chosen}
            onChoose={(id) => setAsk({ ...ask, chosen: id })}
          />
          <Foot>
            <Button variant="secondary" onClick={() => setAsk(null)}>
              Ne rien faire
            </Button>
            <Button
              disabled={!ask.chosen || busy}
              onClick={() =>
                ask.chosen &&
                void send(
                  usable
                    .filter((i) => ask.paths.includes(i.path))
                    .map((i) => orderOf(i, ask.chosen!)),
                )
              }
            >
              Ranger ici
            </Button>
          </Foot>
        </DialogBox>
      )}
      {ask?.kind === 'numbered' && (
        <DialogBox title="Ce nom existe déjà" error={null}>
          <p>{ask.message}</p>
          <Foot>
            <Button variant="secondary" onClick={() => setAsk(null)}>
              Ne rien faire
            </Button>
            <Button disabled={busy} onClick={() => void send(ask.orders, true)}>
              Ranger avec un numéro
            </Button>
          </Foot>
        </DialogBox>
      )}
      {ask?.kind === 'trash' && (
        <DialogBox title="Mettre à la Corbeille" error={null}>
          <p>
            Mettre « {ask.item.name} » à la Corbeille de Windows ? Il est identique à «{' '}
            {ask.item.duplicate?.name} », déjà rangé.
          </p>
          <p className="muted small">Rien n’est supprimé définitivement : « Annuler » le remet.</p>
          <Foot>
            <Button variant="secondary" onClick={() => setAsk(null)}>
              Ne rien faire
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                void module.api
                  .post<ActionResult>('/tidy/trash', { path: ask.item.path })
                  .then((r) => {
                    setAsk(null);
                    if (r.ok) setUndo({ message: r.summary, groupId: r.groupId });
                    else setError(r.message);
                    reload();
                  })
                  .catch((err: unknown) => setError(errorMessage(err)))
              }
            >
              Mettre à la Corbeille
            </Button>
          </Foot>
        </DialogBox>
      )}
      {undo && (
        <UndoToast
          message={undo.message}
          onUndo={() => runUndo(undo.groupId)}
          onDismiss={() => setUndo(null)}
          timeoutMs={15_000}
        />
      )}
    </Page>
  );
}

/** The sidebar's counter: shown only while the watching is on and something waits. */
export function TidyBadge() {
  const module = useModule();
  const state = useApi<TidyStateDto>(module.url('/tidy/state'));
  const { reload } = state;
  useEffect(() => {
    const t = setInterval(reload, 15_000);
    return () => clearInterval(t);
  }, [reload]);
  const n = state.data?.watching ? state.data.count : 0;
  if (!n) return null;
  return (
    <span className="badge badge--accent" title={`${n} téléchargement(s) à ranger`}>
      {n}
    </span>
  );
}

/** Réglages › Fichiers: the two switches of the downloads (both off by default). */
export function TidySwitches() {
  const module = useModule();
  const state = useApi<TidyStateDto>(module.url('/tidy/state'));
  const [error, setError] = useState<string | null>(null);
  const set = (what: 'watch' | 'notify', on: boolean) =>
    void module.api
      .post(`/tidy/${what}`, { on })
      .then(() => state.reload())
      .catch((err: unknown) => setError(errorMessage(err)));
  const s = state.data;
  return (
    <div className="fichiers-actions-switch">
      <label className="fichiers-content__switch">
        <input
          type="checkbox"
          checked={s?.watching ?? false}
          onChange={(e) => set('watch', e.target.checked)}
        />
        Proposer de ranger mes téléchargements{' '}
        <span className="badge badge--warning">Expérimental</span>
      </label>
      <p className="muted small">
        Éteint par défaut. Allumé, ToolBox regarde ton dossier Téléchargements
        {s?.folder ? ` (${s.folder})` : ''} sans rien y écrire : les fichiers arrivés ensuite
        apparaissent dans « À ranger » avec un dossier proposé. Rien n’est rangé sans ton clic.
      </p>
      {s?.watching && (
        <label className="fichiers-content__switch">
          <input
            type="checkbox"
            checked={s.notify}
            onChange={(e) => set('notify', e.target.checked)}
          />
          Me prévenir par une notification Windows
        </label>
      )}
      {error && <ErrorMessage>{error}</ErrorMessage>}
    </div>
  );
}
