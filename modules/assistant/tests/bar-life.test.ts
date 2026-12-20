// v0.55.2: the written command bar never stays on screen without an answer
// running (bar-life.ts). The scenario that stuck: ToolBox hidden in the tray,
// the bar opened (option off), Windows kept the keyboard on the application in
// front — the bar said « Clique dans le champ » for good.
import { describe, expect, it } from 'vitest';
import {
  barCloseDelay,
  CLOSE_AFTER_MS,
  KEYBOARD_LOST_MS,
  NO_KEYBOARD_MS,
  type BarLife,
} from '../frontend/bar-life';

const open: BarLife = {
  keys: null,
  hadKeys: false,
  busy: false,
  pending: false,
  typing: false,
  answered: false,
  error: false,
};

describe('written command bar: when it closes by itself', () => {
  it('the keyboard never came (the scenario that stuck): it closes, after time to click', () => {
    expect(barCloseDelay({ ...open, keys: false })).toBe(NO_KEYBOARD_MS);
  });

  it('a fake clock: nothing is left on screen once the delay is over', () => {
    let now = 0;
    let closed = false;
    const timers: { at: number; fn: () => void }[] = [];
    const delay = barCloseDelay({ ...open, keys: false })!;
    timers.push({ at: now + delay, fn: () => (closed = true) });
    now += NO_KEYBOARD_MS - 1;
    timers.filter((t) => t.at <= now).forEach((t) => t.fn());
    expect(closed).toBe(false);
    now += 1;
    timers.filter((t) => t.at <= now).forEach((t) => t.fn());
    expect(closed).toBe(true);
  });

  it('the keyboard came, then another application took it: it closes soon', () => {
    expect(barCloseDelay({ ...open, keys: false, hadKeys: true })).toBe(KEYBOARD_LOST_MS);
  });

  it('an answer or an error shown: it closes after a few seconds', () => {
    expect(barCloseDelay({ ...open, keys: true, answered: true })).toBe(CLOSE_AFTER_MS);
    expect(barCloseDelay({ ...open, keys: true, error: true })).toBe(CLOSE_AFTER_MS);
  });

  it('stays while an answer runs, a question waits or the user types', () => {
    expect(barCloseDelay({ ...open, keys: false, busy: true })).toBeNull();
    expect(barCloseDelay({ ...open, keys: false, answered: true, pending: true })).toBeNull();
    expect(barCloseDelay({ ...open, keys: true, answered: true, typing: true })).toBeNull();
    // Just opened with the keyboard, waiting for a command: Échap or the cross close it.
    expect(barCloseDelay({ ...open, keys: true })).toBeNull();
  });
});
