// v0.52.3 (rapport v0.52.2 §14): a folder added just before ToolBox closes.
// Its scan starts once OneDrive's places are read again (asynchronous); if
// ToolBox closed meanwhile, nothing may touch the closed base.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createTestHost } from '@hub/sdk/testing';
import { API, fichiersHub, ok } from './helpers';

const saved = process.env.TOOLBOX_FICHIERS_ONEDRIVE_DELAY_MS;
afterEach(() => {
  if (saved === undefined) delete process.env.TOOLBOX_FICHIERS_ONEDRIVE_DELAY_MS;
  else process.env.TOOLBOX_FICHIERS_ONEDRIVE_DELAY_MS = saved;
});

it('dossier ajouté puis ToolBox fermée aussitôt : rien n’écrit dans la base fermée', async () => {
  process.env.TOOLBOX_FICHIERS_ONEDRIVE_DELAY_MS = '200';
  const errors: unknown[] = [];
  const catcher = (e: unknown) => errors.push(e);
  process.on('unhandledRejection', catcher);
  try {
    const w = await fichiersHub({ host: createTestHost({ knownFolder: () => null }) });
    const dir = mkdtempSync(path.join(tmpdir(), 'fichiers-closing-'));
    await ok(w, 'POST', `${API}/roots`, { path: dir });
    await w.close();
    await new Promise((r) => setTimeout(r, 500));
  } finally {
    process.off('unhandledRejection', catcher);
  }
  expect(errors.map(String)).toEqual([]);
});
