/* Floating control panel + hotkeys. Plain DOM in the page, never drawn into the video.
 * Same UI for the demo page and (phase 2) inside Meet. */
import type { Pipeline, SoundMode, Status } from '@stagefx/engine';

export interface PanelOptions {
  /** Meeting pages: Alt+Shift+digit so typing in chat never triggers. Demo: plain digits. */
  requireAltShift?: boolean;
  /** Where to mount (default document.documentElement). */
  parent?: HTMLElement;
  /** Shows a "Mirror preview" button (the page owns the preview element). Returns the new state. */
  onMirror?: () => boolean;
  /** Sound modes the Sound button cycles through (default off/me; meetings add "everyone"). */
  soundModes?: SoundMode[];
  /** Called when the user changes the sound mode (to persist it). */
  onSound?: (m: SoundMode) => void;
  /** Show per-hand gesture details and background coverage (demo: D key). */
  debug?: boolean;
}

const SOUND_LABEL: Record<SoundMode, string> = { off: '🔇 Sound off', me: '🔊 Sound on', everyone: '🔊 Sound: call hears it' };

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

/* No innerHTML anywhere: meeting pages enforce Trusted Types, where HTML strings are blocked. */
type Kid = Node | string | null | false | undefined;
function h(tag: string, attrs: Record<string, string> = {}, ...kids: Kid[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) if (k) e.append(k);
  return e;
}
function svg(tag: string, attrs: Record<string, string>, ...kids: Element[]): SVGElement {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
const warn = (t: string) => h('span', { class: 'warn' }, t);
const GESTURE_LABEL: Record<string, string> = { hands_together: '🙏 hands together', v_sign: '✌️ V', rock: '🤘 rock', point_up: '☝️ point up', point: '👉 point', open_palm: '✋ open palm', fist: '✊ fist' };

export function mountPanel(getPipeline: () => Pipeline | null, opts: PanelOptions = {}): { update(s: Status): void; setDebug(on: boolean): void; destroy(): void } {
  document.getElementById('stagefx-panel')?.remove();
  const style = document.createElement('style');
  style.textContent = CSS;
  const el = document.createElement('div');
  el.id = 'stagefx-panel';
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const mod = opts.requireAltShift ? (isMac ? '⌥⇧' : 'Alt+Shift+') : '';
  el.append(
    h('header', {},
      svg('svg', { class: 'ring', viewBox: '0 0 20 20' },
        svg('circle', { cx: '10', cy: '10', r: '7', stroke: 'rgba(255,255,255,.15)' }),
        svg('circle', { class: 'arc', cx: '10', cy: '10', r: '7', stroke: '#ffd25a', 'stroke-dasharray': '0 44', transform: 'rotate(-90 10 10)' })),
      h('span', { class: 'sp' }, 'StageFX'),
      h('button', { class: 'min', title: 'minimise' }, '–')),
    h('div', { class: 'fx' }),
    h('div', { class: 'row' },
      h('button', { 'data-a': 'bg', title: `${mod}B: forget the room, then step out of frame for 4 s` }, 'Re-learn room'),
      opts.onMirror && h('button', { 'data-a': 'mirror', title: 'M: flip this preview only (the camera output is never mirrored)' }, 'Mirror'),
      h('button', { 'data-a': 'panic', class: 'panic', title: `${mod}0: plain camera, effects and gestures off` }, 'Panic')),
    h('div', { class: 'row' }, h('button', { 'data-a': 'sound', title: `${mod}S: sound effects` })),
    h('div', { class: 'st' }, 'waiting for camera…'),
  );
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
  const soundBtn = el.querySelector<HTMLButtonElement>('[data-a=sound]')!;
  const modes = opts.soundModes ?? ['off', 'me'];
  const cycleSound = () => {
    const p = getPipeline();
    if (!p) return;
    const m = modes[(modes.indexOf(p.sfx.mode) + 1) % modes.length];
    p.sfx.setMode(m);
    void p.sfx.resume();
    opts.onSound?.(m);
    soundBtn.textContent = SOUND_LABEL[m];
  };
  soundBtn.onclick = cycleSound;
  let debug = !!opts.debug;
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
    else if (e.code === 'KeyS') cycleSound();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('keydown', onKey, true);

  const update = (s: Status) => {
    const p = getPipeline();
    if (p) soundBtn.textContent = SOUND_LABEL[p.sfx.mode];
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
    const label = (g: string) => GESTURE_LABEL[g] ?? g;
    const lines: Kid[][] = [
      [h('b', {}, s.passthrough ? 'PANIC: plain camera' : s.state), `${s.effect && s.state !== 'visible' ? ` · ${s.effect}` : ''} · ${s.fps.toFixed(0)} fps`],
    ];
    if (s.passthrough) lines.push([warn('Effects and gestures are off. Press Panic again or pick an effect.')]);
    else {
      lines.push([`gesture: ${s.gesture ? label(s.gesture) : '—'}`]);
      if (debug) for (const [i, hd] of s.hands.entries())
        lines.push([h('span', { class: 'hands' }, `hand ${i + 1}: `, hd.gesture ? h('span', { class: 'ok' }, `${label(hd.gesture)} ✓`) : `${hd.sign ? label(hd.sign) : 'no sign'}: ${hd.reason}`)]);
    }
    const seen = Math.round(s.background.behind * 100);
    if (s.learning) {
      const bar = h('div', { class: 'bar' }, h('i'));
      (bar.firstChild as HTMLElement).style.width = `${seen}%`;
      lines.push([warn('Learning the room: step out of frame'), bar]);
    } else if (debug && s.state === 'visible' && seen < 60 && !s.passthrough) lines.push([warn(`Wall behind you: ${seen}% seen. For a clean vanish, press Re-learn room and step out for 4 s.`)]);
    if (s.state === 'visible' && !s.learning && !s.passthrough) lines.push([`🙏 palms together = ${s.armed}`]);
    if (s.state === 'hidden') lines.push(['🙏 palms together again (or the same key) to come back']);
    if (!opts.requireAltShift && !document.hasFocus()) lines.push([warn('Keys paused: click this page (gestures still work)')]);
    if (s.backgroundThrottled) lines.push([warn('Fallback mode: video slows down if this tab is in the background')]);
    if (s.error) lines.push([warn(`error: ${s.error}`)]);
    st.replaceChildren(...lines.map((l) => h('div', {}, ...l)));
  };

  return {
    update,
    setDebug(on: boolean) { debug = on; },
    destroy() { window.removeEventListener('keydown', onKey, true); el.remove(); style.remove(); },
  };
}
