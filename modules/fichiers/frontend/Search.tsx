// v0.52.2 (Expérimental, ADR 0071): « Chercher » on the Fichiers page — by
// name at once (every scanned folder), then in the content where « Lire aussi
// le contenu » is on, with an extract (MarkedText) and the page of a PDF. A
// result opens in the preview (at its page, the words marked when the reader
// can) or in its folder (« Afficher dans le dossier »). Read only.
import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  errorMessage,
  formatBytes,
  Gauge,
  Icon,
  JobCard,
  MarkedText,
  useApi,
  useJobs,
  useModule,
} from '@hub/sdk/frontend';
import { FAMILY_LABEL } from '../shared/labels';
import type { LabelValue } from '../shared/types';
import { kindFamilies } from '../shared/kinds';
import type {
  ContentHitDto,
  ContentSearchDto,
  ContentStateDto,
  NameHitDto,
  NameSearchDto,
  SearchFilters,
  UnreadDto,
} from '../shared/search';
import { searchQuery } from '../shared/search';
import { iconOfEntry, PreviewPane, readStored, SHOW_HIDDEN_KEY } from './Explorer';
import type { ExplorerFocus, PreviewEntry } from './Explorer';
import { ago } from './explorer-logic';
import { openTarget } from './open-entry';

/** What is opened in the preview: a result, at its page. */
export interface Opened {
  hit: NameHitDto;
  page?: number;
}

const MB = 1024 * 1024;

/** The filters: type, scanned folder, modification dates, size. */
function Filters(props: {
  value: SearchFilters;
  roots: { id: string; name: string }[];
  onChange: (f: SearchFilters) => void;
}) {
  const f = props.value;
  const set = (patch: Partial<SearchFilters>) => props.onChange({ ...f, ...patch });
  const mb = (v: string) => (v.trim() === '' ? undefined : Math.round(Number(v) * MB));
  const module = useModule();
  const labels = useApi<LabelValue[]>(module.url('/labels/values'));
  return (
    <div className="fichiers-search__filters">
      <label>
        <span className="small muted">Type</span>
        <select
          className="input"
          value={f.kind ?? ''}
          onChange={(e) => set({ kind: e.target.value || undefined })}
        >
          <option value="">Tous</option>
          {kindFamilies().map((k) => (
            <option key={k.family} value={k.family}>
              {k.family}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="small muted">Étiquette</span>
        <select
          className="input"
          value={f.labels?.[0] ?? ''}
          onChange={(e) => set({ labels: e.target.value ? [e.target.value] : undefined })}
        >
          <option value="">Toutes</option>
          {(labels.data ?? []).map((l) => (
            <option key={`${l.family}:${l.value}`} value={`${l.family}:${l.value}`}>
              {FAMILY_LABEL[l.family]} : {l.value}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="small muted">Dossier scanné</span>
        <select
          className="input"
          value={f.rootId ?? ''}
          onChange={(e) => set({ rootId: e.target.value || undefined })}
        >
          <option value="">Tous</option>
          {props.roots.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="small muted">Modifié depuis le</span>
        <input
          className="input"
          type="date"
          value={f.from ?? ''}
          onChange={(e) => set({ from: e.target.value || undefined })}
        />
      </label>
      <label>
        <span className="small muted">jusqu’au</span>
        <input
          className="input"
          type="date"
          value={f.to ?? ''}
          onChange={(e) => set({ to: e.target.value || undefined })}
        />
      </label>
      <label>
        <span className="small muted">Taille min. (Mo)</span>
        <input
          className="input fichiers-search__size"
          type="number"
          min={0}
          step="any"
          value={f.minSize === undefined ? '' : String(f.minSize / MB)}
          onChange={(e) => set({ minSize: mb(e.target.value) })}
        />
      </label>
      <label>
        <span className="small muted">max. (Mo)</span>
        <input
          className="input fichiers-search__size"
          type="number"
          min={0}
          step="any"
          value={f.maxSize === undefined ? '' : String(f.maxSize / MB)}
          onChange={(e) => set({ maxSize: mb(e.target.value) })}
        />
      </label>
    </div>
  );
}

/** One result: its icon, name, where it is; content results add their extracts. */
function ResultLine(props: {
  hit: NameHitDto | ContentHitDto;
  active: boolean;
  onOpen: (page?: number) => void;
}) {
  const h = props.hit;
  const hits = 'hits' in h ? h.hits : [];
  const pdf = h.ext === 'pdf';
  return (
    <li className={`fichiers-hit${props.active ? ' is-active' : ''}`}>
      <button
        type="button"
        className="fichiers-hit__main"
        onClick={() => props.onOpen(pdf && hits[0] ? Number(hits[0].part) : undefined)}
      >
        <Icon name={iconOfEntry({ ...h, link: false, project: null })} />
        <span className="fichiers-hit__name">{h.name}</span>
        <span className="fichiers-hit__where small muted">
          {h.where}
          {h.onlineOnly ? ' · seulement sur OneDrive' : ''}
          {!h.dir && ` · ${formatBytes(h.size)}`}
          {h.mtime && ` · ${ago(h.mtime)}`}
        </span>
      </button>
      {hits.length > 0 && (
        <ul className="fichiers-hit__extracts">
          {hits.map((x, i) => (
            <li key={`${x.part}-${i}`}>
              <button
                type="button"
                className="fichiers-hit__extract"
                onClick={() => props.onOpen(pdf ? Number(x.part) : undefined)}
              >
                {pdf && <span className="badge">page {x.part}</span>}
                <MarkedText className="small" text={x.snippet} />
              </button>
            </li>
          ))}
          {'partCount' in h && h.partCount > hits.length && (
            <li className="small muted">
              … et {h.partCount - hits.length} autre(s) page(s) avec ces mots
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

/**
 * The search: the field (at the top of the page), the filters, the results
 * (names, then content) and the preview of the result opened.
 */
export function SearchPanel(props: {
  query: string;
  onQuery: (q: string) => void;
  /** A result to open at once (Ctrl+K: `open`, `page`). */
  initial: { id: string; page?: number } | null;
  roots: { id: string; name: string }[];
  onShowInFolder: (focus: Omit<ExplorerFocus, 'key'>) => void;
}) {
  const module = useModule();
  const [text, setText] = useState(props.query);
  const [filters, setFilters] = useState<SearchFilters>({});
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  const showHidden = readStored(SHOW_HIDDEN_KEY, false);
  const tools = useApi<{ vscode: boolean }>(module.url('/tools'));

  // The field follows the address (Ctrl+K), the address follows the field (after a pause).
  const [shownQuery, setShownQuery] = useState(props.query);
  if (props.query !== shownQuery) {
    setShownQuery(props.query);
    setText(props.query);
  }
  const onQuery = props.onQuery;
  useEffect(() => {
    if (text === props.query) return;
    const t = setTimeout(() => onQuery(text.trim()), 180);
    return () => clearTimeout(t);
  }, [text, props.query, onQuery]);

  const q = props.query;
  const qs = q ? searchQuery(q, { ...filters, hidden: showHidden }) : null;
  const names = useApi<NameSearchDto>(qs ? module.url(`/search/names?${qs}`) : null);
  const content = useApi<ContentSearchDto>(qs ? module.url(`/search/content?${qs}`) : null);
  const byName = useMemo(() => new Set(names.data?.results.map((r) => r.id)), [names.data]);
  // In the content: the files not already listed by name (their extract added to them).
  const extracts = useMemo(
    () => new Map((content.data?.results ?? []).map((r) => [r.id, r])),
    [content.data],
  );
  const onlyContent = (content.data?.results ?? []).filter((r) => !byName.has(r.id));

  // Ctrl+K: the result asked opened at once.
  const initial = props.initial;
  useEffect(() => {
    if (!initial) return;
    let live = true;
    module.api
      .get<NameHitDto>(`/entries/${initial.id}/hit`)
      .then((hit) => live && setOpened({ hit, page: initial.page }))
      .catch((err: unknown) => live && setError(errorMessage(err)));
    return () => {
      live = false;
    };
  }, [initial, module.api]);

  const open = (hit: NameHitDto, page?: number) => {
    if (hit.dir) {
      props.onShowInFolder({
        rootId: hit.rootId,
        rel: hit.parentRel,
        name: hit.name,
      });
      return;
    }
    setOpened({ hit, page });
  };
  const previewOf = (h: NameHitDto): PreviewEntry => ({
    id: h.id,
    name: h.name,
    ext: h.ext,
    size: h.size,
    mtime: h.mtime,
    onlineOnly: h.onlineOnly,
  });

  return (
    <div className="fichiers-search">
      <div className="fichiers-search__bar">
        <Icon name="search" />
        <input
          className="input fichiers-search__input"
          type="search"
          placeholder="Chercher un fichier par son nom (ou dans son contenu, là où il est lu)…"
          aria-label="Chercher dans les fichiers"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onQuery(text.trim());
          }}
        />
        {q && (
          <Button small variant="secondary" onClick={() => onQuery('')}>
            Effacer
          </Button>
        )}
      </div>
      {q && <Filters value={filters} roots={props.roots} onChange={setFilters} />}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {q && (
        <div className={`fichiers-search__body${opened ? ' has-preview' : ''}`}>
          <div className="fichiers-search__results">
            <h3 className="fichiers-h2">
              Par nom
              {names.data && (
                <span className="small muted">
                  {' '}
                  · {names.data.results.length}
                  {names.data.more ? '+' : ''} résultat(s), {Math.round(names.data.ms)} ms
                </span>
              )}
            </h3>
            {names.error && <ErrorMessage>{names.error}</ErrorMessage>}
            {names.data && !names.data.results.length && (
              <p className="muted">Aucun nom ne contient ces mots.</p>
            )}
            <ul className="fichiers-hits">
              {(names.data?.results ?? []).map((h) => (
                <ResultLine
                  key={h.id}
                  hit={extracts.get(h.id) ?? h}
                  active={opened?.hit.id === h.id}
                  onOpen={(page) => open(h, page)}
                />
              ))}
            </ul>
            {names.data?.more && (
              <p className="small muted">
                Seuls les 200 premiers sont affichés : précise la recherche ou un filtre.
              </p>
            )}
            <h3 className="fichiers-h2">
              Dans le contenu
              {content.data?.enabled && (
                <span className="small muted">
                  {' '}
                  · {content.data.results.length} fichier(s), {Math.round(content.data.ms)} ms
                </span>
              )}
            </h3>
            {content.error && <ErrorMessage>{content.error}</ErrorMessage>}
            {content.data && !content.data.enabled && (
              <p className="muted">
                Le contenu n’est lu dans aucun dossier : allume « Lire aussi le contenu » plus bas
                (dossier par dossier).
              </p>
            )}
            {content.data?.enabled && !onlyContent.length && (
              <p className="muted">
                {content.data.results.length
                  ? 'Les fichiers trouvés dans le contenu sont déjà listés par nom ci-dessus.'
                  : 'Aucun fichier lu ne contient ces mots.'}
              </p>
            )}
            <ul className="fichiers-hits">
              {onlyContent.map((h) => (
                <ResultLine
                  key={h.id}
                  hit={h}
                  active={opened?.hit.id === h.id}
                  onOpen={(page) => open(h, page)}
                />
              ))}
            </ul>
          </div>
          {opened && (
            <PreviewPane
              key={`${opened.hit.id}:${opened.page ?? ''}`}
              entry={previewOf(opened.hit)}
              locate={{ page: opened.page, query: q }}
              onOpen={(e, options) =>
                void openTarget(module.api, e, {
                  vscode: tools.data?.vscode ?? false,
                  download: options?.download,
                  preview: () => undefined,
                }).catch((err: unknown) => setError(errorMessage(err)))
              }
              onReveal={(e) =>
                void module.api
                  .post(`/entries/${e.id}/reveal`, {})
                  .catch((err: unknown) => setError(errorMessage(err)))
              }
              onShowInFolder={() =>
                props.onShowInFolder({
                  rootId: opened.hit.rootId,
                  rel: opened.hit.parentRel,
                  name: opened.hit.name,
                })
              }
              onClose={() => setOpened(null)}
            />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * « Lire aussi le contenu »: per scanned folder (OFF by default), the gauge
 * « X fichiers lus sur Y », the reading task, the files not read and why.
 */
export function ContentPanel(props: { refreshKey: number }) {
  const module = useModule();
  const state = useApi<ContentStateDto>(module.url('/content'));
  const [showUnread, setShowUnread] = useState(false);
  const unread = useApi<UnreadDto[]>(showUnread ? module.url('/content/unread') : null);
  const { jobs, cancel } = useJobs(module.manifest.id);
  const [error, setError] = useState<string | null>(null);
  const reload = state.reload;
  useEffect(() => reload(), [props.refreshKey, reload]);
  const data = state.data;
  if (!data) return null;
  const job = data.jobId ? jobs.find((j) => j.id === data.jobId) : undefined;
  const on = data.roots.filter((r) => r.enabled);
  const total = on.reduce((n, r) => n + r.total, 0);
  const done = on.reduce((n, r) => n + r.done, 0);
  const notRead = on.reduce((n, r) => n + r.unread, 0);

  const toggle = (id: string, value: boolean) =>
    void module.api
      .put(`/roots/${id}/content`, { on: value })
      .then(() => state.reload())
      .catch((err: unknown) => setError(errorMessage(err)));

  return (
    <Card title="Lire aussi le contenu (Expérimental)">
      <p className="muted small">
        Pour chercher dans le texte des fichiers (PDF, Word, PowerPoint, Excel, texte, code),
        dossier par dossier : éteint par défaut. Le texte lu va dans la base de ToolBox, jamais à
        côté des fichiers ; rien n’est écrit dans tes dossiers. Un fichier « seulement sur OneDrive
        » n’est jamais lu (ni téléchargé). Pas de reconnaissance de texte dans les images.
      </p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="fichiers-content">
        {on.length > 0 && (
          <Gauge
            value={total ? done / total : 1}
            label={`${done} / ${total}`}
            sub="fichiers lus"
            size={104}
          />
        )}
        <div className="fichiers-content__main">
          <ul className="fichiers-roots__list">
            {data.roots.map((r) => (
              <li key={r.id} className="fichiers-root">
                <label className="fichiers-content__switch">
                  <input
                    type="checkbox"
                    checked={r.enabled}
                    onChange={(e) => toggle(r.id, e.target.checked)}
                  />
                  <strong>{r.name}</strong>
                </label>
                <span className="small muted">
                  {r.enabled
                    ? `${r.done} fichier(s) lu(s) sur ${r.total}${r.total > r.done ? `, ${r.total - r.done} restant(s)` : ''}${r.unread ? `, ${r.unread} non lu(s)` : ''}`
                    : 'Contenu non lu'}
                </span>
              </li>
            ))}
          </ul>
          {on.length > 0 && (
            <p className="small">
              {data.paused
                ? 'En pause (« Mettre le suivi en pause » dans les Réglages) : la lecture reprendra ensuite.'
                : data.waitingForScan
                  ? 'En attente de la fin du scan.'
                  : total > done
                    ? `${total - done} fichier(s) restant(s), les plus récents d’abord.`
                    : 'Tout est lu.'}
            </p>
          )}
          {job && <JobCard job={job} onCancel={(id) => void cancel(id)} />}
          {notRead > 0 && (
            <Button small variant="secondary" onClick={() => setShowUnread((v) => !v)}>
              {showUnread ? 'Masquer' : 'Voir'} les fichiers non lus ({notRead})
            </Button>
          )}
          {showUnread && unread.data && (
            <ul className="fichiers-unread">
              {unread.data.map((u) => (
                <li key={u.id}>
                  <code className="small">{u.path}</code>
                  <span className="small muted">
                    {u.label}
                    {u.reason && (u.status === 'error' || u.status === 'password')
                      ? ` (${u.reason})`
                      : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data.roots.length === 0 && <EmptyState title="Aucun dossier scanné." />}
        </div>
      </div>
    </Card>
  );
}
