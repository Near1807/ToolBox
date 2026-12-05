// v0.53.0 (ADR 0073): the routes of the actions on Thomas's files. The switch
// « Autoriser les actions sur les fichiers » is OFF by default: off, every
// action route answers 403, whoever calls it (the screen shows no action
// either). Each action comes from one click of Thomas (nothing here runs on
// its own: no timer, no task, no reaction to an event).
import { HttpError, uuidParam, type ModuleContext } from '@hub/sdk/core';
import { isNewFileExt } from '../shared/actions';
import { ACTIONS_SETTING, FileActions } from './actions';
import { recycleBin } from './recycle';
import type { ScanHandle } from './scanning';

const idsOf = (body: unknown): string[] => {
  const ids = (body as { entryIds?: unknown } | undefined)?.entryIds;
  return Array.isArray(ids)
    ? ids.filter((x): x is string => typeof x === 'string').slice(0, 500)
    : [];
};

export function registerActions(ctx: ModuleContext, scan: ScanHandle): FileActions {
  const actions = new FileActions({ ctx, scan, bin: recycleBin() });
  ctx.onShutdown(() => actions.mover.close());

  /** The switch, as Réglages › Fichiers and the page read it. */
  ctx.routes.get('/actions/state', () => ({ enabled: actions.enabled() }));
  /** The switch itself (Réglages › Fichiers, after the sentence that says what it allows). */
  ctx.routes.post('/actions/enabled', (request) => {
    const on = (request.body as { on?: unknown } | undefined)?.on;
    if (typeof on !== 'boolean') throw new HttpError(400, '« on » attendu (vrai ou faux)');
    ctx.settings.set(ACTIONS_SETTING, on);
    ctx.logger.info(
      on
        ? 'Fichiers : actions sur les fichiers AUTORISÉES (clic de Thomas)'
        : 'Fichiers : actions sur les fichiers désactivées',
    );
    return { enabled: actions.enabled() };
  });

  ctx.routes.post('/actions/describe', (request) => {
    actions.requireEnabled();
    return actions.describe(idsOf(request.body));
  });
  ctx.routes.post('/actions/rename', (request) =>
    actions.rename((request.body ?? {}) as Parameters<FileActions['rename']>[0]),
  );
  ctx.routes.post('/actions/move', (request) =>
    actions.move((request.body ?? {}) as Parameters<FileActions['move']>[0]),
  );
  ctx.routes.post('/actions/create', (request) =>
    actions.create({
      ...((request.body ?? {}) as Omit<Parameters<FileActions['create']>[0], 'isNewExt'>),
      isNewExt: isNewFileExt,
    }),
  );
  ctx.routes.post('/actions/trash', (request) => actions.trash({ entryIds: idsOf(request.body) }));
  ctx.routes.get('/actions/history', (request) => {
    actions.requireEnabled();
    return actions.history(Number((request.query as { limit?: string }).limit) || 50);
  });
  ctx.routes.post('/actions/:id/undo', (request) =>
    actions.undo(
      uuidParam(request.params),
      (request.body as { numbered?: unknown } | undefined)?.numbered === true,
    ),
  );
  ctx.routes.post('/actions/open-bin', () => ({ opened: actions.openBin() }));
  return actions;
}
