// v0.52.1 (Expérimental, ADR 0070): the scan's state on the page — per
// scanned folder its counts, its last scan, its task (gauge, Annuler) — with
// « Scanner maintenant », the problems (with their reason) and the tracking's
// state (« en pause » shown, the setting in Réglages).
import { useState } from 'react';
import {
  Button,
  Card,
  ErrorMessage,
  errorMessage,
  formatBytes,
  JobCard,
  useModule,
  type JobInfo,
} from '@hub/sdk/frontend';
import type { ProblemDto, ScanStateDto } from '../shared/scan-types';
import { ago } from './explorer-logic';

export function ScanPanel(props: {
  state: ScanStateDto | null;
  jobs: readonly JobInfo[];
  onCancel: (id: string) => void;
  onChanged: () => void;
}) {
  const module = useModule();
  const [problems, setProblems] = useState<ProblemDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const state = props.state;
  if (!state) return null;
  const total = state.roots.reduce((n, r) => n + r.problems, 0);
  const busy = state.roots.some((r) => r.jobId);

  const scanNow = async () => {
    try {
      setError(null);
      await module.api.post('/scan', {});
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      props.onChanged();
    }
  };
  const toggleProblems = async () => {
    if (problems) {
      setProblems(null);
      return;
    }
    try {
      setProblems(await module.api.get<ProblemDto[]>('/problems'));
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Card
      title="Dossiers scannés"
      actions={
        <div className="fichiers-scan__actions">
          <a className="button button--secondary button--small" href="#/settings?s=fichiers">
            Réglages
          </a>
          <Button small onClick={() => void scanNow()} disabled={!state.roots.length}>
            Scanner maintenant
          </Button>
        </div>
      }
    >
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <p className="muted fichiers-scan__note">
        Lecture seule : ToolBox lit les noms, tailles, dates et attributs, jamais le contenu, et
        n’écrit rien dans tes dossiers.{' '}
        {state.paused ? (
          <strong>Suivi en pause</strong>
        ) : (
          `Suivi des changements : ${state.watching ? 'actif' : 'pas encore démarré'}.`
        )}
      </p>
      {!state.roots.length && (
        <p className="muted">Aucun dossier dans la liste : ajoute-en dans les Réglages.</p>
      )}
      <ul className="fichiers-scan__list">
        {state.roots.map((r) => {
          const job = r.jobId ? props.jobs.find((j) => j.id === r.jobId) : undefined;
          return (
            <li key={r.id} className="fichiers-scan__root">
              <div className="fichiers-scan__line">
                <strong>{r.name}</strong>
                <code className="fichiers-root__path">{r.path}</code>
                {r.missing && <span className="badge badge--danger">Introuvable</span>}
                {r.oneDrive && (
                  <span
                    className="badge badge--warning"
                    title="Les fichiers « en ligne uniquement » sont listés, jamais téléchargés."
                  >
                    OneDrive
                  </span>
                )}
              </div>
              <div className="muted fichiers-scan__line">
                {r.files.toLocaleString('fr-FR')} fichier(s) · {r.dirs.toLocaleString('fr-FR')}{' '}
                dossier(s) · {formatBytes(r.bytes)} · dernier scan {ago(r.lastScanAt)}
                {r.lastFullAt && r.lastFullAt !== r.lastScanAt
                  ? ` (complet ${ago(r.lastFullAt)})`
                  : ''}
                {r.missing &&
                  ' · introuvable au dernier scan (renommé, disque débranché ?) : ses données sont gardées'}
              </div>
              {job && <JobCard job={job} onCancel={props.onCancel} />}
            </li>
          );
        })}
      </ul>
      {total > 0 && (
        <div className="fichiers-scan__problems">
          <Button small variant="secondary" onClick={() => void toggleProblems()}>
            {problems ? 'Masquer les problèmes' : `Problèmes (${total})`}
          </Button>
          {problems && (
            <ul className="fichiers-problems">
              {problems.slice(0, 500).map((p) => (
                <li key={p.id}>
                  <span className="fichiers-kind">{p.label}</span>{' '}
                  <code className="fichiers-root__path">{p.path}</code>
                  <span className="muted"> — {p.reason}</span>
                </li>
              ))}
              {problems.length > 500 && (
                <li className="muted">… et {problems.length - 500} autre(s).</li>
              )}
            </ul>
          )}
        </div>
      )}
      {busy && (
        <p className="muted fichiers-scan__note">
          ToolBox reste utilisable pendant le scan ; le contenu s’affiche au fur et à mesure.
        </p>
      )}
    </Card>
  );
}
