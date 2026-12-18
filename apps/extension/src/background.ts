/* Background service worker: keyboard commands (chrome://extensions/shortcuts; set them to "Global"
 * there and they work even when Chrome isn't the focused app) go to every open Meet tab. */
import { COMMANDS, MSG_COMMAND } from './settings.ts';

async function run(cmd: string): Promise<number> {
  if (!COMMANDS.includes(cmd)) return 0;
  const urls = chrome.runtime.getManifest().content_scripts?.[0]?.matches ?? ['https://meet.google.com/*'];
  const tabs = await chrome.tabs.query({ url: urls });
  let sent = 0;
  for (const t of tabs) if (t.id != null) { sent++; chrome.tabs.sendMessage(t.id, { type: MSG_COMMAND, cmd }).catch(() => {}); }
  return sent;
}

chrome.commands.onCommand.addListener((cmd) => { void run(cmd); });
/** For tests: run a command as if its shortcut was pressed. */
(globalThis as unknown as { stagefxRun: typeof run }).stagefxRun = run;
