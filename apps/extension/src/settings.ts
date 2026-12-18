/* Extension settings: stored in chrome.storage.sync (popup), passed to the page by the bridge. */
import type { SoundMode } from '@stagefx/engine';

export interface Settings {
  /** Master switch: off = no StageFX Camera in the list, nothing touched. */
  enabled: boolean;
  /** Use StageFX for every camera request, not only when "StageFX Camera" is picked. */
  alwaysOn: boolean;
  /** Effect that palms-together plays. */
  armed: string;
  /** Sound effects: off, only you, or mixed into your microphone so the call hears them. */
  sound: SoundMode;
  /** Recognise hand gestures (off = panel buttons and hotkeys only). */
  gestures: boolean;
}

export const DEFAULTS: Settings & Record<string, unknown> = { enabled: true, alwaysOn: false, armed: 'crows', sound: 'everyone', gestures: true };
export const EFFECTS = ['crows', 'storm', 'glitch', 'ash', 'teleport'];

/** Keep only known keys with valid values (the page can post messages too). */
export function clean(x: unknown): Settings {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const s = { ...DEFAULTS };
  if (typeof o.enabled === 'boolean') s.enabled = o.enabled;
  if (typeof o.alwaysOn === 'boolean') s.alwaysOn = o.alwaysOn;
  if (typeof o.gestures === 'boolean') s.gestures = o.gestures;
  if (typeof o.armed === 'string' && EFFECTS.includes(o.armed)) s.armed = o.armed;
  if (o.sound === 'off' || o.sound === 'me' || o.sound === 'everyone') s.sound = o.sound;
  return s;
}

/** Message types between the isolated bridge and the page-world hook (window.postMessage). */
export const MSG_SETTINGS = 'stagefx:settings';
export const MSG_SAVE = 'stagefx:save';
export const MSG_COMMAND = 'stagefx:command';

/** Keyboard commands (chrome://extensions/shortcuts). vanish = the armed effect; fx-<name> = that effect. */
export const COMMANDS = ['vanish', 'panic', ...EFFECTS.map((e) => `fx-${e}`)];
