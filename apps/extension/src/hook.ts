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
import { COMMANDS, DEFAULTS, MSG_COMMAND, MSG_SAVE, MSG_SETTINGS, clean, type Settings } from './settings.ts';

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
  // keyboard commands (chrome://extensions/shortcuts), relayed by the background + bridge
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.type !== MSG_COMMAND || !COMMANDS.includes(e.data.cmd) || !pipeline) return;
    const cmd: string = e.data.cmd;
    if (cmd === 'vanish') pipeline.toggle();
    else if (cmd === 'panic') pipeline.panic();
    else pipeline.do('toggle_visibility', cmd.slice(3));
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

  /* Meet asks for the camera again when you go from the pre-join preview into the call (and on some
   * layout changes). Instead of restarting (reloading models, re-learning the room: a visible glitch),
   * every request gets a clone of the running output. The pipeline and the real camera stop only when
   * the last clone is stopped and nobody asks again within GRACE ms. */
  const GRACE = 2500;
  const handed = new Set<MediaStreamTrack>();
  let real: MediaStreamTrack | null = null;
  let stopTimer = 0;

  function shutdown(): void {
    clearTimeout(stopTimer);
    if (pipeline) pipeline.stop();   // also stops the real camera (camera light off)
    pipeline = null; real = null;
    window.__stagefx = undefined;
    panel?.destroy(); panel = null;
  }
  function release(t: MediaStreamTrack): void {
    if (!handed.delete(t) || handed.size) return;
    clearTimeout(stopTimer);
    stopTimer = window.setTimeout(() => { if (!handed.size) shutdown(); }, GRACE);
  }
  function handOut(p: Pipeline, cam: MediaStreamTrack): MediaStreamTrack {
    clearTimeout(stopTimer);
    const t = p.output.clone();
    disguise(t, cam, p);
    handed.add(t);
    const nativeStop = t.stop.bind(t);
    t.stop = () => { nativeStop(); release(t); };
    return t;
  }
  const running = () => !!pipeline && pipeline.running && real?.readyState === 'live';

  async function startPipeline(cam: MediaStreamTrack): Promise<MediaStreamTrack> {
    shutdown();
    const base = root.dataset.stagefxBase;
    if (!base) throw new Error('extension base URL missing');
    const p = new Pipeline({ base, sfx, armed: settings.armed, gestures: settings.gestures });
    try {
      await p.start(cam);
      pipeline = p;
      real = cam;
      window.__stagefx = p;
      if (!panel) panel = mountPanel(() => pipeline, { requireAltShift: true, soundModes: ['off', 'me', 'everyone'], onSound: (m) => save({ sound: m }) });
      p.onStatus((s) => panel?.update(s));
    } catch (e) {
      p.stop();   // never leave a half-started pipeline (and its camera) running
      if (pipeline === p) { pipeline = null; real = null; window.__stagefx = undefined; }
      panel?.destroy(); panel = null;
      throw e;
    }
    return handOut(p, cam);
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
    if (vid && running()) {
      // already running: hand out another clone, only open the microphone if it was asked for
      const video = [handOut(pipeline!, real!)];
      let audio = c.audio ? (await origGUM({ audio: c.audio })).getAudioTracks() : [];
      if (mix) audio = audio.map((t) => { try { return sfx.mixIntoMic(t); } catch (e) { console.error('[StageFX] sound mixing failed:', e); return t; } });
      return new MediaStream([...video, ...audio]);
    }
    const got = await origGUM(vid ? { ...c, video: realVideo(c.video) } : c);
    let video = got.getVideoTracks(), audio = got.getAudioTracks();
    if (vid && video[0]) {
      try { video = [await startPipeline(video[0])]; } catch (e) {
        console.error('[StageFX] camera effects failed, using the plain camera:', e);
        if (video[0].readyState === 'ended') video = (await origGUM({ video: realVideo(c.video) })).getVideoTracks();
      }
    } else rememberReal(got, c.video);
    if (mix) audio = audio.map((t) => { try { return sfx.mixIntoMic(t); } catch (e) { console.error('[StageFX] sound mixing failed:', e); return t; } });
    return new MediaStream([...video, ...audio]);
  };
})();
