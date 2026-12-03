// v0.52.2: « Ouvrir » a file of the scan — shared by the folder view and the
// search's results. A file « seulement sur OneDrive » only after the question
// (Windows downloads it, never ToolBox); a program only after the question
// that names it; a file of code in VS Code or in the preview (open-rules.ts).
// The server enforces the same rules (content.ts).
import { runnableQuestion } from '@hub/sdk/core';
import { openPlan } from './open-rules';

/** What « Ouvrir » needs of a file. */
export interface OpenTarget {
  id: string;
  name: string;
  ext: string;
  onlineOnly: boolean;
}

/**
 * Opens a file (after the questions it needs); `preview` when the rules say
 * to show it here instead (a file of code without VS Code).
 */
export async function openTarget(
  api: { post<T>(url: string, body: unknown): Promise<T> },
  e: OpenTarget,
  options: { vscode: boolean; download?: boolean; preview: () => void },
): Promise<void> {
  let download = options.download === true;
  if (e.onlineOnly && !download) {
    if (
      !window.confirm(
        `« ${e.name} » est seulement sur OneDrive. L’ouvrir le téléchargera sur ce PC.\n\nOuvrir quand même ?`,
      )
    )
      return;
    download = true;
  }
  const plan = openPlan({ kind: 'file', name: e.name, ext: e.ext }, { vscode: options.vscode });
  if (plan.kind === 'preview') {
    options.preview();
    return;
  }
  let runnable = false;
  if (plan.kind === 'app' && plan.confirm) {
    if (!window.confirm(runnableQuestion(e.name))) return;
    runnable = true;
  }
  await api.post(`/entries/${e.id}/open`, { download, runnable });
}
