// When the written command bar closes by itself (v0.55.2). Before, a bar that
// never got the keyboard (Windows kept it on the application in front, which
// happens most with ToolBox hidden in the notification area) stayed on screen
// for good: its hint « Clique dans le champ » had no lifetime, Échap could not
// reach it and it had no cross. Now nothing stays without an answer running.
// Pure: tested in modules/assistant/tests/bar-life.test.ts.

/** A command not answered after this long shows an error (the local AI may be slow). */
export const ANSWER_TIMEOUT_MS = 120_000;
/** A finished answer (or an error) stays this long, then the bar closes. */
export const CLOSE_AFTER_MS = 6_000;
/** The keyboard never came: time to click in the field, then the bar closes. */
export const NO_KEYBOARD_MS = 8_000;
/** The keyboard came then went (another application clicked): the bar closes soon. */
export const KEYBOARD_LOST_MS = 1_500;

export interface BarLife {
  /** Whether the keys come to the bar: null = not known yet (just opened). */
  keys: boolean | null;
  /** The bar had the keyboard at least once since it opened. */
  hadKeys: boolean;
  /** A command is being answered. */
  busy: boolean;
  /** The answer waits for a « Oui / Non » or a choice. */
  pending: boolean;
  /** Something typed and not sent. */
  typing: boolean;
  /** An answer is shown. */
  answered: boolean;
  /** An error is shown. */
  error: boolean;
}

/**
 * In how long the bar closes by itself, or null when it stays (an answer is
 * running, a question waits, the user types, or the bar has the keyboard and
 * waits for a command — Échap and the cross close it then).
 */
export function barCloseDelay(life: BarLife): number | null {
  if (life.busy || life.pending) return null;
  if (life.keys === false && !life.typing) return life.hadKeys ? KEYBOARD_LOST_MS : NO_KEYBOARD_MS;
  if ((life.answered || life.error) && !life.typing) return CLOSE_AFTER_MS;
  return null;
}
