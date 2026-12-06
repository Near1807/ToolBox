// v0.53.0 (Expérimental, ADR 0073): the screen of the actions on Thomas's
// files — Renommer, Déplacer (vers…), Nouveau dossier / fichier, Mettre à la
// Corbeille, « Annuler » and « Historique des actions ». Every action here
// starts from a click (or F2, a drop) on an element Thomas sees, and asks
// first when it says something he must know (several elements, the extension
// that changes, the Recycle Bin). Nothing is ever done on its own. The switch
// « Autoriser les actions sur les fichiers » (Réglages › Fichiers) is off by
// default: off, nothing of this is shown, and the server refuses (403).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  errorMessage,
  Icon,
  useApi,
  useContextMenu,
  useModule,
  type MenuItem,
} from '@hub/sdk/frontend';
import {
  EMPTY_FILE_EXTS,
  extensionOf,
  NEW_FILE_LABEL,
  OFFICE_EXTS,
  type ActionDto,
  type ActionResult,
  type DescribedDto,
  type NewFileExt,
  type UndoResult,
} from '../shared/actions';
import { nameRefusal } from '../shared/names';
import { FolderTree, mapFoldersOf, useFolderTree } from './FolderTree';

const PICK_OPEN_KEY = 'toolbox.fichiers.pickTreeOpen';

/** Where an element goes, or where a new one is made: a folder of the index (a scanned folder's row too). */
export interface ActionTarget {
  entryId: string;
}

/** A finished action: what the « Annuler » bar shows and runs. */
export interface ActionDone {
  groupId: string;
  message: string;
  entryIds: string[];
}

type Ok = Extract<ActionResult, { ok: true }>;
type Refused = Extract<ActionResult, { ok: false }>;

type Dialog =
  | { kind: 'rename'; id: string; name: string; isDir: boolean }
  | {
      kind: 'move';
      items: DescribedDto[];
      target: DescribedDto;
      conflict?: Refused['conflict'];
    }
  | { kind: 'pick'; ids: string[]; chosen: string | null }
  | { kind: 'trash'; items: DescribedDto[] }
  | {
      kind: 'notice';
      message: string;
      openBin?: boolean;
      /** v0.53.1: « Annuler » refused because the original name is taken: « nom (2) » offered. */
      numbered?: { groupId: string; suggestion: string };
    };

/** The switch's state, as the screen reads it. */
export function useActionsEnabled(refresh = 0): { enabled: boolean; reload: () => void } {
  const module = useModule();
  const state = useApi<{ enabled: boolean }>(module.url('/actions/state'));
  const { reload } = state;
  useEffect(() => {
    if (refresh) reload();
  }, [refresh, reload]);
  return { enabled: state.data?.enabled === true, reload };
}

/** « a.pdf », « a.pdf et b.pdf », « a.pdf, b.pdf et 3 autres ». */
function namesOf(items: readonly DescribedDto[]): string {
  const shown = items.slice(0, 3).map((i) => `« ${i.name} »`);
  const more = items.length - shown.length;
  if (more > 0) return `${shown.join(', ')} et ${more} autre${more > 1 ? 's' : ''}`;
  if (shown.length < 2) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} et ${shown.at(-1)}`;
}

const filesOf = (items: readonly DescribedDto[]) => items.reduce((n, i) => n + i.files, 0);
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/**
 * The actions of the explorer: what the menus, F2 and the drops call. Each
 * one ends either refused (a message, nothing changed) or done: `onDone`
 * gets what « Annuler » needs; `node` holds the dialogs.
 */
export function useFileActions(props: {
  /** Called after each change (the index changed): the views read it again. */
  onChanged: () => void;
  /** An action done: the « Annuler » bar (and the elements selected). */
  onDone: (done: ActionDone) => void;
}) {
  const module = useModule();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { onChanged, onDone } = props;

  const fail = useCallback(
    (err: unknown) => setDialog({ kind: 'notice', message: errorMessage(err) }),
    [],
  );
  const describe = useCallback(
    (ids: string[]) => module.api.post<DescribedDto[]>('/actions/describe', { entryIds: ids }),
    [module.api],
  );
  const finish = useCallback(
    (r: Ok) => {
      setDialog(null);
      setError(null);
      onChanged();
      onDone({
        groupId: r.groupId,
        message: r.note ? `${r.summary} ${r.note}` : r.summary,
        entryIds: r.entryIds,
      });
    },
    [onChanged, onDone],
  );
  /** Sends an action; refused with a reason: shown in the open dialog (nothing changed). */
  const send = useCallback(
    async (url: string, body: unknown): Promise<ActionResult | null> => {
      setBusy(true);
      setError(null);
      try {
        return await module.api.post<ActionResult>(url, body);
      } catch (err) {
        setError(errorMessage(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [module.api],
  );

  const rename = useCallback((e: { id: string; name: string; isDir: boolean }) => {
    setError(null);
    setDialog({ kind: 'rename', ...e });
  }, []);

  /** Moves (a drop, « Déplacer vers… »): always asks first, naming how many and where. */
  const move = useCallback(
    (ids: string[], target: ActionTarget) =>
      void describe([...ids, target.entryId])
        .then((all) => {
          const t = all.find((x) => x.id === target.entryId);
          const items = all.filter((x) => x.id !== target.entryId);
          if (!t || !items.length) return;
          setError(null);
          setDialog({ kind: 'move', items, target: t });
        })
        .catch(fail),
    [describe, fail],
  );
  const moveTo = useCallback((ids: string[]) => {
    setError(null);
    setDialog({ kind: 'pick', ids, chosen: null });
  }, []);

  /** Creates (a click): a free name, then the new element ready to rename. */
  const create = useCallback(
    (target: ActionTarget, what: { kind: 'folder' } | { kind: 'file'; ext: NewFileExt }) =>
      void module.api
        .post<ActionResult>('/actions/create', { target, ...what })
        .then(async (r) => {
          if (!r.ok) return setDialog({ kind: 'notice', message: r.message });
          finish(r);
          const [made] = await describe(r.entryIds);
          if (made) setDialog({ kind: 'rename', id: made.id, name: made.name, isDir: made.isDir });
        })
        .catch(fail),
    [module.api, describe, finish, fail],
  );

  const trash = useCallback(
    (ids: string[]) =>
      void describe(ids)
        .then((items) => {
          if (!items.length) return;
          setError(null);
          setDialog({ kind: 'trash', items });
        })
        .catch(fail),
    [describe, fail],
  );

  /** « Annuler » (the bar, the history): refused with its reason, or the Recycle Bin to open. */
  const undo = useCallback(
    async (groupId: string, numbered = false) => {
      try {
        const r = await module.api.post<UndoResult>(`/actions/${groupId}/undo`, { numbered });
        onChanged();
        if (r.ok) setDialog(null);
        else
          setDialog({
            kind: 'notice',
            message: r.message,
            openBin: r.openBin,
            numbered: r.conflict?.length
              ? { groupId, suggestion: r.conflict.map((c) => c.suggestion).join(', ') }
              : undefined,
          });
      } catch (err) {
        fail(err);
      }
    },
    [module.api, onChanged, fail],
  );

  const close = () => {
    setDialog(null);
    setError(null);
  };

  let body: ReactNode = null;
  if (dialog?.kind === 'rename')
    body = (
      <RenameDialog
        key={dialog.id}
        dialog={dialog}
        busy={busy}
        error={error}
        onCancel={close}
        onSend={async (name, confirmExtension) => {
          const r = await send('/actions/rename', { entryId: dialog.id, name, confirmExtension });
          if (r?.ok) finish(r);
          return r && !r.ok ? r : null;
        }}
      />
    );
  else if (dialog?.kind === 'move') {
    const { items, target, conflict } = dialog;
    const go = async (numbered: boolean) => {
      const r = await send('/actions/move', {
        entryIds: items.map((i) => i.id),
        target: { entryId: target.id },
        numbered,
      });
      if (!r) return;
      if (r.ok) finish(r);
      else if (r.conflict?.length) setDialog({ ...dialog, conflict: r.conflict });
      else setError(r.message);
    };
    body = (
      <DialogBox title="Déplacer" error={error}>
        <p>
          Déplacer{' '}
          {items.length > 1 ? `${items.length} éléments (${namesOf(items)})` : namesOf(items)} vers{' '}
          <strong>{target.where}</strong> ?
        </p>
        {filesOf(items) > items.length && (
          <p className="muted small">{plural(filesOf(items), 'fichier')} en tout.</p>
        )}
        {conflict?.length ? (
          <p>
            Déjà dans ce dossier : {conflict.map((c) => `« ${c.name} »`).join(', ')}. Rien n’est
            jamais remplacé : les déplacer avec un numéro (« {conflict[0]!.suggestion} »), ou ne
            rien faire.
          </p>
        ) : null}
        <Foot>
          <Button variant="secondary" onClick={close}>
            Ne rien faire
          </Button>
          {conflict?.length ? (
            <Button disabled={busy} onClick={() => void go(true)}>
              Déplacer avec un numéro
            </Button>
          ) : (
            <Button disabled={busy} onClick={() => void go(false)}>
              Déplacer
            </Button>
          )}
        </Foot>
      </DialogBox>
    );
  } else if (dialog?.kind === 'pick')
    body = (
      <DialogBox title="Déplacer vers…" error={error} wide>
        <p className="muted small">Choisis le dossier d’arrivée, puis « Déplacer ici ».</p>
        <PickTree chosen={dialog.chosen} onChoose={(id) => setDialog({ ...dialog, chosen: id })} />
        <Foot>
          <Button variant="secondary" onClick={close}>
            Ne rien faire
          </Button>
          <Button
            disabled={!dialog.chosen}
            onClick={() => dialog.chosen && move(dialog.ids, { entryId: dialog.chosen })}
          >
            Déplacer ici
          </Button>
        </Foot>
      </DialogBox>
    );
  else if (dialog?.kind === 'trash') {
    const { items } = dialog;
    const files = filesOf(items.filter((i) => i.isDir));
    body = (
      <DialogBox title="Mettre à la Corbeille" error={error}>
        <p>
          Mettre {namesOf(items)}
          {files ? ` (${plural(files, 'fichier')} dedans)` : ''} à la Corbeille de Windows ?
        </p>
        <p className="muted small">
          Rien n’est supprimé définitivement : « Annuler » ou la Corbeille de Windows le remettent à
          sa place.
        </p>
        <Foot>
          <Button variant="secondary" onClick={close}>
            Ne rien faire
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() =>
              void send('/actions/trash', { entryIds: items.map((i) => i.id) }).then((r) => {
                if (r?.ok) finish(r);
                else if (r) setError(r.message);
              })
            }
          >
            Mettre à la Corbeille
          </Button>
        </Foot>
      </DialogBox>
    );
  } else if (dialog?.kind === 'notice')
    body = (
      <DialogBox title="Rien n’a été fait" error={null}>
        <p>{dialog.message}</p>
        <Foot>
          {dialog.numbered && (
            <Button variant="secondary" onClick={() => void undo(dialog.numbered!.groupId, true)}>
              Remettre sous le nom « {dialog.numbered.suggestion} »
            </Button>
          )}
          {dialog.openBin && (
            <Button
              variant="secondary"
              onClick={() => void module.api.post('/actions/open-bin', {}).catch(fail)}
            >
              <Icon name="folder" /> Ouvrir la Corbeille
            </Button>
          )}
          <Button onClick={close}>Fermer</Button>
        </Foot>
      </DialogBox>
    );

  return { rename, move, moveTo, create, trash, undo, node: body };
}

export function Foot(props: { children: ReactNode }) {
  return <div className="fichiers-existing__foot">{props.children}</div>;
}

export function DialogBox(props: {
  title: string;
  error: string | null;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="fichiers-modal" role="dialog" aria-modal="true" aria-label={props.title}>
      <div className={`fichiers-modal__box fichiers-dialog${props.wide ? ' is-wide' : ''}`}>
        <h2>{props.title}</h2>
        {props.children}
        {props.error && <ErrorMessage>{props.error}</ErrorMessage>}
      </div>
    </div>
  );
}

/** Renommer: the name checked as typed; the extension changes only once confirmed. */
function RenameDialog(props: {
  dialog: { id: string; name: string; isDir: boolean };
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  /** Resolves to the refusal to show (conflict, extension), null when done or failed. */
  onSend: (name: string, confirmExtension: boolean) => Promise<Refused | null>;
}) {
  const { dialog } = props;
  const [name, setName] = useState(dialog.name);
  const [asked, setAsked] = useState<Refused | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    // The name without its extension selected, ready to type over.
    const dot = dialog.isDir ? -1 : dialog.name.lastIndexOf('.');
    el.setSelectionRange(0, dot > 0 ? dot : dialog.name.length);
  }, [dialog]);
  const refusal = name === dialog.name ? null : nameRefusal(name);
  const submit = async (confirmExtension: boolean) => {
    if (refusal || name === dialog.name) return;
    setAsked(await props.onSend(name, confirmExtension));
  };
  const ext = asked?.extensionChange;
  return (
    <DialogBox title="Renommer" error={props.error}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(false);
        }}
      >
        <label className="fichiers-dialog__field">
          Nouveau nom
          <input
            ref={input}
            value={name}
            maxLength={255}
            aria-invalid={Boolean(refusal)}
            onChange={(e) => {
              setName(e.target.value);
              setAsked(null);
            }}
            onKeyDown={(e) => e.key === 'Escape' && props.onCancel()}
          />
        </label>
        {refusal && <p className="fichiers-dialog__refusal">{refusal}</p>}
        {ext && (
          <p>
            L’extension change ({ext.from ? `.${ext.from}` : 'aucune'} →{' '}
            {ext.to ? `.${ext.to}` : 'aucune'}) : Windows pourrait ne plus l’ouvrir avec le même
            programme. Changer quand même ?
          </p>
        )}
        {asked?.conflict?.length ? (
          <p>
            « {name} » existe déjà dans ce dossier : rien n’est remplacé.{' '}
            <button
              type="button"
              className="fichiers-linklike"
              onClick={() => {
                setName(asked.conflict![0]!.suggestion);
                setAsked(null);
              }}
            >
              Prendre « {asked.conflict[0]!.suggestion} »
            </button>
          </p>
        ) : asked && !ext ? (
          <p className="fichiers-dialog__refusal">{asked.message}</p>
        ) : null}
        {!dialog.isDir && extensionOf(name) !== extensionOf(dialog.name) && !ext && !refusal && (
          <p className="muted small">L’extension change : une confirmation sera demandée.</p>
        )}
        <Foot>
          <Button variant="secondary" onClick={props.onCancel}>
            Ne rien faire
          </Button>
          {ext ? (
            <Button disabled={props.busy} onClick={() => void submit(true)}>
              Changer l’extension
            </Button>
          ) : (
            <Button type="submit" disabled={props.busy || Boolean(refusal) || name === dialog.name}>
              Renommer
            </Button>
          )}
        </Foot>
      </form>
    </DialogBox>
  );
}

/** The tree of « Déplacer vers… » (choose, nothing more); v0.53.4: loaded on demand, its own branches. */
export function PickTree(props: { chosen: string | null; onChoose: (id: string) => void }) {
  const menu = useContextMenu();
  const tree = useFolderTree({ openedKey: PICK_OPEN_KEY });
  const folders = useMemo(() => mapFoldersOf(tree.nodes), [tree.nodes]);
  return (
    <div className="fichiers-dialog__tree">
      <FolderTree
        folders={folders}
        onToggle={tree.onToggle}
        current={props.chosen}
        onOpen={props.onChoose}
        menuOf={() => []}
        bindMenu={menu.bind}
        openedKey={PICK_OPEN_KEY}
        title="Dossier d’arrivée"
      />
    </div>
  );
}

/** The menu items of an element (the folder view, the tree, the map), when the switch is on. */
export function actionItems(a: {
  /** Renamed (one element). */
  rename?: () => void;
  /** Moved (the picked ones, or this one). */
  moveTo?: () => void;
  /** Created inside (a folder). */
  create?: (what: { kind: 'folder' } | { kind: 'file'; ext: NewFileExt }) => void;
  trash?: () => void;
  /** How many the move / trash apply to (shown when several). */
  count?: number;
}): MenuItem[] {
  const n = a.count && a.count > 1 ? ` (${a.count})` : '';
  const items: MenuItem[] = [];
  if (a.create)
    items.push(
      {
        label: 'Nouveau dossier',
        icon: 'folder-plus',
        onSelect: () => a.create!({ kind: 'folder' }),
      },
      {
        label: 'Nouveau fichier',
        icon: 'plus',
        submenu: [...EMPTY_FILE_EXTS, ...OFFICE_EXTS].map((ext) => ({
          label: NEW_FILE_LABEL[ext] ?? `.${ext}`,
          onSelect: () => a.create!({ kind: 'file', ext }),
        })),
      },
    );
  if (a.rename)
    items.push({ label: 'Renommer', icon: 'pencil', shortcut: 'F2', onSelect: a.rename });
  if (a.moveTo)
    items.push({ label: `Déplacer vers…${n}`, icon: 'folder-input', onSelect: a.moveTo });
  if (a.trash) items.push({ label: `Mettre à la Corbeille${n}`, icon: 'trash', onSelect: a.trash });
  return items.length ? [{ separator: true }, ...items] : [];
}

const KIND: Record<ActionDto['kind'], string> = {
  rename: 'Renommé',
  move: 'Déplacé',
  create: 'Créé',
  trash: 'Corbeille',
  tidy: 'Rangé',
};
const STATE: Record<ActionDto['state'], string> = {
  done: 'Fait',
  undone: 'Annulé',
  failed: 'Échoué (rien changé)',
};
const WHEN = new Intl.DateTimeFormat('fr-BE', { dateStyle: 'short', timeStyle: 'short' });

/** « Historique des actions »: each action (one click), « Annuler » while it is possible. */
export function ActionsHistory() {
  const module = useModule();
  const { enabled } = useActionsEnabled();
  const history = useApi<ActionDto[]>(enabled ? module.url('/actions/history?limit=200') : null);
  const actions = useFileActions({
    onChanged: history.reload,
    onDone: () => undefined,
  });
  if (!enabled)
    return (
      <EmptyState title="Les actions sur les fichiers sont désactivées.">
        Réglages › Fichiers › « Autoriser les actions sur les fichiers ».
      </EmptyState>
    );
  const list = history.data ?? [];
  return (
    <Card title="Historique des actions">
      <p className="muted small">
        Tout ce que ToolBox a changé dans tes dossiers, à ta demande. « Annuler » remet comme avant
        si c’est encore possible (sinon la raison est dite, rien n’est touché).
      </p>
      {history.error && <ErrorMessage>{history.error}</ErrorMessage>}
      {!list.length && !history.loading && <p className="muted">Aucune action pour l’instant.</p>}
      <ul className="fichiers-history">
        {list.map((a) => (
          <li key={a.groupId} className={`fichiers-history__item is-${a.state}`}>
            <span className="fichiers-history__when muted small">
              {WHEN.format(new Date(a.at))}
            </span>
            <span className="fichiers-kind">{KIND[a.kind]}</span>
            <span className="fichiers-history__what">
              {a.summary}
              {a.reason && <span className="muted small"> — {a.reason}</span>}
            </span>
            <span className="muted small">{STATE[a.state]}</span>
            {a.state === 'done' && (
              <Button small variant="secondary" onClick={() => void actions.undo(a.groupId)}>
                Annuler
              </Button>
            )}
          </li>
        ))}
      </ul>
      {actions.node}
    </Card>
  );
}

/** Réglages › Fichiers: the switch, with what it allows said before. */
export function ActionsSwitch() {
  const module = useModule();
  const { enabled, reload } = useActionsEnabled();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (on: boolean) =>
    void module.api
      .post('/actions/enabled', { on })
      .then(() => {
        setAsking(false);
        reload();
      })
      .catch((err: unknown) => setError(errorMessage(err)));
  return (
    <div className="fichiers-actions-switch">
      <label className="fichiers-content__switch">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => (e.target.checked ? setAsking(true) : set(false))}
        />
        Autoriser les actions sur les fichiers{' '}
        <span className="badge badge--warning">Expérimental</span>
      </label>
      <p className="muted small">
        Éteint (par défaut), ToolBox ne change rien dans tes dossiers. Allumé, tu peux renommer,
        déplacer (dans le même disque), créer un dossier ou un fichier et mettre à la Corbeille de
        Windows, toujours par un clic, avec « Annuler ».
      </p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {asking && (
        <DialogBox title="Autoriser les actions sur les fichiers ?" error={null}>
          <p>
            ToolBox pourra renommer, déplacer, créer et mettre à la Corbeille des fichiers et des
            dossiers dans les dossiers scannés, seulement quand tu le demandes (un clic, F2, un
            glisser-déposer).
          </p>
          <p>
            Rien n’est jamais supprimé définitivement : tout passe par la Corbeille de Windows. Rien
            n’est jamais écrasé. Chaque action a son « Annuler », juste après et dans « Historique
            des actions ».
          </p>
          <Foot>
            <Button variant="secondary" onClick={() => setAsking(false)}>
              Laisser éteint
            </Button>
            <Button onClick={() => set(true)}>Autoriser</Button>
          </Foot>
        </DialogBox>
      )}
    </div>
  );
}
