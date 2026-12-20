// Installation of the assistant: each piece (voice recognition, voice, AI) checked and set up.
import { useState } from 'react';
import {
  Button,
  Card,
  ErrorMessage,
  errorMessage,
  ProgressBar,
  StateBadge,
  useModule,
  Icon,
} from '@hub/sdk/frontend';
import type { StatusDto } from '../shared';
import { Advanced } from './Advanced';

function Step(props: { ok: boolean; title: string; children?: React.ReactNode }) {
  return (
    <div className={`as-step${props.ok ? ' as-step--ok' : ''}`}>
      <div className="as-step__head">
        <StateBadge tone={props.ok ? 'success' : 'warning'}>
          {props.ok ? 'Prêt' : 'À faire'}
        </StateBadge>
        <strong>{props.title}</strong>
      </div>
      {props.children && <div className="as-step__body">{props.children}</div>}
    </div>
  );
}

export function Setup(props: { status: StatusDto; reload: () => void }) {
  const module = useModule();
  const { status, reload } = props;
  const [error, setError] = useState<string | null>(null);
  const [customModel, setCustomModel] = useState('');
  const [capturing, setCapturing] = useState(false);
  const act = async (run: () => Promise<unknown>) => {
    setError(null);
    try {
      await run();
    } catch (e) {
      setError(errorMessage(e));
    }
    reload();
  };
  const choose = (body: Record<string, unknown>) => act(() => module.api.put('/choices', body));
  const install = (target: string, id?: string) =>
    act(() => module.api.post('/install', { target, id }));
  const o = status.ollama;
  const toolsMissing = o.capabilities !== null && !o.capabilities.includes('tools');
  const models = [
    ...new Set([
      ...status.choices.models.map((m) => m.tag),
      ...o.installed.map((m) => m.name),
      o.model,
    ]),
  ];
  const hw = status.hardware;

  return (
    <Card
      title="Modèles et réglages"
      actions={
        !status.ready && (
          <Button small onClick={() => void act(() => module.api.post('/install-all'))}>
            Tout installer
          </Button>
        )
      }
    >
      {hw && (
        <p className="small muted">
          Ce PC : {hw.ramGb} Go de mémoire, {hw.threads} fils de calcul
          {hw.gpus.length
            ? `, ${hw.gpus.map((g) => `${g.name}${g.vramGb ? ` (${g.vramGb} Go)` : ''}`).join(', ')}`
            : ''}
          . {status.recommendation?.reason}
        </p>
      )}
      {status.installing.length > 0 && (
        <div className="as-installs">
          {status.installing.map((job) => (
            <div key={job.id} className="small">
              {job.title} {job.message && <span className="muted">· {job.message}</span>}
              <ProgressBar value={job.progress} />
            </div>
          ))}
        </div>
      )}
      {error && <ErrorMessage>{error}</ErrorMessage>}

      <Step
        ok={status.commands.modelInstalled}
        title={
          status.commands.modelInstalled
            ? 'Modèle des commandes installé'
            : 'Modèle des commandes (conseillé, ~120 Mo)'
        }
      >
        <p className="small muted">
          {status.commands.modelLabel} : reconnaît les commandes par le sens (« rajoute… », « mets
          dans ma liste… »), en quelques millisecondes, sans IA.{' '}
          {status.commands.modelInstalled
            ? status.commands.semantic
              ? 'Utilisé.'
              : 'Pas encore chargé.'
            : 'Sans lui, les commandes sont reconnues par les mots seuls (plus strict).'}
        </p>
        {!status.commands.modelInstalled && (
          <Button small onClick={() => void install('embeddings')}>
            Télécharger
          </Button>
        )}
      </Step>

      {!status.settings.ai && (
        <p className="small muted as-note">
          IA désactivée : Ollama et le modèle de langage ne sont pas nécessaires. Active « IA » en
          haut de la conversation pour les installer et les utiliser.
        </p>
      )}
      {status.settings.ai && (
        <>
          <Step
            ok={Boolean(o.version)}
            title={
              o.version
                ? `Ollama ${o.version} est lancé`
                : 'Installer et lancer Ollama (le « cerveau »)'
            }
          >
            {!o.version && (
              <ol className="small as-steps">
                <li>
                  Télécharger Ollama pour Windows :{' '}
                  <a href="https://ollama.com/download" target="_blank" rel="noreferrer">
                    ollama.com/download
                  </a>{' '}
                  (gratuit, open source).
                </li>
                <li>
                  Lancer « OllamaSetup.exe » et suivre l’installation. Ollama démarre ensuite tout
                  seul avec Windows (icône près de l’horloge).
                </li>
                <li>
                  Revenir ici et cliquer « Vérifier ».{' '}
                  {o.canStart && (
                    <>
                      Installé mais arrêté ?{' '}
                      <Button
                        variant="secondary"
                        small
                        onClick={() => void act(() => module.api.post('/ollama/start'))}
                      >
                        Démarrer Ollama
                      </Button>
                    </>
                  )}
                </li>
              </ol>
            )}
            <Button variant="secondary" small onClick={reload}>
              Vérifier
            </Button>
          </Step>

          <Step ok={o.modelInstalled && !toolsMissing} title={`Modèle de langage : ${o.model}`}>
            <div className="as-row">
              <select
                className="input"
                value={o.model}
                onChange={(e) => void choose({ model: e.target.value })}
                aria-label="Modèle"
              >
                {models.map((tag) => {
                  const info = status.choices.models.find((m) => m.tag === tag);
                  const installed = o.installed.some(
                    (m) => m.name === tag || m.name === `${tag}:latest`,
                  );
                  return (
                    <option key={tag} value={tag}>
                      {info ? `${info.label} — ${info.sizeGb} Go, ${info.note}` : tag}
                      {installed && (
                        <>
                          {' '}
                          <Icon name="check" label="installé" />
                        </>
                      )}
                      {tag === status.recommendation?.model ? ' (recommandé)' : ''}
                    </option>
                  );
                })}
              </select>
              {o.version && !o.modelInstalled && (
                <Button small onClick={() => void install('llm', o.model)}>
                  Télécharger
                </Button>
              )}
            </div>
            <form
              className="as-row small"
              onSubmit={(e) => {
                e.preventDefault();
                if (customModel.trim())
                  void choose({ model: customModel.trim() }).then(() => setCustomModel(''));
              }}
            >
              <input
                className="input"
                value={customModel}
                placeholder="Autre modèle d’ollama.com/library, ex. qwen3.5:9b"
                onChange={(e) => setCustomModel(e.target.value)}
              />
              <Button type="submit" variant="secondary" small disabled={!customModel.trim()}>
                Choisir
              </Button>
            </form>
            {toolsMissing && (
              <ErrorMessage>
                Ce modèle ne sait pas appeler d’outils (Ollama ne déclare pas « tools ») : il pourra
                répondre, mais pas agir sur ToolBox. Choisis-en un autre.
              </ErrorMessage>
            )}
            <div className="as-row small">
              <label
                className="as-inline"
                title="Lit tel quel le résultat des outils, sans reformulation par le modèle"
              >
                Réponses directes{' '}
                <select
                  className="input"
                  value={status.settings.directReplies}
                  onChange={(e) => void choose({ directReplies: e.target.value })}
                >
                  <option value="auto">
                    Automatique ({status.settings.directReads ? 'activées' : 'désactivées'} sur ce
                    PC)
                  </option>
                  <option value="on">Activées (plus rapide)</option>
                  <option value="off">Désactivées</option>
                </select>
              </label>
              <label
                className="as-inline"
                title="Durée pendant laquelle Ollama garde le modèle chargé"
              >
                Garder en mémoire{' '}
                <select
                  className="input"
                  value={status.settings.keepAlive}
                  onChange={(e) => void choose({ keepAlive: e.target.value })}
                >
                  <option value="10m">10 min</option>
                  <option value="30m">30 min</option>
                  <option value="2h">2 h</option>
                  <option value="-1">toujours</option>
                </select>
              </label>
            </div>
          </Step>
        </>
      )}

      <Step
        ok={Boolean(status.whisper.engine && status.whisper.modelInstalled)}
        title="Reconnaissance vocale (whisper.cpp)"
      >
        <div className="as-row">
          {!status.whisper.engine && (
            <Button small onClick={() => void install('whisper-engine')}>
              Installer le moteur
            </Button>
          )}
          <select
            className="input"
            value={status.whisper.model}
            onChange={(e) => void choose({ whisperModel: e.target.value })}
            aria-label="Modèle de reconnaissance"
          >
            {status.choices.whisper.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} — {m.note}
                {m.id === status.recommendation?.whisper ? ' (recommandé)' : ''}
              </option>
            ))}
          </select>
          {!status.whisper.modelInstalled && (
            <Button small onClick={() => void install('whisper-model', status.whisper.model)}>
              Télécharger
            </Button>
          )}
        </div>
      </Step>

      <Step ok={Boolean(status.piper.engine && status.piper.voiceInstalled)} title="Voix (Piper)">
        <div className="as-row">
          {!status.piper.engine && (
            <Button small onClick={() => void install('piper-engine')}>
              Installer le moteur
            </Button>
          )}
          <select
            className="input"
            value={status.piper.voice}
            onChange={(e) => void choose({ voice: e.target.value })}
            aria-label="Voix"
          >
            {status.choices.voices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
          {!status.piper.voiceInstalled ? (
            <Button small onClick={() => void install('voice', status.piper.voice)}>
              Télécharger
            </Button>
          ) : (
            <Button
              variant="secondary"
              small
              disabled={!status.piper.engine}
              onClick={() => void act(() => module.api.post('/voice/test'))}
            >
              Écouter
            </Button>
          )}
        </div>
        <div className="as-row small">
          <label className="as-inline">
            Vitesse {status.settings.speed.toFixed(2).replace('.', ',')}
            <input
              type="range"
              min={0.7}
              max={1.5}
              step={0.05}
              value={status.settings.speed}
              onChange={(e) => void choose({ speed: Number(e.target.value) })}
            />
          </label>
          <label className="as-inline">
            <input
              type="checkbox"
              checked={status.settings.speakReplies}
              onChange={(e) => void choose({ speakReplies: e.target.checked })}
            />{' '}
            Répondre à voix haute
          </label>
          <label className="as-inline" title="Un son très court quand le micro reçoit ta voix">
            <input
              type="checkbox"
              checked={status.settings.readySound}
              onChange={(e) => void choose({ readySound: e.target.checked })}
            />{' '}
            Son « micro prêt »
          </label>
        </div>
      </Step>

      <Step
        ok={status.hotkey.available}
        title={`Touche « parler » : ${status.hotkey.key?.label ?? 'aucune'}`}
      >
        {status.hotkey.available ? (
          <div className="as-row">
            <Button
              variant="secondary"
              small
              disabled={capturing}
              onClick={() => {
                setCapturing(true);
                void act(() => module.api.post('/hotkey/capture')).finally(() =>
                  setCapturing(false),
                );
              }}
            >
              {capturing ? 'Appuie sur la touche voulue…' : 'Changer la touche'}
            </Button>
          </div>
        ) : (
          <p className="small">{status.hotkey.reason}</p>
        )}
        <details className="small muted">
          <summary>À propos de la touche Copilot</summary>
          <p>
            Elle envoie la combinaison Win+Maj+F23 : ToolBox l’entend même sans le focus. Mais
            Windows ouvre aussi Copilot (ou la Recherche) : le réglage Windows « Personnaliser la
            touche Copilot » ne propose que des apps du Microsoft Store. Sur certains PC, la touche
            envoie son relâchement tout de suite : on ne peut pas la maintenir, l’assistant passe
            alors en « appuyer pour commencer, appuyer pour finir ».
          </p>
          <p>
            Solution propre : PowerToys › Gestionnaire de clavier › « Remapper un raccourci » :
            Win+Maj+F23 → F24, puis « Changer la touche » ici et appuyer sur la touche Copilot. Ou
            choisir une autre touche (Ctrl droit, F13…).
          </p>
        </details>
      </Step>

      <Step
        ok={status.bar.key !== null}
        title={`Barre de commande écrite : ${status.bar.key ? status.bar.key.label : 'désactivée (aucune touche)'}`}
      >
        <p className="small muted">
          Une petite barre par-dessus l’application en cours, sans afficher ToolBox : tu écris la
          commande, Entrée l’envoie, Échap ferme. Mêmes commandes, mêmes droits et mêmes
          confirmations qu’à la voix ; la réponse s’affiche dans la barre.
        </p>
        {status.hotkey.available ? (
          <>
            <div className="as-row">
              <Button
                variant="secondary"
                small
                disabled={capturing}
                onClick={() => {
                  setCapturing(true);
                  void act(() => module.api.post('/hotkey/capture', { target: 'bar' })).finally(
                    () => setCapturing(false),
                  );
                }}
              >
                {capturing
                  ? 'Appuie sur la touche ou la combinaison voulue…'
                  : status.bar.key
                    ? 'Changer la touche'
                    : 'Choisir la touche'}
              </Button>
              {status.bar.key && (
                <Button
                  variant="secondary"
                  small
                  onClick={() => void act(() => module.api.post('/hotkey/clear-bar'))}
                >
                  Désactiver
                </Button>
              )}
              <label className="as-inline">
                <input
                  type="checkbox"
                  checked={status.bar.onlyWhenOpen}
                  onChange={(e) => void choose({ barOnlyWhenOpen: e.target.checked })}
                />{' '}
                Seulement quand la fenêtre de ToolBox est ouverte
              </label>
            </div>
            <p className="small muted">
              {status.bar.onlyWhenOpen
                ? 'ToolBox caché dans la zone de notification : la touche reste à tes autres applications, aucune barre.'
                : 'La barre s’ouvre aussi quand ToolBox est caché dans la zone de notification.'}
            </p>
            <div className="as-row">
              <label className="as-inline">
                <input
                  type="radio"
                  name="bar-mode"
                  checked={status.bar.mode === 'double'}
                  onChange={() => void choose({ barMode: 'double' })}
                />{' '}
                Double appui
              </label>
              <label className="as-inline">
                <input
                  type="radio"
                  name="bar-mode"
                  checked={status.bar.mode === 'single'}
                  onChange={() => void choose({ barMode: 'single' })}
                />{' '}
                Appui simple
              </label>
              {status.bar.mode === 'double' && (
                <label className="as-inline">
                  Délai du double appui{' '}
                  <input
                    type="range"
                    min={150}
                    max={1000}
                    step={50}
                    value={status.bar.doubleMs}
                    onChange={(e) => void choose({ barDoubleMs: Number(e.target.value) })}
                  />{' '}
                  <span className="num">{status.bar.doubleMs} ms</span>
                </label>
              )}
            </div>
            {status.bar.conflict && (
              <p className={`small ${status.bar.conflict.warning ? 'error' : 'muted'}`}>
                {status.bar.conflict.text}
              </p>
            )}
            <label className="as-inline">
              <input
                type="checkbox"
                checked={status.bar.speak}
                onChange={(e) => void choose({ speakTyped: e.target.checked })}
              />{' '}
              Lire aussi la réponse à voix haute
            </label>
          </>
        ) : (
          <p className="small">{status.hotkey.reason}</p>
        )}
      </Step>

      <details className="as-advanced">
        <summary>Réglages avancés</summary>
        <Advanced status={status} choose={choose} />
      </details>
    </Card>
  );
}
