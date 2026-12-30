// « Versions retrouvées » (v0.55.1): versions whose project disappeared, or
// that an older version of ToolBox deleted from the base and that an automatic
// backup still holds. Searching reads only (a copy of each backup); attaching
// them back to a project is Thomas's click, after a backup of the base.
import { useState } from 'react';
import {
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  errorMessage,
  useApi,
  useModule,
} from '@hub/sdk/frontend';
import type { StateDto } from './types';

interface FoundDto {
  key: string;
  origin: 'orphan' | 'backup';
  backup: string | null;
  name: string;
  originalName: string;
  createdAt: string;
  projectName: string;
  filePath: string;
  fileExists: boolean;
  suggestedGroupId: number | null;
}

/** The list of found versions, grouped by their former project, with « Rattacher ». */
export function FoundVersions(props: { state: StateDto; onChanged: () => void }) {
  const module = useModule();
  const last = useApi<FoundDto[]>(module.url('/recovery'));
  const [found, setFound] = useState<FoundDto[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targets, setTargets] = useState<Record<string, number>>({});
  const list = found ?? last.data ?? [];

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const search = () =>
    act(async () => setFound(await module.api.post<FoundDto[]>('/recovery/search')));

  const projects = props.state.projects;
  const groups = new Map<string, FoundDto[]>();
  for (const f of list) groups.set(f.projectName, [...(groups.get(f.projectName) ?? []), f]);

  const attach = (name: string, items: FoundDto[]) => {
    const groupId = targets[name] ?? items.find((f) => f.suggestedGroupId)?.suggestedGroupId;
    if (!groupId) return;
    const project = projects.find((p) => p.groupId === groupId);
    const titles = items.map((f) => `- ${f.name}`).join('\n');
    if (
      !window.confirm(
        `Rattacher ${items.length} version(s) au projet « ${project?.title ?? groupId} » ?\n\n${titles}\n\nUne sauvegarde de la base est faite avant. Rien n’est supprimé.`,
      )
    )
      return;
    void act(async () => {
      await module.api.post('/recovery/attach', { keys: items.map((f) => f.key), groupId });
      setFound(await module.api.get<FoundDto[]>('/recovery'));
      props.onChanged();
    });
  };

  return (
    <Card
      title="Versions retrouvées"
      actions={
        <Button
          small
          variant={list.length ? 'secondary' : 'primary'}
          disabled={busy}
          onClick={() => void search()}
        >
          {busy ? 'Recherche…' : 'Chercher dans la base et les sauvegardes'}
        </Button>
      }
    >
      <p className="small muted">
        Versions sorties de leur projet, ou effacées par une ancienne version de ToolBox (avec un
        morceau supprimé de la Bibliothèque, par exemple) et encore présentes dans une sauvegarde
        automatique. La recherche lit une copie de chaque sauvegarde, sans rien changer. Rien n’est
        rattaché sans ton clic.
      </p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {list.length === 0 ? (
        <EmptyState title="Aucune version à rattacher.">
          Lance la recherche pour lire la base et les sauvegardes.
        </EmptyState>
      ) : (
        [...groups.entries()].map(([name, items]) => {
          const chosen =
            targets[name] ?? items.find((f) => f.suggestedGroupId)?.suggestedGroupId ?? '';
          const missing = items.filter((f) => !f.fileExists).length;
          return (
            <section key={name} className="ma-found" data-found-project={name}>
              <h3>
                {name} <span className="faint num">{items.length}</span>
              </h3>
              <ul className="list">
                {items.map((f) => (
                  <li key={f.key} className="list__item">
                    <strong>{f.name}</strong>
                    <span className="muted small">
                      {' '}
                      · {f.originalName} · {new Date(f.createdAt).toLocaleDateString('fr-FR')} ·{' '}
                      {f.origin === 'backup' ? `sauvegarde ${f.backup}` : 'dans la base'}
                    </span>
                    {!f.fileExists && (
                      <div className="small error">
                        Copie introuvable ({f.filePath}) : restaure-la depuis la Corbeille de
                        Windows, puis « Relancer » sur la version.
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <div className="inline-form">
                <label className="small">
                  Projet{' '}
                  <select
                    className="input input--short"
                    value={chosen}
                    onChange={(e) => setTargets({ ...targets, [name]: Number(e.target.value) })}
                  >
                    <option value="">Choisir…</option>
                    {projects.map((p) => (
                      <option key={p.groupId} value={p.groupId}>
                        {p.title}
                        {p.kind === 'free' ? ' (analyse libre)' : ''}
                        {p.missingTrack ? ' (morceau supprimé)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <Button small disabled={busy || !chosen} onClick={() => attach(name, items)}>
                  Rattacher les versions retrouvées ({items.length})
                </Button>
                {missing > 0 && (
                  <span className="small muted">{missing} copie(s) à restaurer d’abord</span>
                )}
              </div>
            </section>
          );
        })
      )}
    </Card>
  );
}
