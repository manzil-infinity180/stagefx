import { beforeEach, describe, expect, it } from 'vitest';
import { Engine, Frame, register, registered, type FrameState, type Mode, type TransitionEffect, type OverlayEffect } from '../../packages/engine/src/index.ts';

/** A transition that records calls and keeps a fake tail for `tail` seconds. */
function fakeTransition(log: string[], tail = 0): Omit<TransitionEffect, 'name'> {
  let left = 0;   // tail frames left
  return {
    kind: 'transition', label: 'fake', vanish: 1, appear: 2,
    start(mode: Mode) { log.push(`start:${mode}`); left = tail; },
    update(t: number, mode: Mode) { return { visMode: mode === 'vanish' ? 1 : 2, d: t }; },
    draw() {},
    tailUpdate() { return left-- > 0; },
  };
}

const lw = 16, lh = 9;
function frame(): Frame {
  return new Frame({ w: 1280, h: 720, lw, lh, maskLow: new Float32Array(lw * lh).fill(1), hands: [] });
}

describe('Engine state machine', () => {
  let log: string[], s: Frame, e: Engine, now: number;
  const tick = (dt = 0.1) => { now += dt; s.begin(dt, now); return e.update(s); };

  beforeEach(() => {
    log = [];
    register('t_a', () => fakeTransition(log, 3));
    register('t_b', () => fakeTransition(log));
    register('o_x', (): Omit<OverlayEffect, 'name'> => ({ kind: 'overlay', label: 'x', active: false, visible() { return this.active; }, update: () => ({ desat: 1 }), draw() {} }));
    e = new Engine({ effects: ['t_a', 't_b', 'o_x'] });
    s = frame(); now = 0; s.begin(0, 0);
  });

  it('registers built-ins in panel order', () => {
    expect(registered().slice(0, 3)).toEqual(['crows', 'storm', 'glitch']);
    expect(new Engine().armed).toBe('crows');
  });

  it('visible -> vanishing -> hidden -> appearing -> visible', () => {
    expect(e.state).toBe('visible');
    expect(e.do('vanish', 't_a', s)).toBe(true);
    expect(e.state).toBe('vanishing');
    expect(tick(0.5)).toMatchObject({ visMode: 1, d: 0.5 });
    tick(0.6);
    expect(e.state).toBe('hidden');
    expect(tick()).toEqual({ alpha: 0 });
    expect(e.do('appear', 'same', s)).toBe(true);
    expect(e.state).toBe('appearing');
    expect(e.current?.name).toBe('t_a');
    tick(1.0);
    expect(e.state).toBe('appearing');   // appear lasts 2 s
    tick(1.1);
    expect(e.state).toBe('visible');
    expect(log).toEqual(['start:vanish', 'start:appear']);
  });

  it('ignores actions that do not fit the state', () => {
    expect(e.do('appear', 'same', s)).toBe(false);
    e.do('vanish', 't_a', s);
    expect(e.do('vanish', 't_b', s)).toBe(false);          // busy
    expect(e.do('toggle_visibility', undefined, s)).toBe(false);
    expect(e.do('vanish', 'o_x', s)).toBe(false);          // overlays are not transitions
    expect(e.do('vanish', 'nope', s)).toBe(false);
  });

  it('toggle_visibility uses the armed effect and comes back with the same one', () => {
    e.armed = 't_b';
    e.do('toggle_visibility', 'armed', s);
    expect(e.current?.name).toBe('t_b');
    tick(1.1);
    e.armed = 't_a';   // re-arming while hidden does not change how you come back
    e.do('toggle_visibility', 'armed', s);
    expect(e.current?.name).toBe('t_b');
  });

  it('gesture bindings depend on the state', () => {
    e.armed = 't_a';
    expect(e.onGesture('hands_together', s)).toBe(true);
    expect(e.state).toBe('vanishing');
    tick(1.1);
    expect(e.onGesture('hands_together', s)).toBe(true);
    expect(e.state).toBe('appearing');
    expect(e.onGesture('fist', s)).toBe(false);
  });

  it('keeps drawing the tail after the transition ends, then drops it', () => {
    const drawn: number[] = [];
    (e.fx.t_a as TransitionEffect).tailDraw = () => drawn.push(now);
    const ctx = {} as CanvasRenderingContext2D;
    e.do('vanish', 't_a', s);
    tick(1.05); e.draw(ctx, s);
    tick(0.1); e.draw(ctx, s);
    tick(0.1); e.draw(ctx, s);
    tick(0.2); e.draw(ctx, s);
    tick(0.2); e.draw(ctx, s);
    expect(drawn).toHaveLength(3);   // three tail frames, then it is dropped
  });

  it('overlays toggle in any state and merge uniforms', () => {
    e.do('vanish', 't_a', s);
    expect(e.do('toggle', 'o_x', s)).toBe(true);
    expect(tick(0.2)).toMatchObject({ visMode: 1, desat: 1 });
  });

  it('reset (panic) returns to visible with everything off', () => {
    e.do('toggle', 'o_x', s);
    e.do('vanish', 't_a', s);
    e.reset();
    expect(e.state).toBe('visible');
    expect(e.current).toBeNull();
    expect(tick()).toEqual({});
  });
});
