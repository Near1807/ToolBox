// v0.52.0 (moved from logic.ts, ADR 0069): what a double-click
// (or Entrée, « Ouvrir ») does with a file or a project. Pure (tested).
import { isRunnable } from '@hub/sdk/core';
import { languageOfExt } from '../shared/kinds';

/** What is opened: a file (its name and extension) or a project. */
export interface Openable {
  kind: 'file' | 'project';
  name: string;
  ext: string;
}

/**
 * v0.47.1: a file of code (Python, JavaScript, PowerShell, shell, batch…) is
 * never handed to Windows' associated application — which may RUN it: VS
 * Code when it is installed, else ToolBox's own preview. A project goes to VS
 * Code (or its folder). Anything else: its application (a program or a script
 * only after the question that names it, `confirm`).
 */
export type OpenPlan =
  { kind: 'vscode' } | { kind: 'preview' } | { kind: 'folder' } | { kind: 'app'; confirm: boolean };

/** The plan for `item` given the tools installed (VS Code or not). */
export function openPlan(item: Openable, tools: { vscode: boolean }): OpenPlan {
  if (item.kind === 'project') return tools.vscode ? { kind: 'vscode' } : { kind: 'folder' };
  if (item.kind === 'file' && languageOfExt(item.ext) !== null)
    return tools.vscode ? { kind: 'vscode' } : { kind: 'preview' };
  return { kind: 'app', confirm: isRunnable(item.name) };
}

/** The extension a card or a reader uses (« pdf »; « » for a project). */
export const extOfItem = (item: Pick<Openable, 'kind' | 'ext'>) =>
  item.kind === 'project' ? '' : item.ext.toLowerCase();
