// One répartition (v0.56.1, maquette docs/maquettes/repartition-v0.56.1.html):
// the whole of each post (one square per unit of its budget) and the time
// of the day, measured globally only: today (units done on the day's
// capacity) and over the whole répartition (the pace needed against the
// time a day). A click on a post's squares checks its next unit; « +1 »
// adds a unit of work. Below, folded: budgets, days to come, history,
// settings. Not a timetable: nothing here has an hour.
import { useState, type CSSProperties } from 'react';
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
import { timeLabel, unitsLabel, type PlanView, type PostView } from '../shared/engine';
import { COLOUR_COUNT, type HistoryEntry, type RepartitionFile } from '../shared/types';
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
  /** Colour index of each post (missing ones assigned for display only). */
  couleurs: Record<string, number>;
}

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('fr-BE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
const num = (n: number) => n.toLocaleString('fr-BE');

/** The post's colour as a CSS variable (`--rpt-c0…7`, the theme's series). */
const colourVar = (index: number | undefined) => `var(--rpt-c${(index ?? 0) % COLOUR_COUNT})`;

/** The folded sections, remembered per répartition (localStorage). */
type Section = 'alertes' | 'budgets' | 'jours' | 'historique' | 'reglages';
const FOLDED_BY_DEFAULT: Record<Section, boolean> = {
  alertes: false,
  budgets: true,
  jours: true,
  historique: true,
  reglages: true,
};

/** Reads which sections are folded for répartition `id` (the defaults when nothing is kept). */
function readFolded(id: string): Record<Section, boolean> {
  try {
    const kept = JSON.parse(localStorage.getItem(`repartition.folded.${id}`) ?? 'null') as Partial<
      Record<Section, boolean>
    > | null;
    return { ...FOLDED_BY_DEFAULT, ...(kept ?? {}) };
  } catch {
    return { ...FOLDED_BY_DEFAULT };
  }
}

/** The page of one répartition. */
export function RepartitionPage() {
  const { id = '' } = useParams();
  const module = useModule();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useApi<Dto>(module.url(`/r/${id}`));
  const [undo, setUndo] = useState<{ message: string; run: () => Promise<unknown> } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState<FormState | null>(null);
  const [live, setLive] = useState('');
  const [folded, setFolded] = useState<Record<Section, boolean>>(() => readFolded(id));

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

  /** Folds or unfolds a section; kept for this répartition. */
  const toggle = (section: Section) => {
    const next = { ...folded, [section]: !folded[section] };
    setFolded(next);
    localStorage.setItem(`repartition.folded.${id}`, JSON.stringify(next));
  };
  /** Runs a write, reloads, and offers its undo (when given). */
  const call = async (
    run: () => Promise<unknown>,
    message?: string,
    inverse?: () => Promise<unknown>,
  ) => {
    setProblem(null);
    try {
      await run();
      reload();
      if (message) setLive(message);
      if (message && inverse) setUndo({ message, run: inverse });
    } catch (e) {
      setProblem(errorMessage(e));
    }
  };
  /** Checks the next unit of a post on the day shown (one click on its squares). */
  const check = (post: PostView) => {
    if (!canCheck) return;
    if (post.fait >= post.budget) {
      setLive(`${post.nom} : tout est fait. « +1 » ajoute une unité de travail.`);
      return;
    }
    void call(async () => {
      const r = await module.api.post<{ checkId: string }>(`/r/${id}/check`, {
        poste: post.id,
        date: day,
      });
      const message = `1 unité de « ${post.nom} » cochée`;
      setLive(`${message} : ${post.fait + 1} sur ${post.budget}.`);
      setUndo({
        message,
        run: () =>
          module.api.post(`/r/${id}/uncheck`, { poste: post.id, date: day, checkId: r.checkId }),
      });
    });
  };
  /** Unchecks the last unit checked on the day shown for a post. */
  const uncheck = (post: PostView) =>
    void call(
      () => module.api.post(`/r/${id}/uncheck`, { poste: post.id, date: day }),
      `1 unité de « ${post.nom} » décochée`,
      () => module.api.post(`/r/${id}/check`, { poste: post.id, date: day }),
    );
  /** « +1 » / « −1 »: a unit of work added to a post, or taken back. */
  const add = (post: PostView, unites: 1 | -1) =>
    void call(
      () => module.api.post(`/r/${id}/ajout`, { poste: post.id, unites }),
      unites > 0
        ? `Une unité de travail ajoutée à « ${post.nom} »`
        : `Une unité ajoutée retirée de « ${post.nom} »`,
      () => module.api.post(`/r/${id}/ajout`, { poste: post.id, unites: -unites }),
    );
  const settings = (body: object) => void call(() => module.api.put(`/r/${id}/settings`, body));

  // The day shown: its capacity and its checks, in the order they were made.
  const frozen = file.suivi.jours.find((j) => j.date === day);
  const coming = view.jours.find((j) => j.date === day);
  const capacity = past ? (frozen?.capacite ?? 0) : (coming?.capacite ?? 0);
  const dayChecks = file.suivi.coches
    .filter((c) => c.date === day)
    .sort((a, b) => (a.le < b.le ? -1 : a.le > b.le ? 1 : 0));
  const onDay = (poste: string) => dayChecks.filter((c) => c.poste === poste).length;
  const n = dayChecks.length;
  const when = past ? 'ce jour-là' : 'aujourd’hui';
  const dayText =
    view.phase === 'avant'
      ? `Rien ne se coche avant le début (${dayLabel(file.debut)}).`
      : capacity === 0 && n === 0
        ? `Pas de temps prévu ${when}.`
        : n === 0
          ? 'Rien ne presse : choisis par où commencer.'
          : n < capacity
            ? `${timeLabel((capacity - n) * unit)} restantes ${when}`
            : n === capacity
              ? 'Journée bouclée.'
              : `Journée bouclée, + ${n - capacity} en plus.`;

  // Over the whole répartition: PlanView.rythme as it is (nothing recalculated here).
  const { necessaire: need, disponible: avail, joursRestants } = view.rythme;
  const fits = need <= avail;
  const gaugeMax = Math.max(avail * 1.5, need, 1);
  const paceText =
    joursRestants === 0
      ? 'Plus aucun jour à venir.'
      : `${fits ? 'Tout rentre' : 'Il manque du temps'} : il faut ${num(need)} unité${need > 1 ? 's' : ''} par jour, tu en as ${num(avail)}.`;

  const recentTimer = [...file.suivi.historique]
    .map((h, index) => ({ h, index }))
    .reverse()
    .find(({ h }) => h.type === 'timer' && !h.annule && h.unites > 0 && h.date === today);
  const isOver = (p: PostView) => p.termine || p.reste === 0;
  const cards = [...view.postes.filter((p) => !isOver(p)), ...view.postes.filter(isOver)];
  const timerOn = data.timer && !past && view.phase === 'en-cours';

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
      <div className="rpt-page">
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
            <p className="small muted">
              Clique sur les cases d’un cours pour cocher l’unité suivante.
            </p>
            <section className="rpt-top card" aria-label="Où tu en es">
              <div>
                <div className="rpt-top__head">
                  <span className="small muted">
                    {past ? `Le ${dayLabel(day)} (jour passé)` : `Aujourd’hui · ${dayLabel(day)}`}
                  </span>
                  {view.phase !== 'avant' && (
                    <label className="small muted rpt-day">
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
                  )}
                </div>
                <div className="rpt-big">
                  {n} / {capacity}
                </div>
                <div
                  className="rpt-segments"
                  role="img"
                  aria-label={`${n} unité${n > 1 ? 's' : ''} faite${n > 1 ? 's' : ''} sur ${capacity}`}
                >
                  {Array.from({ length: Math.max(capacity, n) }, (_, k) => (
                    <span
                      key={k}
                      style={
                        k < n
                          ? ({
                              '--rpt-c': colourVar(data.couleurs[dayChecks[k]!.poste]),
                            } as CSSProperties)
                          : undefined
                      }
                      className={k < n ? 'rpt-segments__done' : undefined}
                    />
                  ))}
                </div>
                <div className="small muted">{dayText}</div>
                {past && (
                  <p className="small muted">Corriger un jour passé recalcule les jours à venir.</p>
                )}
              </div>
              <div>
                <div className="small muted">Sur toute la répartition</div>
                <div className="rpt-big">
                  {view.total.fait} / {view.total.budget}
                </div>
                <div className="rpt-gauge" role="img" aria-label={paceText}>
                  <i
                    className={fits ? 'rpt-gauge__ok' : 'rpt-gauge__short'}
                    style={{ width: `${Math.min(100, (100 * need) / gaugeMax)}%` }}
                  />
                  <span
                    className="rpt-gauge__cap"
                    title="Ton temps par jour"
                    style={{ left: `calc(${(100 * avail) / gaugeMax}% - 1px)` }}
                  />
                </div>
                <div className="small muted">{paceText}</div>
              </div>
            </section>

            <div className="rpt-cards">
              {cards.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  colour={data.couleurs[post.id] ?? 0}
                  onDay={onDay(post.id)}
                  past={past}
                  canCheck={canCheck}
                  timer={
                    timerOn && !isOver(post)
                      ? {
                          title: `Répartition : ${post.nom}`,
                          blockMin: unit,
                          subject: data.subjects[post.id] ?? null,
                          onStarted: reload,
                          play: {
                            label: `Lancer un timer de ${timeLabel(unit)} pour ${post.nom}`,
                            others: [2, 3, 4].map((k) => ({
                              label: unitsLabel(k, unit),
                              blockMin: k * unit,
                            })),
                          },
                        }
                      : null
                  }
                  onCheck={() => check(post)}
                  onUncheck={() => uncheck(post)}
                  onAdd={(u) => add(post, u)}
                  onColour={(couleur) =>
                    void call(() => module.api.put(`/r/${id}/couleur`, { poste: post.id, couleur }))
                  }
                />
              ))}
            </div>
            <div className="rpt-legend small muted" aria-hidden="true">
              <span>
                <span className="rpt-cell rpt-cell--done" /> fait
              </span>
              <span>
                <span className="rpt-cell rpt-cell--today" /> fait{' '}
                {past ? 'ce jour-là' : 'aujourd’hui'}
              </span>
              <span>
                <span className="rpt-cell" /> à faire
              </span>
              <span>
                <span className="rpt-cell rpt-cell--added" /> ajoutée avec +1
              </span>
            </div>
            <p className="small muted rpt-live" aria-live="polite" aria-atomic="true">
              {live}
            </p>

            {view.alertes.length > 0 && (
              <Fold title="Alertes" folded={folded.alertes} onToggle={() => toggle('alertes')}>
                {view.alertes.map((a) => (
                  <div
                    key={a.kind + a.texte}
                    className={`rpt-alert rpt-alert--${a.kind}`}
                    role="status"
                  >
                    <Icon name={a.kind === 'avance' ? 'circle-check' : 'warning'} />
                    <span>{a.texte}</span>
                    {a.choix?.includes('recalcul') && (
                      <Button
                        small
                        variant="secondary"
                        onClick={() => settings({ rattrapage: 'recalcul' })}
                      >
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
              </Fold>
            )}

            <Fold
              title="Budgets par poste"
              folded={folded.budgets}
              onToggle={() => toggle('budgets')}
            >
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Poste</th>
                    <th>Fait</th>
                    <th>Reste</th>
                    <th>Total</th>
                    <th>Ajouté</th>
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
                      <td>{p.ajoute || ''}</td>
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
              {view.total.libre > 0 && (
                <p className="small muted">Temps libre : {unitsLabel(view.total.libre, unit)}.</p>
              )}
            </Fold>

            <Fold title="Jours à venir" folded={folded.jours} onToggle={() => toggle('jours')}>
              {view.jours.length === 0 ? (
                <p className="muted">Plus aucun jour à venir.</p>
              ) : (
                <table className="rpt-table">
                  <thead>
                    <tr>
                      <th>Jour</th>
                      <th>Temps</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.jours.map((j) => (
                      <tr key={j.date}>
                        <td>{dayLabel(j.date)}</td>
                        <td>
                          {unitsLabel(j.capacite, unit)}
                          {j.ajout > 0 && (
                            <span className="small muted"> (dont {j.ajout} de rattrapage)</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Fold>

            <Fold
              title="Historique"
              folded={folded.historique}
              onToggle={() => toggle('historique')}
            >
              <HistoryList
                file={file}
                onUndo={(index) =>
                  void call(() => module.api.post(`/r/${id}/history/${index}/undo`))
                }
              />
            </Fold>

            <Fold
              title="Réglages de la répartition"
              folded={folded.reglages}
              onToggle={() => toggle('reglages')}
            >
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
                  {[false, true].map((suivi) => (
                    <Button
                      key={String(suivi)}
                      small
                      variant="secondary"
                      onClick={() =>
                        void call(async () =>
                          navigate(
                            module.path(
                              `r/${(await module.api.post<{ id: string }>(`/r/${id}/duplicate`, { suivi })).id}`,
                            ),
                          ),
                        )
                      }
                    >
                      <Icon name="copy" />{' '}
                      {suivi ? 'Dupliquer avec le suivi' : 'Dupliquer (définition)'}
                    </Button>
                  ))}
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
            </Fold>
          </>
        )}
      </div>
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

/** A section of the bottom of the page that folds (its state kept by the page). */
function Fold(props: {
  title: string;
  folded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="rpt-fold card">
      <h2 className="rpt-fold__title">
        <button type="button" aria-expanded={!props.folded} onClick={props.onToggle}>
          <Icon name={props.folded ? 'chevron-right' : 'chevron-down'} />
          {props.title}
        </button>
      </h2>
      {!props.folded && <div className="rpt-fold__body">{props.children}</div>}
    </section>
  );
}

/** The card of one post: its colour, its actions, one square per unit of its budget. */
function PostCard(props: {
  post: PostView;
  colour: number;
  /** Units checked on the day shown. */
  onDay: number;
  past: boolean;
  canCheck: boolean;
  timer: TimerLaunchProps | null;
  onCheck: () => void;
  onUncheck: () => void;
  onAdd: (unites: 1 | -1) => void;
  onColour: (index: number) => void;
}) {
  const { post } = props;
  const [picking, setPicking] = useState(false);
  const over = post.termine || post.reste === 0;
  const base = post.budget - post.ajoute;
  const cells = Math.max(post.budget, post.fait);
  const before = post.fait - props.onDay;
  const when = props.past ? 'ce jour-là' : 'aujourd’hui';
  const style = { '--rpt-c': colourVar(props.colour) } as CSSProperties;
  return (
    <article className={`rpt-card card${over ? ' rpt-card--over' : ''}`} style={style}>
      <div className="rpt-card__head">
        <span className="rpt-dot-wrap">
          <button
            type="button"
            className="rpt-dot"
            aria-label={`Couleur de ${post.nom}`}
            aria-expanded={picking}
            onClick={() => setPicking(!picking)}
          />
          {picking && (
            <span
              className="rpt-swatches"
              role="group"
              aria-label={`Choisir la couleur de ${post.nom}`}
              onKeyDown={(e) => e.key === 'Escape' && setPicking(false)}
            >
              {Array.from({ length: COLOUR_COUNT }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  className="rpt-swatch"
                  style={{ '--rpt-c': colourVar(i) } as CSSProperties}
                  aria-label={`Teinte ${i + 1}`}
                  aria-pressed={i === props.colour}
                  onClick={() => {
                    setPicking(false);
                    if (i !== props.colour) props.onColour(i);
                  }}
                />
              ))}
            </span>
          )}
        </span>
        <span className="rpt-card__name" title={post.nom}>
          {post.nom}
        </span>
        <Button
          small
          variant="secondary"
          aria-label={`Ajouter une unité de travail à ${post.nom}`}
          title="Ajouter une unité de travail"
          onClick={() => props.onAdd(1)}
        >
          +1
        </Button>
        <Button
          small
          variant="secondary"
          className={post.ajoute > 0 ? undefined : 'rpt-hidden'}
          aria-hidden={post.ajoute > 0 ? undefined : true}
          tabIndex={post.ajoute > 0 ? undefined : -1}
          aria-label={`Retirer une unité ajoutée à ${post.nom}`}
          title="Retirer une unité ajoutée"
          onClick={() => props.onAdd(-1)}
        >
          −1
        </Button>
        <Button
          small
          variant="secondary"
          disabled={props.onDay === 0}
          aria-label={`Décocher la dernière unité de ${post.nom} cochée ${when}`}
          title={`Décocher la dernière cochée ${when}`}
          onClick={props.onUncheck}
        >
          <Icon name="undo" />
        </Button>
        {props.timer && <Lent<TimerLaunchProps> name="timer.launch" props={props.timer} />}
      </div>
      <div
        className={`rpt-cells${props.canCheck ? '' : ' rpt-cells--off'}`}
        role="button"
        tabIndex={props.canCheck ? 0 : -1}
        aria-disabled={!props.canCheck}
        aria-label={`Cocher une unité de ${post.nom} : ${post.fait} faites sur ${post.budget}, dont ${props.onDay} ${when}`}
        onClick={props.onCheck}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            props.onCheck();
          }
        }}
      >
        {Array.from({ length: cells }, (_, k) => (
          <span
            key={k}
            className={`rpt-cell${
              k < before
                ? ' rpt-cell--done'
                : k < post.fait
                  ? ' rpt-cell--today'
                  : k >= base
                    ? ' rpt-cell--added'
                    : ''
            }`}
          />
        ))}
      </div>
      <div className="rpt-track">
        <i style={{ width: `${cells ? Math.round((100 * post.fait) / cells) : 0}%` }} />
      </div>
      <div className="rpt-card__foot small muted">
        <span>
          {post.fait} / {base}
          {post.ajoute ? ` + ${post.ajoute}` : ''}
        </span>
        <span>{over ? 'terminé' : `reste ${post.reste}`}</span>
      </div>
    </article>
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
  ajout: 'Ajout',
};

/** Every closing (proposed / done, budgets before / after), every automatic check. */
function HistoryList(props: { file: RepartitionFile; onUndo: (index: number) => void }) {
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
      case 'ajout':
        return h.unites > 0
          ? `+${h.unites} unité de travail à « ${nameOf(h.poste)} »`
          : `${h.unites} unité ajoutée à « ${nameOf(h.poste)} »`;
    }
  };
  return (
    <>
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
      {entries.length > 12 && (
        <Button small variant="secondary" onClick={() => setAll(!all)}>
          {all ? 'Moins' : `Tout (${entries.length})`}
        </Button>
      )}
    </>
  );
}
