// The written command bar, in the floating window over the application in use
// (ToolBox stays hidden): Entrée sends, Échap closes. Same path as the voice
// without the transcription; the answer is shown here (« Tâche ajoutée : … »
// with « Annuler »), a confirmation or a « Tu voulais dire … ? » is answered
// here. It closes by itself a few seconds after a finished answer, and never
// stays without an answer running: without the keyboard it closes after a
// moment, and it has a cross (bar-life.ts, v0.55.2).
import { useEffect, useRef, useState } from 'react';
import { Button, errorMessage, FloatingPanel, useModule } from '@hub/sdk/frontend';
import type { TurnDto } from '../shared';
import { ANSWER_TIMEOUT_MS, barCloseDelay } from './bar-life';

export function CommandBar(props: { turn: TurnDto | null; onTurn: (turn: TurnDto) => void }) {
  const module = useModule();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const turn = props.turn;
  // Gone at once on screen, whether the backend answers or not (a request
  // that never comes back can no longer leave the bar on screen).
  const [gone, setGone] = useState(false);
  const close = () => {
    setGone(true);
    void module.api.post('/bar/close').catch(() => {});
  };

  // Whether the keys come here. The window gets the keyboard a moment after
  // it shows (focus the field then); if the system kept it on the application
  // in front, the bar says so and asks for a click (electron/overlay-focus.ts).
  const [keys, setKeys] = useState<boolean | null>(null);
  const [hadKeys, setHadKeys] = useState(false);
  useEffect(() => {
    const focus = () => {
      setKeys(true);
      setHadKeys(true);
      input.current?.focus();
    };
    const blur = () => setKeys(false);
    input.current?.focus();
    window.addEventListener('focus', focus);
    window.addEventListener('blur', blur);
    const stop = window.toolbox?.overlay?.onKeyboard?.((has) => (has ? focus() : blur()));
    // No answer from the window (browser, older shell): what the page sees.
    const check = setTimeout(() => setKeys((k) => k ?? document.hasFocus()), 600);
    return () => {
      window.removeEventListener('focus', focus);
      window.removeEventListener('blur', blur);
      stop?.();
      clearTimeout(check);
    };
  }, []);
  // Closes by itself: after a finished answer or an error, or without the
  // keyboard; never while an answer runs or a question waits.
  const delay = barCloseDelay({
    keys,
    hadKeys,
    busy,
    pending: Boolean(turn?.pending),
    typing: text !== '',
    answered: Boolean(turn),
    error: Boolean(error),
  });
  useEffect(() => {
    if (delay === null) return;
    const id = setTimeout(close, delay);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [delay, turn?.id, error]);

  const run = async (request: () => Promise<{ turn: TurnDto | null }>) => {
    setBusy(true);
    setError(null);
    try {
      // An answer that never comes: an error after a while, so the bar can go.
      const result = await Promise.race([
        request(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Pas de réponse : réessaie.')), ANSWER_TIMEOUT_MS),
        ),
      ]);
      if (result.turn) props.onTurn(result.turn);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };
  const send = () => {
    const value = text.trim();
    if (!value || busy) return;
    setText('');
    void run(() => module.api.post<{ turn: TurnDto }>('/bar/send', { text: value }));
  };
  const answer = (body: { yes?: boolean; choice?: number }) =>
    turn && void run(() => module.api.post<{ turn: TurnDto }>(`/turns/${turn.id}/answer`, body));
  const undo = (index: number) =>
    turn &&
    void module.api
      .post(`/turns/${turn.id}/actions/${index}/undo`)
      .then(() =>
        props.onTurn({
          ...turn,
          actions: turn.actions.map((a, i) => (i === index ? { ...a, undone: true } : a)),
        }),
      )
      .catch((err: unknown) => setError(errorMessage(err)));

  if (gone) return null;
  return (
    <FloatingPanel label="Barre de commande de l’assistant" focus onClose={close}>
      <div className={`as-bar${keys === false ? ' as-bar--no-keys' : ''}`}>
        {keys === false && (
          <p className="as-bar__line as-bar__hint" role="status">
            Clique dans le champ pour écrire : le clavier est resté sur l’autre application. Sans
            clic, la barre se ferme d’elle-même.
          </p>
        )}
        <input
          ref={input}
          className="input as-bar__input"
          value={text}
          placeholder="Écris une commande…  (Entrée envoie, Échap ferme)"
          aria-label="Commande écrite"
          autoFocus
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              send();
            }
            // Échap: the panel's own key (FloatingPanel onClose).
          }}
        />
        {busy && <p className="as-bar__line muted">…</p>}
        {turn && !busy && (
          <div className="as-bar__answer" role="status">
            {turn.reply && <p className="as-bar__line">{turn.reply}</p>}
            {turn.pending?.kind === 'confirm' && (
              <div className="as-bar__actions">
                <Button small onClick={() => answer({ yes: true })}>
                  Oui
                </Button>
                <Button variant="secondary" small onClick={() => answer({ yes: false })}>
                  Non
                </Button>
              </div>
            )}
            {turn.pending?.kind === 'choose' && turn.pending.options && (
              <div className="as-bar__actions">
                {turn.pending.options.map((option, i) => (
                  <Button
                    key={option}
                    variant="secondary"
                    small
                    onClick={() => answer({ choice: i })}
                  >
                    {option}
                  </Button>
                ))}
              </div>
            )}
            {turn.actions.map(
              (a, i) =>
                a.undoId && (
                  <div key={i} className="as-bar__actions">
                    {a.undone ? (
                      <span className="small muted">Annulé : {a.message}</span>
                    ) : (
                      <Button variant="secondary" small onClick={() => undo(i)}>
                        Annuler
                      </Button>
                    )}
                  </div>
                ),
            )}
          </div>
        )}
        {error && <p className="as-bar__line error">{error}</p>}
      </div>
    </FloatingPanel>
  );
}
