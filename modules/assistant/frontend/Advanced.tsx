// Advanced settings of the assistant.
import { useState } from 'react';
import { Button, ErrorMessage, errorMessage, useApi, useModule } from '@hub/sdk/frontend';
import type { PromptDto, StatusDto } from '../shared';

/** Thresholds of the commands, and the instructions of the model. */
export function Advanced(props: {
  status: StatusDto;
  choose: (body: Record<string, unknown>) => Promise<void>;
}) {
  const module = useModule();
  const prompt = useApi<PromptDto>(module.url('/prompt'));
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { settings } = props.status;
  const text = draft ?? prompt.data?.effective ?? '';
  const save = (value: string) =>
    void module.api
      .put<PromptDto>('/prompt', { text: value })
      .then(() => {
        setDraft(null);
        setError(null);
        prompt.reload();
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  const tokens = Math.round(text.length / 4);
  return (
    <div className="as-advanced__body">
      <h3>Commandes</h3>
      <div className="as-row small">
        <label className="as-inline">
          Seuil de reconnaissance{' '}
          <input
            className="input as-number"
            type="number"
            min={0.5}
            max={0.95}
            step={0.01}
            value={settings.commandThreshold}
            onChange={(e) => void props.choose({ commandThreshold: Number(e.target.value) })}
          />
        </label>
        <label className="as-inline">
          Écart minimal avec la 2e{' '}
          <input
            className="input as-number"
            type="number"
            min={0}
            max={0.3}
            step={0.01}
            value={settings.commandMargin}
            onChange={(e) => void props.choose({ commandMargin: Number(e.target.value) })}
          />
        </label>
      </div>
      <p className="small faint">
        Plus haut = plus strict : moins d’erreurs, mais plus de « pas compris ». « Tester une phrase
        » sur la page Commandes montre le score et l’écart.
      </p>

      <h3>Instructions du modèle (IA)</h3>
      <p className="small muted">
        Ce que le modèle lit avant chaque demande. Plus c’est long, plus il est lent sans carte
        graphique. La sécurité ne dépend pas de ce texte : confirmations, droits et refus sont
        appliqués par l’application, quoi qu’il dise.
      </p>
      <textarea
        className="input as-prompt"
        rows={9}
        value={text}
        onChange={(e) => setDraft(e.target.value)}
        aria-label="Instructions du modèle"
      />
      <div className="as-row small">
        <span className="muted">
          {text.length} caractères (~{tokens} jetons)
          {prompt.data &&
            ` + ~${prompt.data.length.autoTokens} ajoutés + ~${prompt.data.length.toolsTokens} pour les actions`}
        </span>
        <Button small disabled={draft === null} onClick={() => save(text)}>
          Enregistrer
        </Button>
        <Button
          variant="secondary"
          small
          disabled={!prompt.data?.custom && draft === null}
          onClick={() => {
            if (window.confirm('Rétablir les instructions d’origine ? Ton texte sera remplacé.'))
              save('');
          }}
        >
          Rétablir l’original
        </Button>
      </div>
      {prompt.data?.custom ? (
        <p className="small faint">Instructions personnalisées (appliquées tout de suite).</p>
      ) : (
        <p className="small faint">Instructions d’origine.</p>
      )}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {prompt.data && (
        <div className="small as-auto">
          <p className="muted">Ajouté automatiquement par l’application (lecture seule) :</p>
          <pre>{prompt.data.auto.join('\n')}</pre>
          <p className="muted">
            Actions envoyées au modèle ({prompt.data.tools.length}, moins quand la demande ressemble
            à une commande d’un outil) : {prompt.data.tools.join(', ')}
          </p>
        </div>
      )}
    </div>
  );
}
