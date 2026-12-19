// Videos deleted from YouTube by ToolBox before v0.55.1 (ADR 0077), found again:
// their YouTube ids from the module's log lines « Vidéo … supprimée de YouTube
// (demande explicite) », their planning element (title, description, date, track,
// generated file) from the automatic backups of the database, read through
// read-only copies. The list is kept in the module's data folder and only ever
// grows: nothing here deletes anything, and nothing is sent without a click.
import type { ModuleContext } from '@hub/sdk/backend';
import type { ItemKind } from './plan';

/** One video deleted from YouTube, as far as it could be found again. */
export interface DeletedVideo {
  /** YouTube id of the deleted video. */
  videoId: string;
  /** When ToolBox deleted it (log line), or null when unknown. */
  deletedAt: string | null;
  /** Backup it was found in; null while not found. */
  backup: string | null;
  kind: ItemKind | null;
  position: number | null;
  title: string | null;
  description: string | null;
  tags: string[];
  /** Original publication instant (UTC) of the element. */
  scheduledAt: string | null;
  /** State in the planning when the backup was taken (published, scheduled…). */
  state: string | null;
  trackId: number | null;
  releaseDate: string | null;
  releaseTime: string | null;
  /** Generated long video of the release (youtube-video), for the full video. */
  localVideoId: number | null;
  packItemId: number | null;
  customReelId: number | null;
  /** Element of the planning created by « Renvoyer », once clicked. */
  resentItemId: number | null;
  resentAt: string | null;
}

const FILE = 'videos-supprimees.json';
/** The exact log line written by the removed deletion (up to v0.55.0). */
const DELETED_LINE = /^Vidéo (\S+) supprimée de YouTube \(demande explicite\)/;

/** YouTube ids deleted by ToolBox, with the time of their log line, from log messages. */
export function deletedFromLogs(entries: { ts: string; message: string }[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const entry of entries) {
    const match = DELETED_LINE.exec(entry.message);
    if (match?.[1] && !found.has(match[1])) found.set(match[1], entry.ts);
  }
  return found;
}

function emptyEntry(videoId: string, deletedAt: string | null): DeletedVideo {
  return {
    videoId,
    deletedAt,
    backup: null,
    kind: null,
    position: null,
    title: null,
    description: null,
    tags: [],
    scheduledAt: null,
    state: null,
    trackId: null,
    releaseDate: null,
    releaseTime: null,
    localVideoId: null,
    packItemId: null,
    customReelId: null,
    resentItemId: null,
    resentAt: null,
  };
}

/** Planning element of a backup row (items joined with releases). */
function fromBackupRow(row: Record<string, unknown>): Partial<DeletedVideo> {
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  const num = (value: unknown) => (typeof value === 'number' ? value : null);
  let tags: string[] = [];
  try {
    const parsed: unknown = JSON.parse(text(row.tags) ?? '[]');
    if (Array.isArray(parsed)) tags = parsed.map(String);
  } catch {
    tags = [];
  }
  return {
    kind: text(row.kind) as ItemKind | null,
    position: num(row.position),
    title: text(row.title),
    description: text(row.description),
    tags,
    scheduledAt: text(row.scheduled_at),
    state: text(row.state),
    trackId: num(row.track_id),
    releaseDate: text(row.release_date),
    releaseTime: text(row.release_time),
    localVideoId: num(row.release_video_id),
    packItemId: num(row.pack_item_id),
    customReelId: num(row.custom_reel_id),
  };
}

/** The list kept in the data folder (empty when there is none yet). */
export function loadDeleted(ctx: ModuleContext): DeletedVideo[] {
  try {
    const raw = ctx.files.readFile(ctx.files.dataPath(FILE));
    const parsed = JSON.parse(new TextDecoder().decode(raw)) as { videos?: DeletedVideo[] };
    return Array.isArray(parsed.videos) ? parsed.videos : [];
  } catch {
    return [];
  }
}

export function saveDeleted(ctx: ModuleContext, videos: DeletedVideo[]): void {
  ctx.files.writeFile(
    ctx.files.dataPath(FILE),
    new TextEncoder().encode(JSON.stringify({ version: 1, videos }, null, 2)),
  );
}

/**
 * Brings the list up to date: new ids from the logs are added (never removed),
 * then the backups are read (newest first, read-only copies) for the ones not
 * found yet. `withBackups: false` only reads the logs (cheap, at start-up).
 */
export function refreshDeleted(
  ctx: ModuleContext,
  options: { withBackups: boolean },
): DeletedVideo[] {
  const videos = loadDeleted(ctx);
  const byId = new Map(videos.map((video) => [video.videoId, video]));
  const fromLogs = deletedFromLogs(
    ctx.logger.history?.('supprimée de YouTube (demande explicite)') ?? [],
  );
  for (const [videoId, at] of fromLogs) {
    if (!byId.has(videoId)) {
      const entry = emptyEntry(videoId, at);
      videos.push(entry);
      byId.set(videoId, entry);
    }
  }
  const missing = () => videos.filter((video) => video.backup === null);
  if (options.withBackups && missing().length > 0 && ctx.db.readBackups) {
    const items = ctx.db.table('items');
    const releases = ctx.db.table('releases');
    ctx.db.readBackups(
      (backup) => {
        const wanted = missing().map((video) => video.videoId);
        if (wanted.length === 0) return undefined;
        const rows = backup.all(
          `SELECT i.*, r.track_id, r.release_date, r.release_time, r.video_id AS release_video_id
             FROM ${items} i JOIN ${releases} r ON r.id = i.release_id
            WHERE i.yt_video_id IN (${wanted.map(() => '?').join(', ')})`,
          ...wanted,
        );
        for (const row of rows) {
          const entry = byId.get(String(row.yt_video_id));
          if (!entry || entry.backup !== null) continue;
          Object.assign(entry, fromBackupRow(row), { backup: backup.name });
        }
        return rows.length > 0 ? rows.length : undefined;
      },
      () => missing().length === 0,
    );
  }
  videos.sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''));
  saveDeleted(ctx, videos);
  return videos;
}
