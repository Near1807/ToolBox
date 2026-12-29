// One répartition: the day (proposal + units to check, « Lancer un timer »),
// the overall state and its alerts, the budgets, the days to come, the
// history (automatic checks with « Annuler ») and its settings. Checking a
// unit is one click, undone by « Annuler ». Not a timetable: nothing here
// has an hour.
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  Button,
  Card,
  ErrorMessage,
  errorMessage,
  Icon,
  Lent,
  Page,
  UndoToast,
  useApi,
  useModule,
} from '@hub/sdk/frontend';
import { addDays } from '@hub/sdk/dates';
import type { TimerLaunchProps } from '../../timer/contract';
import { unitsLabel, type PlanView } from '../shared/engine';
import type { HistoryEntry, RepartitionFile } from '../shared/types';
import {
  DefinitionForm,
  formOf,
  inputOf,
  PreviewBox,
  usePreview,
  type FormState,
} from './CreatePage';

/** What GET /r/:id answers. */
interface Dto {
  file: RepartitionFile;
  view: PlanView;
  start: { budgets: Record<string, number>; total: number; libre: number; erreur: string | null };
  timer: boolean;
  subjects: Record<string, string>;
}

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('fr-BE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

export function RepartitionPage() {
  const { id = '' } = useParams();
  const module = useModule();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useApi<Dto>(module.url(`/r/${id}`));
  const [undo, setUndo] = useState<{ message: string; run: () => Promise<unknown> } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState<FormState | null>(null);
  const [blocks, setBlocks] = useState<Record<string, number>>({});

  if (error)
    return (
      <Page title="Répartition">
        <ErrorMessage>{error}</ErrorMessage>
      </Page>
    );
  if (!data)
    return (
      <Page title="Répartition">
        <p className="muted">Chargement…</p>
      </Page>
    );
  const { file, view } = data;
  const unit = file.uniteMinutes;
  const today = view.aujourdhui;
  const lastOpen = today > file.fin ? file.fin : today;
  const asked = params.get('jour');
  const day = asked && asked >= file.debut && asked <= lastOpen ? asked : lastOpen;
  const past = day < today;
  const canCheck = view.phase !== 'avant' && day <= today;
  const nameOf = (poste: string) => file.postes.find((p) => p.id === poste)?.nom ?? 'poste retiré';

  const call = async (
    run: () => Promise<unknown>,
    message?: string,
    inverse?: () => Promise<unknown>,
  ) => {
    setProblem(null);
    try {
      await run();
      reload();
      if (message && inverse) setUndo({ message, run: inverse });
    } catch (e) {
      setProblem(errorMessage(e));
    }
  };
  const check = (poste: string) =>
    void call(async () => {
      const r = await module.api.post<{ checkId: string }>(`/r/${id}/check`, { poste, date: day });
      setUndo({
        message: `1 unité de « ${nameOf(poste)} » cochée`,
        run: () => module.api.post(`/r/${id}/uncheck`, { poste, date: day, checkId: r.checkId }),
      });
    });
  const uncheck = (poste: string) =>
    void call(
      () => module.api.post(`/r/${id}/uncheck`, { poste, date: day }),
      `1 unité de « ${nameOf(poste)} » décochée`,
      () => module.api.post(`/r/${id}/check`, { poste, date: day }),
    );
  const settings = (body: object) => void call(() => module.api.put(`/r/${id}/settings`, body));

  // The day shown: what was proposed (frozen for a past day) and what was done.
  const frozen = file.suivi.jours.find((j) => j.date === day);
  const coming = view.jours.find((j) => j.date === day);
  const proposedOf = (poste: string) =>
    past ? (frozen?.propose[poste] ?? 0) : (coming?.propose[poste] ?? 0);
  const doneOf = (poste: string) =>
    file.suivi.coches.filter((c) => c.poste === poste && c.date === day).length;
  const recentTimer = [...file.suivi.historique]
    .map((h, index) => ({ h, index }))
    .reverse()
    .find(({ h }) => h.type === 'timer' && !h.annule && h.unites > 0 && h.date === today);

  return (
    <Page
      title={file.nom}
      subtitle={`Du ${dayLabel(file.debut)} au ${dayLabel(file.fin)} · unité de ${unit} min · ${file.rattrapage}${file.suivi.archivee ? ' · archivée' : ''}`}
      actions={
        <Button variant="secondary" onClick={() => navigate(module.path())}>
          <Icon name="arrow-left" /> Répartitions
        </Button>
      }
    >
      {view.alertes.map((a) => (
        <div key={a.kind + a.texte} className={`rpt-alert rpt-alert--${a.kind}`} role="status">
          <Icon name={a.kind === 'avance' ? 'circle-check' : 'warning'} />
          <span>{a.texte}</span>
          {a.choix?.includes('recalcul') && (
            <Button small variant="secondary" onClick={() => settings({ rattrapage: 'recalcul' })}>
              Passer en recalcul
            </Button>
          )}
          {a.choix?.includes('retirer') && (
            <Button small variant="secondary" onClick={() => setEditing(formOf(file))}>
              Retirer quelque chose
            </Button>
          )}
        </div>
      ))}
      {recentTimer && recentTimer.h.type === 'timer' && (
        <div className="rpt-alert rpt-alert--avance" role="status">
          <Icon name="timer" />
          <span>
            {recentTimer.h.unites} unité{recentTimer.h.unites > 1 ? 's' : ''} de «{' '}
            {nameOf(recentTimer.h.poste)} » cochée
            {recentTimer.h.unites > 1 ? 's' : ''} par le Timer.
          </span>
          <Button
            small
            variant="secondary"
            onClick={() =>
              void call(() => module.api.post(`/r/${id}/history/${recentTimer.index}/undo`))
            }
          >
            Annuler
          </Button>
        </div>
      )}
      {problem && <ErrorMessage>{problem}</ErrorMessage>}

      {editing ? (
        <EditCard
          id={id}
          form={editing}
          onChange={setEditing}
          onDone={() => {
            setEditing(null);
            reload();
          }}
        />
      ) : (
        <>
          <Card
            title={
              view.phase === 'avant'
                ? `Aperçu : commence le ${dayLabel(file.debut)}`
                : past
                  ? `Le ${dayLabel(day)} (jour passé)`
                  : `Aujourd’hui, ${dayLabel(day)}`
            }
            actions={
              view.phase !== 'avant' && (
                <label className="small rpt-day">
                  Jour
                  <input
                    className="input"
                    type="date"
                    min={file.debut}
                    max={lastOpen}
                    value={day}
                    onChange={(e) =>
                      setParams(
                        e.target.value && e.target.value !== lastOpen
                          ? { jour: e.target.value }
                          : {},
                      )
                    }
                  />
                </label>
              )
            }
          >
            {past && (
              <p className="small muted">
                Corriger un jour passé recalcule les jours à venir ; ce qui était proposé ce jour-là
                ne change pas.
              </p>
            )}
            {view.phase === 'avant' && (
              <p className="small muted">
                Rien ne se coche avant le début. Voici ce que le calcul propose.
              </p>
            )}
            <p className="small muted">
              Une proposition, pas un horaire : fais-les dans l’ordre que tu veux.
            </p>
            <ul className="rpt-today">
              {file.postes.map((post) => {
                const proposed = proposedOf(post.id);
                const done = doneOf(post.id);
                const finished = file.suivi.termines.some((t) => t.poste === post.id);
                if (proposed === 0 && done === 0 && (finished || past)) return null;
                const n = blocks[post.id] ?? 1;
                return (
                  <li key={post.id} className="rpt-post">
                    <div className="rpt-post__head">
                      <strong>{post.nom}</strong>
                      <span className="small muted">
                        {unitsLabel(proposed, unit)} proposée{proposed > 1 ? 's' : ''} · fait {done}
                        /{proposed}
                        {finished ? ' · terminé' : ''}
                      </span>
                    </div>
                    <div className="rpt-units" role="group" aria-label={`Unités de ${post.nom}`}>
                      {Array.from({ length: Math.max(proposed, done) }, (_, i) => (
                        <button
                          key={i}
                          type="button"
                          className={`rpt-unit${i < done ? ' rpt-unit--done' : ''}`}
                          disabled={!canCheck}
                          aria-label={
                            i < done
                              ? `Décocher une unité de ${post.nom}`
                              : `Cocher une unité de ${post.nom}`
                          }
                          aria-pressed={i < done}
                          onClick={() => (i < done ? uncheck(post.id) : check(post.id))}
                        >
                          {i < done && <Icon name="check" />}
                        </button>
                      ))}
                      {canCheck && (
                        <button
                          type="button"
                          className="rpt-unit rpt-unit--more"
                          aria-label={`Cocher une unité de plus de ${post.nom}`}
                          onClick={() => check(post.id)}
                        >
                          <Icon name="plus" />
                        </button>
                      )}
                    </div>
                    {data.timer && !past && view.phase === 'en-cours' && (
                      <div className="rpt-launch">
                        <select
                          className="input"
                          value={n}
                          aria-label="Durée du timer"
                          onChange={(e) =>
                            setBlocks({ ...blocks, [post.id]: Number(e.target.value) })
                          }
                        >
                          {[1, 2, 3, 4].map((k) => (
                            <option key={k} value={k}>
                              {unitsLabel(k, unit)}
                            </option>
                          ))}
                        </select>
                        <Lent<TimerLaunchProps>
                          name="timer.launch"
                          props={{
                            title: `Répartition : ${post.nom}`,
                            blockMin: n * unit,
                            subject: data.subjects[post.id] ?? null,
                            compact: true,
                            onStarted: reload,
                          }}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          <div className="rpt-two">
            <Card title="État global">
              <dl className="rpt-stats">
                <dt>Fait</dt>
                <dd>{unitsLabel(view.total.fait, unit)}</dd>
                <dt>Reste</dt>
                <dd>{unitsLabel(view.total.reste, unit)}</dd>
                <dt>Rythme nécessaire</dt>
                <dd>
                  {view.rythme.necessaire.toLocaleString('fr-BE')} unités par jour, pour{' '}
                  {view.rythme.disponible.toLocaleString('fr-BE')} disponibles (
                  {view.rythme.joursRestants} jour
                  {view.rythme.joursRestants > 1 ? 's' : ''} restant
                  {view.rythme.joursRestants > 1 ? 's' : ''})
                </dd>
                {view.total.libre > 0 && (
                  <>
                    <dt>Libre</dt>
                    <dd>{unitsLabel(view.total.libre, unit)}</dd>
                  </>
                )}
              </dl>
            </Card>
            <Card title="Budgets par poste">
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Poste</th>
                    <th>Fait</th>
                    <th>Reste</th>
                    <th>Budget</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {view.postes.map((p) => (
                    <tr key={p.id} className={p.termine ? 'rpt-done' : undefined}>
                      <td>
                        {p.nom}
                        <span className="small muted">
                          {' '}
                          · {p.poids !== undefined ? `poids ${p.poids}` : `${p.dureeMinutes} min`}
                        </span>
                      </td>
                      <td>{p.fait}</td>
                      <td>{p.reste}</td>
                      <td>{p.budget}</td>
                      <td>
                        <Button
                          small
                          variant="secondary"
                          onClick={() =>
                            void call(
                              () =>
                                module.api.post(`/r/${id}/finish`, {
                                  poste: p.id,
                                  termine: !p.termine,
                                }),
                              p.termine
                                ? `« ${p.nom} » n’est plus terminé`
                                : `« ${p.nom} » marqué terminé`,
                              () =>
                                module.api.post(`/r/${id}/finish`, {
                                  poste: p.id,
                                  termine: p.termine,
                                }),
                            )
                          }
                        >
                          {p.termine ? 'Reprendre' : 'Terminé'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>

          <Card title="Jours à venir">
            {view.jours.length === 0 ? (
              <p className="muted">Plus aucun jour à venir.</p>
            ) : (
              <div className="rpt-scroll">
                <table className="rpt-table">
                  <thead>
                    <tr>
                      <th>Jour</th>
                      <th>Capacité</th>
                      {file.postes.map((p) => (
                        <th key={p.id}>{p.nom}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {view.jours.map((j) => (
                      <tr key={j.date}>
                        <td>{dayLabel(j.date)}</td>
                        <td>
                          {j.capacite}
                          {j.ajout > 0 && <span className="small muted"> (+{j.ajout})</span>}
                        </td>
                        {file.postes.map((p) => (
                          <td key={p.id}>{j.propose[p.id] || ''}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <HistoryCard
            file={file}
            onUndo={(index) => void call(() => module.api.post(`/r/${id}/history/${index}/undo`))}
          />

          <Card title="Réglages de la répartition">
            <div className="rpt-form">
              <label className="rpt-check">
                <input
                  type="checkbox"
                  checked={file.suivi.reglages.cocherTimer}
                  onChange={(e) => settings({ cocherTimer: e.target.checked })}
                />
                Cocher les unités à la fin d’un timer lancé depuis la Répartition
              </label>
              <label className="rpt-check">
                <input
                  type="checkbox"
                  checked={file.suivi.reglages.agenda}
                  onChange={(e) => settings({ agenda: e.target.checked })}
                />
                Montrer dans l’Agenda (catégorie « Optimisation », lecture seule)
              </label>
              <label>
                Rattrapage{' '}
                <select
                  className="input"
                  value={file.rattrapage}
                  onChange={(e) => settings({ rattrapage: e.target.value })}
                >
                  <option value="recalcul">Recalcul</option>
                  <option value="expansion">Expansion</option>
                </select>
              </label>
              <div className="rpt-actions">
                <Button small variant="secondary" onClick={() => setEditing(formOf(file))}>
                  <Icon name="pencil" /> Modifier la définition
                </Button>
                <Button
                  small
                  variant="secondary"
                  onClick={() => {
                    const name = window.prompt('Nouveau nom', file.nom);
                    if (name && name.trim() !== file.nom) settings({ nom: name });
                  }}
                >
                  Renommer
                </Button>
                <Button
                  small
                  variant="secondary"
                  onClick={() => settings({ archivee: !file.suivi.archivee })}
                >
                  {file.suivi.archivee ? 'Réactiver' : 'Archiver'}
                </Button>
                <Button
                  small
                  variant="secondary"
                  onClick={() =>
                    void call(async () =>
                      navigate(
                        module.path(
                          `r/${(await module.api.post<{ id: string }>(`/r/${id}/duplicate`, { suivi: false })).id}`,
                        ),
                      ),
                    )
                  }
                >
                  <Icon name="copy" /> Dupliquer (définition)
                </Button>
                <Button
                  small
                  variant="secondary"
                  onClick={() =>
                    void call(async () =>
                      navigate(
                        module.path(
                          `r/${(await module.api.post<{ id: string }>(`/r/${id}/duplicate`, { suivi: true })).id}`,
                        ),
                      ),
                    )
                  }
                >
                  <Icon name="copy" /> Dupliquer avec le suivi
                </Button>
                <Button
                  small
                  variant="secondary"
                  onClick={() =>
                    void call(() => module.api.post(`/r/${id}/export`, { complet: false }))
                  }
                >
                  <Icon name="download" /> Exporter la définition
                </Button>
                <Button
                  small
                  variant="secondary"
                  onClick={() =>
                    void call(() => module.api.post(`/r/${id}/export`, { complet: true }))
                  }
                >
                  <Icon name="download" /> Exporter le fichier complet
                </Button>
                <Button
                  small
                  variant="danger"
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Supprimer la répartition « ${file.nom} » ?\n\nSon fichier part dans le dossier « supprimees » du module : elle reste récupérable depuis la liste.`,
                      )
                    )
                      return;
                    void call(async () => {
                      await module.api.delete(`/r/${id}`);
                      navigate(module.path());
                    });
                  }}
                >
                  <Icon name="trash" /> Supprimer
                </Button>
              </div>
            </div>
          </Card>
        </>
      )}
      {undo && (
        <UndoToast
          message={undo.message}
          onUndo={() => void call(undo.run)}
          onDismiss={() => setUndo(null)}
        />
      )}
      <p className="small muted">
        <Link to={module.path()}>Toutes les répartitions</Link>
      </p>
    </Page>
  );
}

/** « Modifier la définition »: past days keep what was done; the rest is recalculated. */
function EditCard(props: {
  id: string;
  form: FormState;
  onChange: (f: FormState) => void;
  onDone: () => void;
}) {
  const module = useModule();
  const [error, setError] = useState<string | null>(null);
  const definition = inputOf(props.form);
  const preview = usePreview({ definition });
  return (
    <div className="rpt-two">
      <Card title="Modifier la définition">
        <p className="small muted">
          Les jours passés ne changent pas ; le calcul se refait sur le temps restant, selon le
          mode.
        </p>
        <DefinitionForm form={props.form} onChange={props.onChange} />
      </Card>
      <Card title="Aperçu du calcul de départ">
        <PreviewBox preview={preview} />
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div className="rpt-actions">
          <Button
            disabled={!preview?.ok || preview.stale}
            onClick={() =>
              void module.api
                .put(`/r/${props.id}/definition`, { definition })
                .then(props.onDone)
                .catch((e) => setError(errorMessage(e)))
            }
          >
            Enregistrer
          </Button>
          <Button variant="secondary" onClick={props.onDone}>
            Annuler
          </Button>
        </div>
      </Card>
    </div>
  );
}

const ENTRY: Record<HistoryEntry['type'], string> = {
  recalcul: 'Passage de jour',
  timer: 'Timer',
  assistant: 'Assistant',
  correction: 'Correction',
  termine: 'Terminé',
  modification: 'Modification',
};

/** Every closing (proposed / done, budgets before / after), every automatic check. */
function HistoryCard(props: { file: RepartitionFile; onUndo: (index: number) => void }) {
  const { file } = props;
  const [all, setAll] = useState(false);
  const nameOf = (poste: string) => file.postes.find((p) => p.id === poste)?.nom ?? 'poste retiré';
  const entries = file.suivi.historique.map((h, index) => ({ h, index })).reverse();
  const shown = all ? entries : entries.slice(0, 12);
  const describe = (h: HistoryEntry): string => {
    switch (h.type) {
      case 'recalcul': {
        const changes = file.postes
          .filter((p) => (h.avant[p.id] ?? 0) !== (h.apres[p.id] ?? 0))
          .map((p) => `${p.nom} ${h.avant[p.id] ?? 0} → ${h.apres[p.id] ?? 0}`);
        const closed = file.suivi.jours.find((j) => j.date === addDays(h.date, -1));
        const done = closed
          ? file.postes
              .map((p) => ({
                p,
                proposed: closed.propose[p.id] ?? 0,
                done: file.suivi.coches.filter((c) => c.poste === p.id && c.date === closed.date)
                  .length,
              }))
              .filter((x) => x.proposed || x.done)
              .map((x) => `${x.p.nom} ${x.done}/${x.proposed}`)
              .join(', ')
          : '';
        return `${h.mode} au ${dayLabel(h.date)}${done ? ` · la veille, fait / proposé : ${done}` : ''}${changes.length ? ` · budgets : ${changes.join(', ')}` : ' · budgets inchangés'}${h.capaciteAvant !== h.capaciteApres ? ` · capacité ${h.capaciteAvant} → ${h.capaciteApres}` : ''}`;
      }
      case 'timer':
        return h.unites > 0
          ? `${h.unites} unité${h.unites > 1 ? 's' : ''} de « ${nameOf(h.poste)} » cochée${h.unites > 1 ? 's' : ''} le ${dayLabel(h.date)}`
          : `Séance trop courte pour « ${nameOf(h.poste)} » : rien coché`;
      case 'assistant':
        return `${h.unites} unité${h.unites > 1 ? 's' : ''} de « ${nameOf(h.poste)} » cochée${h.unites > 1 ? 's' : ''} par l’assistant`;
      case 'correction':
        return `${h.unites > 0 ? 'Cochée' : 'Décochée'} après coup : « ${nameOf(h.poste)} » le ${dayLabel(h.date)}`;
      case 'termine':
        return `« ${nameOf(h.poste)} » marqué terminé`;
      case 'modification':
        return h.texte;
    }
  };
  return (
    <Card
      title="Historique"
      actions={
        entries.length > 12 && (
          <Button small variant="secondary" onClick={() => setAll(!all)}>
            {all ? 'Moins' : `Tout (${entries.length})`}
          </Button>
        )
      }
    >
      {entries.length === 0 ? (
        <p className="muted">
          Rien encore : chaque passage de jour, coche automatique et modification s’inscrit ici.
        </p>
      ) : (
        <ul className="rpt-history">
          {shown.map(({ h, index }) => (
            <li key={index} className={'annule' in h && h.annule ? 'rpt-done' : undefined}>
              <span className="small muted">
                {new Date(h.le).toLocaleString('fr-BE', { dateStyle: 'short', timeStyle: 'short' })}
              </span>{' '}
              <strong>{ENTRY[h.type]}</strong> · {describe(h)}
              {'annule' in h && h.annule ? (
                <span className="small muted"> · annulé</span>
              ) : (h.type === 'timer' || h.type === 'assistant') && h.unites > 0 ? (
                <Button small variant="secondary" onClick={() => props.onUndo(index)}>
                  Annuler
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
