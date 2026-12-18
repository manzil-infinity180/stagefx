/* Gesture recognition: rules on hand landmarks + a gesture zone + a hold/cooldown trigger.
 * Pure functions, no DOM: unit-tested against landmark fixtures. */
import type { Box, Hand } from './types.ts';

export type Gesture = 'hands_together' | 'v_sign' | 'rock' | 'point_up' | 'point' | 'open_palm' | 'fist';
export const GESTURES: Gesture[] = ['hands_together', 'v_sign', 'rock', 'point_up', 'point', 'open_palm', 'fist'];
export const TWO_HAND: ReadonlySet<Gesture> = new Set(['hands_together']);

/** [tip, pip] landmark indices for index, middle, ring, pinky. */
const FINGERS: [number, number][] = [[8, 6], [12, 10], [16, 14], [20, 18]];

const dist = (aspect: number) => (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

/** "1100" style key: which of index/middle/ring/pinky are extended (tip-to-wrist > 1.15 x pip-to-wrist). */
export function fingerKey(h: Hand, aspect: number): string {
  const D = dist(aspect);
  return FINGERS.map(([t, p]) => (D(h[t], h[0]) > D(h[p], h[0]) * 1.15 ? '1' : '0')).join('');
}

/** Single-hand gesture from finger states, ignoring the zone. */
export function classifyHand(h: Hand, aspect: number): Gesture | null {
  switch (fingerKey(h, aspect)) {
    case '1100': return 'v_sign';
    case '1000': return h[8].y < h[5].y - 0.05 ? 'point_up' : 'point';
    case '1001': return 'rock';
    case '1111': return 'open_palm';
    case '0000': return 'fist';
    default: return null;
  }
}

export function isHandsTogether(a: Hand, b: Hand, aspect: number): boolean {
  const D = dist(aspect);
  return D(a[8], b[8]) < 0.1 && D(a[0], b[0]) < 0.25;
}

/**
 * Rough face box from the low-res person mask (normalised 0..1 coords), or null if nobody is there.
 * Walks down from the top of the silhouette measuring the run width through the head centre. The
 * head width is only learned over the top of the head (rows above ~0.9 x width), so wide shoulders
 * further down cannot inflate it; it stops where the run gets 1.3x wider (shoulders) or at 1.4 x width.
 */
export function faceBoxFromMask(mask: Float32Array, lw: number, lh: number): Box | null {
  const on = (x: number, y: number) => mask[y * lw + x] > 0.5;
  let yTop = -1;
  for (let y = 0; y < lh && yTop < 0; y++) {
    let n = 0;
    for (let x = 0; x < lw; x++) if (on(x, y)) n++;
    if (n >= 2) yTop = y;
  }
  if (yTop < 0) return null;
  // head centre: mean x of the first few rows
  let sx = 0, n = 0;
  for (let y = yTop; y < Math.min(lh, yTop + 3); y++) for (let x = 0; x < lw; x++) if (on(x, y)) { sx += x; n++; }
  let cx = Math.round(sx / Math.max(1, n));
  let wHead = 0, yEnd = yTop, cHead = cx;
  for (let y = yTop; y < lh; y++) {
    if (!on(cx, y)) {   // re-centre on the nearest masked cell
      let best = -1;
      for (let d = 1; d < lw / 8 && best < 0; d++) { if (cx - d >= 0 && on(cx - d, y)) best = cx - d; else if (cx + d < lw && on(cx + d, y)) best = cx + d; }
      if (best < 0) break;
      cx = best;
    }
    let l = cx, r = cx;
    while (l > 0 && on(l - 1, y)) l--;
    while (r < lw - 1 && on(r + 1, y)) r++;
    const w = r - l + 1, depth = y - yTop;
    if (depth >= 3 && w > 1.3 * wHead) break;          // shoulders (or an arm) start here
    if (depth > 1.4 * Math.max(wHead, 3)) break;       // a head is not taller than ~1.4x its width
    if (depth < 0.9 * Math.max(wHead, 3) && w >= wHead) { wHead = w; cHead = (l + r) / 2; }
    yEnd = y;
    cx = Math.round((l + r) / 2);
  }
  const h = yEnd - yTop + 1;
  return { x: (cHead + 0.5 - wHead / 2) / lw, y: yTop / lh, w: wHead / lw, h: h / lh };
}

/** Nose line (normalised y) for a face box. */
export const noseLine = (f: Box): number => f.y + 0.62 * f.h;

function handBox(h: Hand): Box {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const p of h) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Angle (deg) of wrist -> middle-finger knuckle from straight up; 0 = upright hand, +-90 = sideways. */
export function handTilt(h: Hand, aspect: number): number {
  return (Math.atan2((h[9].x - h[0].x) * aspect, -(h[9].y - h[0].y)) * 180) / Math.PI;
}

const MAX_TILT = 35;
const upright = (h: Hand, aspect: number) => Math.abs(handTilt(h, aspect)) <= MAX_TILT;
const fullyInFrame = (h: Hand) => h.every((p) => p.x > 0.01 && p.x < 0.99 && p.y > 0.01 && p.y < 0.99);

/**
 * Gesture zone (section 9): the wrist must be below the nose line, and for one-hand gestures the
 * hand must not sit on the face (lesson: a hand on the chin was read as "point up").
 */
export function inZone(h: Hand, face: Box | null, twoHand: boolean): boolean {
  if (!face) return true;
  if (h[0].y < noseLine(face)) return false;
  if (twoHand) return true;
  const b = handBox(h), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  if (cx > face.x && cx < face.x + face.w && cy > face.y && cy < face.y + face.h) return false;
  const ox = Math.max(0, Math.min(b.x + b.w, face.x + face.w) - Math.max(b.x, face.x));
  const oy = Math.max(0, Math.min(b.y + b.h, face.y + face.h) - Math.max(b.y, face.y));
  return (ox * oy) / Math.max(1e-6, b.w * b.h) < 0.3;
}

/**
 * Upright hand in front of the chest, under the head: palms pressed together. With the hands
 * overlapping, the landmarker usually reports ONE hand with flickering finger states, so finger
 * states are ignored here (measured on the reference clip).
 */
export function atChestCentre(h: Hand, aspect: number, face: Box | null): boolean {
  if (!face || !upright(h, aspect) || !inZone(h, face, true)) return false;
  const hx = (h[0].x + h[9].x) / 2, fx = face.x + face.w / 2;
  return Math.abs(hx - fx) < 0.6 * face.w && h[0].y > face.y + face.h;
}

/**
 * Classify the current hands. Returns null when nothing (in zone) matches.
 *  1. hands_together: two upright hands with index tips and wrists together at chest centre, or one
 *     upright hand at chest centre
 *  2. one-hand signs: upright, fully in frame, in zone and NOT at chest centre (that is rule 1)
 */
export function classify(hands: Hand[], aspect: number, face: Box | null = null): Gesture | null {
  if (hands.length >= 2) {
    const [a, b] = hands;
    // both upright and centred: two detections of the same hand in a corner are also "together"
    const mid: Hand = a.map((p, i) => ({ x: (p.x + b[i].x) / 2, y: (p.y + b[i].y) / 2 }));
    if (isHandsTogether(a, b, aspect) && upright(a, aspect) && upright(b, aspect) && atChestCentre(mid, aspect, face)) return 'hands_together';
  }
  if (hands.some((h) => atChestCentre(h, aspect, face))) return 'hands_together';
  for (const h of hands) {
    if (!upright(h, aspect) || !fullyInFrame(h)) continue;
    const g = classifyHand(h, aspect);
    if (g && inZone(h, face, false)) return g;
  }
  return null;
}

/**
 * Turns a per-frame gesture stream into discrete triggers: hold `hold` seconds, then fire once;
 * the hand must release (gesture changes) before it fires again; `cooldown` between any two fires.
 * Short dropouts (< `gap` s: the landmarker loses overlapping hands for up to ~0.35 s on the
 * reference clip) don't count as a release; it only fires on a frame with a real detection.
 */
export class GestureTrigger {
  cur: Gesture | null = null;
  since = 0;
  fired = false;
  last = -Infinity;
  private seen = -Infinity;
  hold: number; cooldown: number; gap: number;
  constructor(hold = 0.6, cooldown = 1.2, gap = 0.5) { this.hold = hold; this.cooldown = cooldown; this.gap = gap; }

  update(g: Gesture | null, now: number): Gesture | null {
    const real = g !== null;
    if (real) this.seen = now;   // only real detections count as "seen"
    else if (this.cur !== null && now - this.seen < this.gap) g = this.cur;
    if (g !== this.cur) { this.cur = g; this.since = now; this.fired = false; return null; }
    if (g && real && !this.fired && now - this.since >= this.hold && now - this.last >= this.cooldown) {
      this.fired = true;
      this.last = now;
      return g;
    }
    return null;
  }

  /** 0..1 while a gesture is being held (for the progress ring in the panel). */
  progress(now: number): number {
    if (!this.cur || this.fired || now - this.last < this.cooldown) return 0;
    return Math.min(1, (now - this.since) / this.hold);
  }

  reset(): void { this.cur = null; this.fired = false; }
}
