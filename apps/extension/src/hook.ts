/* Page world (runs inside Meet's own JavaScript, before Meet's scripts): adds a selectable
 * "StageFX Camera" (spec 4.1).
 *
 *   enumerateDevices()  -> the real devices + { deviceId: "stagefx", label: "StageFX Camera" }
 *   getUserMedia(video: stagefx) -> real camera -> Pipeline -> processed track (looks like a camera)
 *   getUserMedia(audio)          -> microphone + effect sounds mixed (if sound = everyone)
 *   anything else                -> untouched
 *
 * Every failure falls back to the real device: StageFX must never be the reason a call has no camera. */
import { Pipeline, Sfx } from '@stagefx/engine';
import { mountPanel } from '@stagefx/panel';
import { DEFAULTS, MSG_SAVE, MSG_SETTINGS, clean, type Settings } from './settings.ts';

export const DEVICE_ID = 'stagefx';
export const LABEL = 'StageFX Camera';
const REAL_KEY = 'stagefx-real-camera';

declare global {
  interface Window { __stagefx?: Pipeline; __stagefxHook?: { settings: Settings; sfx: Sfx } }
}

(function install() {
  const md = navigator.mediaDevices;
  if (!md || window.__stagefxHook) return;
  const root = document.documentElement;
  let settings: Settings = DEFAULTS;
  try { if (root.dataset.stagefxSettings) settings = clean(JSON.parse(root.dataset.stagefxSettings)); } catch { /* defaults */ }

  const sfx = new Sfx({ mode: settings.sound });
  window.__stagefxHook = { settings, sfx };
  let pipeline: Pipeline | null = null;
  let panel: ReturnType<typeof mountPanel> | null = null;

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.type !== MSG_SETTINGS) return;
    settings = clean(e.data.settings);
    window.__stagefxHook!.settings = settings;
    sfx.setMode(settings.sound);
    if (pipeline) { pipeline.setArmed(settings.armed); pipeline.opts.gestures = settings.gestures; }
  });
  const save = (patch: Partial<Settings>) => window.postMessage({ type: MSG_SAVE, patch }, location.origin);

  const origGUM = md.getUserMedia.bind(md);
  const origEnum = md.enumerateDevices.bind(md);

  // ---------------------------------------------------------------- the virtual device
  function fakeDevice(groupId: string): MediaDeviceInfo {
    const info = { deviceId: DEVICE_ID, groupId, kind: 'videoinput' as const, label: LABEL };
    const d = {
      ...info,
      toJSON: () => info,
      getCapabilities: () => ({ deviceId: DEVICE_ID, groupId, width: { min: 1, max: 1920 }, height: { min: 1, max: 1080 }, frameRate: { min: 1, max: 30 } }),
    };
    const proto = (window as unknown as { InputDeviceInfo?: { prototype: object } }).InputDeviceInfo?.prototype ?? MediaDeviceInfo.prototype;
    return Object.setPrototypeOf(d, proto) as MediaDeviceInfo;
  }

  md.enumerateDevices = async function enumerateDevices() {
    const list = await origEnum();
    if (!settings.enabled) return list;
    const cams = list.filter((d) => d.kind === 'videoinput');
    // before camera permission, labels are empty and so is ours (the page shows "Camera 2" etc.)
    return cams.length ? [...list, fakeDevice(DEVICE_ID)] : list;
  };

  // ---------------------------------------------------------------- getUserMedia
  type VC = boolean | MediaTrackConstraints | undefined;
  const ids = (v: ConstrainDOMString | undefined): string[] => {
    if (v == null) return [];
    if (typeof v === 'string') return [v];
    if (Array.isArray(v)) return v;
    const o = v as ConstrainDOMStringParameters;
    return [o.exact, o.ideal].flatMap((x) => (x == null ? [] : Array.isArray(x) ? x : [x]));
  };
  const asksStagefx = (v: VC) => !!v && typeof v === 'object' && ids(v.deviceId).includes(DEVICE_ID);
  const wantsStagefx = (v: VC) => !!v && (asksStagefx(v) || settings.alwaysOn);

  /** The real camera to use under StageFX: the last real one picked in this site, else the default. */
  function realVideo(v: VC): MediaTrackConstraints {
    const c: MediaTrackConstraints = typeof v === 'object' ? { ...v } : {};
    delete c.deviceId;
    delete c.groupId;
    const last = localStorage.getItem(REAL_KEY);
    if (last) c.deviceId = { ideal: last };
    return c;
  }
  function rememberReal(stream: MediaStream, v: VC): void {
    const id = stream.getVideoTracks()[0]?.getSettings().deviceId;
    if (id && v && typeof v === 'object' && v.deviceId) localStorage.setItem(REAL_KEY, id);
  }

  async function startPipeline(real: MediaStreamTrack): Promise<MediaStreamTrack> {
    if (pipeline) { pipeline.stop(); pipeline = null; }
    const base = root.dataset.stagefxBase;
    if (!base) throw new Error('extension base URL missing');
    const p = new Pipeline({ base, sfx, armed: settings.armed, gestures: settings.gestures });
    let out: MediaStreamTrack;
    try {
      out = await p.start(real);
      pipeline = p;
      window.__stagefx = p;
      disguise(out, real, p);
      if (!panel) panel = mountPanel(() => pipeline, { requireAltShift: true, soundModes: ['off', 'me', 'everyone'], onSound: (m) => save({ sound: m }) });
      p.onStatus((s) => panel?.update(s));
    } catch (e) {
      p.stop();   // never leave a half-started pipeline (and its camera) running
      if (pipeline === p) { pipeline = null; window.__stagefx = undefined; }
      panel?.destroy(); panel = null;
      throw e;
    }
    const stop = out.stop.bind(out);
    out.stop = () => {
      stop();   // stops the pipeline and the real camera (camera light off)
      if (pipeline === p) { pipeline = null; window.__stagefx = undefined; panel?.destroy(); panel = null; }
    };
    return out;
  }

  /** Make the processed track answer like the camera device it stands in for. */
  function disguise(out: MediaStreamTrack, real: MediaStreamTrack, p: Pipeline): void {
    const strip = (c?: MediaTrackConstraints): MediaTrackConstraints => { const x = { ...(c ?? {}) }; delete x.deviceId; delete x.groupId; return x; };
    Object.defineProperty(out, 'label', { get: () => LABEL, configurable: true });
    out.getSettings = () => ({ ...real.getSettings(), deviceId: DEVICE_ID, groupId: DEVICE_ID, width: p.w, height: p.h });
    out.getCapabilities = () => ({ ...real.getCapabilities(), deviceId: DEVICE_ID, groupId: DEVICE_ID });
    out.getConstraints = () => ({ ...real.getConstraints(), deviceId: { exact: DEVICE_ID } });
    // resolution / frame-rate changes go to the real camera; the pipeline follows the frame size
    out.applyConstraints = (c?: MediaTrackConstraints) => real.applyConstraints(strip(c));
  }

  md.getUserMedia = async function getUserMedia(c?: MediaStreamConstraints): Promise<MediaStream> {
    if (!settings.enabled || !c) return origGUM(c);
    const vid = wantsStagefx(c.video);
    const mix = !!c.audio && settings.sound === 'everyone';
    if (!vid && !mix) {
      const s = await origGUM(c);
      rememberReal(s, c.video);
      return s;
    }
    const real = await origGUM(vid ? { ...c, video: realVideo(c.video) } : c);
    let video = real.getVideoTracks(), audio = real.getAudioTracks();
    if (vid && video[0]) {
      try { video = [await startPipeline(video[0])]; } catch (e) {
        console.error('[StageFX] camera effects failed, using the plain camera:', e);
        if (video[0].readyState === 'ended') video = (await origGUM({ video: realVideo(c.video) })).getVideoTracks();
      }
    } else rememberReal(real, c.video);
    if (mix) audio = audio.map((t) => { try { return sfx.mixIntoMic(t); } catch (e) { console.error('[StageFX] sound mixing failed:', e); return t; } });
    return new MediaStream([...video, ...audio]);
  };
})();
