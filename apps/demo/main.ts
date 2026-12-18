/* Demo page: real camera -> StageFX pipeline -> <video>. Also the e2e test harness (window.__stagefx). */
import { Pipeline, type Status } from '@stagefx/engine';
import { mountPanel } from '@stagefx/panel';

declare global { interface Window { __stagefx?: Pipeline; __stagefxReady?: boolean; __stagefxError?: string } }

const q = new URLSearchParams(location.search);
const video = document.getElementById('out') as HTMLVideoElement;
const hud = document.getElementById('hud') as HTMLPreElement;
let pipeline: Pipeline | null = null;

const panel = mountPanel(() => pipeline);

function renderHud(s: Status) {
  const t = s.timings;
  const gl = pipeline?.compositor?.gl;
  const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
  const gpu = gl && dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '?';
  hud.textContent =
    `${s.width}x${s.height}  ${s.fps.toFixed(1)} fps\n` +
    `vision ${t.vision.toFixed(1)} ms\ngpu    ${t.gpu.toFixed(1)} ms\nfx     ${t.fx.toFixed(1)} ms\nout    ${t.out.toFixed(1)} ms\n` +
    `frame  ${t.total.toFixed(1)} ms\n${gpu.slice(0, 48)}`;
}

async function go() {
  const err = document.getElementById('err')!;
  try {
    pipeline = new Pipeline({ base: './', gestures: q.get('gestures') !== '0', armed: q.get('armed') ?? undefined });
    await pipeline.prepare();   // load models before opening the camera so the empty-room frames aren't missed
    const w = +(q.get('w') ?? 1280), h = +(q.get('h') ?? 720);
    const cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } }, audio: false });
    pipeline.onStatus((s) => { panel.update(s); renderHud(s); });
    const track = await pipeline.start(cam.getVideoTracks()[0]);
    video.srcObject = new MediaStream([track]);
    window.__stagefx = pipeline;
    window.__stagefxReady = true;
    document.getElementById('start')?.remove();
  } catch (e) {
    console.error('[StageFX demo]', e);
    window.__stagefxError = String(e);
    err.textContent = `Could not start: ${(e as Error).message ?? e}`;
  }
}

document.getElementById('go')!.addEventListener('click', go);
window.addEventListener('keydown', (e) => { if (e.code === 'KeyM' && !e.altKey && !e.metaKey && !e.ctrlKey) video.classList.toggle('mirror'); });
if (q.has('autostart')) void go();
