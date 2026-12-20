// Rules of the panels of the floating window (MODULES.md §5.16), pure of React
// and of the DOM so that they are tested in Node (tests/floating-panel.test.ts):
// a panel's lifetime, closing with Échap, and when a click on a panel opens
// ToolBox on its page (v0.55.2).

/** A pointer that moved more than this between press and release is a drag, not a click (px). */
export const DRAG_THRESHOLD_PX = 5;

/** Buttons, links and fields of a panel keep their own action: a click there never opens ToolBox. */
export const PANEL_CONTROLS = 'button, a, input, select, textarea, label, [data-floating-control]';

/**
 * Whether a click on a panel opens ToolBox: the panel has a page, the click
 * was not on one of its controls, and the pointer did not move (a drag of the
 * window, or a text selection, opens nothing).
 */
export function opensToolBox(click: {
  route: string | undefined;
  onControl: boolean;
  movedPx: number;
}): boolean {
  return Boolean(click.route) && !click.onControl && click.movedPx <= DRAG_THRESHOLD_PX;
}

/** The key that closes a closable panel (its cross does the same). */
export function closesPanel(key: string): boolean {
  return key === 'Escape' || key === 'Esc';
}

/** Timers given by the caller (the page's, or a fake clock in the tests). */
export interface PanelTimers {
  set(fn: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

/**
 * The lifetime of a panel: `expire` is called after `ms`, unless cancelled
 * (the panel went, or its content changed and the lifetime starts again).
 * Returns the cancel. Without a lifetime (`ms` absent or 0), nothing.
 */
export function startLifetime(
  ms: number | undefined,
  expire: () => void,
  timers: PanelTimers,
): () => void {
  if (!ms || ms <= 0) return () => {};
  const timer = timers.set(expire, ms);
  return () => timers.clear(timer);
}
