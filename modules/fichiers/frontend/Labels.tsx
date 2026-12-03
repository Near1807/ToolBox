// v0.52.4 (Expérimental, ADR 0072): the labels on the screen — a label's chip
// (its family's colour; « héritée de … » outlined; a proposal dotted, with its
// reason on hover), the editor (add, remove with « Annuler », copy / paste,
// proposals accepted or refused in one click), the pills of a folder view,
// the « Étiquettes » page (families, values, files, « Étiquettes en
// attente »), and the inside of a project or a « Fin de route ». Every label
// lives in ToolBox's base: nothing is written in the files.
import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { FilterPill } from '@hub/sdk/atelier';
import {
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  errorMessage,
  formatBytes,
  Icon,
  Page,
  useApi,
  useModule,
} from '@hub/sdk/frontend';
import { familyToken } from '../shared/colors';
import { fold } from '../shared/deduce';
import { facetsOf, type FacetSelection } from '../shared/facets';
import {
  addOps,
  EDITABLE_FAMILIES,
  FAMILY_LABEL,
  labelKey,
  removeOps,
  type LabelOp,
} from '../shared/labels';
import type {
  EntryLabelsDto,
  InsideDto,
  LabelFilesDto,
  LabelPendingDto,
  LabelSummaryDto,
} from '../shared/scan-types';
import type { NameSearchDto } from '../shared/search';
import { LABEL_FAMILIES, type LabelDto, type LabelFamily, type LabelValue } from '../shared/types';

const CLIPBOARD_KEY = 'toolbox.fichiers.labelClipboard';

/** The labels copied (« Copier les étiquettes »), kept on this PC. */
export function readClipboard(): LabelValue[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLIPBOARD_KEY) ?? '[]') as LabelValue[];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
export function writeClipboard(labels: readonly LabelValue[]): void {
  try {
    localStorage.setItem(
      CLIPBOARD_KEY,
      JSON.stringify(labels.map((l) => ({ family: l.family, value: l.value }))),
    );
  } catch {
    // Not kept: nothing to paste later.
  }
}

/** One label: its family's colour; inherited outlined, proposed dotted (reason on hover). */
export function LabelChip(props: {
  label: LabelDto;
  onRemove?: () => void;
  onAccept?: () => void;
  onRefuse?: () => void;
}) {
  const l = props.label;
  const title =
    l.origin === 'guessed'
      ? `Proposé : ${l.reason ?? ''}`
      : l.origin === 'default'
        ? (l.reason ?? 'héritée')
        : `${FAMILY_LABEL[l.family]} (choisi par toi)`;
  return (
    <span
      className={`fichiers-label fichiers-label--${l.origin}`}
      style={{ '--label-color': familyToken(l.family) } as React.CSSProperties}
      title={title}
    >
      {l.family !== 'free' && (
        <span className="fichiers-label__family">{FAMILY_LABEL[l.family]}</span>
      )}
      {l.value}
      {props.onAccept && (
        <button
          type="button"
          className="fichiers-label__btn"
          aria-label={`Accepter ${l.value}`}
          title="Accepter (devient « choisi »)"
          onClick={props.onAccept}
        >
          <Icon name="check" />
        </button>
      )}
      {props.onRefuse && (
        <button
          type="button"
          className="fichiers-label__btn"
          aria-label={`Refuser ${l.value}`}
          title="Refuser (ne sera plus proposé ici)"
          onClick={props.onRefuse}
        >
          <Icon name="close" />
        </button>
      )}
      {props.onRemove && (
        <button
          type="button"
          className="fichiers-label__btn"
          aria-label={`Retirer ${l.value}`}
          title={l.origin === 'default' ? 'Retirer pour cet élément seulement' : 'Retirer'}
          onClick={props.onRemove}
        >
          <Icon name="close" />
        </button>
      )}
    </span>
  );
}

/** The labels of a row (a few, then « +N »). */
export function LabelChips(props: { labels: readonly LabelDto[]; max?: number }) {
  const max = props.max ?? 3;
  if (!props.labels.length) return null;
  const rest = props.labels.length - max;
  return (
    <span className="fichiers-labels">
      {props.labels.slice(0, max).map((l) => (
        <LabelChip key={labelKey(l)} label={l} />
      ))}
      {rest > 0 && (
        <span
          className="fichiers-label fichiers-label--more"
          title={props.labels
            .slice(max)
            .map((l) => l.value)
            .join(', ')}
        >
          +{rest}
        </span>
      )}
    </span>
  );
}

/** What the editor changes the labels of. */
export interface Labelled {
  id: string;
  name: string;
  labels: LabelDto[];
}

/**
 * The editor of one element's labels (with its proposals) or of several
 * (the labels they all carry). Every change answers « Annuler » (`onUndo`).
 */
export function LabelEditor(props: {
  entries: readonly Labelled[];
  onChanged: () => void;
  onUndo: (message: string, undo: LabelOp[]) => void;
}) {
  const module = useModule();
  const single = props.entries.length === 1 ? props.entries[0]! : null;
  const details = useApi<EntryLabelsDto>(single ? module.url(`/labels/entry/${single.id}`) : null);
  const used = useApi<LabelValue[]>(module.url('/labels/values'));
  const [family, setFamily] = useState<LabelFamily>('free');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [clip, setClip] = useState(() => readClipboard());

  // The labels shown: one element's (fresh), or those every element carries.
  const labels: LabelDto[] = useMemo(() => {
    if (single) return details.data?.labels ?? single.labels;
    const [first, ...rest] = props.entries;
    if (!first) return [];
    return first.labels.filter((l) =>
      rest.every((e) => e.labels.some((x) => labelKey(x) === labelKey(l))),
    );
  }, [single, details.data, props.entries]);

  const reloadDetails = details.reload;
  const send = async (ops: LabelOp[], message: string) => {
    try {
      setError(null);
      if (!ops.length) return;
      const r = await module.api.post<{ undo: LabelOp[] }>('/labels/apply', { ops });
      if (r.undo.length) props.onUndo(message, r.undo);
      reloadDetails();
      used.reload();
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const many = props.entries.length > 1 ? ` sur ${props.entries.length} éléments` : '';
  const add = (l: LabelValue) =>
    send(
      props.entries.flatMap((e) => addOps(e.id, l)),
      `Étiquette « ${l.value} » ajoutée${many}.`,
    );
  const remove = (l: LabelDto) =>
    send(
      props.entries.flatMap((e) => {
        const own = e.id === single?.id ? labels : e.labels;
        const carried = own.find((x) => labelKey(x) === labelKey(l));
        return carried ? removeOps(e.id, carried) : [];
      }),
      l.origin === 'default'
        ? `« ${l.value} » retirée pour cet élément seulement (le dossier la garde).`
        : `Étiquette « ${l.value} » retirée${many}.`,
    );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const v = value.trim();
    if (!v) return;
    setValue('');
    void add({ family, value: v });
  };
  const suggestions = (used.data ?? []).filter((u) => u.family === family).map((u) => u.value);
  const attached = details.data?.attached;

  return (
    <div className="fichiers-label-editor">
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="fichiers-labels fichiers-labels--wrap">
        {labels.length ? (
          labels.map((l) => (
            <LabelChip key={labelKey(l)} label={l} onRemove={() => void remove(l)} />
          ))
        ) : (
          <span className="muted small">Aucune étiquette.</span>
        )}
      </div>
      {single && (details.data?.proposals.length ?? 0) > 0 && (
        <div className="fichiers-labels fichiers-labels--wrap" aria-label="Propositions">
          <span className="muted small">Proposé :</span>
          {details.data!.proposals.map((p) => (
            <LabelChip
              key={labelKey(p)}
              label={p}
              onAccept={() => void add({ family: p.family, value: p.value })}
              onRefuse={() =>
                void send(
                  [{ entryId: single.id, family: p.family, value: p.value, op: 'refuse' }],
                  `Proposition « ${p.value} » refusée.`,
                )
              }
            />
          ))}
        </div>
      )}
      <form className="fichiers-label-editor__add" onSubmit={submit}>
        <select
          className="input"
          value={family}
          aria-label="Famille"
          onChange={(e) => setFamily(e.target.value as LabelFamily)}
        >
          {EDITABLE_FAMILIES.map((f) => (
            <option key={f} value={f}>
              {FAMILY_LABEL[f]}
            </option>
          ))}
        </select>
        <input
          className="input"
          value={value}
          list="fichiers-label-values"
          placeholder="Ajouter une étiquette"
          aria-label="Valeur de l’étiquette"
          onChange={(e) => setValue(e.target.value)}
        />
        <datalist id="fichiers-label-values">
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <Button small type="submit" disabled={!value.trim()}>
          Ajouter
        </Button>
      </form>
      <div className="fichiers-label-editor__tools">
        <Button
          small
          variant="secondary"
          disabled={!labels.length}
          onClick={() => {
            writeClipboard(labels);
            setClip(readClipboard());
          }}
        >
          Copier les étiquettes
        </Button>
        <Button
          small
          variant="secondary"
          disabled={!clip.length}
          title={clip.map((c) => c.value).join(', ')}
          onClick={() =>
            void send(
              props.entries.flatMap((e) => clip.flatMap((l) => addOps(e.id, l))),
              `${clip.length} étiquette(s) collée(s)${many}.`,
            )
          }
        >
          Coller{clip.length ? ` (${clip.length})` : ''}
        </Button>
      </div>
      {attached && (
        <p className="muted small">
          Rattachée après un déplacement ({attached.how}) : avant, {attached.oldPath}
        </p>
      )}
    </div>
  );
}

/** The pills above a folder view: AND between families, OR inside one, with counts. */
export function LabelPills(props: {
  items: readonly { labels: readonly LabelDto[] }[];
  value: FacetSelection;
  onChange: (s: FacetSelection) => void;
}) {
  const facets = facetsOf(props.items, props.value);
  if (!facets.length) return null;
  const toggle = (key: LabelFamily, v: string) => {
    const now = props.value[key] ?? [];
    const on = now.some((x) => fold(x) === fold(v));
    props.onChange({
      ...props.value,
      [key]: on ? now.filter((x) => fold(x) !== fold(v)) : [...now, v],
    });
  };
  const any = Object.values(props.value).some((v) => v?.length);
  return (
    <div className="fichiers-pills" role="group" aria-label="Filtrer par étiquette">
      {facets.map((f) => (
        <span key={f.key} className="fichiers-pills__family">
          <span className="small muted">{FAMILY_LABEL[f.key]}</span>
          {f.values.map((v) => (
            <FilterPill
              key={v.value}
              label={v.value}
              count={v.count}
              on={v.on}
              dot={familyToken(f.key)}
              onClick={() => toggle(f.key, v.value)}
            />
          ))}
        </span>
      ))}
      {any && (
        <Button small variant="secondary" onClick={() => props.onChange({})}>
          Tout afficher
        </Button>
      )}
    </div>
  );
}

/** The inside of a project or a « Fin de route »: inner tree, README, Git read only. */
export function InsideView(props: { id: string; project: boolean; onOpen: (rel: string) => void }) {
  const module = useModule();
  const inside = useApi<InsideDto>(module.url(`/inside/${props.id}`));
  const d = inside.data;
  return (
    <details className="fichiers-inside" open>
      <summary>
        <Icon name={props.project ? 'package' : 'brick-wall'} />{' '}
        {props.project ? 'Intérieur du projet' : 'Intérieur (fin de route)'}
      </summary>
      {inside.error && <ErrorMessage>{inside.error}</ErrorMessage>}
      {d && (
        <div className="fichiers-inside__body">
          <div>
            <h4>Dossiers</h4>
            <ul className="fichiers-inside__tree">
              {d.tree.slice(1).map((t) => (
                <li key={t.rel} style={{ paddingLeft: `${(t.depth - 1) * 14}px` }}>
                  {t.setAside ? (
                    <span
                      className="muted"
                      title="Dossier recréable (dépendances, cache, .git…) : replié, jamais parcouru"
                    >
                      <Icon name="folder" /> {t.name} <span className="fichiers-kind">Replié</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="fichiers-linklike"
                      onClick={() => props.onOpen(t.rel)}
                    >
                      <Icon name="folder" /> {t.name}
                    </button>
                  )}
                  {t.files > 0 && <span className="muted small"> · {t.files} fichier(s)</span>}
                </li>
              ))}
              {d.tree.length <= 1 && <li className="muted">Aucun sous-dossier.</li>}
            </ul>
          </div>
          {props.project && (
            <div>
              <h4>Git (lecture seule)</h4>
              {!d.git && <p className="muted small">Pas de dépôt Git lisible.</p>}
              {d.git && 'unavailable' in d.git && (
                <p className="muted small">{d.git.unavailable}</p>
              )}
              {d.git && !('unavailable' in d.git) && (
                <dl className="fichiers-inside__git">
                  <dt>Branche</dt>
                  <dd>{d.git.branch ?? 'détachée'}</dd>
                  <dt>Dernier commit</dt>
                  <dd>
                    {d.git.commit
                      ? `${d.git.commit.message || '(sans message)'} · ${d.git.commit.hash}${
                          d.git.commit.date
                            ? ` · ${new Date(d.git.commit.date).toLocaleString('fr-FR')}`
                            : ''
                        }`
                      : 'aucun'}
                  </dd>
                  <dt>Non commité</dt>
                  <dd>
                    {d.git.changes
                      ? `${d.git.changes.modified} modifié(s), ${d.git.changes.deleted} supprimé(s), ${d.git.changes.untracked} nouveau(x)`
                      : 'non détecté'}
                  </dd>
                </dl>
              )}
            </div>
          )}
          {d.readme && (
            <div className="fichiers-inside__readme">
              <h4>{d.readme.name}</h4>
              {'text' in d.readme ? (
                <pre>{d.readme.text}</pre>
              ) : (
                <p className="muted small">{d.readme.unavailable}</p>
              )}
            </div>
          )}
        </div>
      )}
    </details>
  );
}

/** A « Étiquettes en attente » line: « Rattacher à… » (a candidate or a file found by name) or « Oublier ». */
function PendingLine(props: {
  p: LabelPendingDto;
  onDone: () => void;
  onError: (e: string) => void;
}) {
  const module = useModule();
  const { p } = props;
  const [q, setQ] = useState('');
  const found = useApi<NameSearchDto>(
    q.trim().length >= 2
      ? module.url(`/search/names?${new URLSearchParams({ q: q.trim() }).toString()}`)
      : null,
  );
  const run = async (task: () => Promise<unknown>) => {
    try {
      await task();
      props.onDone();
    } catch (err) {
      props.onError(errorMessage(err));
    }
  };
  const attach = (id: string) =>
    void run(() => module.api.post(`/labels/pending/${p.id}/attach`, { entryId: id }));
  const others = (found.data?.results ?? []).filter((r) => r.dir === p.dir).slice(0, 8);
  return (
    <li className="fichiers-pending">
      <div>
        <strong>{p.name}</strong> <span className="muted small">— avant : {p.oldPath}</span>
      </div>
      <div className="fichiers-labels fichiers-labels--wrap">
        {p.labels.map((l) => (
          <LabelChip key={labelKey(l)} label={{ ...l, origin: 'chosen', reason: null }} />
        ))}
      </div>
      {p.candidates.length > 0 ? (
        <ul className="fichiers-pending__candidates">
          {p.candidates.map((c) => (
            <li key={c.id}>
              <code>{c.path}</code> <span className="muted small">{formatBytes(c.size)}</span>{' '}
              <Button small variant="secondary" onClick={() => attach(c.id)}>
                Rattacher à celui-ci
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">Aucun fichier ne lui ressemble pour l’instant.</p>
      )}
      <div className="fichiers-pending__actions">
        <input
          className="input"
          value={q}
          placeholder="Rattacher à… (chercher par nom)"
          aria-label={`Rattacher ${p.name} à un fichier trouvé par son nom`}
          onChange={(e) => setQ(e.target.value)}
        />
        <Button
          small
          variant="danger"
          onClick={() => {
            if (
              !window.confirm(
                `Oublier les étiquettes de « ${p.name} » ? Elles ne seront plus montrées (rien n’est touché sur le disque).`,
              )
            )
              return;
            void run(() => module.api.post(`/labels/pending/${p.id}/forget`, {}));
          }}
        >
          Oublier
        </Button>
      </div>
      {others.length > 0 && (
        <ul className="fichiers-pending__candidates">
          {others.map((c) => (
            <li key={c.id}>
              <code>
                {c.where} › {c.name}
              </code>{' '}
              <Button small variant="secondary" onClick={() => attach(c.id)}>
                Rattacher ici
              </Button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** The « Étiquettes » page: families and values with their files, the labels waiting. */
export function LabelsPage() {
  const module = useModule();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const selection = params.getAll('l');
  const summary = useApi<LabelSummaryDto>(module.url('/labels/summary'));
  const pending = useApi<LabelPendingDto[]>(module.url('/labels/pending'));
  const qs = new URLSearchParams(selection.map((l) => ['l', l])).toString();
  const files = useApi<LabelFilesDto>(selection.length ? module.url(`/labels/files?${qs}`) : null);
  const [error, setError] = useState<string | null>(null);
  const toggle = (key: string) => {
    const now = selection.some((s) => fold(s) === fold(key))
      ? selection.filter((s) => fold(s) !== fold(key))
      : [...selection, key];
    setParams(new URLSearchParams(now.map((l) => ['l', l])), { replace: true });
  };
  const reloadAll = useCallback(() => {
    summary.reload();
    pending.reload();
    files.reload();
  }, [summary, pending, files]);
  const families = summary.data?.families ?? [];
  const showInFolder = (rootId: string, rel: string, name: string) =>
    navigate(`/m/fichiers?${new URLSearchParams({ root: rootId, rel, name }).toString()}`);

  return (
    <Page
      title="Étiquettes"
      subtitle="Tes étiquettes, dans tous les dossiers scannés. Elles vivent dans ToolBox, jamais dans les fichiers."
    >
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {(pending.data?.length ?? 0) > 0 && (
        <Card>
          <h3>Étiquettes en attente ({pending.data!.length})</h3>
          <p className="muted small">
            Leur fichier a disparu et ToolBox ne l’a pas retrouvé avec certitude. Elles sont gardées
            jusqu’à ta décision.
          </p>
          <ul className="fichiers-pending__list">
            {pending.data!.map((p) => (
              <PendingLine key={p.id} p={p} onDone={reloadAll} onError={setError} />
            ))}
          </ul>
        </Card>
      )}
      <Card>
        {!families.length && !summary.loading && (
          <EmptyState title="Aucune étiquette pour l’instant.">
            Clic droit sur un fichier ou un dossier, puis « Étiquettes… ».
          </EmptyState>
        )}
        {LABEL_FAMILIES.map((fam) => {
          const f = families.find((x) => x.family === fam);
          if (!f) return null;
          return (
            <div key={fam} className="fichiers-pills__family fichiers-pills__family--block">
              <span className="small muted">{FAMILY_LABEL[fam]}</span>
              {f.values.map((v) => {
                const key = `${fam}:${v.value}`;
                return (
                  <FilterPill
                    key={key}
                    label={v.value}
                    count={v.count}
                    dot={familyToken(fam)}
                    on={selection.some((s) => fold(s) === fold(key))}
                    title={
                      v.folders
                        ? `${v.folders} dossier(s) étiqueté(s) : leurs fichiers comptent`
                        : undefined
                    }
                    onClick={() => toggle(key)}
                  />
                );
              })}
            </div>
          );
        })}
      </Card>
      {selection.length > 0 && (
        <Card>
          <h3>
            {files.data ? `${files.data.total} fichier(s)` : 'Fichiers'}
            <span className="muted small"> — ET entre familles, OU dans une famille</span>
          </h3>
          {files.error && <ErrorMessage>{files.error}</ErrorMessage>}
          <ul className="fichiers-label-files">
            {(files.data?.files ?? []).map((h) => (
              <li key={h.id}>
                <Icon name="file" /> <strong>{h.name}</strong>{' '}
                <span className="muted small">{h.where}</span>{' '}
                <Button
                  small
                  variant="secondary"
                  onClick={() => showInFolder(h.rootId, h.parentRel, h.name)}
                >
                  Afficher dans le dossier
                </Button>
              </li>
            ))}
          </ul>
          {files.data && files.data.total > files.data.files.length && (
            <p className="muted small">Les {files.data.files.length} plus récents sont affichés.</p>
          )}
        </Card>
      )}
    </Page>
  );
}

/** Keeps a selection of pills when the folder changes only if still useful (reset otherwise). */
export function usePills(resetKey: string): [FacetSelection, (s: FacetSelection) => void] {
  const [state, setState] = useState<{ key: string; value: FacetSelection }>({
    key: resetKey,
    value: {},
  });
  return [state.key === resetKey ? state.value : {}, (value) => setState({ key: resetKey, value })];
}
