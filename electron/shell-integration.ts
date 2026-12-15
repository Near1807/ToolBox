import { execFile } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

// v0.54.0 (ADR 0076): « Ranger dans ToolBox » (right click of the Explorer and
// « Envoyer vers », added from v0.47.0 for the module Fichiers, ADR 0059) is
// gone with Fichiers. What earlier versions put in Windows is removed at each
// start, once it is there: only these ToolBox entries (per user, HKCU) and
// ToolBox's own shortcut — nothing else. The installer removes them too
// (resources/build/installer.nsh, the SAME names). Windows only.

/** The registry keys the earlier versions added (files and folders). */
export const MENU_KEYS = [
  'HKCU\\Software\\Classes\\*\\shell\\ToolBox.Ranger',
  'HKCU\\Software\\Classes\\Directory\\shell\\ToolBox.Ranger',
];
/** Where the earlier versions kept Thomas's choice (the value « ShellMenu »). */
const CHOICE_KEY = 'HKCU\\Software\\ToolBox';
const SENDTO_NAME = 'Ranger dans ToolBox.lnk';

function reg(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true }, (error) => resolve(!error));
  });
}

/** Removes the old entries that are still there; returns what was removed (for the log). */
export async function removeOldShellIntegration(): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const removed: string[] = [];
  for (const key of MENU_KEYS)
    if ((await reg(['query', key])) && (await reg(['delete', key, '/f']))) removed.push(key);
  if (
    (await reg(['query', CHOICE_KEY, '/v', 'ShellMenu'])) &&
    (await reg(['delete', CHOICE_KEY, '/v', 'ShellMenu', '/f']))
  )
    removed.push(`${CHOICE_KEY} ShellMenu`);
  const link = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'SendTo', SENDTO_NAME);
  if (existsSync(link)) {
    unlinkSync(link);
    removed.push(`Envoyer vers › ${SENDTO_NAME}`);
  }
  return removed;
}
