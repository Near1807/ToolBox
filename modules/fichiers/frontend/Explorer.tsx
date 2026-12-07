// v0.52.1 (Expérimental, ADR 0070): the page's explorer — the scanned folders'
// tree on the left, the folder view (sub-folders then files, sorted by name,
// date, size or type; a virtualised list: 10 000 files and more stay fluid)
// or the map (it stops at projects), the breadcrumb, the preview of a file
// (the readers, only after the server's contentReadable said yes), Ouvrir
// and « Afficher dans l'Explorateur ». v0.53.0 (ADR 0073): with the switch
// « Autoriser les actions sur les fichiers » on (off by default), Renommer
// (F2, menu, slow double click on the name), Déplacer (drag and drop on a
// folder of the list, of the tree, on an arc of the map; « Déplacer vers… »),
// Nouveau dossier / fichier, Mettre à la Corbeille — each from a click, with
// « Annuler ». Off: none of them is shown.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Button,
  ErrorMessage,
  errorMessage,
  formatBytes,
  Icon,
  UndoToast,
  useApi,
  useContextMenu,
  useModule,
  type IconName,
  type MenuItem,
} from '@hub/sdk/frontend';
import { filterItems } from '../shared/facets';
import { kindOf, languageOfExt } from '../shared/kinds';
import { addOps, type LabelOp } from '../shared/labels';
import type { EntryDto, FolderDto } from '../shared/scan-types';
import type { MapFolder } from '../shared/types';
import { actionItems, useActionsEnabled, useFileActions } from './Actions';
import { DRAG_TYPE, FolderTree, mapFoldersOf, useFolderTree } from './FolderTree';

const TREE_OPEN_KEY = 'toolbox.fichiers.scanTreeOpen';
import {
  InsideView,
  LabelChips,
  LabelEditor,
  LabelPills,
  readClipboard,
  usePills,
  writeClipboard,
} from './Labels';
import { sortEntries, type SortKey } from './explorer-logic';
import { openTarget } from './open-entry';
import { ReaderView } from './ReaderView';
import { RingsMap, type RingTarget } from './RingsMap';
import type { ReaderLocate, ReaderSource } from './readers';

const ROW = 34;
export const SHOW_HIDDEN_KEY = 'toolbox.fichiers.showHidden';
const PLACE_KEY = 'toolbox.fichiers.place';

export function iconOfEntry(
  e: Pick<EntryDto, 'name' | 'ext' | 'dir' | 'link' | 'project'>,
): IconName {
  if (e.link) return 'external-link';
  if (e.dir) return e.project ? 'package' : 'folder';
  if (languageOfExt(e.ext)) return 'keyboard';
  const nature = kindOf(e.name)?.nature;
  const icons: Record<string, IconName> = {
    image: 'image',
    vidéo: 'film',
    son: 'waveform',
    tableur: 'grid',
    présentation: 'clapperboard',
    archive: 'package',
    programme: 'warning',
  };
  return (nature && icons[nature]) || 'file';
}

const DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

export function readStored<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
function store(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not kept: the default comes back next time.
  }
}

/** A list where only the visible rows exist (10 000 files stay fluid). */
function VirtualList<T>(props: {
  items: readonly T[];
  selected: number;
  onSelect: (i: number) => void;
  onActivate: (i: number) => void;
  /** v0.53.0: the other keys (F2: Renommer). */
  onKey?: (e: React.KeyboardEvent) => void;
  row: (item: T, i: number) => ReactNode;
  label: string;
  /** v0.52.2: a row to bring into view (« Afficher dans le dossier »); changes with its key. */
  reveal?: { index: number; key: number };
}) {
  const box = useRef<HTMLDivElement>(null);
  const reveal = props.reveal;
  useEffect(() => {
    const el = box.current;
    if (!el || !reveal || reveal.index < 0) return;
    el.scrollTop = Math.max(0, reveal.index * ROW - el.clientHeight / 2);
    el.focus();
  }, [reveal]);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(480);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight || 480));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const first = Math.max(0, Math.floor(top / ROW) - 8);
  const last = Math.min(props.items.length, Math.ceil((top + height) / ROW) + 8);
  const shown = [];
  for (let i = first; i < last; i++) shown.push(i);

  const keep = (i: number) => {
    const el = box.current;
    if (!el) return;
    if (i * ROW < el.scrollTop) el.scrollTop = i * ROW;
    else if ((i + 1) * ROW > el.scrollTop + el.clientHeight)
      el.scrollTop = (i + 1) * ROW - el.clientHeight;
  };
  const onKey = (e: React.KeyboardEvent) => {
    props.onKey?.(e);
    if (e.defaultPrevented) return;
    const n = props.items.length;
    if (!n) return;
    const go = (i: number) => {
      e.preventDefault();
      const j = Math.max(0, Math.min(n - 1, i));
      props.onSelect(j);
      keep(j);
    };
    if (e.key === 'ArrowDown') go(props.selected + 1);
    else if (e.key === 'ArrowUp') go(props.selected - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(n - 1);
    else if (e.key === 'PageDown') go(props.selected + Math.floor(height / ROW));
    else if (e.key === 'PageUp') go(props.selected - Math.floor(height / ROW));
    else if (e.key === 'Enter' && props.selected >= 0) {
      e.preventDefault();
      props.onActivate(props.selected);
    }
  };
  return (
    <div
      ref={box}
      className="fichiers-list"
      role="listbox"
      aria-label={props.label}
      tabIndex={0}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      onKeyDown={onKey}
      data-fichiers-list
    >
      <div style={{ height: props.items.length * ROW, position: 'relative' }}>
        {shown.map((i) => (
          <div
            key={i}
            className="fichiers-list__slot"
            style={{ transform: `translateY(${i * ROW}px)`, height: ROW }}
          >
            {props.row(props.items[i]!, i)}
          </div>
        ))}
      </div>
    </div>
  );
}

type Preview =
  | { state: 'loading' }
  | { state: 'ok'; source: ReaderSource }
  | { state: 'refused'; reason: string; message: string };

/** What the preview needs of a file. */
export type PreviewEntry = Pick<EntryDto, 'id' | 'name' | 'ext' | 'size' | 'mtime' | 'onlineOnly'>;

/** The preview of a file: the reader, only once the server said its content is readable. */
export function PreviewPane(props: {
  entry: PreviewEntry;
  /** v0.52.2: opened from a search (its page, the words marked when the reader can). */
  locate?: ReaderLocate;
  onOpen: (e: PreviewEntry, options?: { download?: boolean }) => void;
  onReveal: (e: PreviewEntry) => void;
  /** v0.52.2: « Afficher dans le dossier » (from a search). */
  onShowInFolder?: (e: PreviewEntry) => void;
  onClose: () => void;
  /** v0.52.4: shown under the actions (the file's labels). */
  children?: ReactNode;
}) {
  const module = useModule();
  const { entry } = props;
  const [preview, setPreview] = useState<Preview>({ state: 'loading' });
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    module.api
      .get<{ ok: boolean; url?: string; reason?: string; message?: string }>(
        `/entries/${entry.id}/preview`,
      )
      .then((p) => {
        if (!live) return;
        if (p.ok && p.url)
          setPreview({
            state: 'ok',
            source: { name: entry.name, ext: entry.ext, size: entry.size, url: p.url },
          });
        else
          setPreview({
            state: 'refused',
            reason: p.reason ?? '',
            message: p.message ?? 'Aperçu impossible',
          });
      })
      .catch((err: unknown) => {
        if (live) setPreview({ state: 'refused', reason: 'error', message: errorMessage(err) });
      });
    return () => {
      live = false;
    };
  }, [entry.id, entry.name, entry.ext, entry.size, module.api]);

  return (
    <aside className="fichiers-preview" ref={pane} aria-label={`Aperçu de ${entry.name}`}>
      <div className="fichiers-preview__head">
        <strong className="fichiers-preview__name" title={entry.name}>
          {entry.name}
        </strong>
        <button
          type="button"
          className="icon-button"
          aria-label="Fermer l’aperçu"
          onClick={props.onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <p className="muted fichiers-preview__meta">
        {formatBytes(entry.size)}
        {entry.mtime ? ` · modifié le ${DATE.format(new Date(entry.mtime))}` : ''}
      </p>
      <div className="fichiers-preview__actions">
        <Button small onClick={() => props.onOpen(entry)}>
          Ouvrir
        </Button>
        {props.onShowInFolder && (
          <Button small variant="secondary" onClick={() => props.onShowInFolder!(entry)}>
            Afficher dans le dossier
          </Button>
        )}
        <Button small variant="secondary" onClick={() => props.onReveal(entry)}>
          Afficher dans l’Explorateur
        </Button>
        {preview.state === 'ok' && (
          <Button
            small
            variant="secondary"
            onClick={() => void pane.current?.requestFullscreen?.()}
          >
            Plein écran
          </Button>
        )}
      </div>
      {props.children}
      <div className="fichiers-preview__body">
        {preview.state === 'loading' && <p className="muted">Lecture…</p>}
        {preview.state === 'refused' && (
          <div className="fichiers-preview__refused">
            <p>{preview.message}</p>
            {preview.reason === 'online-only' && (
              <Button
                small
                variant="secondary"
                onClick={() => props.onOpen(entry, { download: true })}
              >
                Ouvrir quand même
              </Button>
            )}
          </div>
        )}
        {preview.state === 'ok' && (
          <ReaderView
            source={preview.source}
            mode="full"
            locate={props.locate}
            icon={iconOfEntry({ ...entry, dir: false, link: false, project: null })}
            fallback={<p className="muted">Pas d’aperçu pour ce type de fichier : « Ouvrir ».</p>}
          />
        )}
      </div>
    </aside>
  );
}

interface Place {
  rootId: string;
  rel: string;
}

/** v0.52.2: a file to select in its folder (« Afficher dans le dossier » of a search). */
export interface ExplorerFocus {
  rootId: string;
  /** The folder of the file, from the scanned folder ('' = at its top). */
  rel: string;
  name: string;
  /** Changes at every request (the same file asked twice). */
  key: number;
  /** v0.53.5 (a favorite file): its preview opens once it is selected. */
  preview?: boolean;
}

export function Explorer(props: {
  refreshKey: number;
  focus?: ExplorerFocus | null;
  /** v0.53.5: a star or « Discret » changed here (the « Favoris » row reads its list again). */
  onMarksChanged?: () => void;
}) {
  const module = useModule();
  const [showHidden, setShowHidden] = useState<boolean>(() => readStored(SHOW_HIDDEN_KEY, false));
  const [view, setView] = useState<'folder' | 'map'>('folder');
  const [place, setPlace] = useState<Place | null>(() => readStored<Place | null>(PLACE_KEY, null));
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'name', desc: false });
  const [selected, setSelected] = useState(-1);
  const [preview, setPreview] = useState<EntryDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ message: string; run: () => Promise<unknown> } | null>(null);
  /** v0.52.4: elements picked with Ctrl / Maj (the labels apply to them all). */
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** v0.52.4: the labels' editor of a folder or of several elements (a side panel). */
  const [labeling, setLabeling] = useState<string[] | null>(null);
  const menu = useContextMenu();
  /** v0.53.0: the switch (Réglages › Fichiers); off, no action is offered. */
  const acting = useActionsEnabled(props.refreshKey);
  /** v0.53.0: the elements to select once listed (created, moved here). */
  const [selectIds, setSelectIds] = useState<{ ids: string[]; key: number } | null>(null);
  const [selectSeq, setSelectSeq] = useState(0);
  /** v0.53.0: the slow double click on a name (rename), cancelled by a double click. */
  const slow = useRef<{ timer: number | null; at: number; id: string | null }>({
    timer: null,
    at: 0,
    id: null,
  });
  /** v0.53.0: the folder row a drag is over. */
  const [dropOver, setDropOver] = useState<string | null>(null);

  // v0.53.4: loaded on demand — the open branches and the way down to the folder shown.
  const tree = useFolderTree({ openedKey: TREE_OPEN_KEY, showHidden, reveal: place });
  const nodes = tree.nodes;
  const tools = useApi<{ vscode: boolean }>(module.url('/tools'));

  // The place shown: the one kept, or the first scanned folder.
  const current = useMemo(() => {
    const ok = place && nodes.some((n) => n.rootId === place.rootId);
    if (ok) return place;
    const first = nodes.find((n) => n.parentId === null);
    return first ? { rootId: first.rootId, rel: '' } : null;
  }, [place, nodes]);
  const folder = useApi<FolderDto>(
    current
      ? module.url(
          `/folder?root=${current.rootId}&rel=${encodeURIComponent(current.rel)}${showHidden ? '&hidden=1' : ''}`,
        )
      : null,
  );

  // Kept up to date: the scan's tasks (the parent's key), the change tracking (every few seconds).
  const reloadTree = tree.reload;
  const reloadFolder = folder.reload;
  useEffect(() => {
    reloadTree();
    reloadFolder();
  }, [props.refreshKey, reloadTree, reloadFolder]);
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') reloadFolder();
    }, 4000);
    return () => clearInterval(t);
  }, [reloadFolder]);

  const go = useCallback((p: Place) => {
    setPlace(p);
    store(PLACE_KEY, p);
    setSelected(-1);
    setPreview(null);
    setPicked(new Set());
    setLabeling(null);
  }, []);

  // v0.52.4: the pills (labels) filter the folder's list; reset when the folder changes.
  const [pills, setPills] = usePills(current ? `${current.rootId}/${current.rel}` : '');
  const all = useMemo(() => folder.data?.entries ?? [], [folder.data]);
  const entries = useMemo(
    () => sortEntries(filterItems(all, pills), sort.key, sort.desc),
    [all, pills, sort],
  );

  // « Afficher dans le dossier »: its folder, then the file selected once listed.
  const [wanted, setWanted] = useState<ExplorerFocus | null>(null);
  const [shown, setShown] = useState<{ index: number; key: number } | undefined>();
  const [handled, setHandled] = useState<number | null>(null);
  const focus = props.focus;
  // Adjusted while rendering (not in an effect): a new request moves to its folder…
  if (focus && focus.key !== handled) {
    setHandled(focus.key);
    setView('folder');
    setPlace({ rootId: focus.rootId, rel: focus.rel });
    setSelected(-1);
    setPreview(null);
    setWanted(focus);
  }
  // … and once that folder is listed, selects the file and brings it into view.
  const listed = folder.data;
  if (wanted && listed && listed.rootId === wanted.rootId && listed.rel === wanted.rel) {
    const i = wanted.name ? entries.findIndex((e) => e.name === wanted.name) : -1;
    setWanted(null);
    if (i >= 0) {
      setSelected(i);
      setShown({ index: i, key: wanted.key });
      if (wanted.preview && !entries[i]!.dir) setPreview(entries[i]!);
    }
  }
  if (selectIds && listed) {
    const found = entries.flatMap((e, i) => (selectIds.ids.includes(e.id) ? [i] : []));
    if (found.length) {
      setSelectIds(null);
      setSelected(found[0]!);
      setPicked(found.length > 1 ? new Set(found.map((i) => entries[i]!.id)) : new Set());
      setShown({ index: found[0]!, key: selectIds.key });
    }
  }
  const nodeOf = useCallback(
    (p: Place | null) =>
      p ? nodes.find((n) => n.rootId === p.rootId && n.rel === p.rel) : undefined,
    [nodes],
  );

  const mapFolders: MapFolder[] = useMemo(() => mapFoldersOf(nodes), [nodes]);
  const reloadAll = useCallback(() => {
    reloadTree();
    reloadFolder();
  }, [reloadTree, reloadFolder]);
  const actions = useFileActions({
    onChanged: reloadAll,
    onDone: (d) => {
      setSelectIds({ ids: d.entryIds, key: selectSeq + 1 });
      setSelectSeq((n) => n + 1);
      setUndo({ message: d.message, run: () => actions.undo(d.groupId) });
    },
  });
  const run = async (task: () => Promise<unknown>) => {
    try {
      setError(null);
      await task();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const reveal = (e: EntryDto) => void run(() => module.api.post(`/entries/${e.id}/reveal`, {}));
  const open = (e: EntryDto, options: { download?: boolean } = {}) =>
    void run(async () => {
      if (e.dir) {
        if (e.setAside || e.link) return;
        go({ rootId: current!.rootId, rel: current!.rel ? `${current!.rel}/${e.name}` : e.name });
        return;
      }
      await openTarget(module.api, e, {
        vscode: tools.data?.vscode ?? false,
        download: options.download,
        preview: () => setPreview(e),
      });
    });
  const openProject = (e: EntryDto) =>
    void run(() => module.api.post(`/entries/${e.id}/open`, { vscode: true }));
  const hide = (rootId: string, rel: string, name: string) =>
    void run(async () => {
      const r = await module.api.post<{ id: string }>('/hidden', { rootId, rel });
      setUndo({
        message: `« ${name} » n’est plus affiché ni scanné (rien n’est touché sur le disque).`,
        run: () => module.api.delete(`/hidden/${r.id}`),
      });
      tree.reload();
      folder.reload();
    });
  // v0.52.4: « Fin de route » (a click; « Annuler »).
  const endOfRoute = (id: string, name: string, on: boolean) =>
    void run(async () => {
      await module.api.post('/marks/end-of-route', { entryId: id, on });
      setUndo({
        message: on
          ? `« ${name} » est une fin de route : ses sous-dossiers ne sont plus dans l’arbre ni la carte.`
          : `« ${name} » n’est plus une fin de route.`,
        run: () => module.api.post('/marks/end-of-route', { entryId: id, on: !on }),
      });
      tree.reload();
      folder.reload();
    });
  // v0.53.5: the star and « Discret » (a click each, « Annuler »; one takes the other off).
  const marksChanged = props.onMarksChanged;
  const afterMarks = () => {
    tree.reload();
    folder.reload();
    marksChanged?.();
  };
  const favorite = (id: string, name: string, on: boolean) =>
    void run(async () => {
      const r = await module.api.post<{ changed: boolean; other: boolean }>('/favorites', {
        entryId: id,
        on,
      });
      if (r.changed)
        setUndo({
          message: on
            ? `« ${name} » est dans les favoris${r.other ? ' (il n’est plus discret)' : ''}.`
            : `« ${name} » n’est plus dans les favoris.`,
          run: async () => {
            if (r.other) await module.api.post('/marks/quiet', { entryId: id, on: true });
            else await module.api.post('/favorites', { entryId: id, on: !on });
            afterMarks();
          },
        });
      afterMarks();
    });
  const quietMark = (id: string, name: string, on: boolean) =>
    void run(async () => {
      const r = await module.api.post<{ changed: boolean; other: boolean }>('/marks/quiet', {
        entryId: id,
        on,
      });
      if (r.changed)
        setUndo({
          message: on
            ? `« ${name} » est discret : grisé, après les autres, hors de la carte (toujours scanné et trouvé par la recherche)${r.other ? ' ; il n’est plus dans les favoris' : ''}.`
            : `« ${name} » n’est plus discret.`,
          run: async () => {
            if (r.other) await module.api.post('/favorites', { entryId: id, on: true });
            else await module.api.post('/marks/quiet', { entryId: id, on: !on });
            afterMarks();
          },
        });
      afterMarks();
    });
  /** The two menu lines of the star and « Discret » (a scanned folder is never « Discret »). */
  const markItems = (m: {
    id: string;
    name: string;
    favorite: boolean;
    quiet: boolean;
    top?: boolean;
  }): MenuItem[] => [
    {
      label: m.favorite ? 'Retirer des favoris' : 'Mettre en favori',
      icon: 'star',
      onSelect: () => favorite(m.id, m.name, !m.favorite),
    },
    ...(m.top
      ? []
      : [
          {
            label: m.quiet ? 'Ne plus mettre en discret' : 'Mettre en discret',
            icon: 'eye-off' as const,
            onSelect: () => quietMark(m.id, m.name, !m.quiet),
          },
        ]),
  ];
  const labelUndo = (message: string, ops: LabelOp[]) =>
    setUndo({ message, run: () => module.api.post('/labels/apply', { ops }) });
  /** The elements a label action applies to: the picked ones, else this one. */
  const targetsOf = (e: EntryDto): EntryDto[] =>
    picked.has(e.id) && picked.size > 1 ? all.filter((x) => picked.has(x.id)) : [e];
  const paste = (targets: EntryDto[]) =>
    void run(async () => {
      const clip = readClipboard();
      if (!clip.length) return;
      const r = await module.api.post<{ undo: LabelOp[] }>('/labels/apply', {
        ops: targets.flatMap((t) => clip.flatMap((l) => addOps(t.id, l))),
      });
      if (r.undo.length) labelUndo(`${clip.length} étiquette(s) collée(s).`, r.undo);
      folder.reload();
    });
  const unhideByRel = (rootId: string, rel: string) =>
    void run(async () => {
      const list = await module.api.get<{ id: string; rootId: string; rel: string }[]>('/hidden');
      const h = list.find((x) => x.rootId === rootId && x.rel === rel);
      if (h) await module.api.delete(`/hidden/${h.id}`);
      tree.reload();
      folder.reload();
    });

  const entryMenu = (e: EntryDto): MenuItem[] => {
    const rel = current ? (current.rel ? `${current.rel}/${e.name}` : e.name) : '';
    const items: MenuItem[] = [];
    if (e.dir) {
      if (!e.setAside && !e.link)
        items.push({ label: 'Ouvrir le dossier', icon: 'folder', onSelect: () => open(e) });
      if (e.project && tools.data?.vscode)
        items.push({
          label: 'Ouvrir dans VS Code',
          icon: 'keyboard',
          onSelect: () => openProject(e),
        });
    } else {
      items.push({ label: 'Aperçu', icon: 'eye', shortcut: 'Clic', onSelect: () => setPreview(e) });
      items.push({
        label: 'Ouvrir',
        icon: 'external-link',
        shortcut: 'Entrée',
        onSelect: () => open(e),
      });
    }
    items.push({
      label: 'Afficher dans l’Explorateur',
      icon: 'folder-input',
      onSelect: () => reveal(e),
    });
    items.push({ separator: true }, ...markItems(e));
    const targets = targetsOf(e);
    const plural = targets.length > 1 ? ` (${targets.length})` : '';
    items.push(
      { separator: true },
      {
        label: `Étiquettes…${plural}`,
        icon: 'tag',
        onSelect: () => {
          setPreview(null);
          setLabeling(targets.map((t) => t.id));
        },
      },
      {
        label: 'Copier les étiquettes',
        icon: 'copy',
        disabled: !e.labels.length,
        onSelect: () => writeClipboard(e.labels),
      },
      {
        label: `Coller les étiquettes${plural}`,
        icon: 'tag',
        disabled: !readClipboard().length,
        onSelect: () => paste(targets),
      },
    );
    if (e.dir && !e.link && !e.setAside)
      items.push({
        label: e.endOfRoute ? 'Retirer « Fin de route »' : 'Fin de route',
        icon: 'brick-wall',
        onSelect: () => endOfRoute(e.id, e.name, !e.endOfRoute),
      });
    if (acting.enabled) {
      const ids = targets.map((t) => t.id);
      items.push(
        ...actionItems({
          create:
            e.dir && !e.link && !e.setAside && targets.length === 1
              ? (what) => actions.create({ entryId: e.id }, what)
              : undefined,
          rename:
            targets.length === 1
              ? () => actions.rename({ id: e.id, name: e.name, isDir: e.dir })
              : undefined,
          moveTo: () => actions.moveTo(ids),
          trash: () => actions.trash(ids),
          count: ids.length,
        }),
      );
    }
    if (e.dir && current)
      items.push(
        { separator: true },
        e.userHidden
          ? {
              label: 'Afficher et scanner de nouveau',
              icon: 'eye',
              onSelect: () => unhideByRel(current.rootId, rel),
            }
          : {
              label: 'Ne pas afficher ni scanner',
              icon: 'eye-off',
              onSelect: () => hide(current.rootId, rel, e.name),
            },
      );
    return items;
  };
  const nodeMenu = (c: { id: string }): MenuItem[] => {
    const n = nodes.find((x) => x.id === c.id);
    if (!n) return [];
    const items: MenuItem[] = [
      {
        label: 'Ouvrir le dossier',
        icon: 'folder',
        onSelect: () => go({ rootId: n.rootId, rel: n.rel }),
      },
    ];
    items.push(...markItems({ ...n, top: !n.rel }));
    if (n.rel)
      items.push({
        label: n.endOfRoute ? 'Retirer « Fin de route »' : 'Fin de route',
        icon: 'brick-wall',
        onSelect: () => endOfRoute(n.id, n.name, !n.endOfRoute),
      });
    if (acting.enabled)
      items.push(
        ...actionItems({
          create: (what) => actions.create({ entryId: n.id }, what),
          // A scanned folder itself is never renamed, moved nor put in the Recycle Bin.
          rename: n.rel ? () => actions.rename({ id: n.id, name: n.name, isDir: true }) : undefined,
          moveTo: n.rel ? () => actions.moveTo([n.id]) : undefined,
          trash: n.rel ? () => actions.trash([n.id]) : undefined,
        }),
      );
    if (n.rel)
      items.push(
        { separator: true },
        n.userHidden
          ? {
              label: 'Afficher et scanner de nouveau',
              icon: 'eye',
              onSelect: () => unhideByRel(n.rootId, n.rel),
            }
          : {
              label: 'Ne pas afficher ni scanner',
              icon: 'eye-off',
              onSelect: () => hide(n.rootId, n.rel, n.name),
            },
      );
    return items;
  };
  // The rings' menu: « Ouvrir le dossier » opens its view, then the tree's own items.
  const ringMenu = (t: RingTarget): MenuItem[] => {
    if (!current) return [];
    const items: MenuItem[] = [
      {
        label: 'Ouvrir le dossier',
        icon: 'folder',
        onSelect: () => {
          go({ rootId: current.rootId, rel: t.rel });
          setView('folder');
        },
      },
    ];
    const node = t.id ?? (t.kind === 'center' ? currentNode?.id : undefined);
    if (!node || t.kind === 'files' || t.kind === 'others') return items;
    const fromTree = nodeMenu({ id: node }).slice(1);
    if (fromTree.length) return [...items, ...fromTree];
    // v0.53.5: a folder of the map not loaded in the tree (it loads on demand): the star at least.
    return [
      ...items,
      ...markItems({
        id: node,
        name: t.name ?? t.rel.split('/').pop() ?? '',
        favorite: t.favorite === true,
        quiet: false,
        top: t.rel === '',
      }),
    ];
  };

  const openNode = (id: string) => {
    const n = nodes.find((x) => x.id === id);
    if (n) go({ rootId: n.rootId, rel: n.rel });
  };

  const f = folder.data;
  const currentNode = nodeOf(current);
  const dismissUndo = useCallback(() => setUndo(null), []);
  const sortButton = (key: SortKey, label: string) => (
    <button
      type="button"
      className={`fichiers-list__sort${sort.key === key ? ' is-active' : ''}`}
      aria-pressed={sort.key === key}
      onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'name' }))}
    >
      {label}
      {sort.key === key && <Icon name={sort.desc ? 'chevron-down' : 'chevron-up'} />}
    </button>
  );

  if (!nodes.length && !tree.loading)
    return (
      <p className="muted">
        Rien à montrer pour l’instant : le premier scan n’a pas encore eu lieu (ou aucun dossier
        n’est dans la liste).
      </p>
    );

  return (
    <div
      className={`fichiers-explorer${preview || labeling ? ' has-preview' : ''}`}
      data-fichiers-explorer
    >
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="fichiers-explorer__side">
        <FolderTree
          folders={mapFolders}
          current={currentNode?.id ?? null}
          onOpen={openNode}
          menuOf={nodeMenu}
          bindMenu={menu.bind}
          onMove={
            acting.enabled
              ? (src, dst) => {
                  const ids = src.split('\n').filter((x) => x && x !== dst);
                  if (dst && ids.length) actions.move(ids, { entryId: dst });
                }
              : undefined
          }
          openedKey={TREE_OPEN_KEY}
          onToggle={tree.onToggle}
          title="Dossiers"
        />
      </div>
      <div className="fichiers-explorer__main">
        <div className="fichiers-explorer__bar">
          <nav className="fichiers-crumbs" aria-label="Chemin">
            {(f?.crumbs ?? []).map((c, i, all) => (
              <span key={c.rel} className="fichiers-crumbs__item">
                {i > 0 && <Icon name="chevron-right" />}
                {i === all.length - 1 ? (
                  <strong>{c.name}</strong>
                ) : (
                  <button
                    type="button"
                    className="fichiers-linklike"
                    onClick={() => go({ rootId: f!.rootId, rel: c.rel })}
                  >
                    {c.name}
                  </button>
                )}
              </span>
            ))}
          </nav>
          <div className="fichiers-explorer__tools">
            {acting.enabled && (f?.self?.id ?? currentNode?.id) && (
              <Button
                small
                variant="secondary"
                onClick={(ev) => {
                  const here = f?.self?.id ?? currentNode?.id;
                  const r = ev.currentTarget.getBoundingClientRect();
                  if (here)
                    menu.openAt(
                      () =>
                        actionItems({
                          create: (what) => actions.create({ entryId: here }, what),
                        }).slice(1),
                      r.left,
                      r.bottom + 4,
                      'Nouveau',
                    );
                }}
              >
                <Icon name="plus" /> Nouveau
              </Button>
            )}
            <label className="fichiers-check">
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(e) => {
                  setShowHidden(e.target.checked);
                  store(SHOW_HIDDEN_KEY, e.target.checked);
                }}
              />
              Afficher les dossiers cachés
            </label>
            <div className="fichiers-switch" role="group" aria-label="Vue">
              <button
                type="button"
                aria-pressed={view === 'folder'}
                className={view === 'folder' ? 'is-active' : ''}
                onClick={() => setView('folder')}
              >
                <Icon name="list" /> Dossier
              </button>
              <button
                type="button"
                aria-pressed={view === 'map'}
                className={view === 'map' ? 'is-active' : ''}
                onClick={() => setView('map')}
              >
                <Icon name="tree" /> Carte
              </button>
            </div>
          </div>
        </div>
        {view === 'map' && current ? (
          <RingsMap
            rootId={current.rootId}
            rel={current.rel}
            showHidden={showHidden}
            refreshKey={props.refreshKey}
            onCenter={(rel) => go({ rootId: current.rootId, rel })}
            onOpenFolder={(rel) => {
              go({ rootId: current.rootId, rel });
              setView('folder');
            }}
            menuOf={ringMenu}
            bindMenu={menu.bind}
            onDropOn={
              acting.enabled
                ? (t, ids) => t.id && ids.length && actions.move(ids, { entryId: t.id })
                : undefined
            }
          />
        ) : (
          <>
            {folder.error && <ErrorMessage>{folder.error}</ErrorMessage>}
            {f && !f.exists && (
              <p className="muted">
                Ce dossier n’est plus là (déplacé ou supprimé depuis le scan).
              </p>
            )}
            {f?.setAside && (
              <p className="muted">
                Dossier recréable ou caché (dépendances, cache, .git…) : noté mais jamais parcouru.
              </p>
            )}
            {f?.self && (f.self.project || f.self.endOfRoute) && (
              <InsideView
                key={f.self.id}
                id={f.self.id}
                project={f.self.project !== null}
                onOpen={(rel) => go({ rootId: f.rootId, rel })}
              />
            )}
            <LabelPills items={all} value={pills} onChange={setPills} />
            {(picked.size > 1 || (selected >= 0 && entries[selected])) && (
              <div className="fichiers-picked">
                <span className="muted small">
                  {picked.size > 1
                    ? `${picked.size} éléments choisis (Ctrl + clic, Maj + clic)`
                    : entries[selected]!.name}
                </span>
                <Button
                  small
                  variant="secondary"
                  onClick={() => {
                    setPreview(null);
                    setLabeling(picked.size > 1 ? [...picked] : [entries[selected]!.id]);
                  }}
                >
                  <Icon name="tag" /> Étiquettes…
                </Button>
                {picked.size > 1 && (
                  <Button small variant="secondary" onClick={() => setPicked(new Set())}>
                    Désélectionner
                  </Button>
                )}
              </div>
            )}
            <div className="fichiers-list__head" role="presentation">
              <span />
              {sortButton('name', 'Nom')}
              {sortButton('type', 'Type')}
              {sortButton('size', 'Taille')}
              {sortButton('date', 'Modifié le')}
            </div>
            {f && !entries.length ? (
              <p className="muted fichiers-list__empty">Dossier vide.</p>
            ) : (
              <VirtualList
                reveal={shown}
                items={entries}
                selected={selected}
                label={`Contenu de ${f?.crumbs.at(-1)?.name ?? 'ce dossier'}, ${entries.length} élément(s)`}
                onSelect={(i) => {
                  setSelected(i);
                  const e = entries[i];
                  if (e && !e.dir && preview) setPreview(e);
                }}
                onActivate={(i) => entries[i] && open(entries[i])}
                onKey={(ev) => {
                  const e = entries[selected];
                  if (ev.key !== 'F2' || !acting.enabled || !e || picked.size > 1) return;
                  ev.preventDefault();
                  actions.rename({ id: e.id, name: e.name, isDir: e.dir });
                }}
                row={(e, i) => {
                  const bind = menu.bind(() => entryMenu(e), e.name);
                  return (
                    <div
                      role="option"
                      aria-selected={i === selected}
                      className={`fichiers-row${i === selected || picked.has(e.id) ? ' is-selected' : ''}${e.userHidden || e.hidden ? ' is-hidden' : ''}${e.quiet ? ' is-quiet' : ''}${dropOver === e.id ? ' is-target' : ''}`}
                      draggable={acting.enabled && !e.link}
                      onDragStart={(ev) => {
                        ev.dataTransfer.setData(
                          DRAG_TYPE,
                          targetsOf(e)
                            .map((t) => t.id)
                            .join('\n'),
                        );
                        ev.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragOver={(ev) => {
                        if (!acting.enabled || !e.dir || e.link || e.setAside) return;
                        if (!Array.from(ev.dataTransfer.types).includes(DRAG_TYPE)) return;
                        ev.preventDefault();
                        ev.dataTransfer.dropEffect = 'move';
                        setDropOver(e.id);
                      }}
                      onDragLeave={() => setDropOver((x) => (x === e.id ? null : x))}
                      onDrop={(ev) => {
                        setDropOver(null);
                        const ids = ev.dataTransfer
                          .getData(DRAG_TYPE)
                          .split('\n')
                          .filter((x) => x && x !== e.id);
                        if (!ids.length) return;
                        ev.preventDefault();
                        actions.move(ids, { entryId: e.id });
                      }}
                      onClick={(ev) => {
                        // Ctrl / Maj: several elements picked (their labels together).
                        if (ev.ctrlKey || ev.metaKey || ev.shiftKey) {
                          const next = new Set(
                            picked.size
                              ? picked
                              : selected >= 0 && entries[selected]
                                ? [entries[selected].id]
                                : [],
                          );
                          if (ev.shiftKey && selected >= 0) {
                            const [lo, hi] = [Math.min(selected, i), Math.max(selected, i)];
                            for (let k = lo; k <= hi; k++) next.add(entries[k]!.id);
                          } else if (next.has(e.id)) next.delete(e.id);
                          else next.add(e.id);
                          setPicked(next);
                          setSelected(i);
                          return;
                        }
                        // v0.53.0: a second, slow click on the selected file's name: Renommer.
                        const s = slow.current;
                        if (s.timer) window.clearTimeout(s.timer);
                        s.timer = null;
                        if (
                          acting.enabled &&
                          !e.dir &&
                          i === selected &&
                          s.id === e.id &&
                          Date.now() - s.at > 600 &&
                          (ev.target as HTMLElement).closest('.fichiers-row__name')
                        ) {
                          s.timer = window.setTimeout(() => {
                            s.timer = null;
                            actions.rename({ id: e.id, name: e.name, isDir: false });
                          }, 450);
                          return;
                        }
                        s.id = e.id;
                        s.at = Date.now();
                        setPicked(new Set());
                        setSelected(i);
                        if (e.dir) open(e);
                        else {
                          setLabeling(null);
                          setPreview(e);
                        }
                      }}
                      onDoubleClick={() => {
                        if (slow.current.timer) window.clearTimeout(slow.current.timer);
                        slow.current.timer = null;
                        slow.current.at = Date.now();
                        if (!e.dir) open(e);
                      }}
                      onContextMenu={bind.onContextMenu}
                      title={e.link ? 'Lien ou jonction : jamais suivi' : e.name}
                    >
                      <Icon name={iconOfEntry(e)} />
                      <span className="fichiers-row__name">
                        <span className="fichiers-row__text">{e.name}</span>
                        {e.project && (
                          <span className="fichiers-kind fichiers-kind--project">Projet</span>
                        )}
                        {e.onlineOnly && (
                          <span
                            className="fichiers-kind"
                            title="Seulement sur OneDrive : jamais téléchargé par ToolBox"
                          >
                            En ligne
                          </span>
                        )}
                        {e.endOfRoute && <span className="fichiers-kind">Fin de route</span>}
                        {e.setAside && <span className="fichiers-kind">Non parcouru</span>}
                        {e.link && <span className="fichiers-kind">Lien</span>}
                        {e.userHidden && <span className="fichiers-kind">Masqué</span>}
                        {e.quiet && <span className="fichiers-kind">Discret</span>}
                        <LabelChips labels={e.labels} max={2} />
                        <button
                          type="button"
                          className={`fichiers-star${e.favorite ? ' is-on' : ''}`}
                          aria-pressed={e.favorite}
                          aria-label={
                            e.favorite
                              ? `Retirer « ${e.name} » des favoris`
                              : `Mettre « ${e.name} » en favori`
                          }
                          title={e.favorite ? 'Retirer des favoris' : 'Mettre en favori'}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            favorite(e.id, e.name, !e.favorite);
                          }}
                          onDoubleClick={(ev) => ev.stopPropagation()}
                        >
                          <Icon name="star" />
                        </button>
                      </span>
                      <span className="fichiers-row__type">
                        {e.dir ? 'Dossier' : e.ext.toUpperCase()}
                      </span>
                      <span className="fichiers-row__size">{e.dir ? '' : formatBytes(e.size)}</span>
                      <span className="fichiers-row__date">
                        {e.mtime ? DATE.format(new Date(e.mtime)) : ''}
                      </span>
                    </div>
                  );
                }}
              />
            )}
            {f && (
              <p className="muted fichiers-list__foot">
                {entries.filter((e) => e.dir).length} dossier(s),{' '}
                {entries.filter((e) => !e.dir).length} fichier(s)
                {entries.length < all.length
                  ? ` (filtrés : ${all.length - entries.length} masqué(s))`
                  : ''}
              </p>
            )}
          </>
        )}
      </div>
      {preview && (
        <PreviewPane
          key={preview.id}
          entry={preview}
          onOpen={(_e, options) => open(preview, options)}
          onReveal={() => reveal(preview)}
          onClose={() => setPreview(null)}
        >
          {acting.enabled && (
            <div
              className="fichiers-drag-handle muted small"
              draggable
              onDragStart={(ev) => {
                ev.dataTransfer.setData(DRAG_TYPE, preview.id);
                ev.dataTransfer.effectAllowed = 'move';
              }}
              title="Glisser sur un dossier (liste, arbre ou arc de la carte) pour l’y déplacer"
            >
              <Icon name="grip" /> Glisser sur un dossier pour déplacer « {preview.name} »
            </div>
          )}
          <LabelEditor
            key={`labels-${preview.id}`}
            entries={[all.find((x) => x.id === preview.id) ?? preview]}
            onChanged={folder.reload}
            onUndo={labelUndo}
          />
        </PreviewPane>
      )}
      {!preview && labeling && (
        <aside className="fichiers-preview" aria-label="Étiquettes">
          <div className="fichiers-preview__head">
            <strong className="fichiers-preview__name">
              Étiquettes
              {labeling.length > 1
                ? ` de ${labeling.length} éléments`
                : ` de « ${all.find((x) => x.id === labeling[0])?.name ?? ''} »`}
            </strong>
            <button
              type="button"
              className="icon-button"
              aria-label="Fermer"
              onClick={() => setLabeling(null)}
            >
              <Icon name="close" />
            </button>
          </div>
          <p className="muted small">
            Gardées dans ToolBox, jamais dans les fichiers. L’étiquette d’un dossier vaut pour tout
            ce qu’il contient.
          </p>
          <LabelEditor
            key={labeling.join(',')}
            entries={all.filter((x) => labeling.includes(x.id))}
            onChanged={folder.reload}
            onUndo={labelUndo}
          />
        </aside>
      )}
      {menu.node}
      {actions.node}
      {undo && (
        <UndoToast
          message={undo.message}
          onUndo={() =>
            void run(async () => {
              await undo.run();
              tree.reload();
              folder.reload();
            })
          }
          onDismiss={dismissUndo}
        />
      )}
    </div>
  );
}
