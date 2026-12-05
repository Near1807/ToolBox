// v0.53.1 (ADR 0074): a move never replaces anything — even when another
// program creates the destination's name between ToolBox's check and the
// move (simulated by moveHooks.before, with a REAL file / folder). Runs on
// Linux (link + unlink) and on the Windows CI (MoveFileExW without
// REPLACE_EXISTING): there, also a change of capitals only, and the identity
// (file id) kept.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestHost } from '@hub/sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { codeOfWin32, longPath, moveHooks } from '../backend/move';
import type { ActionResult, UndoResult } from '../shared/actions';
import type { FolderDto } from '../shared/scan-types';
import { API, fichiersHub, idle, ok, type FichiersHub } from './helpers';

const open: FichiersHub[] = [];
afterEach(async () => {
  delete moveHooks.before;
  for (const w of open.splice(0)) await w.close();
});

async function world(root: string) {
  const w = await fichiersHub({ host: createTestHost({ knownFolder: () => null }) });
  open.push(w);
  const r = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: root })).id;
  await ok(w, 'POST', `${API}/scan`, {});
  await idle(w);
  await ok(w, 'POST', `${API}/actions/enabled`, { on: true });
  return { w, r };
}

async function entryId(w: FichiersHub, root: string, rel: string): Promise<string> {
  const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const f = await ok<FolderDto>(
    w,
    'GET',
    `${API}/folder?root=${root}&rel=${encodeURIComponent(parent)}`,
  );
  const e = f.entries.find((x) => x.name === rel.split('/').pop());
  if (!e) throw new Error(`${rel} absent`);
  return e.id;
}

const act = (w: FichiersHub, what: string, body: unknown) =>
  w.hub.request<ActionResult & { error?: string }>('POST', `${API}/actions/${what}`, body);

function tree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'noreplace-'));
  mkdirSync(path.join(root, 'Cours'));
  mkdirSync(path.join(root, 'Arrivee'));
  mkdirSync(path.join(root, 'Cours', 'Thermo'));
  writeFileSync(path.join(root, 'Cours', 'cours.pdf'), 'le cours');
  writeFileSync(path.join(root, 'Cours', 'Thermo', 'td.txt'), 'td');
  return root;
}

// The first Windows move compiles the P/Invoke (a few seconds).
describe('déplacement sans écrasement possible', { timeout: 90_000 }, () => {
  it('course : un fichier créé à l’arrivée juste avant le déplacement — refusé, rien écrasé', async () => {
    const root = tree();
    const { w, r } = await world(root);
    const id = await entryId(w, r, 'Cours/cours.pdf');
    const arrivee = await entryId(w, r, 'Arrivee');
    // Another program writes « cours.pdf » there at that very moment.
    moveHooks.before = (_from, to) => writeFileSync(to, 'l’autre programme');
    const mv = await act(w, 'move', { entryIds: [id], target: { entryId: arrivee } });
    expect(mv.status).toBe(409);
    expect(JSON.stringify(mv.body)).toMatch(/déjà pris/);
    expect(readFileSync(path.join(root, 'Arrivee', 'cours.pdf'), 'utf8')).toBe('l’autre programme');
    expect(readFileSync(path.join(root, 'Cours', 'cours.pdf'), 'utf8')).toBe('le cours');
    // Rename: the same.
    moveHooks.before = (_from, to) => writeFileSync(to, 'encore un autre');
    const ren = await act(w, 'rename', { entryId: id, name: 'nouveau.pdf' });
    expect(ren.status).toBe(409);
    expect(readFileSync(path.join(root, 'Cours', 'nouveau.pdf'), 'utf8')).toBe('encore un autre');
    expect(readFileSync(path.join(root, 'Cours', 'cours.pdf'), 'utf8')).toBe('le cours');
    // The index did not move.
    expect(await entryId(w, r, 'Cours/cours.pdf')).toBe(id);
  });

  it('course : un dossier créé à l’arrivée juste avant — refusé, rien remplacé', async () => {
    const root = tree();
    const { w, r } = await world(root);
    const thermo = await entryId(w, r, 'Cours/Thermo');
    const arrivee = await entryId(w, r, 'Arrivee');
    moveHooks.before = (_from, to) => {
      mkdirSync(to);
      writeFileSync(path.join(to, 'garde.txt'), 'à garder');
    };
    const mv = await act(w, 'move', { entryIds: [thermo], target: { entryId: arrivee } });
    expect(mv.status).toBe(409);
    expect(readdirSync(path.join(root, 'Arrivee', 'Thermo'))).toEqual(['garde.txt']);
    expect(readFileSync(path.join(root, 'Cours', 'Thermo', 'td.txt'), 'utf8')).toBe('td');
    // An EMPTY folder created there: refused too (Linux's rename would replace it).
    delete moveHooks.before;
    const root2 = tree();
    const b = await world(root2);
    const t2 = await entryId(b.w, b.r, 'Cours/Thermo');
    moveHooks.before = (_from, to) => mkdirSync(to);
    const mv2 = await act(b.w, 'move', {
      entryIds: [t2],
      target: { entryId: await entryId(b.w, b.r, 'Arrivee') },
    });
    expect(mv2.status).toBe(409);
    expect(existsSync(path.join(root2, 'Cours', 'Thermo', 'td.txt'))).toBe(true);
  });

  it('identité gardée ; changer seulement les majuscules ; Annuler', async () => {
    const root = tree();
    const { w, r } = await world(root);
    const id = await entryId(w, r, 'Cours/cours.pdf');
    const ino = statSync(path.join(root, 'Cours', 'cours.pdf'), { bigint: true }).ino;
    const ren = await act(w, 'rename', { entryId: id, name: 'Cours.pdf' });
    expect(ren.status).toBe(200);
    expect(ren.body.ok).toBe(true);
    expect(readdirSync(path.join(root, 'Cours'))).toContain('Cours.pdf');
    expect(readdirSync(path.join(root, 'Cours'))).not.toContain('cours.pdf');
    expect(statSync(path.join(root, 'Cours', 'Cours.pdf'), { bigint: true }).ino).toBe(ino);
    expect(await entryId(w, r, 'Cours/Cours.pdf')).toBe(id);
    // Moved: same identity.
    const mv = await act(w, 'move', {
      entryIds: [id],
      target: { entryId: await entryId(w, r, 'Arrivee') },
    });
    expect(mv.body.ok).toBe(true);
    expect(statSync(path.join(root, 'Arrivee', 'Cours.pdf'), { bigint: true }).ino).toBe(ino);
    const u = await ok<UndoResult>(
      w,
      'POST',
      `${API}/actions/${(mv.body as { groupId: string }).groupId}/undo`,
      {},
    );
    expect(u.ok).toBe(true);
    expect(statSync(path.join(root, 'Cours', 'Cours.pdf'), { bigint: true }).ino).toBe(ino);
    expect(readFileSync(path.join(root, 'Cours', 'Cours.pdf'), 'utf8')).toBe('le cours');
  });

  it('erreurs de Windows traduites ; chemins longs préfixés', () => {
    expect(codeOfWin32(183)).toBe('EEXIST');
    expect(codeOfWin32(80)).toBe('EEXIST');
    expect(codeOfWin32(17)).toBe('EXDEV');
    expect(codeOfWin32(32)).toBe('EBUSY');
    expect(longPath('C:\\a\\b.txt')).toBe('\\\\?\\C:\\a\\b.txt');
    expect(longPath('\\\\serveur\\p\\b.txt')).toBe('\\\\?\\UNC\\serveur\\p\\b.txt');
  });
});
