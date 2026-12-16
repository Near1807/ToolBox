// ctx.files.open never runs a program, a script, a shortcut nor mounts a disk image.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRunnable, mountsDisk } from '../packages/sdk/core';
import { createModuleFiles } from '../backend/core/files';
import { createNullHost } from '../backend/core/host';

describe('ctx.files.open', () => {
  const setup = () => {
    const root = mkdtempSync(path.join(tmpdir(), 'toolbox-lib-'));
    const opened: string[] = [];
    const files = createModuleFiles({
      moduleId: 'kept',
      modulesDataDir: path.join(root, 'modules'),
      assetsDir: path.join(root, 'assets'),
      getOutputRoot: () => path.join(root, 'out'),
      host: createNullHost({ openPath: async (p) => void opened.push(p) }),
      mediaUrl: (p) => `media:${p}`,
    });
    return { files, opened };
  };

  it('a program, a script or a shortcut is never opened', async () => {
    const { files, opened } = setup();
    for (const name of [
      'setup.exe',
      'x.MSI',
      'run.bat',
      'a.cmd',
      's.ps1',
      'v.vbs',
      'go.lnk',
      'z.scr',
      'c.com',
      'j.js',
      // v0.47.1: Python, AutoHotkey, help, ClickOnce, settings shortcuts, Windows Script, VB,
      // PowerShell data / formats, installer transforms, and disk images (mounted when opened).
      'main.py',
      'gui.PYW',
      'app.pyz',
      'macro.ahk',
      'aide.chm',
      'outil.appref-ms',
      'r.settingcontent-ms',
      'x.ws',
      'm.vb',
      'mod.psd1',
      'f.ps1xml',
      't.mst',
      'win.iso',
      'd.img',
      'v.vhd',
      'v.vhdx',
    ])
      expect(isRunnable(name), name).toBe(true);
    for (const name of ['cours.pdf', 'photo.jpg', 'exe', 'notes.md', 'data.json', 'main.c', 'py'])
      expect(isRunnable(name), name).toBe(false);
    expect(mountsDisk('win.ISO')).toBe(true);
    expect(mountsDisk('main.py')).toBe(false);
    for (const name of ['C:/x/main.py', 'C:/x/gui.pyw', 'C:/x/j.js', 'C:/x/s.ps1'])
      await expect(files.open(name)).rejects.toThrow(/lance un programme/);
    await expect(files.open('C:/x/win.iso')).rejects.toThrow(/monte une image de disque/);
    await expect(files.open('C:/x/setup.exe')).rejects.toThrow(/lance un programme/);
    expect(opened).toEqual([]);
    await files.open('C:/x/cours.pdf');
    expect(opened).toEqual(['C:/x/cours.pdf']);
  });
});
