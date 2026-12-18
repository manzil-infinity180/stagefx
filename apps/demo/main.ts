/* Demo page: real camera -> StageFX pipeline -> <video>. Also the e2e test harness (window.__stagefx). */
import { Pipeline, renderSound, type Status } from '@stagefx/engine';
import { mountPanel } from '@stagefx/panel';

declare global { interface Window { __stagefx?: Pipeline; __stagefxReady?: boolean; __stagefxError?: string; __stagefxRenderSound?: typeof renderSound } }
window.__stagefxRenderSound = renderSound;   // e2e: render effect sounds offline

const q = new URLSearchParams(location.search);
const video = document.getElementById('out') as HTMLVideoElement;
const hud = document.getElementById('hud') as HTMLPreElement;
let pipeline: Pipeline | null = null;

const stage = document.getElementById('stage') as HTMLDivElement;
const dbg = document.getElementById('dbg') as HTMLCanvasElement;
let showDebug = q.get('debug') === '1';
const panel = mountPanel(() => pipeline, { onMirror: () => stage.classList.toggle('mirror'), debug: showDebug,
  onSound: (m) => localStorage.setItem('stagefx-sound', m) });

/** Hand skeletons, face box and nose line over the preview (page only, never in the output). */
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
function drawDebug(s: Status) {
  const w = dbg.clientWidth, h = dbg.clientHeight, ctx = dbg.getContext('2d')!;
  if (dbg.width !== w || dbg.height !== h) { dbg.width = w; dbg.height = h; }
  ctx.clearRect(0, 0, w, h);
  if (!showDebug || s.passthrough) return;
  const { hands, face } = s.debug;
  if (face) {
    ctx.strokeStyle = 'rgba(120,180,255,.7)'; ctx.lineWidth = 1.5;
    ctx.strokeRect(face.x * w, face.y * h, face.w * w, face.h * h);
    const ny = (face.y + 0.62 * face.h) * h;
    ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.moveTo(0, ny); ctx.lineTo(w, ny); ctx.stroke(); ctx.setLineDash([]);
  }
  hands.forEach((hd, i) => {
    const r = s.hands[i], ok = !!r?.gesture;
    ctx.strokeStyle = ok ? '#7be08f' : '#ffb35c'; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = 3;
    ctx.beginPath();
    for (const [a, b] of BONES) { ctx.moveTo(hd[a].x * w, hd[a].y * h); ctx.lineTo(hd[b].x * w, hd[b].y * h); }
    ctx.stroke();
  });
}

function renderHud(s: Status) {
  const t = s.timings;
  const gl = pipeline?.compositor?.gl;
  const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
  const gpu = gl && dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '?';
  hud.hidden = !showDebug;
  hud.textContent =
    `${s.width}x${s.height}  ${s.fps.toFixed(1)} fps\n` +
    `vision ${t.vision.toFixed(1)} ms\ngpu    ${t.gpu.toFixed(1)} ms\nfx     ${t.fx.toFixed(1)} ms\nout    ${t.out.toFixed(1)} ms\n` +
    `frame  ${t.total.toFixed(1)} ms\n${gpu.slice(0, 48)}`;
}

let starting = false;
async function go() {
  const err = document.getElementById('err')!;
  const btn = document.getElementById('go') as HTMLButtonElement;
  if (starting || window.__stagefxReady) return;   // double clicks would start a second pipeline
  starting = true;
  btn.disabled = true;
  btn.textContent = 'Loading effects… (first time ~30 MB)';
  err.textContent = '';
  try {
    pipeline = new Pipeline({ base: './', gestures: q.get('gestures') !== '0', armed: q.get('armed') ?? undefined,
      sound: (q.get('sound') ?? localStorage.getItem('stagefx-sound') ?? 'me') === 'off' ? 'off' : 'me' });
    void pipeline.sfx.resume();   // the Start click is the user gesture browsers need for audio
    await pipeline.prepare();   // load models before opening the camera so the empty-room frames aren't missed
    const w = +(q.get('w') ?? 1280), h = +(q.get('h') ?? 720);
    btn.textContent = 'Allow the camera…';
    const cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } }, audio: false });
    pipeline.onStatus((s) => { panel.update(s); renderHud(s); });
    const tick = () => { if (pipeline) { drawDebug(pipeline.status); requestAnimationFrame(tick); } };
    requestAnimationFrame(tick);
    const track = await pipeline.start(cam.getVideoTracks()[0]);
    video.srcObject = new MediaStream([track]);
    window.__stagefx = pipeline;
    window.__stagefxReady = true;
    document.getElementById('start')?.remove();
  } catch (e) {
    console.error('[StageFX demo]', e);
    window.__stagefxError = String(e);
    err.textContent = `Could not start: ${(e as Error).message ?? e}`;
    pipeline?.stop();
    pipeline = null;
  } finally {
    starting = false;
    btn.disabled = false;
    btn.textContent = 'Start camera';
  }
}

document.getElementById('go')!.addEventListener('click', go);
window.addEventListener('keydown', (e) => { if (e.code === 'KeyD' && !e.altKey && !e.metaKey && !e.ctrlKey) { showDebug = !showDebug; panel.setDebug(showDebug); } });
if (q.has('autostart')) void go();
