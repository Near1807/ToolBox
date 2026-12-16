// The conversation: each turn, what was understood, the action and its confirmation.
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  Button,
  Card,
  ErrorMessage,
  errorMessage,
  StateBadge,
  useApi,
  useModule,
  Icon,
} from '@hub/sdk/frontend';
import type { CommandsDto, StatusDto, TurnActionDto, TurnDto } from '../shared';
import { savePhrase } from './CommandsPage';
import { live } from './live';

const MODE_LABELS: Record<NonNullable<TurnDto['mode']>, string> = {
  command: 'commande standardisée',
  ai: 'IA',
  'not-understood': 'pas compris',
  answer: 'réponse oui / non',
};

const percent = (score: number | null | undefined) =>
  score === null || score === undefined ? '—' : `${Math.round(score * 100)} %`;

const STATE_LABELS: Record<string, string> = {
  idle: 'Prêt',
  listening: 'J’écoute…',
  transcribing: 'Je transcris…',
  thinking: 'Je réfléchis…',
  speaking: 'Je réponds…',
};

const seconds = (ms: number | null) =>
  ms === null ? '—' : `${(ms / 1000).toFixed(1).replace('.', ',')} s`;

function useLive() {
  return useSyncExternalStore(
    (listener) => live.subscribe(listener),
    () => live.state,
  );
}

function ActionLine(props: {
  turn: TurnDto;
  action: TurnActionDto;
  index: number;
  onUndone: () => void;
}) {
  const module = useModule();
  const { action } = props;
  const [error, setError] = useState<string | null>(null);
  const tone =
    action.status === 'done'
      ? 'success'
      : action.status === 'confirm'
        ? 'warning'
        : action.status === 'refused' || action.status === 'forbidden'
          ? 'neutral'
          : 'danger';
  const label = {
    done: 'fait',
    confirm: 'à confirmer',
    refused: 'refusé (sensible)',
    forbidden: 'droit désactivé',
    invalid: 'non compris',
    error: 'erreur',
  }[action.status];
  return (
    <li className="as-action">
      <StateBadge tone={tone}>{label}</StateBadge>
      <span className="small">
        <strong>{action.moduleName}</strong> ·{' '}
        {action.status === 'refused' ? (
          'action sensible : à faire toi-même'
        ) : action.undone ? (
          <s>{action.message}</s>
        ) : (
          action.message
        )}
      </span>
      {action.undoId && !action.undone && (
        <Button
          variant="secondary"
          small
          onClick={() =>
            void module.api
              .post(`/turns/${props.turn.id}/actions/${props.index}/undo`)
              .then(props.onUndone)
              .catch((e: unknown) => setError(errorMessage(e)))
          }
        >
          Annuler
        </Button>
      )}
      {action.undone && <span className="small muted">annulé</span>}
      {action.status === 'forbidden' && (
        <Link className="small" to={module.path('commands')}>
          Droits de l’assistant
        </Link>
      )}
      {action.status === 'refused' && action.open && (
        <Link className="small" to={action.open}>
          Ouvrir la page
        </Link>
      )}
      {error && <span className="error small">{error}</span>}
    </li>
  );
}

/**
 * « C'était… » on a request that was not understood: Thomas picks the command
 * he meant, his phrase is added to it (conflict check included). Nothing runs.
 */
function WasMeant(props: { turn: TurnDto }) {
  const module = useModule();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const commands = useApi<CommandsDto>(open ? module.url('/commands') : null);
  if (done) return <p className="small as-notice">{done}</p>;
  if (!open)
    return (
      <Button variant="secondary" small onClick={() => setOpen(true)}>
        C’était…
      </Button>
    );
  const list = commands.data?.commands ?? [];
  const chosen = list.find((c) => c.id === choice);
  return (
    <form
      className="as-row small"
      onSubmit={(e) => {
        e.preventDefault();
        if (!chosen) return;
        void savePhrase(
          (force) =>
            module.api.post(`/commands/${encodeURIComponent(chosen.id)}/phrases`, {
              text: props.turn.heard,
              force,
            }),
          chosen.description,
        )
          .then((saved) =>
            saved
              ? setDone(
                  `Phrase ajoutée à « ${chosen.description} » : la prochaine fois, elle sera reconnue.`,
                )
              : setOpen(false),
          )
          .catch((err: unknown) => setError(errorMessage(err)));
      }}
    >
      <select
        className="input"
        value={choice}
        onChange={(e) => setChoice(e.target.value)}
        aria-label="Commande voulue"
      >
        <option value="">Choisis la commande voulue…</option>
        {list.map((c) => (
          <option key={c.id} value={c.id}>
            {c.moduleName} —{' '}
            {c.description.length > 70 ? `${c.description.slice(0, 69)}…` : c.description}
          </option>
        ))}
      </select>
      <Button type="submit" small disabled={!chosen}>
        Ajouter ma phrase
      </Button>
      <Button variant="secondary" small onClick={() => setOpen(false)}>
        Annuler
      </Button>
      {error && <span className="error small">{error}</span>}
    </form>
  );
}

/**
 * « Corriger » : a word the ear wrote wrong (select it in the transcript, or
 * type it) and the right one: a correction applied to every next recording.
 */
function FixWord(props: { turn: TurnDto }) {
  const module = useModule();
  const [open, setOpen] = useState(false);
  const [heard, setHeard] = useState('');
  const [right, setRight] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (done) return <p className="small as-notice">{done}</p>;
  if (!open)
    return (
      <Button
        variant="secondary"
        small
        title="Sélectionne d’abord le mot mal écrit dans la phrase"
        onClick={() => {
          const selected = window.getSelection()?.toString().trim() ?? '';
          setHeard(selected && props.turn.heard.includes(selected) ? selected : '');
          setOpen(true);
        }}
      >
        Corriger
      </Button>
    );
  return (
    <form
      className="as-row small"
      onSubmit={(e) => {
        e.preventDefault();
        void module.api
          .post('/vocabulary/corrections', { heard, replacement: right })
          .then(() =>
            setDone(
              `Correction ajoutée : quand l’oreille écrit « ${heard} », je comprends « ${right} ».`,
            ),
          )
          .catch((err: unknown) => setError(errorMessage(err)));
      }}
    >
      <input
        className="input"
        value={heard}
        placeholder="Mot mal écrit (ex. tout doux)"
        onChange={(e) => setHeard(e.target.value)}
        aria-label="Mot mal écrit"
      />
      <input
        className="input"
        value={right}
        placeholder="Le bon mot (ex. to-do)"
        onChange={(e) => setRight(e.target.value)}
        aria-label="Le bon mot"
      />
      <Button type="submit" small disabled={!heard.trim() || !right.trim()}>
        Ajouter la correction
      </Button>
      <Button variant="secondary" small onClick={() => setOpen(false)}>
        Annuler
      </Button>
      {error && <span className="error small">{error}</span>}
    </form>
  );
}

function TurnView(props: { turn: TurnDto; latest: boolean; onChange: () => void }) {
  const module = useModule();
  const { turn } = props;
  const l = turn.latency;
  const command = turn.command;
  return (
    <li className="as-turn">
      <div className="as-turn__you">
        <span className="small muted">
          <Icon name={turn.source === 'voice' ? 'mic' : 'keyboard'} />{' '}
          {turn.source === 'voice'
            ? 'Tu as dit'
            : turn.source === 'bar'
              ? 'Écrit dans la barre'
              : 'Tu as écrit'}
        </span>
        <p className="as-heard">{turn.heard}</p>
        {turn.rawHeard && (
          <p className="small faint">L’oreille a écrit : « {turn.rawHeard} » (corrigé)</p>
        )}
        {turn.source === 'voice' && <FixWord turn={turn} />}
      </div>
      <div className="as-turn__reply">
        <span className="small muted">Assistant</span>
        {turn.reply ? <p>{turn.reply}</p> : <p className="muted">…</p>}
        {turn.error && <ErrorMessage>{turn.error}</ErrorMessage>}
        {turn.actions.length > 0 && (
          <ul className="as-actions">
            {turn.actions.map((action, index) => (
              <ActionLine
                key={index}
                turn={turn}
                action={action}
                index={index}
                onUndone={props.onChange}
              />
            ))}
          </ul>
        )}
        {turn.mode === 'not-understood' && <WasMeant turn={turn} />}
        {turn.pending?.kind === 'choose' && props.latest && (
          <div className="as-pending">
            {turn.pending.options?.map((label, choice) => (
              <Button
                key={label}
                small
                variant={choice === 0 ? 'primary' : 'secondary'}
                onClick={() =>
                  void module.api.post(`/turns/${turn.id}/answer`, { choice }).then(props.onChange)
                }
              >
                {label}
              </Button>
            ))}
            <Button
              variant="secondary"
              small
              onClick={() =>
                void module.api
                  .post(`/turns/${turn.id}/answer`, { yes: false })
                  .then(props.onChange)
              }
            >
              Aucune
            </Button>
          </div>
        )}
        {turn.pending && turn.pending.kind !== 'choose' && props.latest && (
          <div className="as-pending">
            <Button
              small
              onClick={() =>
                void module.api.post(`/turns/${turn.id}/answer`, { yes: true }).then(props.onChange)
              }
            >
              Oui
            </Button>
            <Button
              variant="secondary"
              small
              onClick={() =>
                void module.api
                  .post(`/turns/${turn.id}/answer`, { yes: false })
                  .then(props.onChange)
              }
            >
              Non
            </Button>
          </div>
        )}
        <p className="as-latency small faint">
          {turn.mode && <StateBadge tone="neutral">{MODE_LABELS[turn.mode]}</StateBadge>}{' '}
          {command?.actionId && command.verdict !== 'empty' && (
            <span title="Commande la plus proche, score et écart avec la 2e">
              {command.actionId} · {percent(command.score)} (écart {percent(command.gap)})
            </span>
          )}
          {turn.questions > 0 && <> · {turn.questions} question(s)</>}
        </p>
        <p className="as-latency small faint" title="Temps de chaque maillon">
          {turn.source === 'voice' && l.micOpenMs !== null && <>Micro {seconds(l.micOpenMs)} · </>}
          {turn.source === 'voice' && <>Transcription {seconds(l.transcribeMs)} · </>}
          {l.matchMs !== null && <>Commandes {seconds(l.matchMs)} · </>}
          {l.modelMs !== null && <>Modèle {seconds(l.modelMs)} · </>}
          Réflexion {seconds(l.firstSentenceMs)}
          {l.thinkMs !== null &&
            l.firstSentenceMs !== null &&
            l.thinkMs - l.firstSentenceMs > 300 && <> (fin {seconds(l.thinkMs)})</>}{' '}
          · Voix {seconds(l.voiceMs)}
          {l.firstAudioMs !== null && <> · 1er son {seconds(l.firstAudioMs)} après avoir relâché</>}
          {l.rounds > 1 && <> · {l.rounds} passes du modèle</>}
        </p>
      </div>
    </li>
  );
}

/** The « IA » switch, always visible above the conversation. */
function AiSwitch(props: { status: StatusDto; onChange: () => void }) {
  const module = useModule();
  const ai = props.status.settings.ai;
  return (
    <div className={`as-ai${ai ? ' as-ai--on' : ''}`}>
      <label className="as-inline">
        <input
          type="checkbox"
          checked={ai}
          onChange={(e) =>
            void module.api.put('/choices', { ai: e.target.checked }).then(props.onChange)
          }
        />{' '}
        <strong>IA</strong>
      </label>
      <span className="small muted">
        {ai
          ? 'Activée : une demande qui n’est pas une commande va au modèle choisi (plus lent).'
          : 'Désactivée : seules les commandes sont comprises, tout de suite et sans modèle. « Quelles sont les commandes ? » pour les voir.'}
      </span>
    </div>
  );
}

export function Conversation(props: { status: StatusDto | null; onStatusChange: () => void }) {
  const module = useModule();
  const state = useLive();
  const turnsApi = useApi<{ turns: TurnDto[] }>(module.url('/turns'));
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, force] = useState(0);
  const { reload } = turnsApi;

  // New turns and updates arrive live; the list is reloaded when a turn ends.
  useEffect(() => live.subscribe(() => force((n) => n + 1)), []);
  useEffect(() => {
    if (state.state === 'idle') reload();
  }, [state.state, reload]);

  const turns = [...(turnsApi.data?.turns ?? [])];
  for (const turn of live.turns.values()) {
    const index = turns.findIndex((t) => t.id === turn.id);
    if (index >= 0) turns[index] = turn;
    else if (turn.id > (turns[0]?.id ?? 0)) turns.unshift(turn);
  }
  turns.sort((a, b) => b.id - a.id);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    setError(null);
    try {
      await module.api.post('/turn/text', { text });
      setText('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSending(false);
      reload();
    }
  };
  const listening = state.state === 'listening';
  const key = props.status?.hotkey.key?.label;

  return (
    <Card
      title={
        <span className="as-title">
          Conversation{' '}
          <StateBadge tone={state.state === 'idle' ? 'neutral' : 'running'}>
            {STATE_LABELS[state.state]}
          </StateBadge>
        </span>
      }
      actions={
        <div className="as-row">
          <Link className="small" to={module.path('commands')}>
            Commandes
          </Link>
          <Link className="small" to={module.path('mots')}>
            Mots
          </Link>
          <Button
            variant="secondary"
            small
            onClick={() => {
              live.turns.clear();
              void module.api.post('/reset').then(reload);
            }}
          >
            Nouvelle conversation
          </Button>
        </div>
      }
    >
      {props.status && <AiSwitch status={props.status} onChange={props.onStatusChange} />}
      <form className="as-composer" onSubmit={(e) => void send(e)}>
        <button
          type="button"
          className={`as-mic${listening ? ' as-mic--on' : ''}`}
          title={listening ? 'Terminer' : 'Parler'}
          aria-label={listening ? 'Terminer' : 'Parler'}
          onClick={() => void module.api.post(listening ? '/listen/stop' : '/listen/start')}
        >
          <Icon name="mic" size={20} />
        </button>
        <input
          className="input as-composer__input"
          value={text}
          placeholder="Écris au lieu de parler : « ajoute finir le mix pour vendredi »"
          onChange={(e) => setText(e.target.value)}
          aria-label="Demande"
        />
        <Button type="submit" disabled={sending || !text.trim()}>
          Envoyer
        </Button>
      </form>
      <p className="small muted as-help">
        {props.status?.hotkey.available && key ? (
          <>
            Maintiens <strong>{key}</strong> pour parler, relâche pour envoyer (ou appuie une fois,
            parle, puis appuie à nouveau). Le micro de l’app marche aussi.
          </>
        ) : (
          <>
            Clique le micro pour parler (touche globale indisponible :{' '}
            {props.status?.hotkey.reason ?? '…'}).
          </>
        )}
      </p>
      {(error || live.micError) && <ErrorMessage>{error ?? live.micError}</ErrorMessage>}
      {turns.length === 0 ? (
        <p className="muted">
          Rien pour l’instant. Essaie : « ajoute une tâche finir le mix pour vendredi », « qu’est-ce
          que j’ai à faire aujourd’hui ? », « qu’est-ce que je publie cette semaine ? », « résumé de
          la chaîne », « ouvre le planning ».
        </p>
      ) : (
        <ul className="as-turns">
          {turns.map((turn, i) => (
            <TurnView key={turn.id} turn={turn} latest={i === 0} onChange={reload} />
          ))}
        </ul>
      )}
      <p className="small faint">
        La conversation reste en mémoire jusqu’à la fermeture de l’app, puis est oubliée.
      </p>
    </Card>
  );
}
