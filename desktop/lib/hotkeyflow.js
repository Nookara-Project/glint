// What the clip hotkey does (pure, tested in test/hotkeyflow.test.js). Since 1.1.5 the hotkey is registered the whole
// time Glint runs, so pressing it while nothing is recording says so instead of doing nothing:
//   recording                      -> save a clip (as before)
//   not recording                  -> "Not recording" toast + reason (no game / starting / paused) + a soft "nope" blip
//   ... and an eligible app in front -> "Press <hotkey> again within 5 s to start recording <exe>"
//   second press within 5 s, same app in front -> add it to your games and start recording right away
// Mashing the key never stacks toasts (rate-limited), but a second press inside the window still counts.

const ADD_WINDOW_MS = 5000;
const TOAST_GAP_MS = 900;
// never offered: Glint itself, the desktop / shell, system processes, things that already have their own audio track
const BLOCKED = new Set(['glint.exe', 'electron.exe', 'explorer.exe', 'shellexperiencehost.exe', 'startmenuexperiencehost.exe', 'searchhost.exe',
  'searchapp.exe', 'lockapp.exe', 'textinputhost.exe', 'applicationframehost.exe', 'systemsettings.exe', 'taskmgr.exe', 'dwm.exe', 'csrss.exe',
  'winlogon.exe', 'logonui.exe', 'consent.exe', 'sihost.exe', 'ctfmon.exe', 'rundll32.exe', 'dllhost.exe', 'conhost.exe', 'openconsole.exe',
  'windowsterminal.exe', 'cmd.exe', 'powershell.exe', 'pwsh.exe', 'mmc.exe', 'snippingtool.exe', 'screenclippinghost.exe']);
const base = p => String(p || '').split(/[\\/]/).pop().toLowerCase();

// is the foreground app something we could start recording? fg = { path, pid, fullscreen } from glint-helper fg
function eligibleApp(fg, selfPid) {
  if (!fg || !fg.path || !/\.exe$/i.test(fg.path)) return null;
  if (selfPid && Number(fg.pid) === Number(selfPid)) return null;
  const b = base(fg.path);
  if (BLOCKED.has(b)) return null;
  if (/[\\/]windows[\\/](system32|syswow64|systemapps|immersivecontrolpanel)[\\/]/i.test(fg.path) || /[\\/]windows[\\/][^\\/]+\.exe$/i.test(fg.path)) return null;
  return { path: fg.path, exe: fg.path.split(/[\\/]/).pop(), name: fg.path.split(/[\\/]/).pop().replace(/\.exe$/i, ''), fullscreen: !!fg.fullscreen };
}

/**
 * state = { recording, wanted (a game is detected / always record), startedWantingAt (ms) }
 * pending = { exe, path, at } from the previous press's offer, or null
 * fg = foreground window (may be null: the hint comes a moment later), lastToastAt = ms of the last "not recording" toast
 * -> { action: 'clip' } | { action: 'add', app } | { action: 'idle', reason, offer: app|null, toast: bool }
 */
function decide(state, pending, fg, now, lastToastAt = 0, selfPid = 0) {
  if (state.recording) return { action: 'clip' };
  const app = eligibleApp(fg, selfPid);
  if (pending && app && now - pending.at <= ADD_WINDOW_MS && app.path.toLowerCase() === String(pending.path).toLowerCase()) return { action: 'add', app };
  let reason = 'No game detected';
  if (state.wanted) reason = now - (state.startedWantingAt || 0) < 15000 ? 'Recording is starting...' : 'Recording paused';
  return { action: 'idle', reason, offer: state.wanted ? null : app, toast: now - lastToastAt >= TOAST_GAP_MS };
}

module.exports = { decide, eligibleApp, ADD_WINDOW_MS, TOAST_GAP_MS, BLOCKED };
