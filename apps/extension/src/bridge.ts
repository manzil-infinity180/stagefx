/* Isolated world (has chrome.* APIs, no page access): tells the page-world hook where our model files
 * live and what the settings are, and saves changes the panel makes (sound button). */
import { COMMANDS, DEFAULTS, MSG_COMMAND, MSG_SAVE, MSG_SETTINGS, clean } from './settings.ts';

const root = document.documentElement;
root.dataset.stagefxBase = chrome.runtime.getURL('');

function push(): void {
  chrome.storage.sync.get({ ...DEFAULTS }, (raw) => {
    const s = clean(raw);
    root.dataset.stagefxSettings = JSON.stringify(s);
    window.postMessage({ type: MSG_SETTINGS, settings: s }, location.origin);
  });
}
push();
chrome.storage.onChanged.addListener(push);

window.addEventListener('message', (e) => {
  if (e.source !== window || e.data?.type !== MSG_SAVE) return;
  const patch = e.data.patch as Record<string, unknown>;
  // only the sound mode and armed effect can be changed from the page
  chrome.storage.sync.get({ ...DEFAULTS }, (raw) => {
    const s = clean({ ...raw, ...(typeof patch === 'object' ? { sound: patch.sound ?? raw.sound, armed: patch.armed ?? raw.armed } : {}) });
    chrome.storage.sync.set({ sound: s.sound, armed: s.armed });
  });
});

// keyboard commands from the background script -> the page-world hook
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === MSG_COMMAND && COMMANDS.includes(msg.cmd)) window.postMessage({ type: MSG_COMMAND, cmd: msg.cmd }, location.origin);
});
