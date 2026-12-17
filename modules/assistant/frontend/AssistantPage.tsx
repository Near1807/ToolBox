// Page of the assistant: conversation (what was heard, the answer, the actions
// with « Annuler », « C'était… » when not understood), the « IA » switch,
// typing instead of speaking, latencies, the rights, and the setup (models,
// voice, key, advanced: thresholds and instructions of the model).
import { useEffect } from 'react';
import { Card, ErrorMessage, Page, useApi, useModule } from '@hub/sdk/frontend';
import type { CommandsDto, StatusDto } from '../shared';
import { RightsCard } from './CommandsPage';
import { Conversation } from './Conversation';
import { Setup } from './Setup';

export function AssistantPage() {
  const module = useModule();
  const status = useApi<StatusDto>(module.url('/status'));
  const commands = useApi<CommandsDto>(module.url('/commands'));
  const installing = (status.data?.installing.length ?? 0) > 0;
  const { reload } = status;
  useEffect(() => {
    if (!installing) return;
    const timer = setInterval(reload, 2000);
    return () => clearInterval(timer);
  }, [installing, reload]);

  return (
    <Page
      title="Assistant vocal"
      subtitle="100 % local et gratuit : Whisper (oreilles), commandes sans IA, Ollama facultatif (IA), Piper (voix)."
    >
      {status.data && !status.data.ready && (
        <div className="card as-banner">
          <strong>Il manque des éléments pour parler à l’assistant.</strong> Suis les étapes de «
          Modèles et réglages » ci-dessous.
        </div>
      )}
      <div className="as-layout">
        <Conversation status={status.data} onStatusChange={reload} />
        {status.error && <ErrorMessage>{status.error}</ErrorMessage>}
        <div className="as-stack">
          {status.data ? (
            <Setup status={status.data} reload={reload} />
          ) : (
            <Card title="Modèles et réglages">
              <p className="muted">Vérification…</p>
            </Card>
          )}
          {commands.data && <RightsCard rights={commands.data.rights} onChange={commands.reload} />}
        </div>
      </div>
    </Page>
  );
}
