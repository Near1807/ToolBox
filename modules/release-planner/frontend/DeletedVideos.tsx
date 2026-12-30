// « Vidéos supprimées de YouTube »: the videos ToolBox deleted before v0.55.1
// (ADR 0077), found again in the logs and the automatic backups (read-only
// copies). « Renvoyer » uploads one again, in private and without a date, with
// its original texts; nothing is sent without that click.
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
import { longDate } from './dates';

interface DeletedVideo {
  videoId: string;
  deletedAt: string | null;
  backup: string | null;
  label: string | null;
  title: string | null;
  description: string | null;
  scheduledAt: string | null;
  state: string | null;
  trackTitle: string | null;
  file: { path: string | null; exists: boolean };
  resent: { itemId: number; state: string } | null;
}

/** French date of an instant (UTC ISO), or a dash. */
function when(instant: string | null): string {
  return instant ? longDate(instant.slice(0, 10), true) : '—';
}

const STATE_LABEL: Record<string, string> = {
  published: 'publiée',
  scheduled: 'programmée',
  'to-schedule': 'en privé sans date',
};

export function DeletedVideos(props: { onChanged: (message?: string) => void }) {
  const module = useModule();
  const list = useApi<DeletedVideo[]>(module.url('/deleted-videos'));
  const [videos, setVideos] = useState<DeletedVideo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = videos ?? list.data;

  const search = async () => {
    setBusy('search');
    setError(null);
    try {
      setVideos(await module.api.post<DeletedVideo[]>('/deleted-videos/search'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const resend = async (video: DeletedVideo) => {
    const name = video.title ?? video.videoId;
    if (
      !window.confirm(
        `Renvoyer « ${name} » sur YouTube ?\n\nElle part en PRIVÉ, sans date, avec son titre et sa description d’origine. Tu la programmes ensuite. Ce sera une nouvelle vidéo (nouveau lien, sans les vues ni les commentaires d’avant).`,
      )
    )
      return;
    setBusy(video.videoId);
    setError(null);
    try {
      const updated = await module.api.post<DeletedVideo>(
        `/deleted-videos/${encodeURIComponent(video.videoId)}/resend`,
      );
      setVideos((shown ?? []).map((v) => (v.videoId === video.videoId ? updated : v)));
      props.onChanged(`« ${name} » : envoi en privé lancé (voir Tâches).`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title="Vidéos supprimées de YouTube">
      <p className="muted small">
        Vidéos supprimées de YouTube par ToolBox avant la v0.55.1, retrouvées dans les journaux et
        les sauvegardes automatiques de la base (lues par une copie, jamais modifiées). Une vidéo
        supprimée ne revient pas avec ses vues ni ses commentaires : « Renvoyer » en crée une
        nouvelle, en privé, que tu programmes ensuite.
      </p>
      <div className="inline-form">
        <Button
          small
          variant={shown?.some((v) => v.backup === null) ? 'primary' : 'secondary'}
          disabled={busy !== null}
          onClick={() => void search()}
        >
          {busy === 'search' ? 'Recherche dans les sauvegardes…' : 'Chercher dans les sauvegardes'}
        </Button>
      </div>
      {(error ?? list.error) && <ErrorMessage>{error ?? list.error}</ErrorMessage>}
      {shown && shown.length === 0 && (
        <EmptyState title="Aucune vidéo supprimée retrouvée">
          Rien dans les journaux pour l’instant : « Chercher dans les sauvegardes » relit aussi les
          journaux.
        </EmptyState>
      )}
      {shown && shown.length > 0 && (
        <ul className="list" data-deleted-videos>
          {shown.map((video) => (
            <li key={video.videoId} className="list__item list__item--top">
              <div>
                <strong>{video.title ?? `Vidéo ${video.videoId}`}</strong>
                <div className="muted small">
                  {[video.trackTitle, video.label].filter(Boolean).join(' · ')}
                  {video.state &&
                    ` · ${STATE_LABEL[video.state] ?? video.state} avant la suppression`}
                </div>
                <div className="small">
                  Sortie d’origine : {when(video.scheduledAt)} · supprimée le{' '}
                  {when(video.deletedAt)}
                </div>
                <div className="small">
                  {video.backup === null
                    ? 'Pas retrouvée dans les sauvegardes : seul son identifiant YouTube est connu.'
                    : video.file.exists
                      ? `Fichier vidéo sur le PC : ${video.file.path}`
                      : `Fichier vidéo introuvable sur le PC${video.file.path ? ` (${video.file.path})` : ''} : régénère-le d’abord.`}
                </div>
                {video.resent && (
                  <div className="small">Renvoyée : voir l’élément dans le planning.</div>
                )}
              </div>
              <span className="inline-form">
                <Button
                  small
                  disabled={
                    busy !== null ||
                    video.resent !== null ||
                    video.backup === null ||
                    !video.file.exists
                  }
                  onClick={() => void resend(video)}
                >
                  {busy === video.videoId ? 'Envoi…' : 'Renvoyer'}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
