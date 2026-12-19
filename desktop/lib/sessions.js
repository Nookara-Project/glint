// Game sessions: which clips were made while a game ran, and what happens when it closes (pure, tested in
// test/sessions.test.js):
//   - auto-upload 'on_clip' uploads each clip as soon as it's saved
//   - auto-upload 'on_game_close' uploads the session's clips when the game closes
//   - "Open Glint when a game closes" brings the window up on the session's clips (unless another game is running)
// The recorder keeps buffering ~15 s after a game closes, so a clip saved in that grace window still belongs to the
// session that just ended ("late" clip: uploaded right away under 'on_game_close', added to the highlight).

class Sessions {
  constructor() { this.cur = null; this.ended = null; }
  // the detected game changed (null = none). -> the session that just ended, or null
  gameChanged(game, now = Date.now()) {
    let ended = null;
    if (this.cur && (!game || game.key !== this.cur.key)) {
      ended = { ...this.cur, endedAt: now };
      this.ended = ended;
      this.cur = null;
    }
    if (game && !this.cur) this.cur = { key: game.key, name: game.name, clips: [], startedAt: now };
    return ended;
  }
  // a clip was saved -> { session, late }
  clipSaved(id, now = Date.now(), graceMs = 25000) {
    if (this.cur) { this.cur.clips.push(id); return { session: this.cur, late: false }; }
    if (this.ended && now - this.ended.endedAt <= graceMs) { this.ended.clips.push(id); return { session: this.ended, late: true }; }
    return { session: null, late: false };
  }
}

// should this freshly saved clip upload right away?
function uploadOnSave(settings, { signedIn, late }) {
  if (!signedIn) return false;
  return settings.autoUpload === 'on_clip' || (settings.autoUpload === 'on_game_close' && !!late);
}
// a session ended -> what to do
function onSessionEnd(settings, session, { signedIn, otherGame }) {
  const ids = session?.clips || [];
  return {
    upload: signedIn && settings.autoUpload === 'on_game_close' ? ids.slice() : [],
    open: !!(settings.openOnGameClose && ids.length && !otherGame),
  };
}

module.exports = { Sessions, uploadOnSave, onSessionEnd };
