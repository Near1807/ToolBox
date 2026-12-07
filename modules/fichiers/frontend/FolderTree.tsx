// v0.48.0 (Expérimental): the compact tree of the folders, beside the map —
// the same actions (right click, F2, Suppr, Alt+↑ ↓), drag and drop (a
// folder dropped on another one moves into it, asked first), a complete
// keyboard: ↑ ↓ from line to line, → opens a branch / goes to its first
// child, ← closes it / goes to the parent, Entrée opens the folder.
import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react';
import { Icon, useApi, useModule, type MenuItem, type useContextMenu } from '@hub/sdk/frontend';
import type { FolderNodeDto } from '../shared/scan-types';
import type { MapFolder } from '../shared/types';

/** The order of folders in the tree: Thomas's order first, then by name (French); v0.53.5: « Discret » last. */
export function treeOrder(
  a: Pick<MapFolder, 'sort' | 'name' | 'quiet'>,
  b: Pick<MapFolder, 'sort' | 'name' | 'quiet'>,
): number {
  const sa = a.sort ?? Number.MAX_SAFE_INTEGER;
  const sb = b.sort ?? Number.MAX_SAFE_INTEGER;
  return (
    Number(a.quiet === true) - Number(b.quiet === true) ||
    sa - sb ||
    a.name.localeCompare(b.name, 'fr')
  );
}

/**
 * What a drag carries: the dragged entries' ids (one per line). v0.53.0: the
 * folder view's rows and the preview carry it too (Déplacer, ADR 0073).
 */
export const DRAG_TYPE = 'application/x-toolbox-fichiers-folder';
const OPEN_KEY = 'toolbox.fichiers.treeClosed';

function storedSet(key: string): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

interface Row {
  c: MapFolder;
  depth: number;
  hasKids: boolean;
}

export function FolderTree(props: {
  folders: readonly MapFolder[];
  current?: string | null;
  onOpen: (id: string) => void;
  /** Absent (v0.52.1, read only): nothing moves, nothing is renamed or created. */
  onMove?: (srcId: string, dstId: string | null) => void;
  menuOf: (c: MapFolder) => MenuItem[];
  bindMenu: ReturnType<typeof useContextMenu>['bind'];
  onRename?: (c: MapFolder) => void;
  onRemove?: (c: MapFolder) => void;
  onReorder?: (c: MapFolder, delta: -1 | 1) => void;
  onCreate?: (parent: MapFolder | null) => void;
  /**
   * v0.52.1: the branches below the first level start closed (a PC's folders
   * are many), the ones Thomas opened kept under this key.
   */
  openedKey?: string;
  title?: string;
  /** v0.53.4: a branch opened or closed (the tree loads its sub-folders when opened). */
  onToggle?: (id: string, open: boolean) => void;
}) {
  const { folders, openedKey } = props;
  const [closedSet, setClosed] = useState<Set<string>>(() => storedSet(openedKey ?? OPEN_KEY));
  const depthOf = useMemo(() => {
    const byId = new Map(folders.map((c) => [c.id, c]));
    return (id: string) => {
      let d = 0;
      for (let p = byId.get(id)?.parentId; p; p = byId.get(p)?.parentId) d++;
      return d;
    };
  }, [folders]);
  // openedKey: the stored set is the OPEN branches (all closed but the first level).
  const closed = useMemo(
    () =>
      openedKey
        ? {
            has: (id: string) => depthOf(id) > 0 && !closedSet.has(id),
          }
        : closedSet,
    [openedKey, closedSet, depthOf],
  );
  const [focus, setFocus] = useState<string | null>(props.current ?? null);
  const [over, setOver] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);

  const rows = useMemo(() => {
    const kids = new Map<string | null, MapFolder[]>();
    for (const c of folders) {
      const l = kids.get(c.parentId) ?? [];
      l.push(c);
      kids.set(c.parentId, l);
    }
    const out: Row[] = [];
    const walk = (parent: string | null, depth: number) => {
      for (const c of [...(kids.get(parent) ?? [])].sort(treeOrder)) {
        const hasKids = (kids.get(c.id)?.length ?? 0) > 0 || c.hasKids === true;
        out.push({ c, depth, hasKids });
        if (hasKids && !closed.has(c.id)) walk(c.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [folders, closed]);

  const toggle = (id: string, open?: boolean) =>
    setClosed((s) => {
      const next = new Set(s);
      const isOpen = !closed.has(id);
      const want = open ?? !isOpen;
      // closedSet holds the closed ids, or (openedKey) the open ones.
      if (want === Boolean(openedKey)) next.add(id);
      else next.delete(id);
      props.onToggle?.(id, want);
      try {
        localStorage.setItem(openedKey ?? OPEN_KEY, JSON.stringify([...next]));
      } catch {
        // Not kept: the tree opens again next time.
      }
      return next;
    });

  const focusRow = (id: string | null) => {
    if (!id) return;
    setFocus(id);
    list.current?.querySelector<HTMLElement>(`[data-tree-id="${id}"]`)?.focus();
  };

  const onKey = (e: React.KeyboardEvent, r: Row, i: number) => {
    const at = (j: number) => rows[Math.max(0, Math.min(rows.length - 1, j))]?.c.id ?? null;
    if (props.onReorder && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      props.onReorder(r.c, e.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusRow(at(i + 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusRow(at(i - 1));
        break;
      case 'Home':
        e.preventDefault();
        focusRow(at(0));
        break;
      case 'End':
        e.preventDefault();
        focusRow(at(rows.length - 1));
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (r.hasKids && closed.has(r.c.id)) toggle(r.c.id, true);
        else if (r.hasKids) focusRow(at(i + 1));
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (r.hasKids && !closed.has(r.c.id)) toggle(r.c.id, false);
        else focusRow(r.c.parentId);
        break;
      case 'Enter':
        e.preventDefault();
        props.onOpen(r.c.id);
        break;
      case 'F2':
        if (!props.onRename) break;
        e.preventDefault();
        props.onRename(r.c);
        break;
      case 'Delete':
        if (!props.onRemove) break;
        e.preventDefault();
        props.onRemove(r.c);
        break;
      default:
    }
  };

  const dragOver = (e: DragEvent, id: string | null) => {
    if (!Array.from(e.dataTransfer.types).includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    setOver(id ?? '');
  };
  const dropOn = (e: DragEvent, id: string | null) => {
    const src = e.dataTransfer.getData(DRAG_TYPE);
    setOver(null);
    if (!src) return;
    e.preventDefault();
    e.stopPropagation();
    if (src !== id) props.onMove?.(src, id);
  };

  const tabStop = focus && rows.some((r) => r.c.id === focus) ? focus : rows[0]?.c.id;

  return (
    <div className="fichiers-tree" data-fichiers-tree>
      <div className="fichiers-tree__head">
        <h2 className="fichiers-h2">{props.title ?? 'Arbre'}</h2>
        {props.onCreate && (
          <button
            type="button"
            className="icon-button"
            aria-label="Nouveau dossier à la racine"
            title="Nouveau dossier"
            onClick={() => props.onCreate?.(null)}
          >
            <Icon name="folder-plus" />
          </button>
        )}
      </div>
      <ul
        ref={list}
        className={`fichiers-tree__list${over === '' ? ' is-target' : ''}`}
        role="tree"
        aria-label={
          props.onMove
            ? 'Arbre des dossiers (glisser un dossier sur un autre pour l’y déplacer)'
            : 'Arbre des dossiers'
        }
        onDragOver={(e) => dragOver(e, null)}
        onDragLeave={() => setOver(null)}
        onDrop={(e) => dropOn(e, null)}
      >
        {rows.map((r, i) => {
          const menu = props.bindMenu(() => props.menuOf(r.c), r.c.name);
          return (
            <li
              key={r.c.id}
              role="treeitem"
              aria-level={r.depth + 1}
              aria-expanded={r.hasKids ? !closed.has(r.c.id) : undefined}
              aria-selected={props.current === r.c.id}
              aria-label={`${r.c.name}${r.c.project ? ', projet' : r.c.endOfRoute ? ', fin de route' : ''}`}
              data-tree-id={r.c.id}
              data-fichiers-folder={r.c.id}
              tabIndex={r.c.id === tabStop ? 0 : -1}
              draggable={Boolean(props.onMove)}
              className={`fichiers-tree__row${props.current === r.c.id ? ' is-current' : ''}${r.c.quiet ? ' is-quiet' : ''}${over === r.c.id ? ' is-target' : ''}`}
              style={{ paddingLeft: `${4 + r.depth * 16}px` }}
              onFocus={() => setFocus(r.c.id)}
              onClick={() => props.onOpen(r.c.id)}
              onKeyDown={(e) => {
                menu.onKeyDown?.(e);
                if (!e.defaultPrevented) onKey(e, r, i);
              }}
              onContextMenu={menu.onContextMenu}
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, r.c.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => dragOver(e, r.c.id)}
              onDrop={(e) => dropOn(e, r.c.id)}
            >
              {r.hasKids ? (
                <button
                  type="button"
                  tabIndex={-1}
                  className="fichiers-tree__twisty"
                  aria-hidden="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggle(r.c.id);
                  }}
                >
                  <Icon name={closed.has(r.c.id) ? 'chevron-right' : 'chevron-down'} />
                </button>
              ) : (
                <span className="fichiers-tree__twisty" aria-hidden="true" />
              )}
              <i
                className="fichiers-tree__dot"
                style={{ background: r.c.css }}
                aria-hidden="true"
              />
              <span className="fichiers-tree__name">{r.c.name}</span>
              {r.c.favorite && (
                <span className="fichiers-tree__star" title="Favori">
                  <Icon name="star" />
                </span>
              )}
              {r.c.project ? (
                <span className="fichiers-kind fichiers-kind--project">Projet</span>
              ) : (
                r.c.endOfRoute && <span className="fichiers-kind">Fin de route</span>
              )}
              {r.c.fresh > 0 && (
                <span className="fichiers-tree__fresh" title="Nouveau cette semaine" />
              )}
              <span className="fichiers-tree__count">{r.c.total || ''}</span>
            </li>
          );
        })}
        {!rows.length && <li className="fichiers-picker__empty">Aucun dossier</li>}
      </ul>
    </div>
  );
}

/**
 * v0.53.4: the scanned folders' tree, loaded on demand (GET /tree): the scanned
 * folders and their sub-folders, the branches open in the tree (kept under
 * `openedKey`, the same key as the FolderTree's) and the way down to `reveal`.
 * A branch opened in the tree is read then; `nodes` keeps the last answer
 * while the next one comes (no blink).
 */
export function useFolderTree(options: {
  openedKey: string;
  showHidden?: boolean;
  reveal?: { rootId: string; rel: string } | null;
}) {
  const module = useModule();
  const [open, setOpen] = useState<string[]>(() => [...storedSet(options.openedKey)].sort());
  const reveal = options.reveal ? `${options.reveal.rootId}/${options.reveal.rel}` : '';
  const query = new URLSearchParams();
  if (options.showHidden) query.set('hidden', '1');
  if (open.length) query.set('open', open.join(','));
  if (reveal) query.set('reveal', reveal);
  const qs = query.toString();
  const tree = useApi<FolderNodeDto[]>(module.url(`/tree${qs ? `?${qs}` : ''}`));
  const nodes = useMemo(() => tree.data ?? [], [tree.data]);
  const onToggle = useCallback((id: string, on: boolean) => {
    setOpen((list) => {
      const has = list.includes(id);
      if (on === has) return list;
      return on ? [...list, id].sort() : list.filter((x) => x !== id);
    });
  }, []);
  return { nodes, loading: tree.loading, reload: tree.reload, onToggle };
}

/** The tree's nodes as the tree and the map draw them. */
export function mapFoldersOf(nodes: readonly FolderNodeDto[]): MapFolder[] {
  return nodes.map((n) => ({
    id: n.id,
    parentId: n.parentId,
    name: n.name,
    sort: null,
    css:
      n.parentId === null
        ? 'var(--accent)'
        : n.project
          ? 'var(--hue-violet)'
          : 'var(--hue-ardoise)',
    path: [],
    // v0.53.4: no totals in the tree (loaded on demand, and the weight is not what Thomas looks for).
    count: 0,
    total: 0,
    hasKids: n.hasKids,
    fresh: 0,
    endOfRoute: n.endOfRoute,
    project: n.project !== null,
    favorite: n.favorite,
    quiet: n.quiet,
  }));
}
