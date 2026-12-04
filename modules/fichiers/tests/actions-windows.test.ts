// v0.53.0 (ADR 0073), Windows only (the CI): a file opened in exclusive
// writing by another program — the action fails cleanly, nothing half done;
// Windows' REAL Recycle Bin — sent there (never deleted), then « Annuler »
// asks Windows to put it back. What the CI saw is printed (« CORBEILLE : »),
// for the session's report.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestHost } from '@hub/sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { ActionResult, UndoResult } from '../shared/actions';
import type { FolderDto } from '../shared/scan-types';
import { API, fichiersHub, idle, ok, type FichiersHub } from './helpers';

const open: FichiersHub[] = [];
const locks: ChildProcess[] = [];
const savedBin = process.env.TOOLBOX_FICHIERS_FAKE_BIN;
afterEach(async () => {
  for (const l of locks.splice(0)) l.kill();
  for (const w of open.splice(0)) await w.close();
  if (savedBin === undefined) delete process.env.TOOLBOX_FICHIERS_FAKE_BIN;
  else process.env.TOOLBOX_FICHIERS_FAKE_BIN = savedBin;
});

const ps = (script: string) =>
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
  });

/**
 * Windows' Recycle Bin through the Shell (SHFileOperation: FOF_ALLOWUNDO, no
 * window) — as Electron's shell.trashItem; an element in use is refused.
 */
const RECYCLE = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class ToolBoxBin {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct Op { public IntPtr hwnd; public uint wFunc; public string pFrom; public string pTo; public ushort fFlags; public bool aborted; public IntPtr maps; public string title; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SHFileOperation(ref Op op);
  public static int Recycle(string p) { var op = new Op(); op.wFunc = 3; op.pFrom = p + "\\0\\0"; op.fFlags = (ushort)(0x40 | 0x10 | 0x400 | 0x4); return SHFileOperation(ref op); }
}
'@
`;
function recycle(target: string): Promise<void> {
  const b64 = Buffer.from(target, 'utf8').toString('base64');
  return new Promise((resolve, reject) => {
    const child = ps(
      `${RECYCLE}$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')); exit [ToolBoxBin]::Recycle($p)`,
    );
    let err = '';
    child.stderr.on('data', (d: Buffer) => (err += d.toString()));
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(err.trim() || `refusé (code ${code})`)),
    );
  });
}

/** Another program holding the file open for writing, sharing nothing. */
function lock(file: string): Promise<void> {
  const b64 = Buffer.from(file, 'utf8').toString('base64');
  const child = ps(
    `$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')); ` +
      `$f = [IO.File]::Open($p, 'Open', 'ReadWrite', 'None'); 'LOCKED'; Start-Sleep -Seconds 60; $f.Close()`,
  );
  locks.push(child);
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (d: Buffer) => {
      if (d.toString().includes('LOCKED')) resolve();
    });
    child.on('close', () => reject(new Error('verrou non pris')));
  });
}

async function world(real: boolean) {
  if (real) delete process.env.TOOLBOX_FICHIERS_FAKE_BIN;
  const w = await fichiersHub({
    host: createTestHost({ knownFolder: () => null, recycleBin: true, trashItem: recycle }),
  });
  open.push(w);
  return w;
}

async function entryId(w: FichiersHub, root: string, rel: string): Promise<string> {
  const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const f = await ok<FolderDto>(
    w,
    'GET',
    `${API}/folder?root=${root}&rel=${encodeURIComponent(parent)}`,
  );
  return f.entries.find((x) => x.name === rel.split('/').pop())!.id;
}

describe.runIf(process.platform === 'win32')('actions sur les fichiers : Windows', () => {
  it(
    'fichier ouvert en écriture exclusive : échec propre, rien à moitié, rien en base',
    { timeout: 90_000 },
    async () => {
      const root = mkdtempSync(path.join(tmpdir(), 'act-win-'));
      mkdirSync(path.join(root, 'Dossier'));
      writeFileSync(path.join(root, 'Dossier', 'ouvert.txt'), 'ouvert');
      writeFileSync(path.join(root, 'libre.txt'), 'libre');
      const w = await world(true);
      const r = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: root })).id;
      await ok(w, 'POST', `${API}/scan`, {});
      await idle(w);
      await ok(w, 'POST', `${API}/actions/enabled`, { on: true });
      const file = await entryId(w, r, 'Dossier/ouvert.txt');
      const libre = await entryId(w, r, 'libre.txt');
      const dossier = await entryId(w, r, 'Dossier');
      await lock(path.join(root, 'Dossier', 'ouvert.txt'));

      const ren = await w.hub.request<{ error: string }>('POST', `${API}/actions/rename`, {
        entryId: file,
        name: 'renommé.txt',
      });
      expect(ren.status).toBe(409);
      expect(JSON.stringify(ren.body)).toMatch(/ouvert dans un autre programme/);
      expect(existsSync(path.join(root, 'Dossier', 'ouvert.txt'))).toBe(true);
      // Several elements, the second locked: the first is put back (all or nothing).
      const mv = await w.hub.request('POST', `${API}/actions/move`, {
        entryIds: [libre, file],
        target: { rootId: r },
      });
      expect(mv.status).toBe(409);
      expect(existsSync(path.join(root, 'libre.txt'))).toBe(true);
      // A folder holding a file in use: Windows refuses the rename.
      const dir = await w.hub.request('POST', `${API}/actions/rename`, {
        entryId: dossier,
        name: 'Dossier 2',
      });
      expect(dir.status).toBe(409);
      expect(existsSync(path.join(root, 'Dossier', 'ouvert.txt'))).toBe(true);
      // The Recycle Bin refuses it too: never deleted.
      const tr = await w.hub.request('POST', `${API}/actions/trash`, { entryIds: [file] });
      expect(tr.status).toBe(409);
      expect(existsSync(path.join(root, 'Dossier', 'ouvert.txt'))).toBe(true);
      // The index did not change.
      expect(await entryId(w, r, 'Dossier/ouvert.txt')).toBe(file);
      expect(await entryId(w, r, 'libre.txt')).toBe(libre);
      // The lock released: the file is whole (read only now: it was held without sharing).
      const holder = locks.splice(0)[0]!;
      const ended = new Promise((done) => holder.on('close', done));
      holder.kill();
      await ended;
      expect(readFileSync(path.join(root, 'Dossier', 'ouvert.txt'), 'utf8')).toBe('ouvert');
    },
  );

  it(
    'vraie Corbeille de Windows : mise à la Corbeille (jamais supprimé), puis Annuler',
    { timeout: 90_000 },
    async () => {
      const root = mkdtempSync(path.join(tmpdir(), 'act-bin-'));
      const name = `corbeille-${Date.now()}.txt`;
      writeFileSync(path.join(root, name), 'à remettre');
      mkdirSync(path.join(root, `Dossier-${Date.now()}`));
      const w = await world(true);
      const r = (await ok<{ id: string }>(w, 'POST', `${API}/roots`, { path: root })).id;
      await ok(w, 'POST', `${API}/scan`, {});
      await idle(w);
      await ok(w, 'POST', `${API}/actions/enabled`, { on: true });
      const id = await entryId(w, r, name);
      const tr = await ok<ActionResult>(w, 'POST', `${API}/actions/trash`, { entryIds: [id] });
      expect(tr.ok).toBe(true);
      expect(existsSync(path.join(root, name))).toBe(false);
      const u = await ok<UndoResult>(
        w,
        'POST',
        `${API}/actions/${(tr as { groupId: string }).groupId}/undo`,
        {},
      );
      console.log(
        `CORBEILLE : restauration automatique ${u.ok ? 'RÉUSSIE' : `IMPOSSIBLE (${u.message})`}`,
      );
      if (!u.ok) {
        // What Windows' Recycle Bin holds from this test (name, where from), for the report.
        const seen = ps(
          `$b = (New-Object -ComObject Shell.Application).Namespace(10); foreach ($i in $b.Items()) { 'BIN ' + $i.Name + ' | ' + $i.ExtendedProperty('System.Recycle.DeletedFrom') }`,
        );
        let out = '';
        seen.stdout.on('data', (d: Buffer) => (out += d.toString()));
        await new Promise((done) => seen.on('close', done));
        const mine = out.split(/\r?\n/).filter((l) => l.includes('corbeille-'));
        console.log(`CORBEILLE : contenu vu (${root})\n${mine.join('\n') || '(rien de ce test)'}`);
      }
      if (u.ok) {
        expect(readFileSync(path.join(root, name), 'utf8')).toBe('à remettre');
        expect(await entryId(w, r, name)).toBe(id);
      } else expect(u.openBin).toBe(true);
    },
  );
});
