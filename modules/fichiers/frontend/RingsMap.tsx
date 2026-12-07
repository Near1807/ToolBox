// v0.52.3 (Expérimental): the rings map (sunburst) — the displayed folder in
// the center, its sub-folders ring by ring (2 to 4 rings). v0.53.3: by default
// « Équilibré » — every folder gets an angle it can be clicked and named in,
// whatever its files (shared/rings-balanced.ts); « Nombre de fichiers » and
// « Taille » keep each arc's angle proportional to its files (or their size). One hue per direct child of the
// center, shades of it further out; the files directly in a folder are one
// gray arc; small folders are grouped (« +N autres »); a project is one arc,
// hatched, never split. READ ONLY: no action here changes a file.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Button,
  ErrorMessage,
  formatBytes,
  Icon,
  useApi,
  useModule,
  type MenuItem,
  type useContextMenu,
} from '@hub/sdk/frontend';
import { clampDepth, RING_HUES, type RingArc, type RingsBy, type RingsDto } from '../shared/rings';
import {
  arcRadii,
  balancedLabel,
  buildBalancedRings,
  fitLabel,
  RING_FONT,
  ringGeometry,
} from '../shared/rings-balanced';
import { DRAG_TYPE } from './FolderTree';

const DEPTH_KEY = 'toolbox.fichiers.ringsDepth';
/** v0.53.3: a new key, so the new default (« Équilibré ») shows once; the choice is kept on this PC. */
const BY_KEY = 'toolbox.fichiers.ringsMode';
const MODES: readonly [RingsBy, string][] = [
  ['balanced', 'Équilibré'],
  ['count', 'Nombre de fichiers'],
  ['size', 'Taille'],
];

function readStored<T>(key: string, fallback: T): T {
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

/** How strong an arc's hue is, by ring (lighter further out). */
const STRENGTH = [0, 80, 60, 44, 32];

/** An arc's fill: its hue mixed with the surface (a theme's tokens only). */
export function arcFill(arc: Pick<RingArc, 'kind' | 'hue' | 'depth'>): string {
  if (arc.kind === 'files') return 'color-mix(in oklab, var(--text) 13%, var(--surface-solid))';
  if (arc.hue === null) return 'color-mix(in oklab, var(--hue-ardoise) 30%, var(--surface-solid))';
  const p = STRENGTH[arc.depth] ?? 28;
  return `color-mix(in oklab, var(--hue-${RING_HUES[arc.hue]}) ${p}%, var(--surface-solid))`;
}

/** An arc's text: the dark shade of its hue (the light one in a dark theme). */
export function arcInk(arc: Pick<RingArc, 'kind' | 'hue'>): string {
  if (arc.kind === 'files' || arc.hue === null) return 'var(--text)';
  return `color-mix(in oklab, var(--hue-${RING_HUES[arc.hue]}) 42%, var(--text))`;
}

const rad = (deg: number) => (deg * Math.PI) / 180;
/** A point at `deg` (clockwise from the top) and radius `r`. */
const at = (deg: number, r: number) => [r * Math.sin(rad(deg)), -r * Math.cos(rad(deg))] as const;

/** The SVG path of a ring sector (a full turn is drawn as two halves). */
function sector(start: number, end: number, r0: number, r1: number): string {
  if (end - start >= 359.999) return `${sector(0, 180, r0, r1)} ${sector(180, 360, r0, r1)}`;
  const large = end - start > 180 ? 1 : 0;
  const [ax, ay] = at(start, r1);
  const [bx, by] = at(end, r1);
  const [cx, cy] = at(end, r0);
  const [dx, dy] = at(start, r0);
  return `M${ax},${ay} A${r1},${r1} 0 ${large} 1 ${bx},${by} L${cx},${cy} A${r0},${r0} 0 ${large} 0 ${dx},${dy} Z`;
}

const filesWord = (n: number) => `${n.toLocaleString('fr-FR')} fichier${n > 1 ? 's' : ''}`;

/** What hovering or focusing an arc tells (« Équilibré »: the full name, never the weight). */
function arcText(arc: RingArc, balanced = false): string {
  if (balanced) {
    if (arc.kind === 'others') return `${arc.grouped} autres dossiers (clic : la liste)`;
    const what = arc.project ? ' (projet)' : arc.endOfRoute ? ' (fin de route)' : '';
    return `${arc.favorite ? 'Favori : ' : ''}${arc.name}${what}${arc.cut ? ' : ses sous-dossiers apparaissent en entrant' : ''}`;
  }
  const what = `${filesWord(arc.files)}, ${formatBytes(arc.bytes)}`;
  if (arc.kind === 'files') return `Fichiers rangés directement ici : ${what}`;
  if (arc.kind === 'others')
    return `${arc.grouped} petits dossiers regroupés : ${what} (clic : voir le dossier)`;
  return `${arc.favorite ? 'Favori : ' : ''}${arc.name}${arc.project ? ' (projet)' : arc.endOfRoute ? ' (fin de route)' : ''} : ${what}`;
}

export interface RingTarget {
  id: string | null;
  rel: string;
  kind: RingArc['kind'] | 'center';
  /** v0.53.5: its name and its star (the menu offers « Mettre en favori » without the tree). */
  name?: string;
  favorite?: boolean;
}

/** v0.53.5: a five-pointed star (radius `r`) centered on (x, y), as an SVG path. */
function starPath(x: number, y: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const k = i % 2 ? r * 0.45 : r;
    pts.push(`${(x + Math.cos(a) * k).toFixed(2)},${(y + Math.sin(a) * k).toFixed(2)}`);
  }
  return `M${pts.join('L')}Z`;
}

export function RingsMap(props: {
  rootId: string;
  rel: string;
  showHidden: boolean;
  /** Changes when the index changed (scan, tracking): the map is read again. */
  refreshKey: number;
  /** The folder becomes the center (the tree and the folder view follow). */
  onCenter: (rel: string) => void;
  /** Opens a folder's view (« Ouvrir le dossier », double-click, the grouped arcs). */
  onOpenFolder: (rel: string) => void;
  menuOf: (target: RingTarget) => MenuItem[];
  bindMenu: ReturnType<typeof useContextMenu>['bind'];
  /**
   * v0.53.0 (ADR 0073): elements dropped on a folder's arc (dragged from the
   * tree or the preview); absent (the switch off): nothing is dropped.
   */
  onDropOn?: (target: RingTarget, ids: string[]) => void;
}) {
  const [dropOver, setDropOver] = useState<string | null>(null);
  const module = useModule();
  const [depth, setDepth] = useState(() => clampDepth(readStored(DEPTH_KEY, 3)));
  const [by, setBy] = useState<RingsBy>(() => {
    const v = readStored<string>(BY_KEY, 'balanced');
    return v === 'size' || v === 'count' ? v : 'balanced';
  });
  /** « +N autres » opened (« Équilibré »): the list of its folders. */
  const [list, setList] = useState<RingArc | null>(null);
  const rings = useApi<RingsDto>(
    module.url(
      `/rings?root=${props.rootId}&rel=${encodeURIComponent(props.rel)}&depth=${depth}&by=${by}${props.showHidden ? '&hidden=1' : ''}`,
    ),
  );
  const reload = rings.reload;
  useEffect(() => reload(), [props.refreshKey, reload]);
  const data = rings.data;

  // A square that follows the window: the width given, at most the height left.
  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(480);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => {
      const top = el.getBoundingClientRect().top;
      const room = Math.max(280, window.innerHeight - Math.max(top, 0) - 70);
      setSize(Math.floor(Math.max(260, Math.min(el.clientWidth, room))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const shown = data ? clampDepth(data.depth) : depth;
  const geo = useMemo(() => ringGeometry(size, shown), [size, shown]);
  const { r0 } = geo;
  const balanced = data?.by === 'balanced';
  const font = balanced ? RING_FONT : Math.max(10, Math.min(13, size / 50));

  // « Équilibré »: laid out again for the map's real size (the route's arcs are for 640 px).
  const arcs = useMemo(
    () =>
      data?.by === 'balanced' && data.tree
        ? buildBalancedRings(data.tree, geo)
        : (data?.arcs ?? []),
    [data, geo],
  );
  // The list closes by itself when the map changes (its arc is no longer drawn).
  const shownList = list && arcs.includes(list) ? list : null;
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [hover, setHover] = useState<{ arc: RingArc; x: number; y: number } | null>(null);
  const focused = arcs.find((a) => a.key === focusKey) ?? null;

  // A click waits a moment: a double-click opens the folder's view instead.
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (clickTimer.current) clearTimeout(clickTimer.current);
    },
    [],
  );
  const enter = useCallback(
    (arc: RingArc) => {
      if (arc.kind === 'dir') props.onCenter(arc.rel);
      else if (arc.members) setList(arc);
      else props.onOpenFolder(arc.rel);
    },
    [props],
  );
  const onArcClick = (arc: RingArc) => {
    setFocusKey(arc.key);
    if (clickTimer.current) clearTimeout(clickTimer.current);
    clickTimer.current = setTimeout(() => enter(arc), 220);
  };
  const onArcDouble = (arc: RingArc) => {
    if (clickTimer.current) clearTimeout(clickTimer.current);
    if (arc.members) return;
    props.onOpenFolder(arc.rel);
  };
  const up = () => {
    if (data?.parentRel !== null && data?.parentRel !== undefined) props.onCenter(data.parentRel);
  };

  // Keyboard: ← → along a ring, ↑ toward the center, ↓ outward, Entrée enters, Retour arrière goes up.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!arcs.length) return;
    const cur = focused ?? null;
    let next: RingArc | undefined;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const same = arcs.filter((a) => a.depth === (cur?.depth ?? 1));
      const i = cur ? same.indexOf(cur) : -1;
      const step = e.key === 'ArrowRight' ? 1 : -1;
      next = same[(i + step + same.length) % same.length];
    } else if (e.key === 'ArrowDown') {
      next = cur ? arcs.find((a) => a.parent === cur.key) : arcs[0];
    } else if (e.key === 'ArrowUp') {
      next = cur?.parent ? arcs.find((a) => a.key === cur.parent) : undefined;
      if (cur && !cur.parent) {
        setFocusKey(null);
        e.preventDefault();
        return;
      }
    } else if (e.key === 'Enter') {
      if (cur) enter(cur);
      else up();
      e.preventDefault();
      return;
    } else if (e.key === 'Backspace') {
      up();
      e.preventDefault();
      return;
    } else return;
    e.preventDefault();
    if (next) setFocusKey(next.key);
  };
  const target: RingTarget = focused
    ? {
        id: focused.id,
        rel: focused.rel,
        kind: focused.kind,
        name: focused.name,
        favorite: focused.favorite === true,
      }
    : hover
      ? {
          id: hover.arc.id,
          rel: hover.arc.rel,
          kind: hover.arc.kind,
          name: hover.arc.name,
          favorite: hover.arc.favorite === true,
        }
      : { id: null, rel: props.rel, kind: 'center', name: data?.name };

  const menu = props.bindMenu(() => props.menuOf(target), 'Dossier');
  const visual = `${data?.rootId}:${data?.rel}:${data?.by}:${data?.depth}`;

  return (
    <div className="fichiers-rings">
      <div className="fichiers-rings__bar">
        <div className="fichiers-switch" role="group" aria-label="Découpage des arcs">
          {MODES.map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={by === k}
              className={by === k ? 'is-active' : ''}
              onClick={() => {
                setBy(k);
                store(BY_KEY, k);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="fichiers-rings__depth">
          Niveaux
          <select
            value={depth}
            onChange={(e) => {
              const d = clampDepth(Number(e.target.value));
              setDepth(d);
              store(DEPTH_KEY, d);
            }}
          >
            {[2, 3, 4].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <Button small variant="secondary" onClick={() => props.onOpenFolder(props.rel)}>
          <Icon name="folder" /> Ouvrir le dossier
        </Button>
      </div>
      {rings.error && <ErrorMessage>{rings.error}</ErrorMessage>}
      <div
        ref={stage}
        className="fichiers-rings__stage"
        tabIndex={0}
        role="group"
        aria-label={`Carte en anneaux de ${data?.name ?? 'ce dossier'}`}
        aria-describedby="fichiers-rings-help"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && shownList) {
            setList(null);
            e.preventDefault();
            return;
          }
          onKey(e);
          menu.onKeyDown(e);
        }}
        onContextMenu={menu.onContextMenu}
        onTouchStart={menu.onTouchStart}
        onTouchMove={menu.onTouchMove}
        onTouchEnd={menu.onTouchEnd}
        onTouchCancel={menu.onTouchCancel}
        onClickCapture={menu.onClickCapture}
        onBlur={() => setFocusKey(null)}
        style={{ height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}
          className="fichiers-rings__svg"
          aria-hidden="true"
        >
          <defs>
            <pattern
              id="fichiers-rings-hatch"
              width="7"
              height="7"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="7" className="fichiers-rings__hatch" />
            </pattern>
          </defs>
          <g key={visual} className="fichiers-rings__arcs">
            {arcs.map((a) => {
              const [ri, ro] = arcRadii(a, geo);
              const d = sector(a.start, a.end, ri, ro);
              const mid = (a.start + a.end) / 2;
              const rm = (ri + ro) / 2;
              // Along the ring when the arc is long, along the radius otherwise
              // (« Équilibré »: along the arc only when the whole name fits there).
              const along = rad(a.end - a.start) * rm - 10;
              const across = ro - ri - 10;
              const placed = balanced
                ? balancedLabel(a, geo)
                : (() => {
                    const t = along > across && ro - ri >= font + 6;
                    return {
                      tangent: t,
                      text: t
                        ? fitLabel(a.name, along, font)
                        : along + 10 >= font + 3
                          ? fitLabel(a.name, across, font)
                          : null,
                    };
                  })();
              const tangent = placed.tangent;
              const label = placed.text;
              const [x, y] = at(mid, rm);
              const rot = tangent
                ? mid > 90 && mid < 270
                  ? mid - 180
                  : mid
                : mid < 180
                  ? mid - 90
                  : mid + 90;
              return (
                <g
                  key={a.key}
                  className={`fichiers-rings__arc is-${a.kind}${a.key === focusKey ? ' is-focused' : ''}${dropOver === a.key ? ' is-target' : ''}`}
                  data-rel={a.rel}
                  data-kind={a.kind}
                  onDragOver={(e) => {
                    if (!props.onDropOn || !a.id || a.kind === 'files' || a.kind === 'others')
                      return;
                    if (!Array.from(e.dataTransfer.types).includes(DRAG_TYPE)) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setDropOver(a.key);
                  }}
                  onDragLeave={() => setDropOver((k) => (k === a.key ? null : k))}
                  onDrop={(e) => {
                    setDropOver(null);
                    const ids = e.dataTransfer.getData(DRAG_TYPE).split('\n').filter(Boolean);
                    if (!props.onDropOn || !a.id || !ids.length) return;
                    e.preventDefault();
                    props.onDropOn(
                      { id: a.id, rel: a.rel, kind: a.kind },
                      ids.filter((x) => x !== a.id),
                    );
                  }}
                  onClick={() => onArcClick(a)}
                  onDoubleClick={() => onArcDouble(a)}
                  onPointerMove={(e) => {
                    const box = stage.current?.getBoundingClientRect();
                    if (box) setHover({ arc: a, x: e.clientX - box.left, y: e.clientY - box.top });
                  }}
                  onPointerLeave={() => setHover((h) => (h?.arc.key === a.key ? null : h))}
                >
                  <path d={d} style={{ fill: arcFill(a) }} />
                  {(a.project || a.endOfRoute) && (
                    <path d={d} className="fichiers-rings__project" />
                  )}
                  {a.favorite &&
                    (() => {
                      // v0.53.5: the star of a favorite, at the inner edge of its arc.
                      const [sx, sy] = at(mid, ri + 9);
                      return (
                        <path
                          d={starPath(sx, sy, 6)}
                          className="fichiers-rings__star"
                          aria-hidden="true"
                        />
                      );
                    })()}
                  {label && (
                    <text
                      x={x}
                      y={y}
                      transform={`rotate(${rot} ${x} ${y})`}
                      textAnchor="middle"
                      dominantBaseline="central"
                      style={{ fill: arcInk(a), fontSize: font }}
                    >
                      {label}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
        {data && (
          <button
            type="button"
            className="fichiers-rings__center"
            style={{ width: r0 * 2 - 8, height: r0 * 2 - 8 }}
            onClick={up}
            disabled={data.parentRel === null}
            title={data.parentRel === null ? data.name : 'Remonter au dossier parent'}
          >
            <strong>{data.name}</strong>
            {balanced ? (
              <span>{data.ownFiles ? `${filesWord(data.ownFiles)} ici` : 'aucun fichier ici'}</span>
            ) : (
              <>
                <span>{filesWord(data.files)}</span>
                <span>{formatBytes(data.bytes)}</span>
              </>
            )}
            {data.parentRel !== null && (
              <span className="fichiers-rings__up">
                <Icon name="arrow-up" /> remonter
              </span>
            )}
          </button>
        )}
        {hover && (
          <div
            className="fichiers-rings__tip"
            style={{ left: Math.min(hover.x + 14, size - 220), top: hover.y + 14 }}
            role="presentation"
          >
            {arcText(hover.arc, balanced)}
          </div>
        )}
        {shownList?.members && (
          <div
            className="fichiers-rings__list"
            role="dialog"
            aria-label={`${shownList.grouped} autres dossiers`}
          >
            <div className="fichiers-rings__list-head">
              <strong>{shownList.grouped} autres dossiers</strong>
              <button
                type="button"
                className="fichiers-rings__list-close"
                onClick={() => setList(null)}
                aria-label="Fermer la liste"
              >
                <Icon name="close" />
              </button>
            </div>
            <ul>
              {shownList.members.map((m) => (
                <li key={m.rel}>
                  <button type="button" onClick={() => props.onCenter(m.rel)} title={m.name}>
                    <Icon name="folder" /> {m.name}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data && !arcs.length && (
          <p className="muted fichiers-rings__empty">Rien à montrer : ce dossier est vide.</p>
        )}
      </div>
      <p id="fichiers-rings-help" className="muted fichiers-rings__help">
        Clic : entrer · double-clic : ouvrir le dossier · centre : remonter · flèches : passer d’un
        arc à l’autre, Entrée, Retour arrière.
      </p>
      <p className="fichiers-sr" aria-live="polite">
        {focused ? arcText(focused, balanced) : ''}
      </p>
    </div>
  );
}
