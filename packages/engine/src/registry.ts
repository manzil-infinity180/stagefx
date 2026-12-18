/* Effect registry: one file per effect, one register() call. Plugins call register() too. */
import type { Effect, EffectFactory } from './types.ts';

const factories = new Map<string, EffectFactory>();

export function register(name: string, factory: EffectFactory): void {
  factories.set(name, factory);
}

export function registered(): string[] { return [...factories.keys()]; }

export function create(name: string, opts: Record<string, unknown> = {}): Effect {
  const f = factories.get(name);
  if (!f) throw new Error(`unknown effect "${name}"`);
  const e = f(opts) as Effect;
  e.name = name;
  if (e.kind === 'overlay') e.active = false;
  return e;
}
