// Backend of « Répartition »: répartitions kept as JSON files (store.ts), the
// calculation in ../shared/engine.ts, and the links — all optional — with
// the Timer (a session started from a post checks its units at the end),
// the Agenda (a read-only source, category « Optimisation ») and the
// Assistant (read actions; checking a unit behind its own right, off by
// default). ADR 0079. Portable: only @hub/sdk/core, files through ctx.files.
import {
  defineBackendModule,
  extractName,
  extractNumber,
  HttpError,
  newId,
  pickByName,
  requestBody,
  type CalendarEvent,
} from '@hub/sdk/core';
import { localToday } from '@hub/sdk/dates';
import {
  closeDays,
  outlook,
  periodDays,
  planView,
  removeAddedProblem,
  startPlan,
  unitsLabel,
} from '../shared/engine';
import { definitionJson, fileJson, readRepartition, readText } from '../shared/format';
import {
  colourIndexes,
  COLOUR_COUNT,
  emptyTracking,
  type Check,
  type CheckSource,
  type Definition,
  type HistoryEntry,
  type RepartitionFile,
} from '../shared/types';
import type { SessionEndedEvent } from '../../timer/contract';
import { DELETED_FOLDER, RepartitionStore } from './store';

/** « repartition:<répartition>:<poste> »: what a timer started from a post is for. */
export const subjectOf = (repartitionId: string, postId: string) =>
  `repartition:${repartitionId}:${postId}`;
const SUBJECT = /^repartition:([A-Za-z0-9_.-]{1,64}):([A-Za-z0-9_.-]{1,64})$/;

/** A répartition in the list. */
export interface Summary {
  id: string;
  nom: string;
  debut: string;
  fin: string;
  archivee: boolean;
  phase: 'avant' | 'en-cours' | 'fini';
  fait: number;
  budget: number;
  alertes: number;
}

const localDay = (iso: string) => localToday(new Date(iso));

export default defineBackendModule({
  migrations: [],

  register(ctx) {
    const store = new RepartitionStore(ctx.files);
    const now = () => new Date().toISOString();

    const save = (file: RepartitionFile) => {
      file.suivi.modifie = now();
      store.write(file);
    };
    /**
     * A save Thomas triggered (a click): the colours missing are written too
     * (until then they were only assigned for display, v0.56.1).
     */
    const saveByClick = (file: RepartitionFile) => {
      file.suivi.couleurs = colourIndexes(file.postes, file.suivi.couleurs);
      save(file);
    };
    /** One répartition, with the days passed closed (« à l'ouverture de la répartition »). */
    const load = (id: string, close = true): RepartitionFile => {
      let file: RepartitionFile;
      try {
        file = store.read(id);
      } catch (error) {
        throw new HttpError(404, (error as Error).message);
      }
      if (close) {
        const result = closeDays(file, file.suivi, localToday(), now());
        if (result.closed > 0) {
          file.suivi = result.tracking;
          save(file);
        }
      }
      return file;
    };
    const idOf = (params: unknown) => {
      const id = (params as { id?: unknown }).id;
      if (typeof id !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(id))
        throw new HttpError(400, 'Identifiant invalide');
      return id;
    };
    const summary = (file: RepartitionFile): Summary => {
      const view = planView(file, file.suivi, localToday());
      return {
        id: file.id,
        nom: file.nom,
        debut: file.debut,
        fin: file.fin,
        archivee: file.suivi.archivee,
        phase: view.phase,
        fait: view.total.fait,
        budget: view.total.budget,
        alertes: view.alertes.filter((a) => a.kind !== 'avance').length,
      };
    };
    /** Everything the page shows of one répartition. */
    const dto = (file: RepartitionFile) => ({
      file: fileJson(file) as unknown as RepartitionFile,
      view: planView(file, file.suivi, localToday()),
      start: startPlan(file),
      timer: Boolean(ctx.services.optional('timer')),
      subjects: Object.fromEntries(file.postes.map((p) => [p.id, subjectOf(file.id, p.id)])),
      /** v0.56.1: the colour index of each post (missing ones assigned for display only). */
      couleurs: colourIndexes(file.postes, file.suivi.couleurs),
    });
    /** Closes the days passed of every répartition (start, midnight). */
    const closeAll = () => {
      for (const file of store.all().items) {
        if (file.suivi.archivee) continue;
        try {
          load(file.id);
        } catch (error) {
          ctx.logger.warn(
            `Passage de jour impossible pour « ${file.nom} » : ${(error as Error).message}`,
          );
        }
      }
    };
    const postOf = (file: RepartitionFile, id: unknown) => {
      const post = file.postes.find((p) => p.id === id);
      if (!post) throw new HttpError(404, 'Poste introuvable');
      return post;
    };
    /** A day where a unit may be checked: in the period, not in the future. */
    const checkDay = (file: RepartitionFile, value: unknown) => {
      const today = localToday();
      const date = value === undefined || value === null ? today : value;
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))
        throw new HttpError(400, 'Date invalide');
      if (date < file.debut || date > file.fin)
        throw new HttpError(409, 'Ce jour est hors de la période.');
      if (date > today) throw new HttpError(409, 'Un jour à venir ne se coche pas encore.');
      return date;
    };
    const addChecks = (
      file: RepartitionFile,
      poste: string,
      date: string,
      count: number,
      source: CheckSource,
      seance?: string,
    ): Check[] => {
      const added = Array.from({ length: count }, (): Check => ({
        id: newId(),
        poste,
        date,
        le: now(),
        source,
        ...(seance ? { seance } : {}),
      }));
      file.suivi.coches.push(...added);
      return added;
    };
    /** Removes the last checks of a post on a day (yours first, then the automatic ones). */
    const removeChecks = (file: RepartitionFile, poste: string, date: string, count: number) => {
      const removed: Check[] = [];
      for (let i = 0; i < count; i++) {
        const candidates = file.suivi.coches.filter((c) => c.poste === poste && c.date === date);
        const pick = candidates.filter((c) => c.source === 'clic').at(-1) ?? candidates.at(-1);
        if (!pick) break;
        file.suivi.coches = file.suivi.coches.filter((c) => c.id !== pick.id);
        removed.push(pick);
      }
      return removed;
    };
    const history = (file: RepartitionFile, entry: HistoryEntry) =>
      file.suivi.historique.push(entry);

    // --- Routes ---------------------------------------------------------------

    ctx.routes.get('/list', () => {
      const { items, broken } = store.all();
      const deleted = store.all(DELETED_FOLDER);
      return {
        items: items
          .map(summary)
          .sort((a, b) => b.debut.localeCompare(a.debut) || a.nom.localeCompare(b.nom)),
        broken,
        deleted: deleted.items.map((f) => ({ ...summary(f), fichier: f.id })),
      };
    });

    /** « Aperçu »: what a pasted text, a file or the form would create (nothing is written). */
    ctx.routes.post('/preview', (request) => {
      const body = requestBody(request);
      const reopen = body.reopen === true;
      const result =
        typeof body.text === 'string'
          ? readText(body.text, { file: reopen })
          : readRepartition(body.definition, { file: reopen });
      if (!result.ok) return result;
      const definition: Definition = {
        ...result.definition,
        postes: result.definition.postes.map((p, i) => ({ ...p, id: p.id || `poste-${i + 1}` })),
      };
      const tracking = result.suivi ?? emptyTracking(now());
      return {
        ok: true,
        definition,
        avertissements: result.avertissements,
        start: startPlan(definition),
        view: planView(
          definition,
          tracking,
          localToday() < definition.debut ? localToday() : definition.debut,
        ),
      };
    });

    /** Creates a NEW répartition (form, import, or « Rouvrir un fichier »): never replaces one. */
    ctx.routes.post('/create', (request) => {
      const body = requestBody(request);
      const reopen = body.reopen === true;
      const result =
        typeof body.text === 'string'
          ? readText(body.text, { file: reopen })
          : readRepartition(body.definition, { file: reopen });
      if (!result.ok) throw new HttpError(400, result.erreurs.join('\n'));
      const tracking = result.suivi ? structuredClone(result.suivi) : emptyTracking(now());
      const file = store.create(result.definition, tracking, reopen ? result.id : undefined);
      ctx.logger.info(`Répartition créée : « ${file.nom} »${reopen ? ' (fichier rouvert)' : ''}`);
      return { id: file.id, avertissements: result.avertissements };
    });

    ctx.routes.get('/r/:id', (request) => dto(load(idOf(request.params))));

    /** Changes the definition: past days keep what was done; the rest is recalculated. */
    ctx.routes.put('/r/:id/definition', (request) => {
      const file = load(idOf(request.params));
      const result = readRepartition(requestBody(request).definition);
      if (!result.ok) throw new HttpError(400, result.erreurs.join('\n'));
      const next = result.definition;
      const known = new Set(file.postes.map((p) => p.id));
      next.postes = next.postes.map((p) => ({
        ...p,
        id: p.id && known.has(p.id) ? p.id : p.id || newId(),
      }));
      const kept = new Set(next.postes.map((p) => p.id));
      for (const p of file.postes)
        if (!kept.has(p.id) && file.suivi.coches.some((c) => c.poste === p.id))
          throw new HttpError(
            409,
            `« ${p.nom} » a des unités cochées : marque-le terminé plutôt que de le retirer.`,
          );
      const outside = file.suivi.coches.find(
        (c) => kept.has(c.poste) && (c.date < next.debut || c.date > next.fin),
      );
      if (outside)
        throw new HttpError(
          409,
          `Des unités sont cochées le ${outside.date}, hors de la nouvelle période.`,
        );
      Object.assign(file, next);
      file.suivi.termines = file.suivi.termines.filter((t) => kept.has(t.poste));
      file.suivi.jours = file.suivi.jours.filter((j) => j.date >= next.debut && j.date <= next.fin);
      if (file.suivi.cloture && file.suivi.cloture > next.fin) file.suivi.cloture = next.fin;
      history(file, { type: 'modification', le: now(), texte: 'Définition modifiée' });
      saveByClick(file);
      return { ...dto(file), avertissements: result.avertissements };
    });

    /** Checks a unit (one click). A past day: a correction, the days to come are recalculated. */
    ctx.routes.post('/r/:id/check', (request) => {
      const file = load(idOf(request.params));
      const body = requestBody(request);
      const post = postOf(file, body.poste);
      const date = checkDay(file, body.date);
      const [check] = addChecks(file, post.id, date, 1, 'clic');
      if (date < localToday())
        history(file, { type: 'correction', le: now(), date, poste: post.id, unites: 1 });
      saveByClick(file);
      return { checkId: check!.id, ...dto(file) };
    });

    /** Unchecks a unit of a post on a day (its last one). */
    ctx.routes.post('/r/:id/uncheck', (request) => {
      const file = load(idOf(request.params));
      const body = requestBody(request);
      const post = postOf(file, body.poste);
      const date = checkDay(file, body.date);
      const [removed] =
        typeof body.checkId === 'string'
          ? file.suivi.coches.filter((c) => c.id === body.checkId)
          : removeChecks(file, post.id, date, 1);
      if (!removed) throw new HttpError(409, 'Aucune unité cochée ce jour-là.');
      file.suivi.coches = file.suivi.coches.filter((c) => c.id !== removed.id);
      if (date < localToday())
        history(file, { type: 'correction', le: now(), date, poste: post.id, unites: -1 });
      saveByClick(file);
      return { removed: removed.id, ...dto(file) };
    });

    /** « Marquer terminé » (or not): its rest is released. Undone by the same route. */
    ctx.routes.post('/r/:id/finish', (request) => {
      const file = load(idOf(request.params));
      const body = requestBody(request);
      const post = postOf(file, body.poste);
      const finished = body.termine !== false;
      const was = file.suivi.termines.some((t) => t.poste === post.id);
      if (finished && !was) file.suivi.termines.push({ poste: post.id, le: now() });
      if (!finished) file.suivi.termines = file.suivi.termines.filter((t) => t.poste !== post.id);
      if (finished !== was)
        history(
          file,
          finished
            ? { type: 'termine', le: now(), poste: post.id }
            : { type: 'modification', le: now(), texte: `« ${post.nom} » n’est plus terminé` },
        );
      saveByClick(file);
      return dto(file);
    });

    /**
     * v0.56.1: « +1 » (unites 1) adds a unit of work to a post; « −1 » (unites
     * -1) takes one added unit back: refused without added units, or below
     * what is done. Both noted in the history.
     */
    ctx.routes.post('/r/:id/ajout', (request) => {
      const file = load(idOf(request.params));
      const body = requestBody(request);
      const post = postOf(file, body.poste);
      if (body.unites !== 1 && body.unites !== -1) throw new HttpError(400, 'unites : 1 ou -1');
      if (body.unites === -1) {
        const problem = removeAddedProblem(file, file.suivi, post.id, localToday());
        if (problem) throw new HttpError(409, problem);
      }
      const le = now();
      file.suivi.ajouts = [
        ...(file.suivi.ajouts ?? []),
        { poste: post.id, unites: body.unites, le },
      ];
      history(file, { type: 'ajout', le, poste: post.id, unites: body.unites });
      saveByClick(file);
      return dto(file);
    });

    /** v0.56.1: the colour of a post (an index 0–7 of the theme's series). */
    ctx.routes.put('/r/:id/couleur', (request) => {
      const file = load(idOf(request.params));
      const body = requestBody(request);
      const post = postOf(file, body.poste);
      const index = body.couleur;
      if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= COLOUR_COUNT)
        throw new HttpError(400, `couleur : un entier de 0 à ${COLOUR_COUNT - 1}`);
      file.suivi.couleurs = {
        ...colourIndexes(file.postes, file.suivi.couleurs),
        [post.id]: index as number,
      };
      saveByClick(file);
      return dto(file);
    });

    /** The switches of the répartition, its mode, its name, archived or not. */
    ctx.routes.put('/r/:id/settings', (request) => {
      const file = load(idOf(request.params));
      const body = requestBody(request);
      const changes: string[] = [];
      for (const key of ['cocherTimer', 'agenda'] as const)
        if (typeof body[key] === 'boolean') file.suivi.reglages[key] = body[key];
      if (body.rattrapage === 'recalcul' || body.rattrapage === 'expansion') {
        if (body.rattrapage !== file.rattrapage) changes.push(`Mode : ${body.rattrapage}`);
        file.rattrapage = body.rattrapage;
      }
      if (typeof body.nom === 'string') {
        const name = body.nom.trim();
        if (!name || name.length > 120) throw new HttpError(400, 'Nom : de 1 à 120 caractères');
        if (name !== file.nom) changes.push(`Renommée « ${name} »`);
        file.nom = name;
      }
      if (typeof body.archivee === 'boolean') {
        if (body.archivee !== file.suivi.archivee)
          changes.push(body.archivee ? 'Archivée' : 'Réactivée');
        file.suivi.archivee = body.archivee;
      }
      for (const texte of changes) history(file, { type: 'modification', le: now(), texte });
      saveByClick(file);
      return dto(file);
    });

    /** « Dupliquer »: the definition alone, or with the tracking. Independent of the original. */
    ctx.routes.post('/r/:id/duplicate', (request) => {
      const file = load(idOf(request.params), false);
      const withTracking = requestBody(request).suivi === true;
      const definition: Definition = structuredClone({
        ...file,
        nom: `${file.nom} (copie)`.slice(0, 120),
      });
      const copy = store.create(
        definition,
        withTracking ? { ...structuredClone(file.suivi), cree: now() } : emptyTracking(now()),
      );
      return { id: copy.id };
    });

    /** Deleting (confirmed on the page): moved to « supprimees », recoverable. */
    ctx.routes.delete('/r/:id', (request) => {
      const id = idOf(request.params);
      const name = load(id, false).nom;
      store.remove(id);
      ctx.logger.info(`Répartition « ${name} » supprimée (dossier « ${DELETED_FOLDER} »)`);
      return { ok: true };
    });
    ctx.routes.post('/deleted/:id/restore', (request) => {
      const id = idOf(request.params);
      try {
        store.restore(id);
      } catch (error) {
        throw new HttpError(409, (error as Error).message);
      }
      return { ok: true };
    });

    /** « Annuler » an automatic check (Timer, Assistant): its units are unchecked. */
    ctx.routes.post('/r/:id/history/:index/undo', (request) => {
      const file = load(idOf(request.params));
      const index = Number((request.params as { index?: string }).index);
      const entry = file.suivi.historique[index];
      if (!entry || (entry.type !== 'timer' && entry.type !== 'assistant'))
        throw new HttpError(404, 'Rien à annuler');
      if (entry.annule) throw new HttpError(409, 'Déjà annulé');
      const ids = new Set(entry.coches);
      file.suivi.coches = file.suivi.coches.filter((c) => !ids.has(c.id));
      entry.annule = now();
      saveByClick(file);
      return dto(file);
    });

    /** « Exporter la définition » / « Exporter le fichier complet » (Enregistrer sous). */
    ctx.routes.post('/r/:id/export', async (request) => {
      const file = load(idOf(request.params), false);
      const complete = requestBody(request).complet === true;
      const data = complete ? fileJson(file) : definitionJson(file);
      const path = await ctx.files.saveAs({
        title: complete ? 'Exporter le fichier complet' : 'Exporter la définition',
        defaultName: `${file.nom}${complete ? ' (complet)' : ''}.json`,
        filters: [{ name: 'Répartition (JSON)', extensions: ['json'] }],
        data: `${JSON.stringify(data, null, 2)}\n`,
      });
      return { path };
    });

    ctx.routes.post('/reveal', () => {
      ctx.files.reveal(ctx.files.dataDir);
      return { ok: true };
    });

    // --- Day change: at start, at midnight, at the opening of a répartition ----
    ctx.onStarted(closeAll);
    ctx.scheduler.schedule('day-change', { daily: '00:00' }, async () => closeAll());

    // --- Timer (optional): units checked at the end of a session started here --
    ctx.events.on('timer:session.ended', (payload) => {
      const session = payload as Partial<SessionEndedEvent>;
      const match = SUBJECT.exec(session?.subject ?? '');
      if (!match) return; // Started otherwise: never checks anything.
      const [, repartitionId, postId] = match;
      let file: RepartitionFile;
      try {
        file = load(repartitionId!);
      } catch {
        return ctx.logger.warn('Fin d’un timer : répartition introuvable, rien n’est coché');
      }
      const post = file.postes.find((p) => p.id === postId);
      if (!post) return ctx.logger.warn('Fin d’un timer : poste introuvable, rien n’est coché');
      if (!file.suivi.reglages.cocherTimer) return;
      if (file.suivi.historique.some((h) => h.type === 'timer' && h.seance === session.sessionId))
        return;
      if (typeof session.sessionId !== 'string') return;
      const date = localDay(session.endedAt ?? now());
      if (date < file.debut || date > file.fin) {
        ctx.logger.info(
          `Fin d’un timer pour « ${post.nom} » hors de la période : rien n’est coché`,
        );
        return;
      }
      const minutes = Math.floor((session.workSeconds ?? 0) / 60);
      const units = Math.floor(minutes / file.uniteMinutes);
      const added = addChecks(file, post.id, date, units, 'timer', session.sessionId);
      history(file, {
        type: 'timer',
        le: now(),
        date,
        poste: post.id,
        unites: units,
        seance: session.sessionId,
        coches: added.map((c) => c.id),
      });
      save(file);
      const body =
        units > 0
          ? `${units} unité${units > 1 ? 's' : ''} de « ${post.nom} » cochée${units > 1 ? 's' : ''} par le Timer (Annuler dans la Répartition).`
          : `Séance trop courte pour une unité (${minutes} min de travail, unité de ${file.uniteMinutes} min) : rien n’est coché.`;
      ctx.logger.info(body);
      ctx.notifications.notify({ title: `Répartition : ${file.nom}`, body, path: `r/${file.id}` });
    });

    // --- Agenda (optional, read only): the posts of each day, « Optimisation » --
    ctx.calendar.provide({
      category: 'Optimisation',
      events: (from, to) => {
        const events: CalendarEvent[] = [];
        const today = localToday();
        const shown = store.all().items.filter((f) => !f.suivi.archivee && f.suivi.reglages.agenda);
        const running = shown.filter((f) => f.fin >= from && f.debut <= to).length;
        for (const file of shown) {
          if (file.fin < from || file.debut > to) continue;
          // Never written here: nothing is closed, nothing is saved (read only).
          const view = outlook(file, file.suivi, today < file.debut ? file.debut : today);
          const label = running > 1 ? `Répartition « ${file.nom} »` : 'Répartition';
          for (const day of periodDays(file)) {
            if (day < from || day > to) continue;
            if (day <= today) {
              // Past days, today included: what was checked, post by post.
              for (const post of file.postes) {
                const done = file.suivi.coches.filter(
                  (c) => c.poste === post.id && c.date === day,
                ).length;
                if (done === 0) continue;
                events.push({
                  id: `${file.id}:${day}:${post.id}`,
                  title: `${post.nom} : ${unitsLabel(done, file.uniteMinutes)}`,
                  start: day,
                  durationMin: 0,
                  open: `/m/repartition/r/${file.id}?jour=${day}`,
                  status: 'fait',
                });
              }
            } else {
              // Days to come: one line, the day's time (Thomas chooses the posts on the day).
              const units = view.capacities.get(day) ?? 0;
              if (units === 0) continue;
              events.push({
                id: `${file.id}:${day}`,
                title: `${label} : ${unitsLabel(units, file.uniteMinutes)}`,
                start: day,
                durationMin: 0,
                open: `/m/repartition/r/${file.id}`,
                status: 'à venir',
              });
            }
          }
        }
        return events;
      },
    });

    // --- Assistant (§5.15): reading; checking a unit behind its own right ------
    /** The répartitions running today (not archived). */
    const running = () =>
      store
        .all()
        .items.filter((f) => !f.suivi.archivee && f.debut <= localToday() && localToday() <= f.fin);
    const pickRepartition = (name: unknown) => {
      const list = running();
      if (typeof name === 'string' && name.trim()) {
        return pickByName(list, name, (f) => f.nom, {
          param: 'repartition',
          what: 'la répartition',
          label: (f) => f.nom,
          ambiguous: (items) =>
            `Plusieurs répartitions correspondent : ${items.map((f) => `« ${f.nom} »`).join(', ')}. Laquelle ?`,
        });
      }
      if (list.length === 0) throw new HttpError(404, 'Aucune répartition en cours aujourd’hui.');
      if (list.length > 1)
        throw new HttpError(
          409,
          `Tu as ${list.length} répartitions en cours : ${list.map((f) => `« ${f.nom} »`).join(', ')}. Laquelle ?`,
        );
      return list[0]!;
    };
    const repartitionParam = {
      repartition: {
        type: 'string' as const,
        description: 'Nom de la répartition, s’il y en a plusieurs',
      },
    };
    ctx.assistant.define({
      name: 'today',
      label: 'Ce que la répartition propose aujourd’hui',
      description:
        'Dit ce que la répartition en cours propose aujourd’hui, poste par poste (ce n’est pas un horaire).',
      parameters: repartitionParam,
      examples: [
        'qu’est-ce que je dois faire aujourd’hui dans la répartition',
        'qu’est-ce que je dois étudier aujourd’hui',
        'ma répartition du jour',
        'qu’est-ce que je dois faire aujourd’hui',
      ],
      extract: () => ({}),
      risk: 'read',
      run: (params) => {
        const file = load(pickRepartition(params.repartition).id);
        const view = planView(file, file.suivi, localToday());
        const lines = view.postes
          .filter((p) => p.proposeAujourdhui > 0)
          .map(
            (p) =>
              `${p.nom} ${unitsLabel(p.proposeAujourdhui, file.uniteMinutes)}${p.faitAujourdhui ? `, ${p.faitAujourdhui} fait${p.faitAujourdhui > 1 ? 'es' : ''}` : ''}`,
          );
        return {
          message: lines.length
            ? `« ${file.nom} » propose aujourd’hui : ${lines.join(' ; ')}.`
            : `« ${file.nom} » ne propose rien aujourd’hui.`,
          data: {
            postes: view.postes.map((p) => ({
              nom: p.nom,
              propose: p.proposeAujourdhui,
              fait: p.faitAujourdhui,
            })),
          },
          open: `/m/repartition/r/${file.id}`,
        };
      },
    });
    ctx.assistant.define({
      name: 'status',
      label: 'Où j’en suis dans la répartition',
      description:
        'Donne l’état de la répartition en cours : fait, reste, rythme nécessaire, alertes.',
      parameters: repartitionParam,
      examples: [
        'où j’en suis',
        'où j’en suis dans le blocus',
        'état de ma répartition',
        'est-ce que je suis en retard',
      ],
      extract: () => ({}),
      risk: 'read',
      run: (params) => {
        const file = load(pickRepartition(params.repartition).id);
        const view = planView(file, file.suivi, localToday());
        const alerts = view.alertes.map((a) => a.texte).join(' ');
        return {
          message: `« ${file.nom} » : ${view.total.fait} unités faites sur ${view.total.budget}, ${view.total.reste} à faire en ${view.rythme.joursRestants} jour${view.rythme.joursRestants > 1 ? 's' : ''}.${alerts ? ` ${alerts}` : ''}`,
          data: { ...view.total, rythme: view.rythme, alertes: view.alertes.map((a) => a.texte) },
          open: `/m/repartition/r/${file.id}`,
        };
      },
    });
    const right = {
      id: 'check-units',
      label: 'L’assistant peut cocher et décocher des unités de la Répartition',
    };
    const unitAction = (name: 'check-unit' | 'uncheck-unit') => {
      const check = name === 'check-unit';
      ctx.assistant.define({
        name,
        label: check ? 'Cocher une unité d’un poste' : 'Décocher une unité d’un poste',
        description: check
          ? 'Coche aujourd’hui une ou plusieurs unités d’un poste de la répartition en cours.'
          : 'Décoche aujourd’hui une ou plusieurs unités d’un poste de la répartition en cours.',
        parameters: {
          poste: { type: 'string', description: 'Nom du poste, ex. « Algorithmique »' },
          nombre: { type: 'integer', description: 'Nombre d’unités (1 par défaut)' },
          ...repartitionParam,
        },
        required: ['poste'],
        examples: check
          ? [
              'coche une unité de algorithmique',
              'coche deux unités d’anglais',
              'j’ai fait une unité de physique',
            ]
          : ['décoche une unité de algorithmique', 'enlève une unité d’anglais'],
        extract: (utterance) => {
          const poste = extractName(utterance, [
            check
              ? /(?:coche|cocher|j[’']ai fait)\s+(?:\S+\s+)?unit[ée]s?\s*/iu
              : /(?:d[ée]coche|d[ée]cocher|enl[èe]ve|retire)\s+(?:\S+\s+)?unit[ée]s?\s*/iu,
          ]);
          if (!poste) return null;
          const count = extractNumber(utterance.replace(poste, ''));
          return { poste, ...(count && count > 1 ? { nombre: count } : {}) };
        },
        risk: 'change',
        right,
        run: (params) => {
          const file = load(pickRepartition(params.repartition).id);
          const post = pickByName(file.postes, String(params.poste), (p) => p.nom, {
            param: 'poste',
            what: 'le poste',
            label: (p) => p.nom,
            ambiguous: (items) =>
              `Plusieurs postes correspondent : ${items.map((p) => `« ${p.nom} »`).join(', ')}. Lequel ?`,
          });
          const today = checkDay(file, null);
          const count = Math.max(1, Math.min(48, Number(params.nombre ?? 1)));
          const ids = check
            ? addChecks(file, post.id, today, count, 'assistant').map((c) => c.id)
            : removeChecks(file, post.id, today, count).map((c) => c.id);
          if (ids.length === 0)
            throw new HttpError(409, `Aucune unité de « ${post.nom} » cochée aujourd’hui.`);
          if (check)
            history(file, {
              type: 'assistant',
              le: now(),
              date: today,
              poste: post.id,
              unites: ids.length,
              coches: ids,
            });
          save(file);
          const plural = ids.length > 1 ? 's' : '';
          return {
            message: check
              ? `J’ai coché ${ids.length} unité${plural} de « ${post.nom} » aujourd’hui.`
              : `J’ai décoché ${ids.length} unité${plural} de « ${post.nom} » aujourd’hui.`,
            data: { unites: ids.length },
            undo: () => {
              const again = load(file.id, false);
              if (check) again.suivi.coches = again.suivi.coches.filter((c) => !ids.includes(c.id));
              else addChecks(again, post.id, today, ids.length, 'assistant');
              const entry = again.suivi.historique.findLast(
                (h) => h.type === 'assistant' && h.coches.some((c) => ids.includes(c)),
              );
              if (entry && entry.type === 'assistant') entry.annule = now();
              save(again);
            },
          };
        },
      });
    };
    unitAction('check-unit');
    unitAction('uncheck-unit');
  },
});
