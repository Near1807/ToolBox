// v0.52.2 (ADR 0071): the search through ToolBox — names at once, the content
// read in a background task only once turned on (the server answering
// meanwhile), Ctrl+K (/api/core/search), the folder identical afterwards;
// and the fix D: a preview's URL is checked again on EVERY request (Range
// included): a file that became « en ligne uniquement » is never served.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestHost } from '@hub/sdk/testing';
import type { ContentSearchDto, ContentStateDto, NameSearchDto } from '../shared/search';
import { API, fichiersHub, idle, ok, snapshot, type FichiersHub } from './helpers';
import { makeDocx, makePdf } from './text-fixtures';

const ENV = ['OneDrive', 'TOOLBOX_FICHIERS_FAKE_ONLINE', 'TOOLBOX_FICHIERS_READ_PAUSE_MS'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const open: FichiersHub[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
  for (const k of ENV)
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
});

const put = (root: string, rel: string, content: string | Buffer) => {
  const full = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
};

async function world(dir: string) {
  const w = await fichiersHub({ host: createTestHost({ knownFolder: () => null }) });
  open.push(w);
  const rootId = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: dir })).id;
  await ok(w, 'POST', `${API}/scan`, {});
  await idle(w);
  return { w, rootId };
}

describe('Fichiers : chercher (serveur)', () => {
  it('noms tout de suite ; contenu seulement une fois allumé, en tâche de fond ; Ctrl+K ; serveur réactif ; rien d’écrit', async () => {
    process.env.TOOLBOX_FICHIERS_READ_PAUSE_MS = '0';
    const dir = mkdtempSync(path.join(tmpdir(), 'fichiers-search-hub-'));
    const pages = Array.from({ length: 120 }, (_, i) =>
      i === 2 ? 'Le cycle de Carnot et l’entropie' : `Page ${i + 1} : bilan d’énergie et chaleur`,
    );
    put(dir, 'Cours/Synthèse_Thermodynamique.pdf', makePdf(pages));
    put(dir, 'Cours/Rapport électronique.docx', makeDocx(['Le transistor bipolaire']));
    put(dir, 'Notes/idées.md', '# Idées\n\nUn moteur Stirling.');
    put(dir, 'Projets/calcul.py', 'def capacite(m, c):\n    return m * c  # chaleur massique\n');
    for (let i = 0; i < 300; i++) put(dir, `Vrac/note ${i}.txt`, `note numéro ${i} sans intérêt`);
    const before = snapshot(dir);
    const { w, rootId } = await world(dir);

    const names = await ok<NameSearchDto>(w, 'GET', `${API}/search/names?q=thermo`);
    expect(names.results.map((r) => r.name)).toEqual(['Synthèse_Thermodynamique.pdf']);
    expect(names.results[0]!.where).toBe(`${path.basename(dir)} › Cours`);

    // Off by default: nothing read, no task.
    const off = await ok<ContentStateDto>(w, 'GET', `${API}/content`);
    expect(off.roots[0]).toMatchObject({ enabled: false, done: 0 });
    expect((await ok<ContentSearchDto>(w, 'GET', `${API}/search/content?q=entropie`)).enabled).toBe(
      false,
    );

    // On: a background task; the server answers meanwhile.
    const { jobId } = await ok<{ jobId: string | null }>(
      w,
      'PUT',
      `${API}/roots/${rootId}/content`,
      {
        on: true,
      },
    );
    expect(jobId).not.toBeNull();
    const tRead = performance.now();
    let worst = 0;
    let polls = 0;
    for (;;) {
      const t0 = performance.now();
      const health = await w.hub.request('GET', '/api/health');
      worst = Math.max(worst, performance.now() - t0);
      polls++;
      expect(health.status).toBe(200);
      const jobs = (
        await w.hub.request<{ id: string; status: string }[]>(
          'GET',
          '/api/core/jobs?module=fichiers',
        )
      ).body;
      const job = jobs.find((j) => j.id === jobId);
      if (job && job.status !== 'queued' && job.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 20));
    }
    console.log(
      `[mesure] lecture du contenu : pire réponse de santé ${worst.toFixed(1)} ms (${polls} requêtes), 304 fichiers lus en ${Math.round(performance.now() - tRead)} ms`,
    );
    expect(worst).toBeLessThan(200);
    const st = (await ok<ContentStateDto>(w, 'GET', `${API}/content`)).roots[0]!;
    expect(st.done).toBe(st.total);
    expect(st.total).toBe(304);

    const content = await ok<ContentSearchDto>(w, 'GET', `${API}/search/content?q=entropie`);
    expect(content.results.map((r) => r.name)).toEqual(['Synthèse_Thermodynamique.pdf']);
    expect(content.results[0]!.hits[0]).toMatchObject({ part: '3' });
    expect(content.results[0]!.hits[0]!.snippet).toContain('\u0001entropie\u0002');
    const multi = await ok<ContentSearchDto>(w, 'GET', `${API}/search/content?q=chaleur`);
    expect(multi.results.map((r) => r.name).sort()).toEqual([
      'Synthèse_Thermodynamique.pdf',
      'calcul.py',
    ]);

    // Ctrl+K: names and content, « Tous les résultats » to the page.
    const k = await ok<{
      groups: { moduleId: string; results: { title: string; open: string }[]; more?: string }[];
    }>(w, 'GET', '/api/core/search?q=entropie');
    const g = k.groups.find((x) => x.moduleId === 'fichiers')!;
    expect(g.results[0]!.title).toBe('Synthèse_Thermodynamique.pdf');
    expect(g.results[0]!.open).toMatch(/^\/m\/fichiers\/chercher\?q=entropie&open=.+&page=3$/);
    expect(g.more).toBe('/m/fichiers/chercher?q=entropie');
    const byName = await ok<{ groups: { moduleId: string; results: { title: string }[] }[] }>(
      w,
      'GET',
      '/api/core/search?q=rapport%20electro',
    );
    expect(byName.groups.find((x) => x.moduleId === 'fichiers')!.results[0]!.title).toBe(
      'Rapport électronique.docx',
    );

    expect(snapshot(dir)).toEqual(before);
  }, 120_000);

  it('correction D : une adresse d’aperçu ne sert jamais un fichier devenu « en ligne uniquement » (Range compris)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fichiers-preview-'));
    put(dir, 'Vidéos/clip.mp4', Buffer.alloc(64 * 1024, 7));
    process.env.OneDrive = dir;
    process.env.TOOLBOX_FICHIERS_FAKE_ONLINE = '^$^';
    const { w } = await world(dir);
    const hit = (await ok<NameSearchDto>(w, 'GET', `${API}/search/names?q=clip`)).results[0]!;
    const preview = await ok<{ ok: boolean; url: string }>(
      w,
      'GET',
      `${API}/entries/${hit.id}/preview`,
    );
    expect(preview.ok).toBe(true);
    const get = (range?: string) =>
      w.hub.app.inject({
        method: 'GET',
        url: preview.url,
        headers: { host: '127.0.0.1:4321', ...(range ? { range } : {}) },
      });
    expect((await get()).statusCode).toBe(200);
    expect((await get('bytes=0-1023')).statusCode).toBe(206);
    // OneDrive frees the space: the same URL is refused, whole or in part.
    process.env.TOOLBOX_FICHIERS_FAKE_ONLINE = 'clip';
    const refused = await get();
    expect(refused.statusCode).toBe(409);
    expect(refused.body).toMatch(/OneDrive/);
    expect((await get('bytes=1024-2047')).statusCode).toBe(409);
    // A new preview is refused too, with the message of the screen.
    const again = await ok<{ ok: boolean; message?: string }>(
      w,
      'GET',
      `${API}/entries/${hit.id}/preview`,
    );
    expect(again.ok).toBe(false);
    expect(again.message).toMatch(/seulement sur OneDrive/);
  });
});
