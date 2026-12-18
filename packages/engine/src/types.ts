import type { SoundKit } from './sfx.ts';
import type { Noise } from './noise.ts';

export type Pt = [number, number];
/** Points with the total person area (in mask cells) attached, see FrameState.band(). */
export type BandPts = Pt[] & { area: number };

/** MediaPipe-style normalised landmark (x, y in 0..1 of the frame). */
export interface Landmark { x: number; y: number; z?: number }
export type Hand = Landmark[];

export interface Box { x: number; y: number; w: number; h: number }

/** Everything an effect can read about the current frame. Coordinates are output pixels. */
export interface FrameState {
  w: number; h: number;
  /** h / 720: scale every size by it so effects look the same at any resolution. */
  unit: number;
  dt: number; now: number;
  maskLow: Float32Array; lw: number; lh: number;
  maskArea: number;
  maskAt(x: number, y: number): number;
  centroid(): Pt;
  samplePoints(n: number, thr?: number): Pt[];
  edgePoints(n: number): Pt[];
  band(noise: Noise, lo: number, hi: number): BandPts;
  hands: Hand[];
  handPx(hand: Hand, i: number): Pt;
  /** Rough face box estimated from the person mask (mask cells -> px), null when nobody is in frame. */
  faceBox: Box | null;
}

/** Compositor uniforms. Every field is optional; defaults leave the video untouched. */
export interface Uniforms {
  /** 0 normal; 1 dissolve-out (visible where noise > d); 2 dissolve-in (noise < d); 3/4 wipe by row (d = y px). */
  visMode?: 0 | 1 | 2 | 3 | 4;
  d?: number; edge?: number; noise?: Noise | null;
  /** Person visibility multiplier (0 = gone). */
  alpha?: number;
  /** Person -> black silhouette. */
  dark?: number;
  desat?: number; globalDark?: number; flash?: number;
  /** Glitch tools: pixelate (px), RGB split (px), row tearing, scanlines. */
  pixel?: number; split?: number; slice?: number; scan?: number;
  /** Refraction shimmer of the plate inside the silhouette. */
  cloak?: number;
  tint?: RGBA; personTint?: RGBA; edgeGlow?: RGBA; burn?: RGBA;
}
export type RGBA = [number, number, number, number];

export type Mode = 'vanish' | 'appear';

/** Takes you out of / brings you back into the shot. */
export interface TransitionEffect {
  kind: 'transition';
  name: string;
  label: string;
  /** Durations in seconds. */
  vanish: number; appear: number;
  start(mode: Mode, s: FrameState): void;
  /** t runs 0..1 over the duration. */
  update(t: number, mode: Mode, s: FrameState): Uniforms;
  draw(ctx: CanvasRenderingContext2D, t: number, mode: Mode, s: FrameState): void;
  /** Leftover particles after the transition ended. Return false when nothing is left. */
  tailUpdate?(s: FrameState): boolean;
  tailDraw?(ctx: CanvasRenderingContext2D, s: FrameState): void;
  /** Optional sound, scheduled once when the transition starts (seconds = its duration). */
  sound?(kit: SoundKit, mode: Mode, seconds: number): void;
}

/** Draws on the live shot, toggled on/off (phase 3: summon, aura, eye glow...). */
export interface OverlayEffect {
  kind: 'overlay';
  name: string;
  label: string;
  active: boolean;
  visible(s: FrameState): boolean;
  onToggle?(s: FrameState): void;
  update(s: FrameState): Uniforms | null;
  draw(ctx: CanvasRenderingContext2D, s: FrameState): void;
}

export type Effect = TransitionEffect | OverlayEffect;
export type EffectFactory = (opts: Record<string, unknown>) => Omit<TransitionEffect, 'name'> | Omit<OverlayEffect, 'name'>;
