/* Synthetic hand landmarks for classifier tests. Coordinates are normalised (0..1) like MediaPipe. */
import type { Box, Hand } from '../../packages/engine/src/index.ts';

export const ASPECT = 16 / 9;

export interface HandSpec {
  /** Wrist position (normalised). */
  wx: number; wy: number;
  /** Palm length (wrist -> middle knuckle) as a fraction of frame height. */
  size?: number;
  /** Degrees from straight up (+ = leaning right in the image). */
  tilt?: number;
  /** index, middle, ring, pinky extended: '1100' = V. */
  fingers: string;
}

/** Builds 21 landmarks: wrist, thumb 1-4, index 5-8, middle 9-12, ring 13-16, pinky 17-20. */
export function hand({ wx, wy, size = 0.12, tilt = 0, fingers }: HandSpec): Hand {
  const a = (tilt * Math.PI) / 180;
  // local frame: up = (sin a, -cos a), right = (cos a, sin a); x is divided by aspect so distances are isotropic
  const pt = (along: number, side: number) => ({
    x: wx + (Math.sin(a) * along + Math.cos(a) * side) * size / ASPECT,
    y: wy + (-Math.cos(a) * along + Math.sin(a) * side) * size,
  });
  const out: Hand = [pt(0, 0)];
  // thumb, tucked along the side
  out.push(pt(0.3, -0.35), pt(0.55, -0.55), pt(0.75, -0.6), pt(0.9, -0.6));
  const sides = [-0.25, 0, 0.2, 0.38];   // middle finger on the hand's axis
  for (let f = 0; f < 4; f++) {
    const s = sides[f];
    if (fingers[f] === '1') out.push(pt(1, s), pt(1.35, s), pt(1.6, s), pt(1.85, s));
    else out.push(pt(1, s), pt(1.3, s), pt(1.05, s * 0.9), pt(0.85, s * 0.8));   // curled: tip folds back toward the wrist
  }
  return out;
}

/** A face box like the one estimated from the reference clip. */
export const FACE: Box = { x: 0.43, y: 0.28, w: 0.19, h: 0.47 };
