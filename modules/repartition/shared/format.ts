// The file format of a répartition (docs/formats/repartition.md, version 1).
// Strict reading: every problem is listed at once, each with its path
// (« postes[2] : … »), and nothing is ever imported in part. Only lenient
// point: a time that is not a multiple of the unit is rounded to the nearest
// unit, with a warning. The schema docs/formats/repartition.schema.json
// describes the same input format.
import { foldText } from '@hub/sdk/core';
import { daysBetween } from '@hub/sdk/dates';
import {
  DEFAULT_SETTINGS,
  type CatchUpMode,
  type Definition,
  type Post,
  type RepartitionFile,
  type Tracking,
} from './types';

export const FORMAT = 'toolbox-repartition';
export const VERSION = 1;
export const MAX_DAYS = 366;
export const MAX_POSTS = 100;
const ID_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const INPUT_KEYS = [
  'format',
  'version',
  'nom',
  'debut',
  'fin',
  'uniteMinutes',
  'minutesParJour',
  'jours',
  'plafondMinutesParJour',
  'rattrapage',
  'postes',
];
const FILE_KEYS = [...INPUT_KEYS, 'id', 'suivi'];
const POST_KEYS = ['id', 'nom', 'poids', 'dureeMinutes', 'note'];

/** What reading gives: the répartition, or every problem found. */
export type ReadResult =
  | {
      ok: true;
      definition: Definition;
      /** Roundings to the unit, said before creating. */
      avertissements: string[];
      /** A whole file (« Rouvrir un fichier »): its id and tracking part. */
      id?: string;
      suivi?: Tracking;
    }
  | { ok: false; erreurs: string[] };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** A real calendar date « YYYY-MM-DD ». */
export function isDate(v: unknown): v is string {
  if (typeof v !== 'string' || !DATE_PATTERN.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/**
 * Reads a répartition (parsed JSON). `file: true` also accepts — and checks —
 * the part written by ToolBox (`id`, `suivi`): « Rouvrir un fichier ».
 */
export function readRepartition(data: unknown, options: { file?: boolean } = {}): ReadResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const err = (path: string, text: string) => errors.push(`${path} : ${text}`);
  if (!isObject(data)) return { ok: false, erreurs: ['Le contenu doit être un objet JSON { … }.'] };

  // The format and its version first: an unknown one says nothing else.
  if (data.format !== FORMAT) err('format', `obligatoire, doit valoir "${FORMAT}"`);
  if (data.version === undefined) err('version', 'obligatoire (1)');
  else if (!isInt(data.version)) err('version', 'doit être un nombre entier (1)');
  else if (data.version !== VERSION)
    return {
      ok: false,
      erreurs: [
        `version : version ${data.version} inconnue (cette version de ToolBox lit la version ${VERSION}).`,
      ],
    };

  const allowed = options.file ? FILE_KEYS : INPUT_KEYS;
  for (const key of Object.keys(data))
    if (!allowed.includes(key))
      err(
        key,
        key === 'id' || key === 'suivi'
          ? 'écrit par ToolBox : à n’utiliser que pour « Rouvrir un fichier »'
          : 'champ inconnu',
      );

  // nom
  if (typeof data.nom !== 'string' || data.nom.trim() === '')
    err('nom', 'obligatoire, un texte non vide');
  else if (data.nom.trim().length > 120) err('nom', '120 caractères au plus');

  // dates
  const datesOk = isDate(data.debut) && isDate(data.fin);
  if (data.debut === undefined) err('debut', 'obligatoire (AAAA-MM-JJ)');
  else if (!isDate(data.debut)) err('debut', 'une date AAAA-MM-JJ valide');
  if (data.fin === undefined) err('fin', 'obligatoire (AAAA-MM-JJ)');
  else if (!isDate(data.fin)) err('fin', 'une date AAAA-MM-JJ valide');
  if (datesOk) {
    const span = daysBetween(data.debut as string, data.fin as string);
    if (span < 0) err('fin', 'doit être le même jour que debut ou après');
    else if (span + 1 > MAX_DAYS) err('fin', `la période dure ${MAX_DAYS} jours au plus`);
  }
  const inPeriod = (d: string) =>
    datesOk && d >= (data.debut as string) && d <= (data.fin as string);

  // unit
  let unit = 30;
  if (data.uniteMinutes !== undefined) {
    if (!isInt(data.uniteMinutes) || data.uniteMinutes < 5 || data.uniteMinutes > 240)
      err('uniteMinutes', 'un nombre entier de minutes entre 5 et 240');
    else unit = data.uniteMinutes;
  }

  /** A time in minutes, rounded to the unit (warned). `min1`: never rounded to 0. */
  const minutes = (path: string, v: unknown, min: number, min1 = false): number | null => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > 24 * 60 * 400) {
      err(path, min > 0 ? 'un nombre de minutes > 0' : 'un nombre entier de minutes ≥ 0');
      return null;
    }
    let rounded = Math.round(v / unit) * unit;
    if (min1 && rounded === 0) rounded = unit;
    if (rounded !== v)
      warnings.push(
        `${path} : ${v} min n’est pas un multiple de l’unité (${unit} min), arrondi à ${rounded} min.`,
      );
    return rounded;
  };
  const perDay = (path: string, v: unknown) => {
    if (isInt(v) && v > 24 * 60) {
      err(path, '24 h (1440 minutes) au plus par jour');
      return null;
    }
    if (v !== undefined && !isInt(v)) {
      err(path, 'un nombre entier de minutes ≥ 0');
      return null;
    }
    return minutes(path, v, 0);
  };

  let minutesPerDay: number | null = null;
  if (data.minutesParJour === undefined) err('minutesParJour', 'obligatoire, un nombre entier ≥ 0');
  else minutesPerDay = perDay('minutesParJour', data.minutesParJour);

  // days
  const days: Definition['jours'] = [];
  if (data.jours !== undefined) {
    if (!Array.isArray(data.jours)) err('jours', 'une liste [ { "date", "minutes" } ]');
    else {
      const seen = new Set<string>();
      data.jours.forEach((j, i) => {
        const path = `jours[${i}]`;
        if (!isObject(j)) return err(path, 'un objet { "date", "minutes" }');
        for (const key of Object.keys(j))
          if (key !== 'date' && key !== 'minutes') err(`${path}.${key}`, 'champ inconnu');
        let dateOk = false;
        if (!isDate(j.date)) err(`${path}.date`, 'obligatoire, une date AAAA-MM-JJ valide');
        else if (datesOk && !inPeriod(j.date))
          err(
            `${path}.date`,
            `${j.date} est hors de la période (${String(data.debut)} → ${String(data.fin)})`,
          );
        else if (seen.has(j.date)) err(`${path}.date`, `${j.date} est déjà donnée plus haut`);
        else dateOk = true;
        if (typeof j.date === 'string') seen.add(j.date);
        if (j.minutes === undefined) err(`${path}.minutes`, 'obligatoire, un nombre entier ≥ 0');
        const m = j.minutes === undefined ? null : perDay(`${path}.minutes`, j.minutes);
        if (dateOk && m !== null) days.push({ date: j.date as string, minutes: m });
      });
      days.sort((a, b) => a.date.localeCompare(b.date));
    }
  }

  // ceiling
  let ceiling: number | null = null;
  if (data.plafondMinutesParJour !== undefined && data.plafondMinutesParJour !== null) {
    if (!isInt(data.plafondMinutesParJour) || data.plafondMinutesParJour <= 0)
      err('plafondMinutesParJour', 'null (pas de plafond) ou un nombre entier de minutes > 0');
    else if (data.plafondMinutesParJour > 24 * 60)
      err('plafondMinutesParJour', '24 h (1440 minutes) au plus');
    else ceiling = minutes('plafondMinutesParJour', data.plafondMinutesParJour, 1, true);
  }

  // mode
  let mode: CatchUpMode = 'recalcul';
  if (data.rattrapage !== undefined) {
    if (data.rattrapage !== 'recalcul' && data.rattrapage !== 'expansion')
      err('rattrapage', '"recalcul" ou "expansion"');
    else mode = data.rattrapage;
  }

  // posts
  const posts: Post[] = [];
  if (!Array.isArray(data.postes)) err('postes', 'obligatoire, une liste d’au moins un poste');
  else if (data.postes.length === 0) err('postes', 'au moins un poste');
  else if (data.postes.length > MAX_POSTS) err('postes', `${MAX_POSTS} postes au plus`);
  else {
    const names = new Map<string, number>();
    const ids = new Map<string, number>();
    data.postes.forEach((p, i) => {
      const path = `postes[${i}]`;
      if (!isObject(p)) return err(path, 'un objet { "nom", "poids" ou "dureeMinutes" }');
      for (const key of Object.keys(p))
        if (!POST_KEYS.includes(key)) err(`${path}.${key}`, 'champ inconnu');
      let ok = true;
      const fail = (field: string, text: string) => {
        ok = false;
        err(field ? `${path}.${field}` : path, text);
      };
      if (typeof p.nom !== 'string' || p.nom.trim() === '')
        fail('nom', 'obligatoire, un texte non vide');
      else if (p.nom.trim().length > 80) fail('nom', '80 caractères au plus');
      else {
        const key = foldText(p.nom.trim());
        const first = names.get(key);
        if (first !== undefined)
          fail('nom', `« ${p.nom.trim()} » est déjà le nom de postes[${first}]`);
        else names.set(key, i);
      }
      if (p.id !== undefined) {
        if (typeof p.id !== 'string' || !ID_PATTERN.test(p.id))
          fail('id', 'un texte de 1 à 64 lettres, chiffres, « - », « _ » ou « . »');
        else if (ids.has(p.id)) fail('id', `« ${p.id} » est déjà l’id de postes[${ids.get(p.id)}]`);
        else ids.set(p.id, i);
      }
      if (p.note !== undefined && (typeof p.note !== 'string' || p.note.length > 500))
        fail('note', 'un texte (500 caractères au plus)');
      const hasWeight = p.poids !== undefined;
      const hasDuration = p.dureeMinutes !== undefined;
      let weight: number | undefined;
      let duration: number | undefined;
      if (hasWeight && hasDuration)
        fail('', 'poids et dureeMinutes ne peuvent pas être donnés ensemble');
      else if (!hasWeight && !hasDuration)
        fail('', 'il faut poids ou dureeMinutes (l’un des deux)');
      else if (hasWeight) {
        if (
          typeof p.poids !== 'number' ||
          !Number.isFinite(p.poids) ||
          p.poids <= 0 ||
          p.poids > 1e6
        )
          fail('poids', 'un nombre > 0');
        else weight = p.poids;
      } else {
        const m = minutes(`${path}.dureeMinutes`, p.dureeMinutes, Number.MIN_VALUE, true);
        if (m === null) ok = false;
        else duration = m;
      }
      if (!ok) return;
      posts.push({
        id: typeof p.id === 'string' ? p.id : '',
        nom: (p.nom as string).trim(),
        ...(weight !== undefined ? { poids: weight } : {}),
        ...(duration !== undefined ? { dureeMinutes: duration } : {}),
        ...(typeof p.note === 'string' && p.note.trim() ? { note: p.note.trim() } : {}),
      });
    });
  }

  let id: string | undefined;
  let tracking: Tracking | undefined;
  if (options.file) {
    if (data.id !== undefined && (typeof data.id !== 'string' || !ID_PATTERN.test(data.id)))
      err('id', 'un texte de 1 à 64 lettres, chiffres, « - », « _ » ou « . »');
    else if (typeof data.id === 'string') id = data.id;
    if (data.suivi !== undefined) {
      const postIds = new Set(
        (Array.isArray(data.postes) ? data.postes : []).map((p) =>
          isObject(p) ? p.id : undefined,
        ),
      );
      tracking = readTracking(data.suivi, postIds, (d) => isDate(d) && inPeriod(d), err);
    }
  }

  if (errors.length > 0) return { ok: false, erreurs: errors };
  const definition: Definition = {
    nom: (data.nom as string).trim(),
    debut: data.debut as string,
    fin: data.fin as string,
    uniteMinutes: unit,
    minutesParJour: minutesPerDay!,
    jours: days,
    plafondMinutesParJour: ceiling,
    rattrapage: mode,
    postes: posts,
  };
  return {
    ok: true,
    definition,
    avertissements: warnings,
    ...(id ? { id } : {}),
    ...(tracking ? { suivi: tracking } : {}),
  };
}

/** The tracking part (« écrit par ToolBox »): checked, never trusted. */
function readTracking(
  v: unknown,
  postIds: Set<unknown>,
  dayOk: (d: unknown) => boolean,
  err: (path: string, text: string) => void,
): Tracking | undefined {
  if (!isObject(v)) {
    err('suivi', 'un objet');
    return undefined;
  }
  const keys = [
    'coches',
    'termines',
    'jours',
    'historique',
    'cloture',
    'reglages',
    'ajouts',
    'couleurs',
    'archivee',
    'cree',
    'modifie',
  ];
  for (const k of Object.keys(v)) if (!keys.includes(k)) err(`suivi.${k}`, 'champ inconnu');
  const list = (k: string) => {
    if (!Array.isArray(v[k])) {
      err(`suivi.${k}`, 'une liste');
      return [];
    }
    return v[k] as unknown[];
  };
  const coches = list('coches');
  const checkIds = new Set<string>();
  coches.forEach((c, i) => {
    const path = `suivi.coches[${i}]`;
    if (!isObject(c)) return err(path, 'un objet');
    if (typeof c.id !== 'string' || c.id === '' || checkIds.has(c.id))
      err(`${path}.id`, 'un id unique');
    else checkIds.add(c.id);
    if (!postIds.has(c.poste)) err(`${path}.poste`, 'l’id d’un poste de la liste');
    if (!dayOk(c.date)) err(`${path}.date`, 'une date de la période');
    if (typeof c.le !== 'string') err(`${path}.le`, 'une date ISO');
    if (c.source !== 'clic' && c.source !== 'timer' && c.source !== 'assistant')
      err(`${path}.source`, '"clic", "timer" ou "assistant"');
    for (const k of Object.keys(c))
      if (!['id', 'poste', 'date', 'le', 'source', 'seance'].includes(k))
        err(`${path}.${k}`, 'champ inconnu');
  });
  list('termines').forEach((t, i) => {
    if (!isObject(t) || !postIds.has(t.poste) || typeof t.le !== 'string')
      err(`suivi.termines[${i}]`, '{ "poste": id d’un poste, "le": date ISO }');
  });
  list('jours').forEach((j, i) => {
    if (!isObject(j) || !dayOk(j.date) || !isInt(j.capacite) || !isObject(j.propose))
      err(`suivi.jours[${i}]`, '{ "date", "capacite", "propose" }');
  });
  list('historique').forEach((h, i) => {
    if (!isObject(h) || typeof h.type !== 'string' || typeof h.le !== 'string')
      err(`suivi.historique[${i}]`, '{ "type", "le", … }');
  });
  if (v.cloture !== null && !dayOk(v.cloture))
    err('suivi.cloture', 'null ou une date de la période');
  const settings = isObject(v.reglages) ? v.reglages : null;
  if (!settings) err('suivi.reglages', 'un objet');
  else
    for (const [k, value] of Object.entries(settings))
      if (!(k in DEFAULT_SETTINGS) || typeof value !== 'boolean')
        err(`suivi.reglages.${k}`, 'inconnu ou pas un booléen');
  if (typeof v.archivee !== 'boolean') err('suivi.archivee', 'un booléen');
  if (typeof v.cree !== 'string') err('suivi.cree', 'une date ISO');
  if (typeof v.modifie !== 'string') err('suivi.modifie', 'une date ISO');
  // v0.56.1: « ajouts » and « couleurs », absent from a v0.56.0 file (read as empty).
  if (v.ajouts !== undefined)
    (Array.isArray(v.ajouts) ? v.ajouts : [null]).forEach((a, i) => {
      if (
        !isObject(a) ||
        !postIds.has(a.poste) ||
        !Number.isInteger(a.unites) ||
        a.unites === 0 ||
        typeof a.le !== 'string'
      )
        err(
          `suivi.ajouts[${i}]`,
          '{ "poste": id d’un poste, "unites": entier ≠ 0, "le": date ISO }',
        );
    });
  if (v.couleurs !== undefined) {
    if (!isObject(v.couleurs)) err('suivi.couleurs', 'un objet { id de poste: 0 à 7 }');
    else
      for (const [k, c] of Object.entries(v.couleurs))
        if (!postIds.has(k) || !Number.isInteger(c) || (c as number) < 0 || (c as number) > 7)
          err(`suivi.couleurs.${k}`, 'l’id d’un poste et un entier de 0 à 7');
  }
  return {
    ...(v as unknown as Tracking),
    ajouts: (v.ajouts as Tracking['ajouts'] | undefined) ?? [],
    couleurs: (v.couleurs as Tracking['couleurs'] | undefined) ?? {},
  };
}

/** The input format alone (« Exporter la définition »), in the documented order. */
export function definitionJson(def: Definition): Record<string, unknown> {
  return {
    format: FORMAT,
    version: VERSION,
    nom: def.nom,
    debut: def.debut,
    fin: def.fin,
    uniteMinutes: def.uniteMinutes,
    minutesParJour: def.minutesParJour,
    jours: def.jours,
    plafondMinutesParJour: def.plafondMinutesParJour,
    rattrapage: def.rattrapage,
    postes: def.postes.map((p) => ({
      id: p.id,
      nom: p.nom,
      ...(p.poids !== undefined ? { poids: p.poids } : {}),
      ...(p.dureeMinutes !== undefined ? { dureeMinutes: p.dureeMinutes } : {}),
      ...(p.note ? { note: p.note } : {}),
    })),
  };
}

/** The whole file (« Exporter le fichier complet », what ToolBox saves). */
export function fileJson(file: RepartitionFile): Record<string, unknown> {
  return { ...definitionJson(file), id: file.id, suivi: file.suivi };
}

/** Reads a text (pasted, or a file's content): JSON errors said in French. */
export function readText(text: string, options: { file?: boolean } = {}): ReadResult {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    return {
      ok: false,
      erreurs: [`Le texte n’est pas du JSON valide : ${(error as Error).message}`],
    };
  }
  return readRepartition(data, options);
}
