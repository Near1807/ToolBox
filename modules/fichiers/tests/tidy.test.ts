// v0.53.1 (ADR 0074): « À ranger » — downloads (off by default) and files sent
// by Windows, put away into the scanned folders on a click only.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestHost } from '@hub/sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { downloadReads } from '../backend/downloads';
import { moveHooks } from '../backend/move';
import type { ActionResult, UndoResult } from '../shared/actions';
import type { FolderDto } from '../shared/scan-types';
import { tidyProposal } from '../shared/tidy';
import type { TidyListDto, TidyStateDto } from '../shared/tidy';
import { API, fichiersHub, idle, ok, snapshot, type FichiersHub } from './helpers';

/** A snapshot line's path, with « / » on Windows too. */
const relOf = (x: string) => (x.split('|')[0] ?? '').replaceAll('\\', '/');

process.env.TOOLBOX_FICHIERS_STABLE_MS = '0';

const open: FichiersHub[] = [];
afterEach(async () => {
  delete moveHooks.before;
  delete process.env.TOOLBOX_FICHIERS_OTHER_VOLUME;
  for (const w of open.splice(0)) await w.close();
});

const MOODLE =
  '[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=https://moodle.ecam.be/course/view.php\r\n';

/** A file as a browser leaves it (on Linux, the mark is a file « name:Zone.Identifier »). */
function download(dir: string, name: string, text: string, mark: string | null = MOODLE) {
  writeFileSync(path.join(dir, name), text);
  if (mark) writeFileSync(path.join(dir, `${name}:Zone.Identifier`), mark);
}

async function world() {
  const base = mkdtempSync(path.join(tmpdir(), 'tidy-'));
  const root = path.join(base, 'Documents');
  const dl = path.join(base, 'Downloads');
  const bin = path.join(base, 'bin');
  for (const d of ['Cours/Thermo', 'Cours/Réseaux', 'Divers', 'Projets/site/.git'])
    mkdirSync(path.join(root, d), { recursive: true });
  writeFileSync(path.join(root, 'Cours/Thermo/ancien.pdf'), 'le même contenu');
  mkdirSync(dl);
  mkdirSync(bin);
  let n = 0;
  const w = await fichiersHub({
    host: createTestHost({
      knownFolder: (name) => (name === 'downloads' ? dl : null),
      recycleBin: true,
      trashItem: async (target) => {
        renameSync(target, path.join(bin, String(++n)));
      },
    }),
  });
  open.push(w);
  const r = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: root })).id;
  await ok(w, 'POST', `${API}/scan`, {});
  await idle(w);
  return { w, r, root, dl, bin };
}

async function folderId(w: FichiersHub, r: string, rel: string): Promise<string> {
  const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const f = await ok<FolderDto>(
    w,
    'GET',
    `${API}/folder?root=${r}&rel=${encodeURIComponent(parent)}`,
  );
  const e = f.entries.find((x) => x.name === rel.split('/').pop());
  if (!e) throw new Error(`${rel} absent`);
  return e.id;
}

/** Two looks at the folder: seen, then stable. */
async function items(w: FichiersHub, batch?: string): Promise<TidyListDto> {
  const q = batch ? `?batch=${batch}` : '';
  if (!batch) await ok(w, 'GET', `${API}/tidy/items`);
  return ok<TidyListDto>(w, 'GET', `${API}/tidy/items${q}`);
}

const ranger = (w: FichiersHub, body: unknown) =>
  w.hub.request<ActionResult & { error?: string }>('POST', `${API}/tidy/ranger`, body);

describe('À ranger : la surveillance', { timeout: 60_000 }, () => {
  it('éteinte par défaut : le dossier Téléchargements n’est jamais lu (espion)', async () => {
    const { w, dl } = await world();
    download(dl, 'cours.pdf', 'x');
    downloadReads.length = 0;
    const state = await ok<TidyStateDto>(w, 'GET', `${API}/tidy/state`);
    expect(state).toMatchObject({ watching: false, notify: false, actions: false, count: 0 });
    const list = await items(w);
    expect(list.items).toEqual([]);
    expect(downloadReads).toEqual([]);
  });

  it('allumée : seuls les fichiers arrivés après ; un téléchargement en cours est ignoré', async () => {
    const { w, dl } = await world();
    download(dl, 'avant.pdf', 'déjà là');
    await ok(w, 'POST', `${API}/tidy/watch`, { on: true });
    download(dl, 'après.pdf', 'nouveau');
    writeFileSync(path.join(dl, 'gros.zip.crdownload'), 'en cours');
    const list = await items(w);
    expect(list.items.map((i) => i.name)).toEqual(['après.pdf']);
    expect(list.items[0]!.site).toBe('moodle.ecam.be');
    expect((await ok<TidyStateDto>(w, 'GET', `${API}/tidy/state`)).count).toBe(1);
  });
  it('OneDrive simulé : un téléchargement « en ligne uniquement » n’est jamais lu (ni empreinte, ni marque)', async () => {
    process.env.TOOLBOX_FICHIERS_FAKE_ONLINE = '^nuage';
    try {
      const { w, dl } = await world();
      await ok(w, 'POST', `${API}/tidy/watch`, { on: true });
      download(dl, 'nuage.pdf', 'dans le nuage');
      download(dl, 'local.pdf', 'ici');
      const list = await items(w);
      await items(w);
      expect(list.items.map((i) => i.name)).toEqual(['local.pdf']);
      expect((await ok<TidyListDto>(w, 'GET', `${API}/tidy/items`)).waiting).toBe(1);
    } finally {
      delete process.env.TOOLBOX_FICHIERS_FAKE_ONLINE;
    }
  });
});

describe('À ranger : les propositions (rien n’est écrit)', { timeout: 60_000 }, () => {
  const folders = [
    { id: 'thermo', path: ['Documents', 'Cours', 'Thermo'] },
    { id: 'reseaux', path: ['Documents', 'Cours', 'Réseaux'] },
  ];
  it('par cours de l’Agenda (son code dans le nom) ; aucun indice : aucune proposition', () => {
    const p = tidyProposal({
      name: 'RES4-chapitre2.pdf',
      provenance: null,
      fileDate: null,
      folders,
      courses: [{ name: 'Réseaux', code: 'RES4', teachers: ['Dupont'], next: null }],
      rules: [],
    });
    expect(p.folder).toMatchObject({ entryId: 'reseaux' });
    expect(p.folder!.reason).toMatch(/cours « Réseaux »/);
    expect(p.labels.map((l) => l.family)).toContain('course');
    const none = tidyProposal({
      name: 'facture-2026.pdf',
      provenance: { zone: 3, hostUrl: null, referrerUrl: 'https://boutique.example/' },
      fileDate: null,
      folders,
      courses: [],
      rules: [
        { id: '1', kind: 'site', key: 'boutique.example', value: 'thermo', hits: 1, misses: 0 },
      ],
    });
    expect(none.folder).toBeNull();
  });

  it('par site appris : après deux rangements du même site vers le même dossier, le troisième est proposé', async () => {
    const { w, r, dl } = await world();
    await ok(w, 'POST', `${API}/actions/enabled`, { on: true });
    await ok(w, 'POST', `${API}/tidy/watch`, { on: true });
    const thermo = await folderId(w, r, 'Cours/Thermo');
    for (const name of ['alpha.pdf', 'beta.pdf']) {
      download(dl, name, name);
      const list = await items(w);
      const it = list.items.find((i) => i.name === name)!;
      expect(it.folder).toBeNull(); // Not sure yet: never at random.
      const done = await ranger(w, {
        items: [{ path: it.path, target: { entryId: thermo }, labels: [] }],
      });
      expect(done.body.ok).toBe(true);
    }
    download(dl, 'gamma.pdf', 'gamma');
    const third = (await items(w)).items.find((i) => i.name === 'gamma.pdf')!;
    expect(third.folder).toMatchObject({ entryId: thermo });
    expect(third.folder!.reason).toMatch(/moodle\.ecam\.be|ce site/);
    expect(third.folder!.reason).toMatch(/appris/);
    // A file of another site: nothing proposed.
    download(
      dl,
      'delta.pdf',
      'delta',
      '[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=https://ailleurs.example/\r\n',
    );
    expect((await items(w)).items.find((i) => i.name === 'delta.pdf')!.folder).toBeNull();
  });
});

describe('À ranger : ranger, Annuler', { timeout: 60_000 }, () => {
  it('interrupteur des actions éteint : rien ne bouge, message clair', async () => {
    const { w, r, dl } = await world();
    await ok(w, 'POST', `${API}/tidy/watch`, { on: true });
    download(dl, 'cours.pdf', 'x');
    const list = await items(w);
    expect(list.actions).toBe(false);
    const res = await ranger(w, {
      items: [
        {
          path: list.items[0]!.path,
          target: { entryId: await folderId(w, r, 'Divers') },
          labels: [],
        },
      ],
    });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toMatch(/Autoriser les actions sur les fichiers/);
    expect(existsSync(path.join(dl, 'cours.pdf'))).toBe(true);
  });

  it('ranger avec ses étiquettes ; seuls les éléments visés changent ; Annuler le remet dans Téléchargements', async () => {
    const { w, r, root, dl } = await world();
    await ok(w, 'POST', `${API}/actions/enabled`, { on: true });
    await ok(w, 'POST', `${API}/tidy/watch`, { on: true });
    download(dl, 'td3.pdf', 'td trois');
    download(dl, 'autre.txt', 'reste là');
    const list = await items(w);
    const it = list.items.find((i) => i.name === 'td3.pdf')!;
    const beforeRoot = snapshot(root);
    const beforeDl = snapshot(dl);
    const thermo = await folderId(w, r, 'Cours/Thermo');
    const res = await ranger(w, {
      items: [
        {
          path: it.path,
          target: { entryId: thermo },
          labels: [{ family: 'course', value: 'Thermo' }],
        },
      ],
    });
    expect(res.body.ok).toBe(true);
    const afterRoot = snapshot(root);
    // Only the file arrived, and its folder (its date changes when a name is added).
    expect(
      afterRoot
        .filter((x) => !beforeRoot.includes(x))
        .map(relOf)
        .sort(),
    ).toEqual(['Cours/Thermo', 'Cours/Thermo/td3.pdf']);
    expect(beforeRoot.filter((x) => !afterRoot.includes(x)).map(relOf)).toEqual(['Cours/Thermo']);
    const afterDl = snapshot(dl);
    expect(beforeDl.filter((x) => !afterDl.includes(x)).map(relOf)).toEqual(['td3.pdf']);
    expect(afterDl.filter((x) => !beforeDl.includes(x))).toEqual([]);
    expect(readFileSync(path.join(root, 'Cours/Thermo/td3.pdf'), 'utf8')).toBe('td trois');
    // Its label, set on the file put away.
    const id = (res.body as { entryIds: string[] }).entryIds[0]!;
    const labels = await ok<{ labels: { family: string; value: string }[] }>(
      w,
      'GET',
      `${API}/labels/entry/${id}`,
    );
    expect(labels.labels).toContainEqual(
      expect.objectContaining({ family: 'course', value: 'Thermo' }),
    );
    // Out of the list.
    expect((await items(w)).items.map((i) => i.name)).toEqual(['autre.txt']);
    // « Annuler »: back in Téléchargements under its name, proposed again.
    const groupId = (res.body as { groupId: string }).groupId;
    const u = await ok<UndoResult>(w, 'POST', `${API}/actions/${groupId}/undo`, {});
    expect(u.ok).toBe(true);
    expect(readFileSync(path.join(dl, 'td3.pdf'), 'utf8')).toBe('td trois');
    expect(existsSync(path.join(root, 'Cours/Thermo/td3.pdf'))).toBe(false);
    expect((await items(w)).items.map((i) => i.name).sort()).toEqual(['autre.txt', 'td3.pdf']);
  });

  it('Annuler quand le nom est pris dans Téléchargements : refusé avec la raison, puis « nom (2) » sur confirmation', async () => {
    const { w, r, root, dl } = await world();
    await ok(w, 'POST', `${API}/actions/enabled`, { on: true });
    await ok(w, 'POST', `${API}/tidy/watch`, { on: true });
    download(dl, 'plan.pdf', 'le plan');
    const it = (await items(w)).items[0]!;
    const res = await ranger(w, {
      items: [{ path: it.path, target: { entryId: await folderId(w, r, 'Divers') }, labels: [] }],
    });
    const groupId = (res.body as { groupId: string }).groupId;
    writeFileSync(path.join(dl, 'plan.pdf'), 'un nouveau plan');
    const refused = await ok<UndoResult>(w, 'POST', `${API}/actions/${groupId}/undo`, {});
    expect(refused.ok).toBe(false);
    expect(refused.ok === false && refused.message).toMatch(/existe déjà/);
    expect(refused.ok === false && refused.conflict?.[0]?.suggestion).toBe('plan (2).pdf');
    expect(readFileSync(path.join(dl, 'plan.pdf'), 'utf8')).toBe('un nouveau plan');
    expect(existsSync(path.join(root, 'Divers/plan.pdf'))).toBe(true);
    const u = await ok<UndoResult>(w, 'POST', `${API}/actions/${groupId}/undo`, { numbered: true });
    expect(u.ok).toBe(true);
    expect(readFileSync(path.join(dl, 'plan (2).pdf'), 'utf8')).toBe('le plan');
    expect(readFileSync(path.join(dl, 'plan.pdf'), 'utf8')).toBe('un nouveau plan');
  });

  it('« Pour tous » : tout ou rien si un élément échoue', async () => {
    const { w, r, root, dl } = await world();
    await ok(w, 'POST', `${API}/actions/enabled`, { on: true });
    await ok(w, 'POST', `${API}/tidy/watch`, { on: true });
    download(dl, 'un.pdf', '1');
    download(dl, 'deux.pdf', '2');
    const list = await items(w);
    const divers = await folderId(w, r, 'Divers');
    // Another program creates « deux.pdf » there at that very moment.
    moveHooks.before = (_from, to) => {
      if (path.basename(to) === 'deux.pdf') writeFileSync(to, 'l’autre programme');
    };
    const res = await ranger(w, {
      items: list.items.map((i) => ({ path: i.path, target: { entryId: divers }, labels: [] })),
    });
    expect(res.status).toBe(409);
    expect(
      readdirSync(dl)
        .filter((n) => !n.includes(':'))
        .sort(),
    ).toEqual(['deux.pdf', 'un.pdf']);
    expect(readdirSync(path.join(root, 'Divers'))).toEqual(['deux.pdf']);
    expect(readFileSync(path.join(root, 'Divers/deux.pdf'), 'utf8')).toBe('l’autre programme');
  });

  it('doublon : dit, proposé pour la Corbeille, jamais supprimé seul ; Annuler le rend', async () => {
    const { w, root, dl, bin } = await world();
    await ok(w, 'POST', `${API}/actions/enabled`, { on: true });
    await ok(w, 'POST', `${API}/tidy/watch`, { on: true });
    download(dl, 'thermo-copie.pdf', 'le même contenu', null);
    const list = await items(w);
    const it = list.items[0]!;
    expect(it.folder?.path).toEqual(['Documents', 'Cours', 'Thermo']);
    expect(it.duplicate).toEqual({ name: 'ancien.pdf', where: 'Documents › Cours › Thermo' });
    expect(it.canTrash).toBe(true);
    // Listed twice: still there, nothing in the Recycle Bin.
    await items(w);
    expect(existsSync(path.join(dl, 'thermo-copie.pdf'))).toBe(true);
    expect(readdirSync(bin)).toEqual([]);
    const t = await ok<ActionResult>(w, 'POST', `${API}/tidy/trash`, { path: it.path });
    expect(t.ok).toBe(true);
    expect(existsSync(path.join(dl, 'thermo-copie.pdf'))).toBe(false);
    expect(readdirSync(bin)).toEqual(['1']);
    expect(existsSync(path.join(root, 'Cours/Thermo/ancien.pdf'))).toBe(true);
  });
});

describe('Fichiers envoyés par Windows : la même fenêtre', { timeout: 60_000 }, () => {
  it('ouvre « À ranger » pour le lot ; un fichier d’un autre volume est refusé, rien n’est fait', async () => {
    const { w, r, root } = await world();
    await ok(w, 'POST', `${API}/actions/enabled`, { on: true });
    const elsewhere = mkdtempSync(path.join(tmpdir(), 'cle-usb-'));
    writeFileSync(path.join(elsewhere, 'photo.jpg'), 'photo');
    const local = mkdtempSync(path.join(tmpdir(), 'bureau-'));
    writeFileSync(path.join(local, 'Réseaux-labo.pdf'), 'labo');
    process.env.TOOLBOX_FICHIERS_OTHER_VOLUME = elsewhere;
    const route = await w.hub.hub.receiveFiles([
      path.join(elsewhere, 'photo.jpg'),
      path.join(local, 'Réseaux-labo.pdf'),
    ]);
    expect(route).toMatch(/^\/m\/fichiers\/a-ranger\?batch=/);
    const batch = route!.split('batch=')[1]!;
    const list = await items(w, batch);
    const photo = list.items.find((i) => i.name === 'photo.jpg')!;
    expect(photo.refusal).toMatch(/autre disque/);
    expect(photo.folder).toBeNull();
    const labo = list.items.find((i) => i.name === 'Réseaux-labo.pdf')!;
    expect(labo.refusal).toBeNull();
    expect(labo.folder?.path).toEqual(['Documents', 'Cours', 'Réseaux']);
    // Forced anyway through the API: refused, nothing moved.
    const res = await ranger(w, {
      batch,
      items: [
        { path: photo.path, target: { entryId: await folderId(w, r, 'Divers') }, labels: [] },
      ],
    });
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toMatch(/0\.54\.0/);
    expect(existsSync(path.join(elsewhere, 'photo.jpg'))).toBe(true);
    // The other one goes.
    const ok2 = await ranger(w, {
      batch,
      items: [{ path: labo.path, target: { entryId: labo.folder!.entryId }, labels: [] }],
    });
    expect(ok2.body.ok).toBe(true);
    expect(existsSync(path.join(root, 'Cours/Réseaux/Réseaux-labo.pdf'))).toBe(true);
    expect((await items(w, batch)).items.map((i) => i.name)).toEqual(['photo.jpg']);
    // A path not in the batch: refused.
    const forged = await ranger(w, {
      batch,
      items: [
        {
          path: path.join(root, 'Cours/Thermo/ancien.pdf'),
          target: { entryId: labo.folder!.entryId },
          labels: [],
        },
      ],
    });
    expect(forged.status).toBe(409);
  });
});
