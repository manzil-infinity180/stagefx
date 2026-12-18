/* StageFX engine: public API. Importing this registers the built-in effects. */
import './effects/index.ts';   // first, so registration order = panel order (crows, storm, glitch)
export * from './types.ts';
export * from './util.ts';
export { makeNoise, noiseAt, type Noise, type NoiseKind } from './noise.ts';
export { Particles, drawSprites, PARTICLE_BUDGET, type Particle, type ParticleKind, type Sprite } from './particles.ts';
export { register, registered, create } from './registry.ts';
export { Engine, DEFAULT_BINDINGS, type Action, type Binding, type State, type EngineOptions } from './engine.ts';
export { Frame, type FrameSource } from './frame.ts';
export { analyzeHands, MAX_TILT, type Analysis, type HandReport } from './gestures.ts';
export { classify, classifyHand, fingerKey, faceBoxFromMask, inZone, noseLine, handTilt, atChestCentre, isHandsTogether, GestureTrigger, GESTURES, type Gesture } from './gestures.ts';
export { Sfx, SOUND_MODES, renderSound, type SoundKit, type SoundMode } from './sfx.ts';
export { Pipeline, type PipelineOptions, type Status, type Snapshot, type Timings } from './pipeline.ts';
export { Vision, detectMaskChannel, remapMask } from './vision.ts';
export { Compositor, DEFAULT_UNIFORMS } from './compositor.ts';
export { drawBolt, boltPath } from './effects/storm.ts';
