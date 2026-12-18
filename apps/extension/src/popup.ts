/* Toolbar popup: edits chrome.storage.sync; the bridge pushes changes into open Meet tabs. */
import { DEFAULTS, clean, type Settings } from './settings.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
chrome.storage.sync.get({ ...DEFAULTS }, (raw) => {
  const s = clean(raw);
  for (const k of ['enabled', 'gestures', 'alwaysOn'] as const) {
    const el = $<HTMLInputElement>(k);
    el.checked = s[k];
    el.onchange = () => chrome.storage.sync.set({ [k]: el.checked } satisfies Partial<Settings>);
  }
  for (const k of ['armed', 'sound'] as const) {
    const el = $<HTMLSelectElement>(k);
    el.value = s[k];
    el.onchange = () => chrome.storage.sync.set({ [k]: el.value });
  }
});

// chrome:// pages can't be linked, but an extension may open them
document.getElementById('shortcuts')!.onclick = () => { void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); };

// on a Mac the Alt key is Option (⌥)
if (/Mac/.test(navigator.platform || navigator.userAgent)) document.querySelectorAll('kbd.alt').forEach((k) => { k.textContent = '⌥ Option'; });
