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
import { problemCount, type ProblemGroup } from '../shared/problems';
import type { ScanStateDto } from '../shared/scan-types';
import { ago } from './explorer-logic';

export function ScanPanel(props: {
  state: ScanStateDto | null;
  jobs: readonly JobInfo[];
  onCancel: (id: string) => void;
  onChanged: () => void;
  /** v0.53.0: the actions on the files are allowed (the sentence changes). */
  acting?: boolean;
}) {
  const module = useModule();
  const [problems, setProblems] = useState<ProblemGroup[] | null>(null);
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
      setProblems(await module.api.get<ProblemGroup[]>('/problems'));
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
        {props.acting
          ? 'Le scan lit les noms, tailles, dates et attributs, jamais le contenu. Actions sur les fichiers autorisées : seulement sur un clic de ta part, avec « Annuler ».'
          : 'Lecture seule : ToolBox lit les noms, tailles, dates et attributs, jamais le contenu, et n’écrit rien dans tes dossiers.'}{' '}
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
          {problems && <ProblemGroups groups={problems} />}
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

/** The problems by kind, then by folder, each folder expandable (v0.52.3). */
function ProblemGroups(props: { groups: ProblemGroup[] }) {
  if (!props.groups.length) return <p className="muted">Aucun problème au dernier scan.</p>;
  return (
    <div className="fichiers-problems">
      {props.groups.map((g) => (
        <section key={g.kind} className="fichiers-problems__kind">
          <h4>
            {g.label} <span className="muted">({g.count})</span>
          </h4>
          {g.kind === 'long-path' && (
            <p className="muted fichiers-problems__note">
              Ces fichiers s’ouvrent normalement. Ils comptent pour la future sauvegarde : certains
              outils de copie refusent les chemins de plus de 260 caractères.
            </p>
          )}
          {g.folders.map((f) => (
            <details key={f.folder}>
              <summary>
                {problemCount(g.kind, f.count)} dans{' '}
                <code className="fichiers-root__path">{f.folder}</code>
              </summary>
              <ul>
                {f.items.map((p) => (
                  <li key={p.id}>
                    <code className="fichiers-root__path">
                      {p.path.slice(f.folder.length) || p.path}
                    </code>
                    <span className="muted"> — {p.reason}</span>
                  </li>
                ))}
                {f.count > f.items.length && (
                  <li className="muted">… et {f.count - f.items.length} autre(s).</li>
                )}
              </ul>
            </details>
          ))}
        </section>
      ))}
    </div>
  );
}
