/* Floating control panel + hotkeys. Plain DOM in the page, never drawn into the video.
 * Same UI for the demo page and (phase 2) inside Meet. */
import type { Pipeline, Status } from '@stagefx/engine';

export interface PanelOptions {
  /** Meeting pages: Alt+Shift+digit so typing in chat never triggers. Demo: plain digits. */
  requireAltShift?: boolean;
  /** Where to mount (default document.documentElement). */
  parent?: HTMLElement;
  /** Shows a "Mirror preview" button (the page owns the preview element). Returns the new state. */
  onMirror?: () => boolean;
}

const CSS = `
#stagefx-panel{position:fixed;z-index:2147483647;right:16px;bottom:16px;width:256px;font:12px/1.4 system-ui,sans-serif;color:#e8ecf3;
  background:rgba(18,20,28,.94);border:1px solid rgba(255,255,255,.12);border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.45);user-select:none}
#stagefx-panel header{display:flex;align-items:center;gap:8px;padding:8px 10px;cursor:move;font-weight:600}
#stagefx-panel header .sp{flex:1}
#stagefx-panel header button{all:unset;cursor:pointer;opacity:.7;padding:0 4px}
#stagefx-panel .ring{width:18px;height:18px}
#stagefx-panel .ring circle{fill:none;stroke-width:3}
#stagefx-panel .fx{display:grid;gap:6px;padding:0 10px 8px}
#stagefx-panel .fx .r{display:flex;gap:6px}
#stagefx-panel .fx button{all:unset;cursor:pointer;padding:7px 8px;border-radius:8px;background:rgba(255,255,255,.07)}
#stagefx-panel .fx button.go{flex:1}
#stagefx-panel .fx button:hover{background:rgba(255,255,255,.16)}
#stagefx-panel .fx button.on{background:#3d6cff}
#stagefx-panel .fx button.arm{opacity:.45;font-size:11px}
#stagefx-panel .fx button.arm.armed{opacity:1;background:rgba(255,200,60,.22);color:#ffd25a}
#stagefx-panel .row{display:flex;gap:6px;padding:0 10px 8px}
#stagefx-panel .row button{all:unset;cursor:pointer;flex:1;text-align:center;padding:6px;border-radius:8px;background:rgba(255,255,255,.05);font-size:11px}
#stagefx-panel .row button.panic.on{background:#c2353a;color:#fff;font-weight:600}
#stagefx-panel .row button.on{background:rgba(61,108,255,.45)}
#stagefx-panel .hands{margin-top:4px;color:#8f99ad}
#stagefx-panel .hands .ok{color:#7be08f}
#stagefx-panel .bar{height:4px;border-radius:2px;background:rgba(255,255,255,.1);margin:3px 0 2px;overflow:hidden}
#stagefx-panel .bar i{display:block;height:100%;background:#7be08f}
#stagefx-panel .st{padding:6px 10px 9px;border-top:1px solid rgba(255,255,255,.08);color:#aab3c5;font-size:11px}
#stagefx-panel .st b{color:#e8ecf3;font-weight:600}
#stagefx-panel .warn{color:#ffb35c}
#stagefx-panel.min .fx,#stagefx-panel.min .hands{display:none}`;

const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));
const GESTURE_LABEL: Record<string, string> = { hands_together: '🙏 hands together', v_sign: '✌️ V', rock: '🤘 rock', point_up: '☝️ point up', point: '👉 point', open_palm: '✋ open palm', fist: '✊ fist' };

export function mountPanel(getPipeline: () => Pipeline | null, opts: PanelOptions = {}): { update(s: Status): void; destroy(): void } {
  document.getElementById('stagefx-panel')?.remove();
  const style = document.createElement('style');
  style.textContent = CSS;
  const el = document.createElement('div');
  el.id = 'stagefx-panel';
  const mod = opts.requireAltShift ? 'Alt+Shift+' : '';
  el.innerHTML = `
    <header><svg class="ring" viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" stroke="rgba(255,255,255,.15)"/>
      <circle class="arc" cx="10" cy="10" r="7" stroke="#ffd25a" stroke-dasharray="0 44" transform="rotate(-90 10 10)"/></svg>
      <span class="sp">StageFX</span><button class="min" title="minimise">–</button></header>
    <div class="fx"></div>
    <div class="row"><button data-a="bg" title="${mod}B: forget the room, then step out of frame for 4 s">Re-learn room</button>${opts.onMirror ? '<button data-a="mirror" title="M: flip this preview only (the camera output is never mirrored)">Mirror</button>' : ''}<button data-a="panic" class="panic" title="${mod}0: plain camera, effects and gestures off">Panic</button></div>
    <div class="st">waiting for camera…</div>`;
  const root = opts.parent ?? document.documentElement;
  root.appendChild(style);
  root.appendChild(el);
  const fxBox = el.querySelector<HTMLDivElement>('.fx')!, st = el.querySelector<HTMLDivElement>('.st')!;
  const arc = el.querySelector<SVGCircleElement>('.arc')!, panicBtn = el.querySelector<HTMLButtonElement>('[data-a=panic]')!;
  let names: string[] = [];
  const btns: Record<string, { go: HTMLButtonElement; arm: HTMLButtonElement }> = {};

  const build = (p: Pipeline) => {
    if (names.length) return;
    names = p.engine.list('transition').concat(p.engine.list('overlay'));
    names.forEach((name, i) => {
      const e = p.engine.fx[name], r = document.createElement('div');
      r.className = 'r';
      const go = document.createElement('button');
      go.className = 'go';
      go.textContent = e.label;
      go.title = `${mod}${i + 1}`;
      go.onclick = () => fire(name);
      const arm = document.createElement('button');
      arm.className = 'arm';
      arm.textContent = '★ armed';
      arm.title = 'Hands together plays the armed effect';
      arm.onclick = () => getPipeline()?.setArmed(name);
      r.append(go);
      if (e.kind === 'transition') r.append(arm);
      fxBox.appendChild(r);
      btns[name] = { go, arm };
    });
  };

  function fire(name: string) {
    const p = getPipeline();
    if (!p?.engine) return;
    p.do(p.engine.fx[name].kind === 'overlay' ? 'toggle' : 'toggle_visibility', name);
  }
  el.querySelector<HTMLButtonElement>('[data-a=bg]')!.onclick = () => getPipeline()?.relearnBackground(4);
  panicBtn.onclick = () => getPipeline()?.panic();
  const mirrorBtn = el.querySelector<HTMLButtonElement>('[data-a=mirror]');
  const syncMirror = (on: boolean) => mirrorBtn?.classList.toggle('on', on);
  if (mirrorBtn && opts.onMirror) mirrorBtn.onclick = () => syncMirror(opts.onMirror!());
  el.querySelector<HTMLButtonElement>('header .min')!.onclick = () => el.classList.toggle('min');

  // drag by the header
  let drag: [number, number, number, number] | null = null;
  const header = el.querySelector('header')!;
  header.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    drag = [e.clientX, e.clientY, el.offsetLeft, el.offsetTop];
    header.setPointerCapture(e.pointerId);
  });
  header.addEventListener('pointermove', (e) => {
    if (!drag) return;
    el.style.left = drag[2] + e.clientX - drag[0] + 'px';
    el.style.top = drag[3] + e.clientY - drag[1] + 'px';
    el.style.right = el.style.bottom = 'auto';
  });
  header.addEventListener('pointerup', () => (drag = null));

  const onKey = (e: KeyboardEvent) => {
    if (opts.requireAltShift ? !(e.altKey && e.shiftKey) : e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as HTMLElement | null;
    if (!opts.requireAltShift && t && (/^(input|textarea|select)$/i.test(t.tagName) || t.isContentEditable)) return;
    const p = getPipeline();
    if (!p) return;
    const m = /^Digit(\d)$/.exec(e.code);
    if (m) {
      const n = +m[1];
      if (n === 0) p.panic();
      else if (n <= names.length) fire(names[n - 1]);
      else return;
    } else if (e.code === 'KeyB') p.relearnBackground(4);
    else if (e.code === 'KeyM' && opts.onMirror) syncMirror(opts.onMirror());
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('keydown', onKey, true);

  const update = (s: Status) => {
    const p = getPipeline();
    if (p?.engine) {
      build(p);
      for (const [n, b] of Object.entries(btns)) {
        const e = p.engine.fx[n];
        b.go.classList.toggle('on', e.kind === 'overlay' ? e.active : p.engine.current === e && p.engine.state !== 'visible');
        b.arm.classList.toggle('armed', s.armed === n);
      }
    }
    arc.setAttribute('stroke-dasharray', `${(s.holdProgress * 44).toFixed(1)} 44`);
    panicBtn.classList.toggle('on', s.passthrough);
    panicBtn.textContent = s.passthrough ? 'Panic ON · resume' : 'Panic';
    const lines = [
      `<b>${s.passthrough ? 'PANIC: plain camera' : s.state}</b>${s.effect && s.state !== 'visible' ? ` · ${s.effect}` : ''} · ${s.fps.toFixed(0)} fps`,
    ];
    if (s.passthrough) lines.push('<span class="warn">Effects and gestures are off. Press Panic again or pick an effect.</span>');
    else {
      lines.push(`gesture: ${s.gesture ? GESTURE_LABEL[s.gesture] ?? s.gesture : '—'}`);
      if (s.hands.length) lines.push('<div class="hands">' + s.hands.map((h, i) =>
        `hand ${i + 1}: ${h.gesture ? `<span class="ok">${GESTURE_LABEL[h.gesture] ?? h.gesture} ✓</span>` : `${h.sign ? GESTURE_LABEL[h.sign] ?? h.sign : 'no sign'}: ${esc(h.reason)}`}`).join('<br>') + '</div>');
    }
    const seen = Math.round(s.background.behind * 100);
    if (s.learning) lines.push(`<span class="warn">Learning the room: step out of frame</span><div class="bar"><i style="width:${seen}%"></i></div>`);
    else if (s.state === 'visible' && seen < 60 && !s.passthrough) lines.push(`<span class="warn">Wall behind you: ${seen}% seen. For a clean vanish, press Re-learn room and step out for 4 s.</span>`);
    if (s.state === 'visible' && !s.learning && !s.passthrough) lines.push(`🙏 palms together = ${s.armed}`);
    if (s.state === 'hidden') lines.push('🙏 palms together again (or the same key) to come back');
    if (!opts.requireAltShift && !document.hasFocus()) lines.push('<span class="warn">Keys paused: click this page (gestures still work)</span>');
    if (s.backgroundThrottled) lines.push('<span class="warn">Fallback mode: video slows down if this tab is in the background</span>');
    if (s.error) lines.push(`<span class="warn">error: ${s.error.replace(/</g, '&lt;')}</span>`);
    st.innerHTML = lines.join('<br>');
  };

  return {
    update,
    destroy() { window.removeEventListener('keydown', onKey, true); el.remove(); style.remove(); },
  };
}
