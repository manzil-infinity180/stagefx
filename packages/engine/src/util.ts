export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
/** 0 before a, 1 after b, linear in between. */
export const seg = (t: number, a: number, b: number): number => (b <= a ? +(t >= a) : clamp01((t - a) / (b - a)));
export const smooth = (x: number): number => x * x * (3 - 2 * x);
/** Triangle pulse: 0 at a, 1 at p, 0 at b. */
export const pulse = (t: number, a: number, p: number, b: number): number =>
  t <= a || t >= b ? 0 : t < p ? (t - a) / (p - a) : (b - t) / (b - p);
export const rand = (a: number, b: number): number => a + Math.random() * (b - a);
export const gauss = (): number => {
  let u = 0;
  while (!u) u = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.2831853 * Math.random());
};
export const now = (): number => performance.now() / 1000;
