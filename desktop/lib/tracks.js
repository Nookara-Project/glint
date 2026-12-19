// Multi-track audio (pure, unit-tested in test/tracks.test.js). See CONTRACT.md "v1.1 additions".
//
// Recording: glint-helper captures every source on its own track (game process tree, mic, Discord, Fluxer, Ember,
// optionally the whole desktop mix) and writes them interleaved as 2 channels per track on ONE pipe, so all tracks
// share one sample clock and the existing wall-clock A/V sync applies to every track at once. ffmpeg splits the
// channels back into separate AAC streams. A clip only keeps the tracks that had something to capture (an app track
// only when that app was running during the clip).
// Editing: per-track enabled / volume are stored in the library; exports and public uploads mix the enabled tracks.

const KINDS = ['game', 'mic', 'discord', 'fluxer', 'ember', 'app', 'desktop'];
const MAX_TRACKS = 8; // CONTRACT: max 8 audio tracks per clip
const LABELS = { app: 'App', game: 'Game', mic: 'Microphone', discord: 'Discord', fluxer: 'Fluxer', ember: 'Ember', desktop: 'Desktop audio', system: 'System audio' };
const APP_EXES = {
  discord: ['discord.exe', 'discordcanary.exe', 'discordptb.exe', 'discorddevelopment.exe'],
  fluxer: ['fluxer.exe', 'fluxercanary.exe', 'fluxer canary.exe', 'fluxerptb.exe'],
  ember: ['ember.exe', 'bonfire.exe'],
};
// Spotify is built in (on by default) but records as an ordinary app track, so the server and older Glints need nothing new
const SPOTIFY = { exe: 'spotify.exe', name: 'Spotify' };
const gain = v => (Math.max(0, Math.min(400, Number.isFinite(Number(v)) ? Number(v) : 100)) / 100).toFixed(2);

/**
 * Which tracks to record. s = settings, gamePid = root pid of the detected game (0/null = no game: "always record").
 * -> [{ kind, label, arg }] in contract order; arg = the glint-helper --track value
 */
function planTracks(s, gamePid) {
  const out = [];
  const add = (kind, src, vol = 100) => out.push({ kind, label: LABELS[kind], arg: `${kind}:${src}@${gain(vol)}` });
  const apps = s.audioApps || {};
  if (gamePid && s.audioGame !== false) add('game', `proc=${gamePid}:fallback`, s.sysVolume);
  if (s.mic) add('mic', `dev=${s.micDevice || 'default'}`, s.micVolume);
  for (const k of ['discord', 'fluxer', 'ember']) if (apps[k] !== false) add(k, `app=${APP_EXES[k].join(',')}`);
  const wantDesktop = !!(s.audioDesktop || !gamePid);
  const custom = Array.isArray(s.audioCustomApps) ? s.audioCustomApps : [];
  // Spotify, unless you already added it yourself (then yours wins, with its own volume)
  if (apps.spotify !== false && !custom.some(a => a && String(a.exe || '').toLowerCase() === SPOTIFY.exe) && out.length < MAX_TRACKS - (wantDesktop ? 1 : 0)) {
    out.push({ kind: 'app', label: SPOTIFY.name, arg: `app:app=${SPOTIFY.exe}@${gain(100)}`, app: { ...SPOTIFY } });
  }
  // apps you added yourself: their own process-loopback track while they run
  for (const a of custom) {
    if (!a || a.enabled === false || !a.exe || /[@,]/.test(a.exe)) continue;
    if (out.length >= MAX_TRACKS - (wantDesktop ? 1 : 0)) break; // the 8-track limit (the desktop mix keeps its place)
    out.push({ kind: 'app', label: String(a.name || a.exe).slice(0, 40), arg: `app:app=${a.exe}@${gain(a.volume ?? 100)}`, app: { exe: a.exe, name: String(a.name || a.exe).slice(0, 40) }, appId: a.id });
  }
  // the whole mix: when asked, when there's no game to follow, or when nothing else would record anything
  if (wantDesktop || !out.length) add('desktop', 'sys', gamePid ? 100 : s.sysVolume);
  return out.slice(0, MAX_TRACKS);
}

// glint-helper's first status line -> per-track state, with the "game fell back to the system mix" case relabelled
function applyStatus(plan, status) {
  const st = Array.isArray(status?.tracks) ? status.tracks : [];
  const tracks = plan.map((t, i) => ({ ...t, state: st[i]?.state || 'none', name: st[i]?.name || null }));
  const fellBack = tracks.some(t => t.kind === 'game' && t.state === 'system');
  for (const t of tracks) {
    if (t.kind === 'game' && t.state === 'system') t.label = LABELS.system;
    if (t.kind === 'desktop' && fellBack) t.dup = true; // the game track already is the desktop mix
  }
  return tracks;
}

/**
 * Tracks a clip keeps: [index into the recorded tracks]. events = [{ index, on: bool, t: ms }] (app attach/detach),
 * initial attach state comes from the track's state ('app' = running at start). [startMs, endMs] = the clip window.
 */
function clipTracks(tracks, events, startMs, endMs) {
  const keep = [];
  tracks.forEach((t, i) => {
    if (t.dup || t.state === 'none') return;
    if (t.state === 'waiting' || t.state === 'app') {
      // was the app attached at any point inside the window?
      let on = t.state === 'app';
      let any = false;
      const ev = (events || []).filter(e => e.index === i).sort((a, b) => a.t - b.t);
      for (const e of ev) {
        if (e.t <= startMs) { on = e.on; continue; }
        if (e.t > endMs) break;
        if (on || e.on) any = true;
        on = e.on;
      }
      if (on || any) keep.push(i);
      return;
    }
    keep.push(i);
  });
  return keep;
}

// the capture's split filter: 2 channels per track -> [t0] [t1] ...
function splitFilter(n) {
  if (n <= 1) return null;
  const outs = Array.from({ length: n }, (_, i) => `[s${i}]`).join('');
  const parts = [`[1:a]asplit=${n}${outs}`];
  for (let i = 0; i < n; i++) parts.push(`[s${i}]pan=stereo|c0=c${i * 2}|c1=c${i * 2 + 1}[t${i}]`);
  return parts.join(';');
}

// library entries for a fresh clip: output stream j <- recorded track keep[j]
function clipAudioTracks(tracks, keep) {
  return keep.map((ti, j) => ({ index: j, kind: tracks[ti].kind, label: tracks[ti].label, enabled: true, volume: 1, ...(tracks[ti].app ? { app: tracks[ti].app, appId: tracks[ti].appId } : {}) }));
}
// clips from 1.0 (one mixed track) / anything malformed -> a valid list
function normalizeTracks(list, fallbackCount = 1) {
  if (!Array.isArray(list) || !list.length) return Array.from({ length: fallbackCount }, (_, i) => ({ index: i, kind: 'desktop', label: 'Audio', enabled: true, volume: 1 }));
  return list.filter(t => t && Number.isInteger(t.index) && t.index >= 0).slice(0, 8).map(t => ({
    index: t.index, kind: KINDS.includes(t.kind) ? t.kind : 'desktop', label: String(t.label || LABELS[t.kind] || 'Audio').slice(0, 40),
    enabled: t.enabled !== false, volume: Math.max(0, Math.min(2, Number.isFinite(Number(t.volume)) ? Number(t.volume) : 1)),
    ...(t.kind === 'app' && t.app && typeof t.app.exe === 'string' ? { app: { exe: String(t.app.exe).slice(0, 120), name: String(t.app.name || t.app.exe).slice(0, 40) }, ...(typeof t.appId === 'string' ? { appId: t.appId.slice(0, 40) } : {}) } : {}),
  }));
}

/**
 * How to produce ONE audio track from a clip's tracks (exports, public uploads).
 * -> { none: true } | { map: '0:a:K' } (one track at 100 %, stream copy possible) | { filter, label: '[aout]' }
 */
function mixPlan(audioTracks) {
  const on = normalizeTracks(audioTracks).filter(t => t.enabled && t.volume > 0);
  if (!on.length) return { none: true };
  if (on.length === 1 && Math.abs(on[0].volume - 1) < 0.001) return { map: `0:a:${on[0].index}`, copyable: true };
  if (on.length === 1) return { filter: `[0:a:${on[0].index}]volume=${on[0].volume.toFixed(2)}[aout]`, label: '[aout]' };
  const legs = on.map((t, i) => `[0:a:${t.index}]volume=${t.volume.toFixed(2)}[m${i}]`);
  return { filter: `${legs.join(';')};${on.map((_, i) => `[m${i}]`).join('')}amix=inputs=${on.length}:duration=longest:normalize=0[aout]`, label: '[aout]' };
}

// can this track have other people's voices on it? The game alone can't, unless it fell back to the whole system mix
const isVoice = t => !!t && ((t.kind !== 'game') || t.label === LABELS.system);

/**
 * What an upload sends: the tracks that are on in the clip's timeline, nothing else. stripVoice = an auto-upload
 * (nobody picked anything), which keeps voices out.
 * -> { tracks (every track, with this upload's on/off), removed: [tracks left off], kept: [indexes that go up], keptTracks: (reindexed for a file with only those) }
 * A draft sends the file itself, so a track that's off has to come out of the file (ffargs keepTracksArgs). Public and unlisted mix only what's on.
 */
function uploadPlan(list, { stripVoice = false } = {}) {
  const all = normalizeTracks(list).map(t => ({ ...t, enabled: t.enabled && !(stripVoice && isVoice(t)) }));
  const removed = all.filter(t => !t.enabled).map(t => t.index);
  const keep = all.filter(t => t.enabled);
  return { tracks: all, removed, kept: keep.map(t => t.index), keptTracks: keep.map((t, j) => ({ ...t, index: j })) };
}
// the clip's tracks as a draft that only has `kept` sees them
function keptView(list, kept) {
  return normalizeTracks(list).filter(t => kept.includes(t.index)).sort((a, b) => kept.indexOf(a.index) - kept.indexOf(b.index)).map((t, j) => ({ ...t, index: j }));
}

module.exports = { SPOTIFY, isVoice, uploadPlan, keptView, MAX_TRACKS, KINDS, LABELS, APP_EXES, planTracks, applyStatus, clipTracks, splitFilter, clipAudioTracks, normalizeTracks, mixPlan };
