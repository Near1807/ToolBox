// release-planner: the release calendar of every track. YouTube elements (the
// video, the Reels as Shorts) are uploaded in advance and scheduled on YouTube;
// Instagram elements (post, Reels) are published by hand, with reminders.
// Other modules are reached only through their services (MODULES.md §5.8).
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  AccountError,
  defineBackendModule,
  HttpError,
  idParam,
  requestBody,
  type ModuleContext,
  type OutputRecord,
} from '@hub/sdk/backend';
import { parseTags, toTemplate } from '@hub/sdk/texts';
import { registerAssistantActions } from './assistant';
import {
  RELEASE_PLANNER_SERVICE,
  type PlannedYouTubeItem,
  type ReleasePlannerService,
  type YouTubeQuotaOutlook,
} from '../contract';
import type { CustomReelsService } from '../../custom-reels/contract';
import type { InstagramPackService, PackItem } from '../../instagram-video/contract';
import type { MusicLibraryService, ProjectStatus, Track } from '../../music-library/contract';
import type { VideoEngineService } from '../../video-engine/contract';
import type { YouTubeVideo, YouTubeVideoService } from '../../youtube-video/contract';
import {
  buildPlan,
  CUSTOM_OFFSET,
  DEFAULT_TEMPLATE,
  fillTemplate,
  itemLabel,
  parseAllowedDays,
  parseTemplate,
  PLATFORM,
  releaseDay,
  sanitizeMetadata,
  spreadPlan,
  type ItemKind,
  type ProposedItem,
} from './plan';
import {
  canUpload,
  planUploads,
  quotaMessage,
  quotaOrigin,
  UNIT_COST,
  type QuotaLimits,
} from './quota';
import { loadDeleted, refreshDeleted, saveDeleted, type DeletedVideo } from './recovery';
import { displayStatus, isOnline, stateFromYouTube, type ItemState } from './status';
import {
  migrationV1,
  migrationV2,
  migrationV3,
  migrationV4,
  PlannerStore,
  VISIBILITIES,
  type ItemRow,
  type ReleaseRow,
  type Visibility,
} from './store';
import {
  addDays,
  isDate,
  isTime,
  isTimeZone,
  nextQuotaReset,
  quotaDay,
  utcToZoned,
  weekday,
  weekEnd,
  zonedToUtc,
} from './time';
import {
  addToPlaylist,
  findPlaylist,
  getVideos,
  myChannel,
  setThumbnail,
  shortUrl,
  studioUrl,
  updateSchedule,
  uploadVideo,
  watchUrl,
  YouTubeApiError,
  type VideoMetadata,
} from './youtube';

/**
 * The one scope needed: `youtube.upload` cannot move a publication date
 * (videos.update) nor add to a playlist; `youtube` covers upload, reading the
 * status, thumbnails, scheduling and playlists.
 */
export const YOUTUBE_SCOPES = ['https://www.googleapis.com/auth/youtube'];
const GOOGLE = 'google';
const subject = (trackId: number) => `music-library:track:${trackId}`;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default defineBackendModule({
  migrations: [
    { version: 1, description: 'releases, planned elements, YouTube quota', up: migrationV1 },
    { version: 2, description: 'texts that follow the templates until edited', up: migrationV2 },
    {
      version: 3,
      description: 'Reels perso, J-3 / J-1 alerts, automatic upload',
      up: migrationV3,
    },
    {
      version: 4,
      description: 'YouTube quota spent by other modules (uploads first)',
      up: migrationV4,
    },
  ],

  register(ctx: ModuleContext) {
    // Only the library is required (a release is a track's). The generators are
    // optional: without one, its elements are simply never proposed.
    const library = ctx.services.get<MusicLibraryService>('musicLibrary');
    const optional = {
      engine: ctx.services.optional<VideoEngineService>('videoEngine'),
      youtubeVideos: ctx.services.optional<YouTubeVideoService>('youtubeVideo'),
      packs: ctx.services.optional<InstagramPackService>('instagramPack'),
      customReels: ctx.services.optional<CustomReelsService>('customReels'),
    };
    const features = {
      youtubeVideo: Boolean(optional.youtubeVideos),
      instagramPack: Boolean(optional.packs),
      customReels: Boolean(optional.customReels),
    };
    const absent = (name: string) => () => {
      throw new HttpError(409, `Module « ${name} » absent ou désactivé`);
    };
    const youtubeVideos: YouTubeVideoService = optional.youtubeVideos ?? {
      listVideos: () => [],
      getVideo: () => null,
      texts: () => null,
      setTexts: absent('Vidéo YouTube'),
      render: absent('Vidéo YouTube'),
      setUploaded: () => {},
    };
    const packs: InstagramPackService = optional.packs ?? {
      getPack: () => null,
      getItem: () => null,
      setPublished: absent('Pack Instagram'),
      setCaption: absent('Pack Instagram'),
      renderItem: absent('Pack Instagram'),
    };
    const customReels: CustomReelsService = optional.customReels ?? {
      listReels: () => [],
      getReel: () => null,
      setPublished: absent('Reels depuis mes vidéos'),
      setCaption: absent('Reels depuis mes vidéos'),
      renderReel: absent('Reels depuis mes vidéos'),
    };
    if (!features.customReels)
      ctx.logger.info('Sans « Reels depuis mes vidéos » : pas de Reels perso');
    const store = new PlannerStore(ctx);
    const youtube = (url: string, init?: RequestInit) => ctx.accounts.fetch(GOOGLE, url, init);
    let stopping = false;
    ctx.onShutdown(() => {
      stopping = true;
    });

    // What each YouTube element was made from (youtube-stats links its statistics to tracks).
    const plannerService: ReleasePlannerService = {
      listYouTubeItems: () =>
        store
          .allItems()
          .filter((item) => item.kind === 'youtube' || item.kind === 'short')
          .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))
          .flatMap((item): PlannedYouTubeItem[] => {
            const release = store.release(item.release_id);
            if (!release) return [];
            return [
              {
                itemId: item.id,
                trackId: release.track_id,
                kind: item.kind === 'youtube' ? 'video' : 'short',
                position: item.position,
                label: itemLabel(item.kind, item.position),
                youtubeVideoId: item.yt_video_id,
                scheduledAt: item.scheduled_at,
                publishedAt: item.published_at,
                source:
                  item.kind === 'youtube'
                    ? { type: 'video', videoId: release.video_id }
                    : item.custom_reel_id !== null
                      ? { type: 'custom-reel', customReelId: item.custom_reel_id }
                      : { type: 'cover-reel', packItemId: item.pack_item_id },
              },
            ];
          }),
      // YouTube quota shared with the other modules: the uploads come first.
      youtubeQuota: () => quotaOutlook(),
      recordYouTubeQuota: (moduleId, units, exhausted = false) =>
        store.addSharedQuota(quotaDay(new Date()), moduleId, units, exhausted),
      quotaOrigin: () => quotaOrigin(store.quotaUsage(quotaDay(new Date()))),
    };
    ctx.services.provide(RELEASE_PLANNER_SERVICE, plannerService);

    // Settings -------------------------------------------------------------

    const timeZone = () => {
      const value = ctx.settings.get<string>('timeZone');
      return isTimeZone(value) ? value : 'Europe/Brussels';
    };
    const defaultTime = () => {
      const value = ctx.settings.get<string>('defaultTime');
      return isTime(value) ? value : '18:00';
    };
    const maxPerDay = () => ctx.settings.get<number>('maxPerDay') ?? 1;
    const allowedDays = () =>
      parseAllowedDays(ctx.settings.get<string>('allowedDays') ?? '1,2,3,4,5');
    const mondayRelease = () => ctx.settings.get<boolean>('mondayRelease') !== false;
    const autoUploadOn = () => ctx.settings.get<boolean>('autoUpload') === true;
    const autoUploadDays = () => ctx.settings.get<number>('autoUploadDays') ?? 3;
    const shortDate = (date: string) => date.split('-').reverse().join('/');
    const limits = (): QuotaLimits => ({
      uploadsPerDay: ctx.settings.get<number>('uploadsPerDay') ?? 6,
      unitsPerDay: ctx.settings.get<number>('unitsPerDay') ?? 10_000,
    });
    const local = (instant: string) => utcToZoned(instant, timeZone());

    // « Prêt pour le calendrier » (MODULES.md §5.17): every planned publication
    // (YouTube, Shorts, Instagram), at its local date and time. Read only.
    const CALENDAR_STATES: Record<ItemRow['state'], string> = {
      planned: 'planifié',
      queued: 'en attente d’envoi',
      uploading: 'envoi en cours',
      scheduled: 'programmé sur YouTube',
      'to-schedule': 'à programmer dans Studio',
      published: 'publié',
      failed: 'erreur',
    };
    ctx.calendar.provide({
      category: 'Musique',
      events: (from, to) =>
        store.allItems().flatMap((item) => {
          const when = local(item.scheduled_at);
          if (when.date < from || when.date > to) return [];
          const release = store.release(item.release_id);
          if (!release) return [];
          const track = library.getTrack(release.track_id);
          return [
            {
              id: `item:${item.id}`,
              title: `${track?.title ?? '(morceau supprimé)'} — ${itemLabel(item.kind, item.position)}`,
              start: `${when.date}T${when.time}`,
              durationMin: 0,
              open: `/m/release-planner?item=${item.id}`,
              status:
                item.kind.startsWith('insta') && item.state === 'planned'
                  ? 'à publier à la main'
                  : CALENDAR_STATES[item.state],
            },
          ];
        }),
    });
    const formatInstant = (instant: Date) => {
      const { date, time } = utcToZoned(instant, timeZone());
      return `${date.split('-').reverse().join('/')} à ${time}`;
    };
    const spendUnits = (units: number) => store.addQuota(quotaDay(new Date()), { units });

    /** Today's quota and what the uploads need soon (other modules wait for them). */
    const quotaOutlook = (now = new Date()): YouTubeQuotaOutlook => {
      const usage = store.quotaUsage(quotaDay(now));
      const youtubeItems = store.allItems().filter((item) => PLATFORM[item.kind] === 'youtube');
      const day = 86_400_000;
      const soonLimit = now.getTime() + day + (autoUploadOn() ? autoUploadDays() * day : 0);
      return {
        day: usage.day,
        unitsPerDay: limits().unitsPerDay,
        used: {
          planner: usage.ownUnits ?? usage.units,
          uploads: usage.uploads,
          byModule: usage.others ?? {},
          total: usage.units,
        },
        exhausted: usage.exhausted,
        exhaustedBy: usage.exhaustedBy ?? null,
        uploadsActive: youtubeItems.filter((i) => i.state === 'queued' || i.state === 'uploading')
          .length,
        // Planned within 24 h; with the automatic upload, also what it will pick within 24 h.
        uploadsSoon: youtubeItems.filter(
          (i) =>
            i.state === 'planned' &&
            Date.parse(i.scheduled_at) > now.getTime() &&
            Date.parse(i.scheduled_at) <= soonLimit,
        ).length,
      };
    };

    // Tracks and generated files (through services and ctx.outputs) --------

    const requireTrack = (id: number): Track => {
      const track = library.getTrack(id);
      if (!track) throw new HttpError(404, 'Morceau introuvable');
      return track;
    };

    /** Files of a track registered by every module (ctx.outputs), by "module/ref". */
    const outputsOf = (trackId: number) =>
      new Map(ctx.outputs.bySubject(subject(trackId)).map((r) => [`${r.moduleId}/${r.ref}`, r]));

    interface Source {
      /** The generated element does not exist any more (video deleted, pack item gone). */
      gone: boolean;
      filePath: string | null;
      exists: boolean;
      record: OutputRecord | null;
      packItem: PackItem | null;
      video: YouTubeVideo | null;
    }

    const sourceOf = (
      release: ReleaseRow,
      item: ItemRow,
      records = outputsOf(release.track_id),
    ): Source => {
      if (item.kind === 'youtube') {
        const video = release.video_id ? youtubeVideos.getVideo(release.video_id) : null;
        const record = video ? (records.get(`youtube-video/video:${video.id}`) ?? null) : null;
        return {
          gone: !video,
          filePath: video?.filePath ?? null,
          exists: Boolean(video && (record ? record.exists : existsSync(video.filePath))),
          record,
          packItem: null,
          video,
        };
      }
      if (item.custom_reel_id !== null) {
        // A Reel perso (custom-reels), seen like a Reel of the pack.
        const reel = customReels.getReel(item.custom_reel_id);
        const record = reel ? (records.get(`custom-reels/reel:${reel.id}`) ?? null) : null;
        return {
          gone: !reel,
          filePath: reel?.filePath ?? null,
          exists: Boolean(reel?.filePath && (record ? record.exists : reel.exists)),
          record,
          packItem: reel
            ? {
                id: reel.id,
                kind: 'reel',
                position: reel.position,
                label: reel.label,
                filePath: reel.filePath,
                thumbnailPath: reel.thumbnailPath,
                caption: reel.caption,
                state: reel.state,
                startSec: reel.startSec,
                durationSec: reel.durationSec,
                publishedAt: reel.publishedAt,
              }
            : null,
          video: null,
        };
      }
      const packItem = item.pack_item_id ? packs.getItem(item.pack_item_id) : null;
      const record = packItem ? (records.get(`instagram-video/item:${packItem.id}`) ?? null) : null;
      return {
        gone: !packItem,
        filePath: packItem?.filePath ?? null,
        exists: Boolean(
          packItem?.filePath && (record ? record.exists : existsSync(packItem.filePath)),
        ),
        record,
        packItem,
        video: null,
      };
    };

    // Metadata (templates of the settings, editable per element) -----------

    const hashtagsOf = (tags: string[]) =>
      tags.map((tag) => `#${tag.replace(/\s+/g, '')}`).join(' ');

    const defaultTexts = (
      track: Track,
      kind: ItemKind,
      position: number,
      total: number,
      releaseDate: string,
    ) => {
      const texts = youtubeVideos.texts(track.id);
      const extra = (ctx.settings.get<string>('extraTags') ?? '')
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean);
      const tags = [...(texts?.tags ?? track.tags), ...extra];
      const values = {
        titre: track.title,
        artiste: track.artist,
        titre_youtube: texts?.videoTitle ?? `${track.artist} - ${track.title}`,
        description_youtube: texts?.description ?? '',
        hashtags: hashtagsOf(texts?.tags ?? track.tags),
        date: releaseDate.split('-').reverse().join('/'),
        n: String(position),
        total: String(total),
      };
      const template = (key: string, fallback: string) => ctx.settings.get<string>(key) ?? fallback;
      return kind === 'youtube'
        ? {
            values,
            title: fillTemplate(template('videoTitle', '{titre_youtube}'), values),
            description: fillTemplate(
              template('videoDescription', '{description_youtube}'),
              values,
            ),
            tags,
          }
        : {
            values,
            title: fillTemplate(
              template('shortTitle', '{titre} — {artiste} ({n}/{total})'),
              values,
            ),
            description: fillTemplate(
              template('shortDescription', '{titre} — {artiste}\n{lien_video}\n\n{hashtags}'),
              values,
            ),
            tags,
          };
    };

    /** Template texts of a planned element (YouTube only), from its release. */
    const templateTextsOf = (release: ReleaseRow, item: ItemRow, track: Track) => {
      // Shorts numbered in their order in the release (Reels perso after the pack's).
      const shorts = store
        .itemsOf(release.id)
        .filter((i) => i.kind === 'short')
        .sort((x, y) => x.position - y.position);
      const n =
        item.kind === 'short' ? shorts.findIndex((i) => i.id === item.id) + 1 : item.position;
      return defaultTexts(track, item.kind, n, shorts.length, release.release_date);
    };

    /** Texts of an element: edited ones, otherwise the templates' (kept up to date). */
    const textsOf = (release: ReleaseRow, item: ItemRow, track: Track | null) => {
      const stored = {
        title: item.title,
        description: item.description,
        tags: item.tags ? (JSON.parse(item.tags) as string[]) : [],
      };
      if (item.texts_custom || PLATFORM[item.kind] !== 'youtube' || !track) return stored;
      const { title, description, tags } = templateTextsOf(release, item, track);
      return { title, description, tags };
    };

    /** What is sent to YouTube: {lien_video} filled in now, the line dropped if unknown. */
    const uploadMetadata = (release: ReleaseRow, item: ItemRow): VideoMetadata => {
      const texts = textsOf(release, item, library.getTrack(release.track_id));
      const video = store
        .itemsOf(release.id)
        .find((other) => other.kind === 'youtube' && other.yt_video_id);
      const description = (texts.description ?? '')
        .split('\n')
        .map((line) =>
          line.includes('{lien_video}')
            ? video?.yt_video_id
              ? line.replaceAll('{lien_video}', watchUrl(video.yt_video_id))
              : null
            : line,
        )
        .filter((line): line is string => line !== null)
        .join('\n');
      const clean = sanitizeMetadata({ title: texts.title ?? '', description, tags: texts.tags });
      const visibility = item.visibility;
      return {
        ...clean,
        language: ctx.settings.get<string>('language') ?? 'fr',
        privacyStatus:
          visibility === 'scheduled' || visibility === 'private' ? 'private' : visibility,
        publishAt: visibility === 'scheduled' ? item.scheduled_at : undefined,
      };
    };

    // Project page of the library: where each generated element stands in the release.
    const PROJECT_STATUS: Record<ItemState, ProjectStatus> = {
      planned: 'planned',
      queued: 'planned',
      uploading: 'planned',
      failed: 'planned',
      scheduled: 'scheduled',
      'to-schedule': 'scheduled',
      published: 'published',
    };
    library.registerProjectStatus({
      moduleId: ctx.id,
      get: (trackId) => {
        const release = store.releaseByTrack(trackId);
        if (!release) return [];
        return store.itemsOf(release.id).flatMap((item) => {
          const when = local(item.scheduled_at);
          const detail = `${itemLabel(item.kind, item.position)} · ${when.date.split('-').reverse().join('/')}`;
          const status = PROJECT_STATUS[item.state];
          if (item.kind === 'youtube') {
            return release.video_id === null
              ? []
              : [{ moduleId: 'youtube-video', ref: `video:${release.video_id}`, status, detail }];
          }
          if (item.custom_reel_id !== null) {
            return [
              { moduleId: 'custom-reels', ref: `reel:${item.custom_reel_id}`, status, detail },
            ];
          }
          if (item.pack_item_id === null) return [];
          return [
            { moduleId: 'instagram-video', ref: `item:${item.pack_item_id}`, status, detail },
          ];
        });
      },
    });

    // DTOs ------------------------------------------------------------------

    const itemDto = (
      item: ItemRow,
      release: ReleaseRow,
      track: Track | null,
      records?: Map<string, OutputRecord>,
    ) => {
      const source = sourceOf(release, item, records);
      const { status, late } = displayStatus({
        kind: item.kind,
        state: item.state,
        scheduledAt: item.scheduled_at,
        instaPublishedAt: source.packItem?.publishedAt ?? null,
        now: new Date(),
      });
      const job = item.job_id ? ctx.jobs.get(item.job_id) : null;
      const when = local(item.scheduled_at);
      return {
        id: item.id,
        releaseId: release.id,
        trackId: release.track_id,
        trackTitle: track?.title ?? '(morceau supprimé)',
        artist: track?.artist ?? '',
        colorIndex: release.track_id % 8,
        kind: item.kind,
        position: item.position,
        label: itemLabel(item.kind, item.position),
        platform: PLATFORM[item.kind],
        scheduledAt: item.scheduled_at,
        date: when.date,
        time: when.time,
        shiftedFrom: item.shifted_from,
        state: item.state,
        status,
        late,
        visibility: item.visibility,
        ...textsOf(release, item, track),
        textsCustom: Boolean(item.texts_custom),
        caption: source.packItem?.caption ?? null,
        publishedAt: source.packItem?.publishedAt ?? item.published_at,
        source: {
          gone: source.gone,
          exists: source.exists,
          rendered: Boolean(source.filePath),
          fileName: source.filePath ? path.basename(source.filePath) : null,
          url: source.exists ? ctx.files.mediaUrlIfExists(source.filePath) : null,
          thumbnailUrl: ctx.files.mediaUrlIfExists(source.packItem?.thumbnailPath ?? null),
          outputId: source.record?.id ?? null,
        },
        youtube: item.yt_video_id
          ? {
              id: item.yt_video_id,
              url: item.kind === 'short' ? shortUrl(item.yt_video_id) : watchUrl(item.yt_video_id),
              studioUrl: studioUrl(item.yt_video_id),
              privacy: item.yt_privacy,
              publishAt: item.yt_publish_at,
            }
          : null,
        warning: item.warning,
        error: item.error,
        notBefore: item.not_before,
        job:
          job && (job.status === 'queued' || job.status === 'running')
            ? { id: job.id, progress: job.progress, message: job.message }
            : null,
      };
    };
    type ItemDto = ReturnType<typeof itemDto>;

    const itemsDto = (items: ItemRow[]): ItemDto[] => {
      const releases = new Map<number, ReleaseRow>();
      const tracks = new Map<number, Track | null>();
      const records = new Map<number, Map<string, OutputRecord>>();
      return items.flatMap((item) => {
        let release = releases.get(item.release_id);
        if (!release) {
          release = store.release(item.release_id) ?? undefined;
          if (!release) return [];
          releases.set(release.id, release);
        }
        if (!tracks.has(release.track_id)) {
          tracks.set(release.track_id, library.getTrack(release.track_id));
          records.set(release.track_id, outputsOf(release.track_id));
        }
        return [
          itemDto(item, release, tracks.get(release.track_id)!, records.get(release.track_id)),
        ];
      });
    };

    const releaseDto = (release: ReleaseRow) => {
      const track = library.getTrack(release.track_id);
      return {
        id: release.id,
        trackId: release.track_id,
        trackTitle: track?.title ?? '(morceau supprimé)',
        artist: track?.artist ?? '',
        coverUrl: ctx.files.mediaUrlIfExists(track?.coverPath),
        colorIndex: release.track_id % 8,
        date: release.release_date,
        time: release.release_time,
        videoId: release.video_id,
        videos: youtubeVideos.listVideos(release.track_id).map((video) => ({
          id: video.id,
          fileName: path.basename(video.filePath),
          createdAt: video.createdAt,
          exists: video.exists,
        })),
        thumbnailUrl: ctx.files.mediaUrlIfExists(release.thumbnail_path),
        items: itemsDto(store.itemsOf(release.id)),
      };
    };

    // Plan ------------------------------------------------------------------

    const occupiedSlots = (exceptRelease?: number) =>
      store
        .allItems()
        .filter((item) => item.release_id !== exceptRelease)
        .map((item) => ({ platform: PLATFORM[item.kind], date: local(item.scheduled_at).date }));

    const nextAllowed = (date: string, days: number[]) => {
      let next = addDays(date, 1);
      while (!days.includes(weekday(next))) next = addDays(next, 1);
      return next;
    };
    const customOptions = (
      track: Track,
      items: ProposedItem[],
      releaseDate: string,
      days: number[],
      included: (moduleId: string, ref: string) => boolean,
    ) => {
      let date = items.reduce((last, item) => (item.date > last ? item.date : last), releaseDate);
      return customReels
        .listReels(track.id)
        .filter((reel) => included('custom-reels', `reel:${reel.id}`))
        .map((reel) => {
          date = nextAllowed(date, days);
          return {
            customReelId: reel.id,
            label: reel.label,
            position: CUSTOM_OFFSET + reel.position,
            date,
            rendered: reel.exists,
          };
        });
    };

    const proposePlan = (input: {
      trackId: number;
      date: string;
      time: string;
      videoId?: number;
    }) => {
      const track = requireTrack(input.trackId);
      const template = parseTemplate(ctx.settings.get<string>('planTemplate') ?? DEFAULT_TEMPLATE);
      if (template.entries.length === 0) {
        throw new HttpError(400, `Modèle de plan invalide : ${template.errors.join(' ; ')}`);
      }
      // Only what is ticked « Inclure dans la sortie » on the project page (library).
      const included = (moduleId: string, ref: string) => library.isIncluded(moduleId, ref);
      const excluded: string[] = [];
      const allVideos = youtubeVideos.listVideos(track.id);
      const videos = allVideos.filter((v) => included('youtube-video', `video:${v.id}`));
      if (allVideos.length > 0 && videos.length === 0) excluded.push('vidéo YouTube');
      const video =
        input.videoId !== undefined
          ? allVideos.find((v) => v.id === input.videoId)
          : (videos.find((v) => v.exists) ?? videos[0]);
      if (input.videoId !== undefined && !video) throw new HttpError(400, 'Vidéo introuvable');
      const pack = packs.getPack(track.id);
      const packIncluded = (item: PackItem) => {
        const ok = included('instagram-video', `item:${item.id}`);
        if (!ok)
          excluded.push(
            item.kind === 'post'
              ? 'post Insta'
              : `Reel ${item.position} (et Short ${item.position})`,
          );
        return ok;
      };
      const reels = pack?.items.filter((item) => item.kind === 'reel' && packIncluded(item)) ?? [];
      const postItem = pack?.items.find((item) => item.kind === 'post') ?? null;
      const post = postItem && packIncluded(postItem) ? postItem : null;
      // J: on a Monday when asked (settings), said in the warnings.
      const releaseDate = releaseDay(input.date, mondayRelease());
      const proposed = buildPlan(template.entries, releaseDate, {
        video: Boolean(video),
        post: Boolean(post),
        reels: reels.map((reel) => reel.position),
      });
      const existing = store.releaseByTrack(track.id);
      const days = allowedDays();
      const { items, shifts } = spreadPlan(
        proposed,
        occupiedSlots(existing?.id),
        maxPerDay(),
        days,
      );
      const totalShorts = items.filter((item) => item.kind === 'short').length;
      const packItemFor = (item: ProposedItem) =>
        item.kind === 'insta-post'
          ? post
          : item.kind === 'youtube'
            ? null
            : (reels.find((reel) => reel.position === item.position) ?? null);
      const warnings = [...template.errors];
      if (releaseDate !== input.date) {
        warnings.push(
          `J tombe toujours un lundi (Réglages) : sortie reportée du ${shortDate(input.date)} au lundi ${shortDate(releaseDate)}.`,
        );
      }
      const dayShifts = shifts.filter((shift) => shift.reason === 'day');
      if (dayShifts.length > 0) {
        warnings.push(
          `Jours non autorisés (Réglages) : ${dayShifts
            .map(
              (shift) =>
                `${itemLabel(shift.kind, shift.position)} ${shortDate(shift.from)} → ${shortDate(shift.to)}`,
            )
            .join(', ')}.`,
        );
      }
      if (excluded.length > 0) {
        warnings.push(
          `Exclus de la sortie (page du morceau) : ${[...new Set(excluded)].join(', ')}.`,
        );
      }
      if (!features.youtubeVideo)
        warnings.push('Module « Vidéo YouTube » absent : pas de vidéo YouTube dans le plan.');
      else if (!video)
        warnings.push('Aucune vidéo YouTube générée pour ce morceau : elle est absente du plan.');
      if (!features.instagramPack)
        warnings.push('Module « Pack Instagram » absent : ni post, ni Reels, ni Shorts du pack.');
      else if (!pack)
        warnings.push('Pas de pack Instagram pour ce morceau : ni post, ni Reels, ni Shorts.');
      const notRendered = items.filter((item) =>
        item.kind === 'youtube' ? !video?.exists : !packItemFor(item)?.filePath,
      );
      if (notRendered.length > 0) {
        warnings.push(
          `Pas encore généré (à faire avant la date, depuis Vidéo YouTube ou Pack Instagram) : ${notRendered
            .map((item) => itemLabel(item.kind, item.position))
            .join(', ')}.`,
        );
      }
      if (zonedToUtc(releaseDate, input.time, timeZone()).getTime() < Date.now()) {
        warnings.push(
          'La date de sortie est passée : les éléments YouTube seront publiés dès l’envoi.',
        );
      }
      return {
        track: { id: track.id, title: track.title, artist: track.artist },
        videoId: video?.id ?? null,
        videos: videos.map((v) => ({
          id: v.id,
          fileName: path.basename(v.filePath),
          exists: v.exists,
          createdAt: v.createdAt,
        })),
        pack: pack ? { id: pack.id, items: pack.items.length } : null,
        items: items.map((item) => ({
          kind: item.kind,
          position: item.position,
          label: itemLabel(item.kind, item.position),
          platform: PLATFORM[item.kind],
          date: item.date,
          time: input.time,
          templateDate: item.templateDate,
          shifted: item.date !== item.templateDate,
          packItemId: packItemFor(item)?.id ?? null,
          ...defaultTexts(track, item.kind, item.position, totalShorts, releaseDate),
        })),
        shifts: shifts.map((shift) => ({
          label: itemLabel(shift.kind, shift.position),
          from: shift.from,
          to: shift.to,
          reason: shift.reason,
        })),
        requestedDate: input.date,
        releaseDate,
        // Reels perso: offered unticked, after the template (one allowed day each).
        customReels: customOptions(track, items, releaseDate, days, included),
        warnings,
      };
    };

    const planInput = (input: Record<string, unknown>) => {
      const trackId = Number(input.trackId);
      if (!Number.isInteger(trackId)) throw new HttpError(400, 'Morceau manquant');
      const date = input.date;
      if (!isDate(date)) throw new HttpError(400, 'Date de sortie invalide (AAAA-MM-JJ)');
      const time = input.time === undefined || input.time === '' ? defaultTime() : input.time;
      if (!isTime(time)) throw new HttpError(400, 'Heure invalide (HH:MM)');
      const videoId =
        input.videoId === undefined || input.videoId === null ? undefined : Number(input.videoId);
      return { trackId, date, time, videoId };
    };

    // Uploads: queue, quota, job ------------------------------------------

    /** Never connected: set it up first. Authorization expired: the uploads wait in the queue. */
    const requireAccount = () => {
      const status = ctx.accounts.status(GOOGLE);
      if (!status.connected) {
        throw new AccountError(
          'not-connected',
          'Connecte d’abord ton compte Google (onglet « Compte Google »)',
        );
      }
      return status;
    };

    const RECONNECT_WARNING =
      'En attente : l’autorisation Google a expiré ou a été retirée. Reconnecte le compte, l’envoi partira tout seul.';
    // One notification per expiry, not one per minute.
    let reconnectNotified = false;
    const notifyReconnect = () => {
      if (reconnectNotified) return;
      reconnectNotified = true;
      ctx.logger.warn('Compte Google à reconnecter : envois YouTube en attente');
      ctx.notifications.notify({
        title: 'Compte Google à reconnecter',
        body: 'L’autorisation YouTube a expiré ou a été retirée : les envois sont en attente. Ouvre le Planning de sortie › « Reconnecter ».',
        path: '?tab=compte',
      });
    };
    /** Follows the account: notify when it needs reconnecting, re-arm once it is fine again. */
    const watchAccount = () => {
      const status = ctx.accounts.status(GOOGLE);
      if (status.connected && status.needsReconnect) notifyReconnect();
      else reconnectNotified = false;
      return status;
    };

    const uploadSlots = (now = new Date()) =>
      planUploads(
        store
          .itemsInStates(['queued'])
          .map((item) => ({ itemId: item.id, scheduledAt: item.scheduled_at })),
        store.quotaUsage(quotaDay(now)),
        limits(),
        now,
      );

    /** Starts the uploads allowed now (one job per element; the jobs run one at a time). */
    const dispatchUploads = () => {
      const now = new Date();
      const status = ctx.accounts.status(GOOGLE);
      if (!status.connected || status.needsReconnect) return;
      for (const slot of uploadSlots(now)) {
        const item = store.item(slot.itemId);
        if (!item || item.state !== 'queued') continue;
        const job = item.job_id ? ctx.jobs.get(item.job_id) : null;
        if (job && (job.status === 'queued' || job.status === 'running')) continue;
        if (slot.startsAt.getTime() > now.getTime()) {
          store.updateItem(item.id, { not_before: slot.startsAt.toISOString() });
          continue;
        }
        if (item.not_before && Date.parse(item.not_before) > now.getTime()) continue;
        const release = store.release(item.release_id);
        const track = release ? library.getTrack(release.track_id) : null;
        const started = ctx.jobs.enqueue(
          'upload',
          { itemId: item.id },
          {
            title: `YouTube — ${track?.title ?? 'morceau'} — ${itemLabel(item.kind, item.position)}`,
          },
        );
        store.updateItem(item.id, { job_id: started.id, not_before: null });
      }
    };

    const queueUpload = (item: ItemRow) => {
      if (PLATFORM[item.kind] !== 'youtube')
        throw new HttpError(400, 'Seuls les éléments YouTube s’envoient');
      if (item.state === 'uploading') return;
      if (item.state === 'queued') {
        if (ctx.accounts.status(GOOGLE).needsReconnect) {
          store.updateItem(item.id, { warning: RECONNECT_WARNING });
        }
        return;
      }
      if (isOnline(item.state)) throw new HttpError(409, 'Déjà sur YouTube');
      const release = store.requireRelease(item.release_id);
      const source = sourceOf(release, item);
      if (!source.exists) {
        throw new HttpError(
          409,
          `${itemLabel(item.kind, item.position)} : fichier introuvable, régénère-le d’abord`,
        );
      }
      store.updateItem(item.id, {
        state: 'queued',
        error: null,
        warning: ctx.accounts.status(GOOGLE).needsReconnect ? RECONNECT_WARNING : null,
        not_before: null,
      });
    };

    /** Thumbnail of the long video, rendered once per release (same art direction). */
    const ensureThumbnail = async (release: ReleaseRow, track: Track): Promise<string | null> => {
      if (release.thumbnail_path && existsSync(release.thumbnail_path))
        return release.thumbnail_path;
      if (!track.coverPath || !optional.engine) return null;
      const engine = optional.engine;
      const file = path.join(
        ctx.files.outputDir(),
        `${track.artist} - ${track.title} - Miniature YouTube.jpg`.replace(/[<>:"/\\|?*]/g, '_'),
      );
      await engine.renderThumbnail({
        coverPath: track.coverPath,
        title: track.title,
        artist: track.artist,
        outputPath: file,
      });
      ctx.outputs.register({
        path: file,
        ref: `thumbnail:${release.id}`,
        parent: `release:${release.id}`,
        subject: subject(track.id),
        label: 'Miniature YouTube',
        kind: 'thumbnail',
      });
      store.updateRelease(release.id, { thumbnail_path: file });
      return file;
    };
    ctx.outputs.onRemoved((records) => {
      for (const record of records) {
        const [kind, id] = record.ref.split(':');
        if (kind === 'thumbnail') store.updateRelease(Number(id), { thumbnail_path: null });
      }
    });

    // « Sans projet » > Rattacher a thumbnail: it leaves its old release (whose
    // track is gone); the chosen track's release adopts it if it has none.
    ctx.outputs.onReattach((records, newSubject) => {
      const trackId = library.trackIdOf(newSubject);
      if (trackId === null) throw new HttpError(409, 'Une miniature se rattache à un morceau');
      for (const record of records) {
        const [kind, rawId] = record.ref.split(':');
        if (kind !== 'thumbnail') continue;
        const old = store.release(Number(rawId));
        if (old && old.track_id === trackId) continue;
        if (old?.thumbnail_path === record.path) {
          store.updateRelease(old.id, { thumbnail_path: null });
        }
        const target = store.releaseByTrack(trackId);
        if (target && !(target.thumbnail_path && existsSync(target.thumbnail_path))) {
          store.updateRelease(target.id, { thumbnail_path: record.path });
          ctx.outputs.register({
            path: record.path,
            ref: `thumbnail:${target.id}`,
            parent: `release:${target.id}`,
            subject: subject(trackId),
            label: 'Miniature YouTube',
            kind: 'thumbnail',
          });
        }
      }
    });

    /** After the upload: thumbnail (long video) and playlist; problems are warnings. */
    const afterUpload = async (
      release: ReleaseRow,
      item: ItemRow,
      track: Track,
      videoId: string,
    ) => {
      const warnings: string[] = [];
      if (item.kind === 'youtube') {
        if (release.video_id) youtubeVideos.setUploaded(release.video_id, videoId);
        try {
          const thumbnail = await ensureThumbnail(release, track);
          if (thumbnail) {
            spendUnits(UNIT_COST.thumbnail);
            await setThumbnail(youtube, videoId, readFileSync(thumbnail));
          }
        } catch (error) {
          warnings.push(
            error instanceof YouTubeApiError && error.status === 403
              ? 'Miniature personnalisée refusée : la chaîne doit être validée (youtube.com/verify). La vidéo garde une miniature automatique.'
              : `Miniature non envoyée : ${message(error)}`,
          );
        }
      }
      const playlist = (ctx.settings.get<string>('playlist') ?? '').trim();
      if (playlist) {
        try {
          spendUnits(UNIT_COST.list);
          const found = await findPlaylist(youtube, playlist);
          if (!found) warnings.push(`Playlist « ${playlist} » introuvable sur ta chaîne.`);
          else {
            spendUnits(UNIT_COST.playlistInsert);
            await addToPlaylist(youtube, found.id, videoId);
          }
        } catch (error) {
          warnings.push(`Ajout à la playlist impossible : ${message(error)}`);
        }
      }
      return warnings;
    };

    ctx.jobs.define<{ itemId: number }, { videoId?: string; deferred?: boolean }>(
      'upload',
      async (job) => {
        let item = store.item(job.input.itemId);
        if (!item || item.state !== 'queued') return {};
        const release = store.requireRelease(item.release_id);
        const track = library.getTrack(release.track_id);
        if (!track) throw new Error('Morceau introuvable (supprimé entre-temps ?)');
        const now = new Date();
        const today = quotaDay(now);
        if (!canUpload(store.quotaUsage(today), limits())) {
          store.updateItem(item.id, {
            not_before: nextQuotaReset(now).toISOString(),
            job_id: null,
          });
          job.progress(1, 'Quota YouTube du jour atteint : envoi reporté');
          return { deferred: true };
        }
        const source = sourceOf(release, item);
        if (!source.exists || !source.filePath) {
          store.updateItem(item.id, {
            state: 'failed',
            error: 'Fichier introuvable : régénère-le puis renvoie',
            job_id: null,
          });
          throw new Error('Fichier introuvable');
        }
        item = store.updateItem(item.id, { state: 'uploading', error: null, warning: null });
        let counted = item.upload_url !== null;
        try {
          const resource = await uploadVideo(youtube, {
            file: source.filePath,
            size: statSync(source.filePath).size,
            metadata: uploadMetadata(release, item),
            sessionUrl: item.upload_url,
            onSession: (url) => {
              store.updateItem(job.input.itemId, { upload_url: url });
              if (url && !counted) {
                store.addQuota(today, { uploads: 1 });
                counted = true;
              }
            },
            onProgress: (fraction) =>
              job.progress(fraction, `Envoi vers YouTube… ${Math.round(fraction * 100)} %`),
            signal: job.signal,
          });
          const scheduled = item.visibility === 'scheduled';
          const read = stateFromYouTube({
            privacyStatus:
              resource.status?.privacyStatus ?? (scheduled ? 'private' : item.visibility),
            publishAt: resource.status?.publishAt ?? null,
            uploadStatus: resource.status?.uploadStatus,
          });
          let state: ItemState = read.state === 'failed' ? 'to-schedule' : read.state;
          let warning: string | null = null;
          if (scheduled && state === 'to-schedule') {
            warning =
              'YouTube a gardé la vidéo en privé sans date de publication (projet Google non audité ?) : programme-la dans YouTube Studio.';
          } else if (item.visibility === 'private') {
            warning = 'Envoyée en privé : publie-la ou programme-la dans YouTube Studio.';
          }
          if (scheduled && state === 'scheduled' && Date.parse(item.scheduled_at) <= Date.now()) {
            state = 'published';
          }
          if (state === 'to-schedule') {
            // Right away, with the direct link (not at the publication date).
            ctx.notifications.notify({
              title: 'À programmer dans YouTube Studio',
              body: `${itemLabel(item.kind, item.position)} — ${track.title} : envoyée, à programmer. ${studioUrl(resource.id)}`,
              path: `?item=${item.id}`,
            });
          }
          store.updateItem(item.id, {
            state,
            yt_video_id: resource.id,
            yt_privacy: resource.status?.privacyStatus ?? null,
            yt_publish_at: resource.status?.publishAt ?? null,
            upload_url: null,
            job_id: null,
            warning,
            published_at: state === 'published' ? new Date().toISOString() : null,
          });
          job.progress(1, 'Miniature et playlist…');
          const warnings = await afterUpload(
            release,
            store.requireItem(item.id),
            track,
            resource.id,
          );
          if (warnings.length > 0) {
            store.updateItem(item.id, {
              warning: [warning, ...warnings].filter(Boolean).join(' '),
            });
          }
          ctx.logger.info(
            `${itemLabel(item.kind, item.position)} de « ${track.title} » envoyée : ${resource.id}`,
          );
          dispatchUploads();
          return { videoId: resource.id };
        } catch (error) {
          if (job.signal.aborted) {
            // Closing the app: resumed at the next start. Cancelled by the user: back to planned.
            if (!stopping) {
              store.updateItem(job.input.itemId, {
                state: 'planned',
                job_id: null,
                error: 'Envoi annulé (il reprendra là où il s’est arrêté)',
              });
            }
            throw error;
          }
          // Authorization expired or revoked (e.g. 7 days in « Test » mode): back to the
          // queue, sent automatically once the account is reconnected.
          if (
            error instanceof AccountError &&
            (error.code === 'reauth-required' || error.code === 'not-connected')
          ) {
            store.updateItem(job.input.itemId, {
              state: 'queued',
              job_id: null,
              warning: RECONNECT_WARNING,
            });
            notifyReconnect();
            return { deferred: true };
          }
          // Google unreachable (network down, outage) after the retries: tried again later.
          if (
            (error instanceof AccountError && error.code === 'network') ||
            error instanceof TypeError ||
            (error instanceof YouTubeApiError && error.retryable)
          ) {
            const later = new Date(Date.now() + 15 * 60_000);
            store.updateItem(job.input.itemId, {
              state: 'queued',
              job_id: null,
              not_before: later.toISOString(),
              warning: `Google injoignable (${message(error)}) : nouvel essai le ${formatInstant(later)}.`,
            });
            return { deferred: true };
          }
          if (error instanceof YouTubeApiError && error.quotaExceeded) {
            store.addQuota(today, { exhausted: true });
            store.updateItem(job.input.itemId, {
              state: 'queued',
              job_id: null,
              not_before: nextQuotaReset(new Date()).toISOString(),
              warning: `${error.message} : envoi reporté au ${formatInstant(nextQuotaReset(new Date()))}. ${quotaOrigin(store.quotaUsage(today))}`,
            });
            return { deferred: true };
          }
          store.updateItem(job.input.itemId, {
            state: 'failed',
            job_id: null,
            error: message(error),
          });
          ctx.notifications.notify({
            title: 'Envoi YouTube échoué',
            body: `${itemLabel(item.kind, item.position)} — ${track.title} : ${message(error)}`,
            path: `?item=${item.id}`,
          });
          throw error;
        }
      },
    );

    // Interrupted by the closing of the app: resumed (same upload session).
    for (const item of store.itemsInStates(['uploading'])) {
      store.updateItem(item.id, { state: 'queued', job_id: null });
    }
    for (const item of store.itemsInStates(['queued'])) {
      if (item.job_id) store.updateItem(item.id, { job_id: null });
    }

    // Status on YouTube -----------------------------------------------------

    const checkStatuses = async () => {
      const status = ctx.accounts.status(GOOGLE);
      if (!status.connected || status.needsReconnect) return 0;
      const recent = Date.now() - 2 * 86_400_000;
      const items = store
        .itemsInStates(['scheduled', 'to-schedule', 'published'])
        .filter(
          (item) =>
            item.yt_video_id &&
            (item.state !== 'published' ||
              !item.published_at ||
              Date.parse(item.published_at) > recent),
        );
      if (items.length === 0) return 0;
      spendUnits(Math.ceil(items.length / 50) * UNIT_COST.list);
      const found = await getVideos(
        youtube,
        items.map((item) => item.yt_video_id!),
      );
      const now = new Date().toISOString();
      for (const item of items) {
        const video = found.get(item.yt_video_id!);
        if (!video) {
          store.updateItem(item.id, {
            state: 'failed',
            error: 'Vidéo introuvable sur YouTube (supprimée dans YouTube Studio ?)',
            checked_at: now,
          });
          continue;
        }
        const read = stateFromYouTube({
          privacyStatus: video.status?.privacyStatus,
          publishAt: video.status?.publishAt ?? null,
          uploadStatus: video.status?.uploadStatus,
        });
        const stillPrivate =
          read.state === 'to-schedule' &&
          item.visibility === 'scheduled' &&
          Date.parse(item.scheduled_at) < Date.now();
        store.updateItem(item.id, {
          state: read.state,
          error: read.error ?? null,
          yt_privacy: video.status?.privacyStatus ?? null,
          yt_publish_at: video.status?.publishAt ?? null,
          checked_at: now,
          published_at: read.state === 'published' ? (item.published_at ?? now) : item.published_at,
          warning: stillPrivate
            ? 'Toujours privée après la date prévue : vérifie dans YouTube Studio (projet Google non audité ?).'
            : item.warning,
        });
      }
      return items.length;
    };

    // Reminders -------------------------------------------------------------

    let startupSummaryDone = false;
    /** Elements that need the user: Instagram to post, YouTube to schedule or still to send. */
    const needingUser = (now: Date) =>
      itemsDto(store.allItems()).filter(
        (item) =>
          Date.parse(item.scheduledAt) <= now.getTime() &&
          (item.platform === 'instagram'
            ? item.status !== 'published'
            : item.status === 'to-schedule' ||
              item.status === 'planned' ||
              item.status === 'failed'),
      );

    const remind = () => {
      if (ctx.settings.get<boolean>('remindInstagram') === false) return;
      const now = new Date();
      const due = needingUser(now);
      if (!startupSummaryDone) {
        startupSummaryDone = true;
        if (due.length > 0) {
          ctx.notifications.notify({
            title: 'Planning de sortie',
            body:
              due.length === 1
                ? `À publier : ${due[0]!.label} — ${due[0]!.trackTitle}`
                : `${due.length} publications dues ou en retard`,
            path: '',
          });
        }
        for (const item of due) store.updateItem(item.id, { reminded_at: now.toISOString() });
        return;
      }
      const fresh = due.filter((item) => !store.item(item.id)?.reminded_at);
      if (fresh.length === 0) return;
      if (fresh.length > 3) {
        ctx.notifications.notify({
          title: 'Planning de sortie',
          body: `${fresh.length} publications à faire maintenant`,
          path: '',
        });
      } else {
        for (const item of fresh) {
          ctx.notifications.notify({
            title:
              item.platform === 'instagram'
                ? 'À publier sur Instagram'
                : item.status === 'to-schedule'
                  ? 'À programmer dans YouTube Studio'
                  : 'À envoyer sur YouTube',
            body: `${item.label} — ${item.trackTitle}${item.artist ? ` (${item.artist})` : ''}`,
            path: `?item=${item.id}`,
          });
        }
      }
      for (const item of fresh) store.updateItem(item.id, { reminded_at: now.toISOString() });
    };

    // A. YouTube elements not sent yet, close to their date --------------

    const NOT_SENT: ItemState[] = ['planned', 'failed'];
    const DAY = 86_400_000;
    /** Releases whose YouTube elements are not sent yet and whose first one is within 3 days. */
    const preAlerts = (now = new Date()) =>
      store.allReleases().flatMap((release) => {
        const waiting = store
          .itemsOf(release.id)
          .filter((item) => PLATFORM[item.kind] === 'youtube' && NOT_SENT.includes(item.state))
          .filter((item) => Date.parse(item.scheduled_at) > now.getTime());
        if (waiting.length === 0) return [];
        const first = waiting.reduce((a, b) => (a.scheduled_at < b.scheduled_at ? a : b));
        const left = Date.parse(first.scheduled_at) - now.getTime();
        if (left > 3 * DAY) return [];
        const track = library.getTrack(release.track_id);
        return [
          {
            releaseId: release.id,
            trackTitle: track?.title ?? '(morceau supprimé)',
            count: waiting.length,
            firstDate: local(first.scheduled_at).date,
            level: left <= DAY ? ('J-1' as const) : ('J-3' as const),
            items: waiting,
          },
        ];
      });

    const notifyPreAlerts = (now = new Date()) => {
      for (const alert of preAlerts(now)) {
        const flag = alert.level === 'J-1' ? 'alerted_j1' : 'alerted_j3';
        const fresh = alert.items.filter((item) => !item[flag]);
        if (fresh.length === 0) continue;
        ctx.notifications.notify({
          title: `${alert.level} : vidéos YouTube pas encore envoyées`,
          body: `${alert.trackTitle} : ${alert.count} élément(s) YouTube à envoyer avant le ${shortDate(alert.firstDate)}. Ouvre le Planning › « Envoyer sur YouTube ».`,
          path: '',
        });
        for (const item of alert.items) {
          store.updateItem(
            item.id,
            alert.level === 'J-1' ? { alerted_j1: 1, alerted_j3: 1 } : { alerted_j3: 1 },
          );
        }
      }
    };

    // G. Automatic upload (off by default) -----------------------------------

    const autoUploads = (now = new Date()) => {
      if (!autoUploadOn()) return;
      const status = ctx.accounts.status(GOOGLE);
      if (!status.connected) return;
      const ahead = autoUploadDays() * DAY;
      for (const release of store.allReleases()) {
        const items = store.itemsOf(release.id).filter((item) => PLATFORM[item.kind] === 'youtube');
        if (release.auto_upload_at === null) {
          // Only what is still ahead: a past date would go public at once, that stays a manual choice.
          const todo = items.filter(
            (item) =>
              item.state === 'planned' && Date.parse(item.scheduled_at) > now.getTime() + 3_600_000,
          );
          if (todo.length === 0) continue;
          const first = todo.reduce((a, b) => (a.scheduled_at < b.scheduled_at ? a : b));
          // Due X days before its first date — or at once when the app was closed then.
          if (Date.parse(first.scheduled_at) - now.getTime() > ahead) continue;
          const track = library.getTrack(release.track_id);
          const queued: string[] = [];
          const skipped: string[] = [];
          for (const item of todo) {
            try {
              queueUpload(item);
              queued.push(itemLabel(item.kind, item.position));
            } catch (error) {
              skipped.push(`${itemLabel(item.kind, item.position)} (${message(error)})`);
            }
          }
          store.updateRelease(release.id, { auto_upload_at: now.toISOString() });
          ctx.notifications.notify({
            title: 'Envoi automatique sur YouTube',
            body: `${track?.title ?? 'Morceau'} : ${queued.length} élément(s) en cours d’envoi (privé, programmé).${skipped.length ? ` Pas envoyé : ${skipped.join(', ')}.` : ''} Garde ToolBox ouvert pendant l’envoi.`,
            path: '',
          });
          continue;
        }
        if (release.auto_upload_done_at !== null) continue;
        // Started: tell when every element sent automatically is done (or failed).
        const started = items.filter((item) => item.updated_at >= release.auto_upload_at!);
        if (started.some((item) => item.state === 'queued' || item.state === 'uploading')) continue;
        const failed = started.filter((item) => item.state === 'failed');
        const track = library.getTrack(release.track_id);
        store.updateRelease(release.id, { auto_upload_done_at: now.toISOString() });
        ctx.notifications.notify({
          title: failed.length ? 'Envoi automatique : échec' : 'Envoi automatique terminé',
          body: failed.length
            ? `${track?.title ?? 'Morceau'} : ${failed.map((i) => itemLabel(i.kind, i.position)).join(', ')} en erreur. Ouvre le Planning pour réessayer.`
            : `${track?.title ?? 'Morceau'} : tout est sur YouTube, programmé.`,
          path: '',
        });
      }
    };

    ctx.scheduler.schedule('dispatch', { everyMinutes: 1 }, async () => {
      watchAccount();
      autoUploads();
      dispatchUploads();
      if (ctx.settings.get<boolean>('remindInstagram') !== false) notifyPreAlerts();
      remind();
    });
    ctx.scheduler.schedule('youtube-status', { everyMinutes: 30 }, async () => {
      const status = watchAccount();
      if (!status.connected || status.needsReconnect) return;
      try {
        // Refreshes the token when due: an expired authorization shows up here,
        // even with nothing on YouTube to check.
        await ctx.accounts.accessToken(GOOGLE);
        await checkStatuses();
      } catch (error) {
        if (error instanceof AccountError && error.code === 'reauth-required') {
          notifyReconnect();
          return;
        }
        throw error;
      }
    });

    // A new video of a track whose planned video is gone: it takes its place.
    ctx.events.on('youtube-video:video.created', (payload) => {
      const { trackId } = payload as { trackId: number };
      const release = store.releaseByTrack(trackId);
      if (!release) return;
      const current = release.video_id ? youtubeVideos.getVideo(release.video_id) : null;
      if (current?.exists) return;
      const newest = youtubeVideos.listVideos(trackId).find((video) => video.exists);
      if (newest) {
        store.updateRelease(release.id, { video_id: newest.id });
        ctx.logger.info(`Nouvelle vidéo attachée à la sortie de « ${trackId} »`);
      }
    });

    registerAssistantActions(ctx, {
      items: () => itemsDto(store.allItems()),
      today: () => local(new Date().toISOString()).date,
      tracks: () => library.listTracks(),
      releaseOf: (trackId) => {
        const release = store.releaseByTrack(trackId);
        return release
          ? { date: release.release_date, items: itemsDto(store.itemsOf(release.id)) }
          : null;
      },
    });

    // Routes ----------------------------------------------------------------

    ctx.routes.get('/summary', () => {
      const now = new Date();
      const today = local(now.toISOString()).date;
      const usage = store.quotaUsage(quotaDay(now));
      const slots = uploadSlots(now);
      return {
        today,
        timeZone: timeZone(),
        defaultTime: defaultTime(),
        maxPerDay: maxPerDay(),
        account: ctx.accounts.status(GOOGLE),
        quota: { ...usage, ...limits(), nextReset: nextQuotaReset(now).toISOString() },
        queue: slots.length,
        quotaMessage: quotaMessage(slots, now, formatInstant),
        // Who used the quota (shown when it is exhausted or uploads wait).
        quotaOrigin: quotaOrigin(usage),
        alerts: preAlerts(now).map(({ items: _items, ...alert }) => alert),
        autoUpload: { enabled: autoUploadOn(), days: autoUploadDays() },
        features,
        templateErrors: parseTemplate(ctx.settings.get<string>('planTemplate') ?? DEFAULT_TEMPLATE)
          .errors,
      };
    });

    ctx.routes.get('/calendar', (request) => {
      const { from, to } = request.query as { from?: string; to?: string };
      if (!isDate(from) || !isDate(to)) throw new HttpError(400, 'Période invalide');
      const fromUtc = zonedToUtc(from, '00:00', timeZone()).toISOString();
      const toUtc = zonedToUtc(addDays(to, 1), '00:00', timeZone()).toISOString();
      const items = store
        .allItems()
        .filter((item) => item.scheduled_at >= fromUtc && item.scheduled_at < toUtc);
      return { items: itemsDto(items) };
    });

    ctx.routes.get('/today', () => {
      const now = new Date();
      const today = local(now.toISOString()).date;
      const all = itemsDto(store.allItems());
      return {
        date: today,
        today: all.filter((item) => item.date === today),
        late: all.filter((item) => item.late && item.date < today),
        // The rest of the calendar week (Monday → Sunday), as everywhere in the app.
        upcoming: all.filter((item) => item.date > today && item.date <= weekEnd(today)),
        account: ctx.accounts.status(GOOGLE),
      };
    });

    ctx.routes.get('/tracks', () =>
      library.listTracks().map((track) => {
        const pack = packs.getPack(track.id);
        const videos = youtubeVideos.listVideos(track.id);
        const release = store.releaseByTrack(track.id);
        return {
          id: track.id,
          title: track.title,
          artist: track.artist,
          coverUrl: ctx.files.mediaUrlIfExists(track.coverPath),
          videos: videos.filter((v) => v.exists).length,
          pack: pack
            ? { items: pack.items.length, rendered: pack.items.filter((i) => i.filePath).length }
            : null,
          releaseId: release?.id ?? null,
          releaseDate: release?.release_date ?? null,
        };
      }),
    );

    ctx.routes.post('/plan', (request) => proposePlan(planInput(requestBody(request))));

    /**
     * Reels perso ticked in the dialog: { custom: [{ customReelId, kinds: ['insta-reel', 'short'],
     * date, time? }] }. Each kind becomes an element (Reel Instagram and/or Short YouTube).
     */
    const customItems = (plan: ReturnType<typeof proposePlan>, raw: unknown, tz: string) => {
      if (!Array.isArray(raw)) return [];
      return (raw as Record<string, unknown>[]).flatMap((entry) => {
        const option = plan.customReels.find((o) => o.customReelId === Number(entry.customReelId));
        if (!option) throw new HttpError(400, 'Reel perso inconnu ou exclu de la sortie');
        const date = isDate(entry.date) ? entry.date : option.date;
        const time = isTime(entry.time) ? entry.time : (plan.items[0]?.time ?? defaultTime());
        const kinds = Array.isArray(entry.kinds) ? entry.kinds : ['insta-reel'];
        return (['insta-reel', 'short'] as const)
          .filter((kind) => kinds.includes(kind))
          .map((kind) => ({
            kind,
            position: option.position,
            scheduledAt: zonedToUtc(date, time, tz).toISOString(),
            shiftedFrom: null,
            packItemId: null,
            customReelId: option.customReelId,
            title: null,
            description: null,
            tags: null,
          }));
      });
    };

    // A Reel perso added to a release already planned (« Ajouter un Reel perso »).
    const DAY_NAMES = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
    const CUSTOM_KINDS = ['insta-reel', 'short'] as const;
    const customOptionsOf = (release: ReleaseRow) => {
      const days = allowedDays();
      const items = store.itemsOf(release.id);
      const today = local(new Date().toISOString()).date;
      let date = items.reduce(
        (last, item) => {
          const day = local(item.scheduled_at).date;
          return day > last ? day : last;
        },
        release.release_date > today ? release.release_date : today,
      );
      const all = customReels.listReels(release.track_id);
      const included = all.filter((reel) => library.isIncluded('custom-reels', `reel:${reel.id}`));
      return {
        allowedDays: days,
        time: release.release_time,
        excluded: all.length - included.length,
        options: included.flatMap((reel) => {
          const planned = Object.fromEntries(
            CUSTOM_KINDS.map((kind) => [
              kind,
              items.some((i) => i.kind === kind && i.custom_reel_id === reel.id),
            ]),
          ) as Record<(typeof CUSTOM_KINDS)[number], boolean>;
          if (planned['insta-reel'] && planned.short) return [];
          date = nextAllowed(date, days);
          return [
            {
              customReelId: reel.id,
              label: reel.label,
              rendered: reel.exists,
              planned,
              date,
            },
          ];
        }),
      };
    };

    ctx.routes.get('/releases/:id/custom-reels', (request) =>
      customOptionsOf(store.requireRelease(idParam(request.params))),
    );

    /** { customReelId, kinds: ['insta-reel', 'short'], date, time? } — the date on an allowed day. */
    ctx.routes.post('/releases/:id/items', (request) => {
      const release = store.requireRelease(idParam(request.params));
      const input = requestBody(request);
      const reel = customReels.getReel(Number(input.customReelId));
      if (!reel || reel.trackId !== release.track_id)
        throw new HttpError(400, 'Reel perso inconnu');
      if (!library.isIncluded('custom-reels', `reel:${reel.id}`)) {
        throw new HttpError(400, 'Ce Reel perso est exclu de la sortie (page du morceau)');
      }
      const raw = Array.isArray(input.kinds) ? input.kinds : [input.kind ?? 'insta-reel'];
      const kinds = CUSTOM_KINDS.filter((kind) => raw.includes(kind));
      if (kinds.length === 0) throw new HttpError(400, 'Choisis Reel Insta et/ou Short');
      if (!isDate(input.date)) throw new HttpError(400, 'Date invalide');
      const days = allowedDays();
      if (!days.includes(weekday(input.date))) {
        throw new HttpError(
          400,
          `Le ${shortDate(input.date)} est un ${DAY_NAMES[weekday(input.date)]} : jour non autorisé (Réglages › Jours de publication autorisés : ${days.map((d) => DAY_NAMES[d]).join(', ')})`,
        );
      }
      const time = isTime(input.time) ? input.time : release.release_time;
      const position = CUSTOM_OFFSET + reel.position;
      const items = store.itemsOf(release.id);
      const already = kinds.filter((kind) =>
        items.some((i) => i.kind === kind && i.custom_reel_id === reel.id),
      );
      if (already.length > 0) {
        throw new HttpError(
          409,
          `Déjà dans le planning : ${already.map((kind) => itemLabel(kind, position)).join(', ')}`,
        );
      }
      const scheduledAt = zonedToUtc(input.date, time, timeZone()).toISOString();
      const warnings: string[] = [];
      for (const kind of kinds) {
        const taken = store
          .allItems()
          .filter(
            (other) =>
              PLATFORM[other.kind] === PLATFORM[kind] &&
              local(other.scheduled_at).date === input.date,
          ).length;
        if (taken >= maxPerDay()) {
          warnings.push(
            `Déjà ${taken} publication(s) ${PLATFORM[kind] === 'youtube' ? 'YouTube' : 'Instagram'} le ${shortDate(input.date)}.`,
          );
        }
        store.addItem(release.id, { kind, position, scheduledAt, customReelId: reel.id });
      }
      if (Date.parse(scheduledAt) < Date.now()) warnings.push('Cette date est passée.');
      if (!reel.exists) {
        warnings.push(`${reel.label} n’est pas encore généré : fais-le avant la date.`);
      }
      return { release: releaseDto(store.requireRelease(release.id)), warnings };
    });

    ctx.routes.post('/releases', (request) => {
      const input = requestBody(request);
      const plan = proposePlan(planInput(input));
      if (store.releaseByTrack(plan.track.id)) {
        throw new HttpError(
          409,
          'Ce morceau est déjà planifié : modifie-le dans le calendrier ou retire-le d’abord',
        );
      }
      if (plan.items.length === 0) throw new HttpError(400, 'Rien à planifier pour ce morceau');
      // Dates edited in the dialog (optional): { items: [{ kind, position, date, time }] }.
      const edited = Array.isArray(input.items) ? (input.items as Record<string, unknown>[]) : [];
      const tz = timeZone();
      const created = store.createRelease({
        trackId: plan.track.id,
        date: plan.releaseDate,
        time: plan.items[0]?.time ?? defaultTime(),
        videoId: plan.videoId,
        items: [
          ...plan.items.map((item) => {
            const change = edited.find(
              (e) => e.kind === item.kind && Number(e.position) === item.position,
            );
            const date = change && isDate(change.date) ? change.date : item.date;
            const time = change && isTime(change.time) ? change.time : item.time;
            return {
              kind: item.kind,
              position: item.position,
              scheduledAt: zonedToUtc(date, time, tz).toISOString(),
              shiftedFrom: item.shifted ? item.templateDate : null,
              packItemId: item.packItemId,
              title: PLATFORM[item.kind] === 'youtube' ? item.title : null,
              description: PLATFORM[item.kind] === 'youtube' ? item.description : null,
              tags: PLATFORM[item.kind] === 'youtube' ? item.tags : null,
            };
          }),
          ...customItems(plan, input.custom, tz),
        ],
      });
      return { release: releaseDto(created), shifts: plan.shifts, warnings: plan.warnings };
    });

    ctx.routes.get('/releases', () => store.allReleases().map(releaseDto));
    ctx.routes.get('/releases/:id', (request) =>
      releaseDto(store.requireRelease(idParam(request.params))),
    );

    // Another generated video for the release (the planned one was deleted…).
    ctx.routes.patch('/releases/:id', (request) => {
      const release = store.requireRelease(idParam(request.params));
      const input = requestBody(request);
      if (input.videoId !== undefined) {
        const video = youtubeVideos.getVideo(Number(input.videoId));
        if (!video || video.trackId !== release.track_id)
          throw new HttpError(400, 'Vidéo introuvable');
        const item = store.itemsOf(release.id).find((i) => i.kind === 'youtube');
        if (item && (isOnline(item.state) || item.state === 'uploading')) {
          throw new HttpError(409, 'La vidéo est déjà envoyée sur YouTube');
        }
        store.updateRelease(release.id, { video_id: video.id });
        if (item) store.updateItem(item.id, { upload_url: null });
      }
      return releaseDto(store.requireRelease(release.id));
    });

    ctx.routes.post('/releases/:id/upload', (request) => {
      requireAccount();
      const release = store.requireRelease(idParam(request.params));
      const todo = store
        .itemsOf(release.id)
        .filter(
          (item) =>
            PLATFORM[item.kind] === 'youtube' &&
            (item.state === 'planned' || item.state === 'failed'),
        );
      const skipped: string[] = [];
      for (const item of todo) {
        try {
          queueUpload(item);
        } catch (error) {
          skipped.push(message(error));
        }
      }
      dispatchUploads();
      return {
        queued: todo.length - skipped.length,
        skipped,
        quotaMessage: quotaMessage(uploadSlots(), new Date(), formatInstant),
        release: releaseDto(store.requireRelease(release.id)),
      };
    });

    /**
     * Removes elements from the planning only. ToolBox never deletes anything on
     * YouTube (ADR 0077): a video already sent stays there as it is — published
     * ones untouched, scheduled ones still come out at their date unless
     * « Annuler la sortie » was used first. The `online` query of older clients
     * is ignored.
     */
    const removeItems = (items: ItemRow[]) => {
      for (const item of items) {
        if (item.state === 'uploading' && item.job_id) ctx.jobs.cancel(item.job_id);
        if (item.yt_video_id) {
          ctx.logger.info(
            `Élément retiré du planning ; vidéo ${item.yt_video_id} laissée sur YouTube (${item.state})`,
          );
        }
        store.deleteItem(item.id);
      }
    };

    /**
     * « Annuler la sortie »: a scheduled video (private, not out yet) stays on
     * YouTube in private without a date, so it never comes out by itself. Reversible
     * (schedule it again here or in YouTube Studio). A published video is never
     * touched. YouTube is read first: a video whose date has passed is public now.
     */
    const cancelRelease = async (
      items: ItemRow[],
    ): Promise<{ cancelled: string[]; refused: string[] }> => {
      const cancelled: string[] = [];
      const refused: string[] = [];
      const candidates = items.filter(
        (item) => PLATFORM[item.kind] === 'youtube' && item.yt_video_id,
      );
      if (candidates.length === 0) return { cancelled, refused };
      spendUnits(Math.ceil(candidates.length / 50) * UNIT_COST.list);
      const live = await getVideos(
        youtube,
        candidates.map((item) => item.yt_video_id!),
      );
      for (const item of candidates) {
        const name = item.title ?? item.yt_video_id!;
        const video = live.get(item.yt_video_id!);
        const status = video?.status;
        if (item.state === 'published' || status?.privacyStatus !== 'private') {
          if (status?.privacyStatus === 'public' || status?.privacyStatus === 'unlisted') {
            store.updateItem(item.id, { state: 'published', yt_privacy: status.privacyStatus });
          }
          refused.push(`« ${name} » : déjà publiée, à gérer dans YouTube Studio.`);
          continue;
        }
        if (!status.publishAt) {
          refused.push(`« ${name} » : déjà en privé sans date, rien à annuler.`);
          continue;
        }
        spendUnits(UNIT_COST.update);
        const updated = await updateSchedule(youtube, item.yt_video_id!, 'private');
        store.updateItem(item.id, {
          state: 'to-schedule',
          yt_privacy: updated.status?.privacyStatus ?? 'private',
          yt_publish_at: null,
          warning: 'Sortie annulée : la vidéo reste en privé sur YouTube, sans date.',
        });
        ctx.logger.info(`Sortie annulée : vidéo ${item.yt_video_id} laissée en privé sans date`);
        cancelled.push(name);
      }
      return { cancelled, refused };
    };

    // « Vidéos supprimées de YouTube » (before v0.55.1): found again, re-sent on a click.
    ctx.onStarted(() => {
      try {
        refreshDeleted(ctx, { withBackups: false });
      } catch (error) {
        ctx.logger.warn(`Vidéos supprimées : lecture des journaux impossible (${message(error)})`);
      }
    });

    /** A deleted video as the page shows it: what it was, and whether its file is still on the PC. */
    const deletedDto = (video: DeletedVideo) => {
      let file: { path: string | null; exists: boolean } = { path: null, exists: false };
      if (video.kind && video.trackId !== null) {
        const source = sourceOf(
          { track_id: video.trackId, video_id: video.localVideoId } as ReleaseRow,
          {
            kind: video.kind,
            pack_item_id: video.packItemId,
            custom_reel_id: video.customReelId,
          } as ItemRow,
        );
        file = { path: source.filePath, exists: source.exists };
      }
      const track = video.trackId !== null ? library.getTrack(video.trackId) : null;
      const resent = video.resentItemId !== null ? store.item(video.resentItemId) : null;
      return {
        ...video,
        label: video.kind && video.position !== null ? itemLabel(video.kind, video.position) : null,
        trackTitle: track?.title ?? null,
        file,
        resent: resent ? { itemId: resent.id, state: resent.state } : null,
      };
    };

    ctx.routes.get('/deleted-videos', () => loadDeleted(ctx).map(deletedDto));

    // Reads the logs, then the automatic backups (read-only copies) for what is still missing.
    ctx.routes.post('/deleted-videos/search', () =>
      refreshDeleted(ctx, { withBackups: true }).map(deletedDto),
    );

    /**
     * « Renvoyer »: a new upload, PRIVATE and without a date, with the original
     * title, description and tags; the user schedules it afterwards. Only on
     * this click; the new video gets a new YouTube id.
     */
    ctx.routes.post('/deleted-videos/:videoId/resend', (request) => {
      requireAccount();
      const { videoId } = request.params as { videoId: string };
      const videos = loadDeleted(ctx);
      const video = videos.find((v) => v.videoId === videoId);
      if (!video) throw new HttpError(404, 'Vidéo supprimée introuvable');
      if (video.resentItemId !== null && store.item(video.resentItemId)) {
        throw new HttpError(409, 'Déjà renvoyée : voir l’élément dans le planning');
      }
      if (!video.kind || video.trackId === null || video.position === null) {
        throw new HttpError(409, 'Pas retrouvée dans les sauvegardes : impossible de la renvoyer');
      }
      if (PLATFORM[video.kind] !== 'youtube') throw new HttpError(400, 'Pas une vidéo YouTube');
      if (!library.getTrack(video.trackId)) {
        throw new HttpError(409, 'Morceau introuvable dans la Bibliothèque');
      }
      if (!deletedDto(video).file.exists) {
        throw new HttpError(409, 'Fichier vidéo introuvable sur le PC : régénère-le d’abord');
      }
      const localVideo =
        video.localVideoId !== null && youtubeVideos.getVideo(video.localVideoId)
          ? video.localVideoId
          : null;
      let release = store.releaseByTrack(video.trackId);
      if (!release) {
        release = store.createRelease({
          trackId: video.trackId,
          date: video.releaseDate ?? local(video.scheduledAt ?? new Date().toISOString()).date,
          time: video.releaseTime ?? '18:00',
          videoId: localVideo,
          items: [],
        });
      } else if (video.kind === 'youtube' && !release.video_id && localVideo !== null) {
        store.updateRelease(release.id, { video_id: localVideo });
      }
      // Same element number when it is free, the next one otherwise.
      const taken = new Set(
        store
          .itemsOf(release.id)
          .filter((item) => item.kind === video.kind)
          .map((item) => item.position),
      );
      let position = video.position;
      while (taken.has(position)) position++;
      const added = store.addItem(release.id, {
        kind: video.kind,
        position,
        scheduledAt: video.scheduledAt ?? new Date().toISOString(),
        customReelId: video.customReelId,
      });
      const item = store.updateItem(added.id, {
        pack_item_id: video.packItemId,
        title: video.title,
        description: video.description,
        tags: JSON.stringify(video.tags),
        texts_custom: video.title !== null || video.description !== null ? 1 : 0,
        visibility: 'private',
        warning: `Renvoi de la vidéo supprimée ${video.videoId} : envoyée en privé, à programmer.`,
      });
      queueUpload(item);
      dispatchUploads();
      video.resentItemId = item.id;
      video.resentAt = new Date().toISOString();
      saveDeleted(ctx, videos);
      ctx.logger.info(`Vidéo supprimée ${video.videoId} renvoyée en privé (élément ${item.id})`);
      return deletedDto(video);
    });

    ctx.routes.post('/items/:id/cancel-release', async (request) => {
      requireAccount();
      const item = store.requireItem(idParam(request.params));
      if (PLATFORM[item.kind] !== 'youtube' || !item.yt_video_id) {
        throw new HttpError(400, 'Cet élément n’est pas sur YouTube');
      }
      if (item.state === 'published') {
        throw new HttpError(409, 'Déjà publiée : à gérer dans YouTube Studio.');
      }
      const result = await cancelRelease([item]);
      if (result.cancelled.length === 0) throw new HttpError(409, result.refused.join(' '));
      return result;
    });

    ctx.routes.post('/releases/:id/cancel-release', async (request) => {
      requireAccount();
      const release = store.requireRelease(idParam(request.params));
      return cancelRelease(store.itemsOf(release.id).filter((item) => item.state === 'scheduled'));
    });

    ctx.routes.delete('/releases/:id', async (request) => {
      const release = store.requireRelease(idParam(request.params));
      removeItems(store.itemsOf(release.id));
      if (release.thumbnail_path) await ctx.outputs.delete({ ref: `thumbnail:${release.id}` });
      store.deleteRelease(release.id);
      return { ok: true };
    });

    ctx.routes.delete('/items/:id', async (request) => {
      const item = store.requireItem(idParam(request.params));
      removeItems([item]);
      return { ok: true };
    });

    // Caption of an Instagram element: edited in the pack (one place for the texts).
    ctx.routes.patch('/items/:id/caption', (request) => {
      const item = store.requireItem(idParam(request.params));
      const release = store.requireRelease(item.release_id);
      const source = sourceOf(release, item);
      if (PLATFORM[item.kind] !== 'instagram' || !source.packItem) {
        throw new HttpError(400, 'Pas de légende pour cet élément');
      }
      const caption = requestBody(request).caption;
      if (caption !== null && typeof caption !== 'string') {
        throw new HttpError(400, 'Légende invalide');
      }
      if (item.custom_reel_id !== null) customReels.setCaption(item.custom_reel_id, caption);
      else packs.setCaption(source.packItem.id, caption);
      return { ok: true };
    });

    // « Enregistrer comme modèle par défaut » from the panel: the element's values become placeholders.
    ctx.routes.post('/items/:id/texts/template', (request) => {
      const item = store.requireItem(idParam(request.params));
      if (PLATFORM[item.kind] !== 'youtube') {
        throw new HttpError(400, 'Les modèles de texte ne concernent que YouTube');
      }
      const release = store.requireRelease(item.release_id);
      const track = library.getTrack(release.track_id);
      if (!track) throw new HttpError(404, 'Morceau introuvable');
      const input = requestBody(request);
      const { values } = templateTextsOf(release, item, track);
      const asTemplate = (text: string) =>
        toTemplate(text.replaceAll(`(${values.n}/${values.total})`, '({n}/{total})'), values);
      const keys =
        item.kind === 'youtube'
          ? ['videoTitle', 'videoDescription']
          : ['shortTitle', 'shortDescription'];
      if (typeof input.title === 'string' && input.title.trim()) {
        ctx.settings.set(keys[0]!, asTemplate(input.title));
      }
      if (typeof input.description === 'string' && input.description.trim()) {
        ctx.settings.set(keys[1]!, asTemplate(input.description));
      }
      // This element follows the new templates.
      store.updateItem(item.id, { texts_custom: 0 });
      return { ok: true };
    });

    ctx.routes.patch('/items/:id', async (request) => {
      const item = store.requireItem(idParam(request.params));
      const input = requestBody(request);
      const youtubeItem = PLATFORM[item.kind] === 'youtube';
      const warnings: string[] = [];
      const fields: Parameters<PlannerStore['updateItem']>[1] = {};

      const editable = !isOnline(item.state) && item.state !== 'uploading';
      for (const key of ['title', 'description', 'tags', 'visibility', 'resetTexts'] as const) {
        if (input[key] === undefined) continue;
        if (!youtubeItem) throw new HttpError(400, 'Les métadonnées ne concernent que YouTube');
        if (!editable) {
          throw new HttpError(
            409,
            'Déjà envoyée : modifie le titre et la description dans YouTube Studio',
          );
        }
      }
      if (input.resetTexts === true) {
        // Back to the templates: the texts follow them again.
        const release = store.requireRelease(item.release_id);
        const track = library.getTrack(release.track_id);
        if (track) {
          const texts = templateTextsOf(release, item, track);
          fields.title = texts.title;
          fields.description = texts.description;
          fields.tags = JSON.stringify(texts.tags);
        }
        fields.texts_custom = 0;
      } else if (
        input.title !== undefined ||
        input.description !== undefined ||
        input.tags !== undefined
      ) {
        // Edited: the current texts are frozen, then the change applied.
        const release = store.requireRelease(item.release_id);
        const current = textsOf(release, item, library.getTrack(release.track_id));
        fields.title = current.title;
        fields.description = current.description;
        fields.tags = JSON.stringify(current.tags);
        fields.texts_custom = 1;
      }
      if (typeof input.title === 'string') fields.title = input.title;
      if (typeof input.description === 'string') fields.description = input.description;
      if (Array.isArray(input.tags))
        fields.tags = JSON.stringify(parseTags(input.tags.map(String).join(',')));
      if (typeof input.tags === 'string') fields.tags = JSON.stringify(parseTags(input.tags));
      if (input.visibility !== undefined) {
        if (!VISIBILITIES.includes(input.visibility as Visibility))
          throw new HttpError(400, 'Visibilité invalide');
        fields.visibility = input.visibility as Visibility;
      }

      if (input.date !== undefined || input.time !== undefined) {
        const current = local(item.scheduled_at);
        const date = input.date ?? current.date;
        const time = input.time ?? current.time;
        if (!isDate(date) || !isTime(time)) throw new HttpError(400, 'Date ou heure invalide');
        const scheduledAt = zonedToUtc(date, time, timeZone()).toISOString();
        if (scheduledAt !== item.scheduled_at) {
          if (item.state === 'uploading')
            throw new HttpError(409, 'Envoi en cours : attends la fin');
          if (youtubeItem && item.state === 'published') {
            throw new HttpError(409, 'Déjà publiée sur YouTube : la date ne peut plus changer');
          }
          if (
            youtubeItem &&
            item.yt_video_id &&
            item.visibility === 'scheduled' &&
            (item.state === 'scheduled' || item.state === 'to-schedule')
          ) {
            // Already on YouTube and programmed by the app: the new date goes to YouTube first.
            // Sent as « Privée » (or public, unlisted): the date only moves in the calendar.
            spendUnits(UNIT_COST.update);
            const updated = await updateSchedule(youtube, item.yt_video_id, 'private', scheduledAt);
            fields.yt_publish_at = updated.status?.publishAt ?? scheduledAt;
            fields.yt_privacy = updated.status?.privacyStatus ?? 'private';
            fields.state = 'scheduled';
            fields.warning = null;
          }
          fields.scheduled_at = scheduledAt;
          fields.reminded_at = null;
          fields.shifted_from = null;
          const taken = store
            .allItems()
            .filter(
              (other) =>
                other.id !== item.id &&
                PLATFORM[other.kind] === PLATFORM[item.kind] &&
                local(other.scheduled_at).date === date,
            ).length;
          if (taken >= maxPerDay()) {
            warnings.push(
              `Déjà ${taken} publication(s) ${youtubeItem ? 'YouTube' : 'Instagram'} ce jour-là.`,
            );
          }
          if (Date.parse(scheduledAt) < Date.now()) warnings.push('Cette date est passée.');
        }
      }
      const updated = store.updateItem(item.id, fields);
      const release = store.requireRelease(updated.release_id);
      return { item: itemDto(updated, release, library.getTrack(release.track_id)), warnings };
    });

    ctx.routes.post('/items/:id/upload', (request) => {
      requireAccount();
      const item = store.requireItem(idParam(request.params));
      queueUpload(item);
      dispatchUploads();
      return { quotaMessage: quotaMessage(uploadSlots(), new Date(), formatInstant) };
    });

    ctx.routes.post('/items/:id/cancel', (request) => {
      const item = store.requireItem(idParam(request.params));
      if (item.state === 'queued') {
        if (item.job_id) ctx.jobs.cancel(item.job_id);
        store.updateItem(item.id, { state: 'planned', job_id: null, not_before: null });
      } else if (item.state === 'uploading' && item.job_id) {
        ctx.jobs.cancel(item.job_id);
      }
      return { ok: true };
    });

    // Instagram: the « Publié » box of the pack, from the calendar.
    ctx.routes.post('/items/:id/published', (request) => {
      const item = store.requireItem(idParam(request.params));
      if (PLATFORM[item.kind] !== 'instagram' || (!item.pack_item_id && !item.custom_reel_id)) {
        throw new HttpError(400, 'Seuls les éléments Instagram se cochent à la main');
      }
      const published = requestBody(request).published === true;
      if (item.custom_reel_id !== null) customReels.setPublished(item.custom_reel_id, published);
      else packs.setPublished(item.pack_item_id!, published);
      const release = store.requireRelease(item.release_id);
      return itemDto(store.requireItem(item.id), release, library.getTrack(release.track_id));
    });

    ctx.routes.post('/items/:id/regenerate', (request) => {
      const item = store.requireItem(idParam(request.params));
      const release = store.requireRelease(item.release_id);
      try {
        if (item.kind === 'youtube') return youtubeVideos.render(release.track_id);
        if (item.custom_reel_id !== null) return customReels.renderReel(item.custom_reel_id);
        if (!item.pack_item_id) throw new Error('Élément du pack introuvable');
        return packs.renderItem(item.pack_item_id);
      } catch (error) {
        throw new HttpError(409, message(error));
      }
    });

    ctx.routes.post('/items/:id/reveal', (request) => {
      const item = store.requireItem(idParam(request.params));
      const source = sourceOf(store.requireRelease(item.release_id), item);
      if (!source.exists || !source.filePath) throw new HttpError(404, 'Fichier introuvable');
      ctx.files.reveal(source.filePath);
      return { ok: true };
    });

    ctx.routes.post('/check-now', async () => {
      try {
        return { checked: await checkStatuses() };
      } catch (error) {
        if (error instanceof AccountError && error.code === 'reauth-required') notifyReconnect();
        throw error;
      }
    });

    // Google account (the OAuth client is entered in Réglages > Comptes connectés).
    let channel: { id: string; title: string } | null = null;
    ctx.routes.get('/account', async (request) => {
      const status = ctx.accounts.status(GOOGLE);
      if (
        status.connected &&
        !status.needsReconnect &&
        (!channel || (request.query as { refresh?: string }).refresh)
      ) {
        try {
          spendUnits(UNIT_COST.list);
          channel = await myChannel(youtube);
        } catch (error) {
          ctx.logger.warn('Chaîne YouTube illisible', error);
        }
      }
      return { status: ctx.accounts.status(GOOGLE), channel: status.connected ? channel : null };
    });

    ctx.routes.post('/account/connect', async () => {
      const status = await ctx.accounts.connect(GOOGLE, YOUTUBE_SCOPES);
      channel = null;
      try {
        spendUnits(UNIT_COST.list);
        channel = await myChannel(youtube);
      } catch (error) {
        ctx.logger.warn('Chaîne YouTube illisible', error);
      }
      reconnectNotified = false;
      dispatchUploads();
      return { status, channel };
    });
  },
});
