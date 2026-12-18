/* Vector sprites (unit size, pointing +x) drawn with Canvas2D. */

type P2D = Path2D | null;

function crowOutline(spread: number): Path2D {
  const sp = spread;
  const half: [number, number][] = [[0.95, 0], [0.82, -0.07], [0.62, -0.1], [0.42, -0.13], [0.36, -0.45 * sp], [0.2, -0.95 * sp], [-0.05, -1.45 * sp],
    [-0.28, -1.75 * sp], [-0.33, -1.5 * sp], [-0.45, -1.42 * sp], [-0.42, -1.15 * sp], [-0.55, -1.05 * sp], [-0.48, -0.8 * sp],
    [-0.58, -0.6 * sp], [-0.45, -0.32 * sp], [-0.5, -0.12], [-0.85, -0.12], [-1.15, -0.26], [-1.22, -0.1]];
  const pts = half.concat([[-1.18, 0]], half.slice(1).reverse().map(([x, y]) => [x, -y] as [number, number]));
  const p = new Path2D();
  p.moveTo(pts[0][0], pts[0][1]);
  for (const [x, y] of pts.slice(1)) p.lineTo(x, y);
  p.closePath();
  return p;
}

// Path2D only exists in browsers; keep this module importable from unit tests.
const hasPath = typeof Path2D !== 'undefined';
const lazy = <T>(f: () => T): (() => T) => { let v: T | undefined; return () => (v ??= f()); };

/** 8 wing-flap frames, wings folded -> spread. */
export const crowFrames = lazy(() => (hasPath ? Array.from({ length: 8 }, (_, i) => crowOutline(0.3 + (0.7 * i) / 7)) : []));
export const shapes = lazy((): Record<'feather' | 'square' | 'dot', P2D> => {
  if (!hasPath) return { feather: null, square: null, dot: null };
  const feather = new Path2D(); feather.ellipse(0, 0, 1, 0.22, 0, 0, Math.PI * 2);
  const square = new Path2D(); square.rect(-0.5, -0.5, 1, 1);
  const dot = new Path2D(); dot.arc(0, 0, 0.5, 0, Math.PI * 2);
  return { feather, square, dot };
});
