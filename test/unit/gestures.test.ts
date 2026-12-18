import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  GestureTrigger, atChestCentre, classify, classifyHand, faceBoxFromMask, fingerKey, handTilt, inZone, noseLine, type Gesture, type Hand,
} from '../../packages/engine/src/index.ts';
import { ASPECT, FACE, hand } from './hands.ts';

const fixture = (f: string) => JSON.parse(readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8'));

// ----------------------------------------------------------------------------- finger rules
describe('finger states', () => {
  it.each([
    ['1100', 'v_sign'], ['1001', 'rock'], ['1111', 'open_palm'], ['0000', 'fist'], ['1000', 'point_up'],
  ] as const)('%s -> %s', (fingers, g) => {
    const h = hand({ wx: 0.8, wy: 0.85, fingers });
    expect(fingerKey(h, ASPECT)).toBe(fingers);
    expect(classifyHand(h, ASPECT)).toBe(g);
  });

  it('a pointing finger held sideways is "point", not "point up"', () => {
    expect(classifyHand(hand({ wx: 0.8, wy: 0.8, fingers: '1000', tilt: 90 }), ASPECT)).toBe('point');
  });

  it('measures tilt from vertical', () => {
    expect(handTilt(hand({ wx: 0.5, wy: 0.8, fingers: '1111' }), ASPECT)).toBeCloseTo(0, 5);
    expect(handTilt(hand({ wx: 0.5, wy: 0.8, fingers: '1111', tilt: 30 }), ASPECT)).toBeCloseTo(30, 5);
  });
});

// ----------------------------------------------------------------------------- classify + zone (synthetic)
describe('classify with gesture zone', () => {
  const beside = { wx: 0.78, wy: 0.86 };       // to the side of the body, chest height
  const chest = { wx: 0.535, wy: 0.88 };       // under the head, chest height

  it('one-hand signs beside the body', () => {
    expect(classify([hand({ ...beside, fingers: '1100' })], ASPECT, FACE)).toBe('v_sign');
    expect(classify([hand({ ...beside, fingers: '1001' })], ASPECT, FACE)).toBe('rock');
    expect(classify([hand({ ...beside, fingers: '0000' })], ASPECT, FACE)).toBe('fist');
  });

  it('palms together at the chest (seen as one hand, any finger states)', () => {
    for (const fingers of ['1111', '1100', '0111', '1001'])
      expect(classify([hand({ ...chest, fingers, tilt: -12 })], ASPECT, FACE)).toBe('hands_together');
  });

  it('a fist or chin rest at the chest is not palms together', () => {
    for (const fingers of ['0000', '1000'])
      expect(classify([hand({ ...chest, fingers, tilt: -12 })], ASPECT, FACE)).toBeNull();
  });

  it('palms together at the chest seen as two hands', () => {
    const a = hand({ wx: 0.525, wy: 0.88, fingers: '1111', tilt: 10 }), b = hand({ wx: 0.55, wy: 0.88, fingers: '1111', tilt: -10 });
    expect(classify([a, b], ASPECT, FACE)).toBe('hands_together');
  });

  it('works without a face box for clear two-hand input? no: zone needs a person', () => {
    expect(atChestCentre(hand({ ...chest, fingers: '1111' }), ASPECT, null)).toBe(false);
  });

  // near misses (section 9: "hand on chin, waving, typing")
  it('near miss: hand on the chin is not "point up"', () => {
    const h = hand({ wx: 0.54, wy: 0.66, size: 0.1, fingers: '1000', tilt: -10 });   // index finger up on the face
    expect(inZone(h, FACE, false)).toBe(false);
    expect(classify([h], ASPECT, FACE)).toBeNull();
  });

  it('near miss: V sign held up next to the face', () => {
    expect(classify([hand({ wx: 0.66, wy: 0.5, fingers: '1100' })], ASPECT, FACE)).toBeNull();
  });

  it('near miss: waving (open palm raised above the nose line)', () => {
    for (const tilt of [-25, 0, 25]) expect(classify([hand({ wx: 0.75, wy: 0.45, fingers: '1111', tilt })], ASPECT, FACE)).toBeNull();
  });

  it('near miss: typing (hands flat and low, pointing at the screen)', () => {
    const l = hand({ wx: 0.35, wy: 0.97, fingers: '0000', tilt: 75 }), r = hand({ wx: 0.7, wy: 0.97, fingers: '1000', tilt: -80 });
    expect(classify([l, r], ASPECT, FACE)).toBeNull();
  });

  it('near miss: tilted hand resting in a corner, detected twice', () => {
    const a = hand({ wx: 0.24, wy: 0.78, fingers: '1001', tilt: -40 }), b = hand({ wx: 0.245, wy: 0.785, fingers: '1011', tilt: -44 });
    expect(classify([a, b], ASPECT, FACE)).toBeNull();
  });

  it('near miss: fingers out of frame', () => {
    expect(classify([hand({ wx: 0.99, wy: 0.9, fingers: '1100' })], ASPECT, FACE)).toBeNull();
  });

  it('close framing: wrist below the bottom edge still counts if the fingers are in frame', () => {
    expect(classify([hand({ wx: 0.8, wy: 1.02, fingers: '1100' })], ASPECT, FACE)).toBe('v_sign');
  });

  it('nose line is inside the face box', () => {
    const y = noseLine(FACE);
    expect(y).toBeGreaterThan(FACE.y + FACE.h / 2);
    expect(y).toBeLessThan(FACE.y + FACE.h);
  });
});

// ----------------------------------------------------------------------------- face box from the mask
describe('faceBoxFromMask', () => {
  it('returns null for an empty mask', () => {
    expect(faceBoxFromMask(new Float32Array(128 * 72), 128, 72)).toBeNull();
  });

  it('finds the head of a synthetic head-and-shoulders silhouette', () => {
    const lw = 128, lh = 72, m = new Float32Array(lw * lh);
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      const head = ((x - 64) / 12) ** 2 + ((y - 26) / 15) ** 2 < 1;            // head: 24 wide, rows 11..41
      const neck = y >= 38 && y < 46 && Math.abs(x - 64) < 7;
      const shoulders = y >= 46 && Math.abs(x - 64) < 20 + (y - 46) * 2;      // widening gradually
      if (head || neck || shoulders) m[y * lw + x] = 1;
    }
    const f = faceBoxFromMask(m, lw, lh)!;
    expect(f.x * lw + (f.w * lw) / 2).toBeCloseTo(64.5, 0);
    expect(f.w * lw).toBeGreaterThan(20);
    expect(f.w * lw).toBeLessThan(28);
    expect(f.y * lh).toBe(12);   // first row with >= 2 cells
    expect((f.y + f.h) * lh).toBeLessThan(48);
  });

  it('finds the head on real masks from the reference clip (not the shoulders)', () => {
    const masks: { t: number; lw: number; lh: number; data: number[] }[] = fixture('reference_masks.json');
    expect(masks.length).toBeGreaterThan(0);
    for (const k of masks) {
      const f = faceBoxFromMask(Float32Array.from(k.data, (v) => v / 255), k.lw, k.lh)!;
      expect(f, `t=${k.t}`).not.toBeNull();
      expect(f.x + f.w / 2, `centre t=${k.t}`).toBeGreaterThan(0.42);
      expect(f.x + f.w / 2, `centre t=${k.t}`).toBeLessThan(0.62);
      expect(f.w, `width t=${k.t}`).toBeLessThan(0.3);
      expect(noseLine(f), `nose t=${k.t}`).toBeLessThan(0.7);
    }
  });
});

// ----------------------------------------------------------------------------- trigger timing
describe('GestureTrigger', () => {
  /** Feed a gesture stream sampled every dt seconds; returns [time, gesture] of every fire. */
  const run = (tr: GestureTrigger, stream: (t: number) => Gesture | null, until: number, dt = 1 / 30) => {
    const fires: [number, Gesture][] = [];
    for (let t = 0; t <= until + 1e-9; t += dt) { const g = tr.update(stream(t), t); if (g) fires.push([t, g]); }
    return fires;
  };

  it('fires once after holding 0.6 s', () => {
    const fires = run(new GestureTrigger(), (t) => (t >= 1 ? 'hands_together' : null), 4);
    expect(fires).toHaveLength(1);
    expect(fires[0][0]).toBeGreaterThanOrEqual(1.6 - 1e-6);
    expect(fires[0][0]).toBeLessThan(1.7);
  });

  it('a dropout longer than the gap is a release', () => {
    expect(run(new GestureTrigger(), (t) => (t >= 1 && !(t > 1.2 && t < 1.8) ? 'v_sign' : null), 2.2)).toHaveLength(0);
  });

  it('does not fire for a short hold', () => {
    expect(run(new GestureTrigger(), (t) => (t >= 1 && t < 1.5 ? 'v_sign' : null), 4)).toHaveLength(0);
  });

  it('must release before firing again', () => {
    // held 1-3 s (fires once), released 0.8 s (longer than the 0.5 s dropout tolerance), held again
    const fires = run(new GestureTrigger(), (t) => (t >= 1 && t < 3 ? 'rock' : t >= 3.8 && t < 5.5 ? 'rock' : null), 6);
    expect(fires).toHaveLength(2);
    expect(fires[0][0]).toBeCloseTo(1.6, 1);
    expect(fires[1][0]).toBeGreaterThanOrEqual(4.4); // 3.8 + 0.6, on the next 30 fps sample
    expect(fires[1][0]).toBeLessThan(4.5);
  });

  it('honours the cooldown between different gestures', () => {
    const fires = run(new GestureTrigger(), (t) => (t >= 1 && t < 1.65 ? 'rock' : t >= 1.65 ? 'v_sign' : null), 4);
    expect(fires).toHaveLength(2);
    expect(fires[1][0] - fires[0][0]).toBeGreaterThanOrEqual(1.2 - 1e-6);
  });

  it('tolerates short detection dropouts while holding', () => {
    const fires = run(new GestureTrigger(), (t) => (t >= 1 && !(t > 1.2 && t < 1.55) ? 'hands_together' : null), 3);
    expect(fires).toHaveLength(1);
    expect(fires[0][0]).toBeLessThan(1.7);
  });

  it('regression: a single blip followed by nothing never fires (gap must not refresh itself)', () => {
    expect(run(new GestureTrigger(), (t) => (Math.abs(t - 1) < 0.02 ? 'hands_together' : null), 4)).toHaveLength(0);
  });

  it('reports hold progress for the panel ring', () => {
    const tr = new GestureTrigger();
    tr.update('fist', 0); tr.update('fist', 0.3);
    expect(tr.progress(0.3)).toBeCloseTo(0.5);
  });
});

// ----------------------------------------------------------------------------- recorded fixtures (real footage)
describe('reference clip landmarks (recorded with RECORD_FIXTURES=1 npm run test:e2e)', () => {
  const { aspect, samples } = fixture('reference_clip.json') as { aspect: number; samples: { t: number; hands: Hand[]; face: never }[] };
  // clip script (scripts/make-fakecam.sh): palms fully together at ~10.6-12.9 s and ~19.5-21.9 s
  const pray = (t: number) => (t > 10.6 && t < 12.9) || (t > 19.5 && t < 21.9);
  const transition = (t: number) => (t > 10.1 && t < 13.5) || (t > 19.1 && t < 22.5);
  const label = (s: (typeof samples)[number]) => classify(s.hands, aspect, s.face);

  it('has samples in both gesture windows', () => {
    expect(samples.filter((s) => pray(s.t) && s.hands.length).length).toBeGreaterThan(20);
  });

  it('recognises palms together in most hand detections of the gesture windows', () => {
    const inWin = samples.filter((s) => pray(s.t) && s.hands.length);
    const hits = inWin.filter((s) => label(s) === 'hands_together').length;
    expect(hits / inWin.length).toBeGreaterThan(0.8);
  });

  it('never reads a one-hand sign during idle footage (arm swings, hand on the sweater)', () => {
    const idle = samples.filter((s) => !transition(s.t) && s.hands.length);
    expect(idle.length).toBeGreaterThan(5);
    const bad = idle.map((s) => [s.t, label(s)]).filter(([, g]) => g && g !== 'hands_together');
    expect(bad).toEqual([]);
  });

  it('replayed through the trigger: fires exactly once per gesture window and nowhere else', () => {
    const tr = new GestureTrigger(), fires: number[] = [];
    let last: Hand[] = [];
    for (const s of samples) {
      if (s.hands !== undefined) last = s.hands;
      if (tr.update(classify(last, aspect, s.face), s.t)) fires.push(s.t);
    }
    expect(fires).toHaveLength(2);
    expect(transition(fires[0]) && fires[0] < 15).toBe(true);
    expect(transition(fires[1]) && fires[1] > 15).toBe(true);
  });
});
