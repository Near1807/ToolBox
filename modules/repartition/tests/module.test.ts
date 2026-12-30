// The module through its API: files (safe writing, duplicate, deleted →
// recoverable), import and « Rouvrir un fichier », the day change, the
// Timer (« timer:session.ended » checks units), the Agenda (read-only
// source « Optimisation ») and the Assistant (reading; checking behind its
// right, off by default). The Timer, the Agenda and the Assistant are optional.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestHub, loadModuleFolder, type TestHub } from '@hub/sdk/testing';
import { RepartitionStore, type StoreFiles } from '../backend/store';
import { emptyTracking, type RepartitionFile } from '../shared/types';

const MODULES = path.resolve(__dirname, '..', '..');
const API = '/api/modules/repartition';
const TIMER = '/api/modules/timer';
/** Monday 4 January 2027, 10:00 local time. */
const NOW = new Date(2027, 0, 4, 10, 0, 0);

const reference = (over: Record<string, unknown> = {}) => ({
  format: 'toolbox-repartition',
  version: 1,
  nom: 'Blocus',
  debut: '2027-01-04',
  fin: '2027-01-13',
  uniteMinutes: 30,
  minutesParJour: 240,
  postes: [
    { id: 'algo', nom: 'Algorithmique', poids: 2 },
    { id: 'b', nom: 'Physique', poids: 1 },
    { id: 'c', nom: 'Anglais', poids: 1 },
    { id: 'sport', nom: 'Sport', dureeMinutes: 600 },
  ],
  ...over,
});

interface Dto {
  file: RepartitionFile;
  view: {
    phase: string;
    postes: {
      id: string;
      budget: number;
      ajoute: number;
      fait: number;
      proposeAujourdhui: number;
      faitAujourdhui: number;
    }[];
    total: { fait: number; reste: number; budget: number };
    alertes: { kind: string; texte: string }[];
  };
  timer: boolean;
  subjects: Record<string, string>;
  couleurs: Record<string, number>;
}

describe('Répartition', () => {
  let hub: TestHub | null = null;
  afterEach(async () => {
    await hub?.close();
    hub = null;
    vi.useRealTimers();
  });
  const open = async (ids: string[] = ['repartition'], at = NOW, dataDir?: string) => {
    vi.useFakeTimers({ toFake: ['Date'], now: at });
    hub = await createTestHub({
      loadExamples: false,
      ...(dataDir ? { dataDir } : {}),
      modules: await Promise.all(ids.map((id) => loadModuleFolder(path.join(MODULES, id)))),
    });
    return hub;
  };
  const create = async (definition: unknown = reference()) => {
    const r = await hub!.request<{ id: string }>('POST', `${API}/create`, { definition });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.id;
  };
  const get = async (id: string) => (await hub!.request<Dto>('GET', `${API}/r/${id}`)).body;
  const folder = () => path.join(hub!.dataDir, 'modules', 'repartition');

  it('creates one JSON file per répartition, named after its id; budgets of the start', async () => {
    await open();
    const id = await create();
    expect(readdirSync(folder())).toEqual([`${id}.json`]);
    const saved = JSON.parse(readFileSync(path.join(folder(), `${id}.json`), 'utf8'));
    expect(saved).toMatchObject({ format: 'toolbox-repartition', version: 1, id, nom: 'Blocus' });
    expect(saved.suivi).toMatchObject({
      coches: [],
      reglages: { cocherTimer: true, agenda: true },
    });
    const dto = await get(id);
    expect(dto.view.postes.map((p) => [p.id, p.budget])).toEqual([
      ['algo', 30],
      ['b', 15],
      ['c', 15],
      ['sport', 20],
    ]);
    // Without the Timer: the button is hidden (the page reads `timer`).
    expect(dto.timer).toBe(false);
  });

  it('preview: nothing written, all the problems or the budgets and warnings', async () => {
    await open();
    const bad = await hub!.request<{ ok: boolean; erreurs: string[] }>('POST', `${API}/preview`, {
      text: JSON.stringify({ ...reference(), postes: [{ nom: 'A', poids: 1, dureeMinutes: 60 }] }),
    });
    expect(bad.body).toEqual({
      ok: false,
      erreurs: ['postes[0] : poids et dureeMinutes ne peuvent pas être donnés ensemble'],
    });
    const good = await hub!.request<{
      ok: boolean;
      avertissements: string[];
      start: { total: number };
    }>('POST', `${API}/preview`, { text: JSON.stringify({ ...reference(), minutesParJour: 250 }) });
    expect(good.body).toMatchObject({ ok: true, start: { total: 80 } });
    expect(good.body.avertissements).toHaveLength(1);
    expect(readdirSync(folder())).toEqual([]);
    // Creating a refused text: 400, nothing written.
    const refused = await hub!.request('POST', `${API}/create`, { text: '{"format":"x"}' });
    expect(refused.status).toBe(400);
    expect(readdirSync(folder())).toEqual([]);
  });

  it('check = one click, undone by the inverse; a past day is a correction', async () => {
    await open();
    const id = await create();
    const checked = await hub!.request<Dto & { checkId: string }>('POST', `${API}/r/${id}/check`, {
      poste: 'algo',
    });
    expect(checked.body.view.postes[0]).toMatchObject({ fait: 1, faitAujourdhui: 1 });
    const undone = await hub!.request<Dto>('POST', `${API}/r/${id}/uncheck`, {
      poste: 'algo',
      checkId: checked.body.checkId,
    });
    expect(undone.body.view.postes[0]!.fait).toBe(0);
    // A day to come cannot be checked yet.
    expect(
      (await hub!.request('POST', `${API}/r/${id}/check`, { poste: 'algo', date: '2027-01-05' }))
        .status,
    ).toBe(409);
  });

  it('day change: several days without ToolBox, each closed in order; a past correction recalculates', async () => {
    await open();
    const id = await create();
    await hub!.request('POST', `${API}/r/${id}/check`, { poste: 'algo' });
    await hub!.request('POST', `${API}/r/${id}/check`, { poste: 'algo' });
    vi.setSystemTime(new Date(2027, 0, 5, 9, 0, 0));
    const day2 = await get(id);
    // The reference: A 27, B 14, C 13, Sport 20.
    expect(day2.view.postes.map((p) => p.budget)).toEqual([27, 14, 13, 20]);
    expect(day2.file.suivi.historique.at(-1)).toMatchObject({
      type: 'recalcul',
      date: '2027-01-05',
    });
    const frozen = day2.file.suivi.jours;
    // Correcting yesterday: the days to come change, yesterday's proposal stays.
    const corrected = await hub!.request<Dto>('POST', `${API}/r/${id}/check`, {
      poste: 'b',
      date: '2027-01-04',
    });
    expect(corrected.body.file.suivi.jours).toEqual(frozen);
    expect(corrected.body.file.suivi.historique.at(-1)).toMatchObject({
      type: 'correction',
      date: '2027-01-04',
    });
    expect(corrected.body.view.postes[1]!.fait).toBe(1);
    expect(corrected.body.file.suivi.coches.filter((c) => c.date === '2027-01-04')).toHaveLength(3);
  });

  it('safe writing: an interrupted write leaves the old file whole', () => {
    const disk = new Map<string, string>();
    let failNext = false;
    const files: StoreFiles = {
      dataDir: '/d',
      dataPath: (...s: string[]) => ['/d', ...s].join('/'),
      readFile: (p) => new TextEncoder().encode(disk.get(p)!),
      fileSize: (p) => (disk.has(p) ? disk.get(p)!.length : null),
      writeFile: (p, data) => {
        if (failNext) {
          disk.set(p, String(data).slice(0, 10)); // half written, then the crash
          throw new Error('Disque plein');
        }
        disk.set(p, String(data));
      },
      removeFile: (p) => void disk.delete(p),
      list: () => [...disk.keys()].map((k) => k.slice(3)),
      rename: (from, to) => {
        disk.set(to, disk.get(from)!);
        disk.delete(from);
      },
    };
    const store = new RepartitionStore(files);
    const def = {
      ...reference(),
      jours: [],
      plafondMinutesParJour: null,
      rattrapage: 'recalcul' as const,
    };
    const file = store.create(def as never, emptyTracking('x'));
    const before = disk.get(`/d/${file.id}.json`);
    failNext = true;
    expect(() => store.write({ ...file, nom: 'Changé' })).toThrow('Disque plein');
    expect(disk.get(`/d/${file.id}.json`)).toBe(before);
    expect([...disk.keys()]).toEqual([`/d/${file.id}.json`]); // the temporary file is gone
  });

  it('duplicate (definition alone or with tracking): independent; delete → « supprimees », recoverable', async () => {
    await open();
    const id = await create();
    await hub!.request('POST', `${API}/r/${id}/check`, { poste: 'algo' });
    const bare = (
      await hub!.request<{ id: string }>('POST', `${API}/r/${id}/duplicate`, { suivi: false })
    ).body.id;
    const full = (
      await hub!.request<{ id: string }>('POST', `${API}/r/${id}/duplicate`, { suivi: true })
    ).body.id;
    expect((await get(bare)).view.postes[0]!.fait).toBe(0);
    expect((await get(full)).view.postes[0]!.fait).toBe(1);
    await hub!.request('POST', `${API}/r/${full}/check`, { poste: 'algo' });
    expect((await get(id)).view.postes[0]!.fait).toBe(1);
    expect((await get(full)).file.nom).toBe('Blocus (copie)');

    expect((await hub!.request('DELETE', `${API}/r/${bare}`)).status).toBe(200);
    expect(existsSync(path.join(folder(), 'supprimees', `${bare}.json`))).toBe(true);
    const list = (
      await hub!.request<{ items: { id: string }[]; deleted: { id: string }[] }>(
        'GET',
        `${API}/list`,
      )
    ).body;
    expect(list.items.map((i) => i.id).sort()).toEqual([id, full].sort());
    expect(list.deleted.map((i) => i.id)).toEqual([bare]);
    await hub!.request('POST', `${API}/deleted/${bare}/restore`);
    expect((await get(bare)).file.nom).toBe('Blocus (copie)');
  });

  it('a broken file is listed with its reason, never touched', async () => {
    await open();
    await create();
    writeFileSync(path.join(folder(), 'abime.json'), '{ pas du json');
    const list = (
      await hub!.request<{ broken: { fichier: string; raison: string }[] }>('GET', `${API}/list`)
    ).body;
    expect(list.broken).toEqual([
      { fichier: 'abime.json', raison: 'Fichier illisible (pas du JSON valide)' },
    ]);
    expect(readFileSync(path.join(folder(), 'abime.json'), 'utf8')).toBe('{ pas du json');
  });

  it('« Rouvrir un fichier » restores exactly the state, as a NEW répartition when the id is taken', async () => {
    await open();
    const id = await create();
    await hub!.request('POST', `${API}/r/${id}/check`, { poste: 'algo' });
    await hub!.request('POST', `${API}/r/${id}/finish`, { poste: 'c' });
    const text = readFileSync(path.join(folder(), `${id}.json`), 'utf8');
    const reopened = await hub!.request<{ id: string }>('POST', `${API}/create`, {
      text,
      reopen: true,
    });
    expect(reopened.status).toBe(200);
    expect(reopened.body.id).not.toBe(id);
    const copy = JSON.parse(readFileSync(path.join(folder(), `${reopened.body.id}.json`), 'utf8'));
    const original = JSON.parse(text);
    expect({ ...copy, id: null }).toEqual({ ...original, id: null });
    // A full file in a plain import: refused (id and suivi are written by ToolBox).
    expect((await hub!.request('POST', `${API}/create`, { text })).status).toBe(400);
  });

  it('« +1 » / « −1 »: added units, history, refused without added units; colours', async () => {
    await open();
    const id = await create(reference({ rattrapage: 'expansion' }));
    const plus = await hub!.request<Dto>('POST', `${API}/r/${id}/ajout`, { poste: 'b', unites: 1 });
    expect(plus.status).toBe(200);
    await hub!.request('POST', `${API}/r/${id}/ajout`, { poste: 'b', unites: 1 });
    let dto = await get(id);
    expect(dto.view.postes[1]).toMatchObject({ budget: 17, ajoute: 2 });
    expect(dto.file.suivi.historique.at(-1)).toMatchObject({
      type: 'ajout',
      poste: 'b',
      unites: 1,
    });
    await hub!.request('POST', `${API}/r/${id}/ajout`, { poste: 'b', unites: -1 });
    await hub!.request('POST', `${API}/r/${id}/ajout`, { poste: 'b', unites: -1 });
    const refused = await hub!.request<{ error: string }>('POST', `${API}/r/${id}/ajout`, {
      poste: 'b',
      unites: -1,
    });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('n’a plus d’unité ajoutée à retirer');
    dto = await get(id);
    expect(dto.view.postes[1]).toMatchObject({ budget: 15, ajoute: 0 });
    // Colours: one per post in list order; written by Thomas's clicks; changed by hand.
    expect(dto.couleurs).toEqual({ algo: 0, b: 1, c: 2, sport: 3 });
    expect(dto.file.suivi.couleurs).toEqual({ algo: 0, b: 1, c: 2, sport: 3 });
    const coloured = await hub!.request<Dto>('PUT', `${API}/r/${id}/couleur`, {
      poste: 'c',
      couleur: 6,
    });
    expect(coloured.body.couleurs).toMatchObject({ c: 6 });
    expect(
      (await hub!.request('PUT', `${API}/r/${id}/couleur`, { poste: 'c', couleur: 8 })).status,
    ).toBe(400);
  });

  it('a v0.56.0 file (no « ajouts », no « couleurs ») opens, and nothing is written on opening', async () => {
    await open();
    const id = await create();
    const file = path.join(folder(), `${id}.json`);
    const old = JSON.parse(readFileSync(file, 'utf8'));
    delete old.suivi.ajouts;
    delete old.suivi.couleurs;
    // Its first day is today: nothing to close, so nothing to write.
    const text = `${JSON.stringify(old, null, 2)}\n`;
    writeFileSync(file, text);
    const dto = await get(id);
    expect(dto.view.postes.map((p) => p.budget)).toEqual([30, 15, 15, 20]);
    expect(dto.couleurs).toEqual({ algo: 0, b: 1, c: 2, sport: 3 });
    await hub!.request('GET', `${API}/list`);
    await hub!.request('GET', '/api/core/calendar?from=2027-01-04&to=2027-01-10');
    expect(readFileSync(file, 'utf8')).toBe(text);
  });

  describe('with the Timer', () => {
    const end = async (minutes: number, subject: string | null) => {
      await hub!.request('POST', `${TIMER}/start`, {
        config: { mode: 'simple', workMin: minutes },
        name: 'Répartition : Algorithmique',
        subject,
      });
      vi.setSystemTime(new Date(Date.now() + minutes * 60_000 + 1000));
      await hub!.request('GET', `${TIMER}/state`); // the Timer sees its end
      await new Promise((r) => setTimeout(r, 20));
    };

    it('v0.56.1: the Timer and the Assistant check into the added units', async () => {
      await open(['timer', 'repartition']);
      // One day of 60 min, one post: 2 units; « +1 » in expansion → 3 to do.
      const id = await create(
        reference({
          fin: '2027-01-04',
          minutesParJour: 60,
          rattrapage: 'expansion',
          postes: [{ id: 'algo', nom: 'Algorithmique', poids: 1 }],
        }),
      );
      await hub!.request('POST', `${API}/r/${id}/ajout`, { poste: 'algo', unites: 1 });
      await end(60, (await get(id)).subjects.algo!);
      expect((await get(id)).view.postes[0]).toMatchObject({ budget: 3, ajoute: 1, fait: 2 });
      hub!.hub.assistant.setRight('repartition.check-units', true);
      await hub!.hub.assistant.run('repartition.check-unit', { poste: 'algorithmique' });
      expect((await get(id)).view.postes[0]).toMatchObject({ budget: 3, fait: 3 });
      expect((await get(id)).view.total).toMatchObject({ reste: 0 });
    });

    it('« Lancer un timer » runs with the post’s subject; 65 min with a unit of 30 → 2 units, undoable', async () => {
      await open(['timer', 'repartition']);
      const id = await create();
      const dto = await get(id);
      expect(dto.timer).toBe(true);
      expect(dto.subjects.algo).toBe(`repartition:${id}:algo`);
      await end(65, dto.subjects.algo!);
      const after = await get(id);
      expect(after.view.postes[0]!.fait).toBe(2);
      const entry = after.file.suivi.historique.at(-1)!;
      expect(entry).toMatchObject({ type: 'timer', unites: 2, poste: 'algo', date: '2027-01-04' });
      const index = after.file.suivi.historique.length - 1;
      const undone = await hub!.request<Dto>('POST', `${API}/r/${id}/history/${index}/undo`);
      expect(undone.body.view.postes[0]!.fait).toBe(0);
      expect(undone.body.file.suivi.historique.at(-1)).toHaveProperty('annule');
    });

    it('20 min: nothing checked, and it is said; switch off: nothing; another subject: nothing', async () => {
      await open(['timer', 'repartition']);
      const id = await create();
      const subject = (await get(id)).subjects.algo!;
      await end(20, subject);
      let dto = await get(id);
      expect(dto.view.postes[0]!.fait).toBe(0);
      expect(dto.file.suivi.historique.at(-1)).toMatchObject({ type: 'timer', unites: 0 });
      await hub!.request('PUT', `${API}/r/${id}/settings`, { cocherTimer: false });
      await end(60, subject);
      dto = await get(id);
      expect(dto.view.postes[0]!.fait).toBe(0);
      await hub!.request('PUT', `${API}/r/${id}/settings`, { cocherTimer: true });
      await end(60, null);
      await end(60, 'agenda:event:x');
      expect((await get(id)).view.postes[0]!.fait).toBe(0);
    });

    it('the Timer emits « timer:session.ended » (stopped too), and works as before without the Répartition', async () => {
      await open(['timer']);
      const seen: unknown[] = [];
      hub!.hub.bus.on('timer:session.ended', (p) => void seen.push(p));
      await hub!.request('POST', `${TIMER}/start`, { config: { mode: 'simple', workMin: 30 } });
      vi.setSystemTime(new Date(Date.now() + 10 * 60_000));
      expect((await hub!.request('POST', `${TIMER}/stop`)).status).toBe(200);
      expect(seen).toEqual([
        expect.objectContaining({
          subject: null,
          workSeconds: 600,
          completed: false,
          endedAt: expect.any(String),
        }),
      ]);
    });
  });

  describe('with the Agenda (source « Optimisation »)', () => {
    it('past days (today included): what was checked per post; days to come: one line, the day’s time', async () => {
      await open(['repartition']);
      const id = await create();
      await hub!.request('POST', `${API}/r/${id}/check`, { poste: 'algo' });
      await hub!.request('POST', `${API}/r/${id}/check`, { poste: 'algo' });
      await hub!.request('POST', `${API}/r/${id}/check`, { poste: 'sport' });
      const read = async () =>
        (
          await hub!.request<{
            events: {
              moduleId: string;
              category: string;
              title: string;
              start: string;
              status: string;
              open: string;
            }[];
          }>('GET', '/api/core/calendar?from=2027-01-04&to=2027-01-05')
        ).body.events;
      const events = await read();
      expect(events.map((e) => [e.start, e.title, e.status])).toEqual([
        ['2027-01-04', 'Algorithmique : 2 unités (1 h)', 'fait'],
        ['2027-01-04', 'Sport : 1 unité (30 min)', 'fait'],
        ['2027-01-05', 'Répartition : 8 unités (4 h)', 'à venir'],
      ]);
      expect(events[0]).toMatchObject({
        moduleId: 'repartition',
        open: `/m/repartition/r/${id}?jour=2027-01-04`,
      });
      expect(events.every((e) => e.start >= '2027-01-04' && e.start <= '2027-01-05')).toBe(true);
      // Read only: the file did not change.
      const before = readFileSync(path.join(folder(), `${id}.json`), 'utf8');
      await read();
      expect(readFileSync(path.join(folder(), `${id}.json`), 'utf8')).toBe(before);
      await hub!.request('PUT', `${API}/r/${id}/settings`, { agenda: false });
      expect(await read()).toEqual([]);
      await hub!.request('PUT', `${API}/r/${id}/settings`, { agenda: true, archivee: true });
      expect(await read()).toEqual([]);
    });

    it('its category is « Optimisation » for the Agenda', async () => {
      await open(['repartition']);
      await create();
      const all = await hub!.hub.calendar.query('2027-01-04', '2027-01-08');
      expect(all.events.length).toBe(4);
      expect(new Set(all.events.map((e) => e.category))).toEqual(new Set(['Optimisation']));
    });
  });

  describe('with the Assistant', () => {
    it('reading: today’s proposal and where I stand; checking refused until its right is on', async () => {
      await open();
      const id = await create();
      const today = await hub!.hub.assistant.run('repartition.today', {});
      expect(today).toMatchObject({
        status: 'done',
        message:
          '« Blocus » propose aujourd’hui : Algorithmique 3 unités (1 h 30) ; Physique 2 unités (1 h) ; Anglais 1 unité (30 min) ; Sport 2 unités (1 h).',
      });
      expect(await hub!.hub.assistant.run('repartition.status', {})).toMatchObject({
        message: '« Blocus » : 0 unités faites sur 80, 80 à faire en 10 jours.',
      });
      expect(
        await hub!.hub.assistant.run('repartition.check-unit', { poste: 'algorithmique' }),
      ).toMatchObject({
        status: 'forbidden',
      });
      hub!.hub.assistant.setRight('repartition.check-units', true);
      const done = await hub!.hub.assistant.run('repartition.check-unit', {
        poste: 'algorithmique',
        nombre: 2,
      });
      expect(done).toMatchObject({
        status: 'done',
        message: 'J’ai coché 2 unités de « Algorithmique » aujourd’hui.',
      });
      expect((await get(id)).view.postes[0]!.fait).toBe(2);
      await hub!.hub.assistant.undo((done as { undoId: string }).undoId);
      expect((await get(id)).view.postes[0]!.fait).toBe(0);
    });

    it('several running: asks which one', async () => {
      await open();
      await create();
      await create({ ...reference(), nom: 'Semaine' });
      expect(await hub!.hub.assistant.run('repartition.today', {})).toMatchObject({
        message: expect.stringContaining('Tu as 2 répartitions en cours'),
      });
    });
  });
});
