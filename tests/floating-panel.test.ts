// v0.55.2 rules of the floating window's panels (packages/sdk/floating.ts):
// an error or waiting panel goes by itself, Échap closes a closable panel, a
// click on a panel with a page opens ToolBox there — never a click on one of
// its buttons, never a drag.
import { describe, expect, it } from 'vitest';
import {
  closesPanel,
  DRAG_THRESHOLD_PX,
  opensToolBox,
  startLifetime,
  type PanelTimers,
} from '../packages/sdk/floating';

/** A fake clock: timers run when the time is advanced. */
function fakeClock() {
  let now = 0;
  let next = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: PanelTimers = {
    set: (fn, ms) => {
      pending.set(++next, { at: now + ms, fn });
      return next;
    },
    clear: (id) => pending.delete(id as number),
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...pending]) {
      if (t.at > now) continue;
      pending.delete(id);
      t.fn();
    }
  };
  return { timers, advance, pending };
}

describe('floating panels', () => {
  it('an error panel goes by itself after its lifetime', () => {
    const clock = fakeClock();
    let gone = false;
    startLifetime(5_000, () => (gone = true), clock.timers);
    clock.advance(4_999);
    expect(gone).toBe(false);
    clock.advance(1);
    expect(gone).toBe(true);
  });

  it('a new content starts the lifetime again; no lifetime, nothing scheduled', () => {
    const clock = fakeClock();
    let gone = false;
    const cancel = startLifetime(5_000, () => (gone = true), clock.timers);
    clock.advance(3_000);
    cancel();
    startLifetime(5_000, () => (gone = true), clock.timers);
    clock.advance(3_000);
    expect(gone).toBe(false);
    startLifetime(undefined, () => (gone = true), clock.timers);
    expect(clock.pending.size).toBe(1);
  });

  it('Échap closes a closable panel, other keys do not', () => {
    expect(closesPanel('Escape')).toBe(true);
    expect(closesPanel('Enter')).toBe(false);
    expect(closesPanel('²')).toBe(false);
  });

  it('a click on the mini-timer opens ToolBox; on a button, only its action; a drag, nothing', () => {
    const route = '/m/timer';
    expect(opensToolBox({ route, onControl: false, movedPx: 0 })).toBe(true);
    expect(opensToolBox({ route, onControl: true, movedPx: 0 })).toBe(false);
    expect(opensToolBox({ route, onControl: false, movedPx: DRAG_THRESHOLD_PX + 1 })).toBe(false);
    // A panel without a page opens nothing.
    expect(opensToolBox({ route: undefined, onControl: false, movedPx: 0 })).toBe(false);
  });
});
