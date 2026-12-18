/* Engine: the effect state machine and gesture bindings.
 *
 *   visible ──vanish(effect)──► vanishing ──t≥1──► hidden
 *      ▲                                              │
 *      └──── t≥1 ◄── appearing ◄──appear(same|effect)─┘
 *
 * Overlays toggle in any state. Leftover particles (tail) keep drawing after a transition ends.
 */
import { create, registered } from './registry.ts';
import type { Gesture } from './gestures.ts';
import type { Effect, FrameState, Mode, OverlayEffect, TransitionEffect, Uniforms } from './types.ts';

export type State = 'visible' | 'vanishing' | 'hidden' | 'appearing';
export type Action = 'vanish' | 'appear' | 'toggle' | 'toggle_visibility';

export interface Binding {
  gesture: Gesture;
  /** Only in this state (omit = any). */
  when?: State;
  action: Action;
  /** Effect name, 'armed' (whatever the panel has armed) or 'same' (the one you left with). */
  effect: string;
}

/** Hands joined at chest plays the armed effect and brings you back; V and rock are direct shortcuts. */
export const DEFAULT_BINDINGS: Binding[] = [
  { gesture: 'hands_together', when: 'visible', action: 'vanish', effect: 'armed' },
  { gesture: 'hands_together', when: 'hidden', action: 'appear', effect: 'same' },
  { gesture: 'v_sign', when: 'visible', action: 'vanish', effect: 'storm' },
  { gesture: 'v_sign', when: 'hidden', action: 'appear', effect: 'same' },
  { gesture: 'rock', when: 'visible', action: 'vanish', effect: 'glitch' },
  { gesture: 'rock', when: 'hidden', action: 'appear', effect: 'same' },
];

export interface EngineOptions {
  effects?: string[];
  effectOptions?: Record<string, Record<string, unknown>>;
  bindings?: Binding[];
  armed?: string;
}

export class Engine {
  readonly fx: Record<string, Effect> = {};
  bindings: Binding[];
  armed: string;
  state: State = 'visible';
  current: TransitionEffect | null = null;
  mode: Mode = 'vanish';
  /** Progress 0..1 of the running transition. */
  t = 0;
  message = '';
  /** Called when a transition starts (the pipeline plays its sound here). */
  onStart: ((e: TransitionEffect, mode: Mode) => void) | null = null;
  private t0 = 0;
  private leftover: TransitionEffect | null = null;
  private drawLeft = false;

  constructor(opts: EngineOptions = {}) {
    for (const name of opts.effects ?? registered()) this.fx[name] = create(name, opts.effectOptions?.[name] ?? {});
    this.bindings = opts.bindings ?? DEFAULT_BINDINGS;
    const ts = this.list('transition');
    this.armed = opts.armed && ts.includes(opts.armed) ? opts.armed : ts.includes('crows') ? 'crows' : ts[0] ?? '';
  }

  list(kind: Effect['kind']): string[] { return Object.values(this.fx).filter((e) => e.kind === kind).map((e) => e.name); }

  private transition(name: string | undefined): TransitionEffect | null {
    const e = name ? this.fx[name] : undefined;
    return e && e.kind === 'transition' ? e : null;
  }

  /** Returns true if the action was accepted. */
  do(action: Action, name: string | undefined, s: FrameState): boolean {
    if (action === 'toggle') {
      const e = name ? this.fx[name] : undefined;
      if (!e || e.kind !== 'overlay') return false;
      e.active = !e.active;
      e.onToggle?.(s);
      this.message = `${name} ${e.active ? 'on' : 'off'}`;
      return true;
    }
    if (action === 'toggle_visibility') {
      if (this.state === 'visible') action = 'vanish';
      else if (this.state === 'hidden') action = 'appear';
      else return false;
    }
    if (action === 'vanish' && this.state === 'visible') return this.start('vanish', this.transition(!name || name === 'armed' ? this.armed : name), s);
    if (action === 'appear' && this.state === 'hidden') {
      // 'same' and 'armed' both come back with the effect you left with
      const e = name && name !== 'same' && name !== 'armed' ? this.transition(name) : this.current ?? this.transition(this.armed);
      return this.start('appear', e, s);
    }
    return false;
  }

  private start(mode: Mode, e: TransitionEffect | null, s: FrameState): boolean {
    if (!e) return false;
    this.current = e;
    this.mode = mode;
    this.t0 = s.now;
    this.t = 0;
    this.leftover = null;
    this.state = mode === 'vanish' ? 'vanishing' : 'appearing';
    e.start(mode, s);
    this.onStart?.(e, mode);
    this.message = `${e.name}: ${mode}`;
    return true;
  }

  onGesture(g: Gesture, s: FrameState): boolean {
    for (const b of this.bindings) if (b.gesture === g && (!b.when || b.when === this.state)) return this.do(b.action, b.effect, s);
    return false;
  }

  /** Advance time; returns compositor uniforms for this frame. */
  update(s: FrameState): Uniforms {
    let u: Uniforms = {};
    if ((this.state === 'vanishing' || this.state === 'appearing') && this.current) {
      const t = (s.now - this.t0) / this.current[this.mode];
      if (t >= 1) {
        this.state = this.state === 'vanishing' ? 'hidden' : 'visible';
        this.leftover = this.current;
        this.t = 1;
      } else {
        this.t = Math.max(0, t);
        u = this.current.update(this.t, this.mode, s) ?? {};
      }
    }
    if (this.state === 'hidden') u = { alpha: 0 };
    this.drawLeft = !!this.leftover && (this.state === 'hidden' || this.state === 'visible');
    if (this.drawLeft && this.leftover?.tailUpdate && !this.leftover.tailUpdate(s)) { this.leftover = null; this.drawLeft = false; }
    for (const e of this.overlays()) if (e.visible(s)) Object.assign(u, e.update(s) ?? {});
    return u;
  }

  draw(ctx: CanvasRenderingContext2D, s: FrameState): void {
    if ((this.state === 'vanishing' || this.state === 'appearing') && this.current) this.current.draw(ctx, this.t, this.mode, s);
    if (this.drawLeft && this.leftover?.tailDraw) this.leftover.tailDraw(ctx, s);
    for (const e of this.overlays()) if (e.visible(s)) e.draw(ctx, s);
  }

  /** Panic: back to the plain person immediately, everything off. */
  reset(): void {
    this.state = 'visible';
    this.current = null;
    this.leftover = null;
    this.drawLeft = false;
    this.t = 0;
    for (const e of this.overlays()) e.active = false;
    this.message = 'reset';
  }

  private overlays(): OverlayEffect[] { return Object.values(this.fx).filter((e): e is OverlayEffect => e.kind === 'overlay'); }
}
