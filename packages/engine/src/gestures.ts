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

/** Max lean from vertical for a deliberate sign (the phantom "hand" on the sweater sits at 40-60 deg). */
export const MAX_TILT = 35;
const upright = (h: Hand, aspect: number) => Math.abs(handTilt(h, aspect)) <= MAX_TILT;
/** Fingers (PIP..tip of index-pinky) inside the frame. The wrist may be cut off: people sit close to laptop cameras. */
const FINGER_PTS = [6, 7, 8, 10, 11, 12, 14, 15, 16, 18, 19, 20];
const fingersInFrame = (h: Hand) => FINGER_PTS.every((i) => h[i].x > 0.005 && h[i].x < 0.995 && h[i].y > 0.005 && h[i].y < 0.995);
const extendedCount = (h: Hand, aspect: number) => [...fingerKey(h, aspect)].filter((c) => c === '1').length;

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

/** Why a hand was rejected for "palms together", or null if it qualifies. */
function chestReject(h: Hand, aspect: number, face: Box | null): string | null {
  if (!face) return 'no person in frame';
  if (!upright(h, aspect)) return `tilted ${Math.round(handTilt(h, aspect))}°`;
  const hx = (h[0].x + h[9].x) / 2, fx = face.x + face.w / 2;
  if (Math.abs(hx - fx) >= 0.6 * face.w) return 'not under the face';
  if (h[0].y <= face.y + face.h) return 'wrist above the chin';
  if (h[9].y <= face.y + 0.8 * face.h) return 'knuckles at the face';
  if (extendedCount(h, aspect) < 2) return 'fingers curled (fist / chin rest)';
  return null;
}

/**
 * Upright hand in front of the chest, under the head: palms pressed together. With the hands
 * overlapping, the landmarker usually reports ONE hand with flickering finger states, so any 2+
 * extended fingers count (a fist or a chin rest does not).
 */
export function atChestCentre(h: Hand, aspect: number, face: Box | null): boolean {
  return chestReject(h, aspect, face) === null;
}

export interface HandReport {
  key: string;
  tilt: number;
  /** One-hand sign this hand makes (before zone checks). */
  sign: Gesture | null;
  /** Counts as palms together. */
  chest: boolean;
  /** What this hand ended up as, if anything. */
  gesture: Gesture | null;
  /** Why it did not count (for the debug overlay). */
  reason: string;
}

export interface Analysis { gesture: Gesture | null; hands: HandReport[] }

/**
 * Classify the current hands and say why. Rules, in order:
 *  1. hands_together: two upright hands with index tips and wrists together at chest centre, or one
 *     upright hand at chest centre with 2+ fingers extended
 *  2. one-hand signs: upright (<= 35 deg), fingers in frame, wrist below the nose, not on the face,
 *     and not at chest centre (that is rule 1)
 */
export function analyzeHands(hands: Hand[], aspect: number, face: Box | null = null): Analysis {
  const reports: HandReport[] = hands.map((h) => {
    const r = chestReject(h, aspect, face);
    return { key: fingerKey(h, aspect), tilt: Math.round(handTilt(h, aspect)), sign: classifyHand(h, aspect), chest: r === null, gesture: null, reason: r ?? '' };
  });
  let gesture: Gesture | null = null;
  if (hands.length >= 2) {
    const [a, b] = hands;
    // both upright and centred: two detections of the same hand in a corner are also "together"
    const mid: Hand = a.map((p, i) => ({ x: (p.x + b[i].x) / 2, y: (p.y + b[i].y) / 2 }));
    if (isHandsTogether(a, b, aspect) && upright(a, aspect) && upright(b, aspect) && face && Math.abs((mid[0].x + mid[9].x) / 2 - (face.x + face.w / 2)) < 0.6 * face.w && inZone(mid, face, true)) {
      gesture = 'hands_together';
      reports[0].gesture = reports[1].gesture = gesture;
    }
  }
  if (!gesture) {
    const i = reports.findIndex((r) => r.chest);
    if (i >= 0) { gesture = 'hands_together'; reports[i].gesture = gesture; }
  }
  for (const [i, h] of hands.entries()) {
    const r = reports[i];
    if (r.gesture) continue;
    if (!r.sign) { r.reason = `no sign (fingers ${r.key})`; continue; }
    if (gesture) { r.reason = 'other hand already counts'; continue; }
    if (r.chest || (face && Math.abs((h[0].x + h[9].x) / 2 - (face.x + face.w / 2)) < 0.6 * face.w && h[0].y > face.y + face.h && upright(h, aspect)))
      { r.reason = 'in front of the chest: reads as palms together'; continue; }
    if (!upright(h, aspect)) { r.reason = `tilted ${r.tilt}° (max ${MAX_TILT})`; continue; }
    if (!fingersInFrame(h)) { r.reason = 'fingers out of frame'; continue; }
    if (face && h[0].y < noseLine(face)) { r.reason = 'wrist above the nose line'; continue; }
    if (!inZone(h, face, false)) { r.reason = 'on the face'; continue; }
    r.gesture = gesture = r.sign;
    r.reason = '';
  }
  return { gesture, hands: reports };
}

/** Classify the current hands (see analyzeHands). Returns null when nothing (in zone) matches. */
export function classify(hands: Hand[], aspect: number, face: Box | null = null): Gesture | null {
  return analyzeHands(hands, aspect, face).gesture;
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
