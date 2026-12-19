// Ring-buffer maths (pure, unit-tested in test/ringbuffer.test.js).
//
// ffmpeg writes 1-second MPEG-TS segments and keeps list.csv up to date ("seg_000123.ts,<start>,<end>" in the
// video timeline, seconds). Each finished segment's file mtime is the wall-clock moment it was closed, which is when
// the video frame at <end> came out of the encoder. That gives two things:
//   - which segments hold "the last N seconds before the hotkey was pressed" (pickClip)
//   - where video t=0 sits on the wall clock (videoT0) -> compared with the audio helper's own t=0 that's the A/V skew
//     the clip's concat step corrects with a stream-copy -itsoffset (no re-encode).

// "seg_000001.ts,1.021333,2.021333" lines -> [{ file, index, start, end }]
function parseList(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([^,]+\.ts),(-?[\d.]+),(-?[\d.]+)\s*$/.exec(line.trim());
    if (!m) continue;
    const idx = /(\d+)\.ts$/.exec(m[1]);
    out.push({ file: m[1], index: idx ? Number(idx[1]) : out.length, start: Number(m[2]), end: Number(m[3]) });
  }
  return out.sort((a, b) => a.index - b.index);
}

/**
 * segments: [{ file, start, end, wallEnd (ms) }] oldest first (only finished ones)
 * pressMs:  when the hotkey was pressed (ms, same clock as wallEnd)
 * lengthSec: wanted clip length
 * -> { segments, total, trimIn, trimOut } (seconds inside the concatenated file) or null when there is nothing yet.
 * The concat covers whole segments (they start on keyframes); trimIn / trimOut cut it to exactly the wanted window
 * non-destructively (saved as the clip's trim, so the extra fraction of a second can be untrimmed later).
 */
function pickClip(segments, pressMs, lengthSec) {
  const segs = (segments || []).filter(s => s && s.end > s.start && Number.isFinite(s.wallEnd));
  if (!segs.length) return null;
  const want = Math.max(1, Number(lengthSec) || 30);
  let lastIdx = segs.findIndex(s => s.wallEnd >= pressMs);
  if (lastIdx < 0) lastIdx = segs.length - 1; // pressed after the newest finished segment (ffmpeg lagging / stopped)
  const last = segs[lastIdx];
  const lastDur = last.end - last.start;
  // the part of the last segment recorded after the press
  const excessEnd = Math.min(lastDur, Math.max(0, (last.wallEnd - pressMs) / 1000));
  const picked = [];
  let total = 0;
  for (let i = lastIdx; i >= 0; i--) {
    const s = segs[i];
    // a gap in the timeline (ffmpeg restarted) ends the run
    if (picked.length && Math.abs(s.end - picked[0].start) > 0.5) break;
    picked.unshift(s);
    total += s.end - s.start;
    if (total - excessEnd >= want) break;
  }
  const trimOut = Math.max(0, total - excessEnd);
  const trimIn = Math.max(0, trimOut - want);
  return { segments: picked, total: round3(total), trimIn: round3(trimIn), trimOut: round3(trimOut) };
}

// segment files to delete: everything older than the newest `keepSec` seconds (by index, so files that fell out of
// list.csv are caught too). files = names in the buffer folder.
function filesToPrune(files, segments, keepSec) {
  const segs = (segments || []).slice().sort((a, b) => a.index - b.index);
  if (!segs.length) return [];
  let acc = 0, oldestKept = segs[segs.length - 1].index;
  for (let i = segs.length - 1; i >= 0; i--) {
    acc += segs[i].end - segs[i].start;
    oldestKept = segs[i].index;
    if (acc >= keepSec) break;
  }
  return (files || []).filter(f => {
    const m = /^seg_(\d+)\.ts$/.exec(f);
    return m && Number(m[1]) < oldestKept;
  });
}

// wall-clock ms of video t=0: the earliest (wallEnd - end) seen (later ones are only delayed by disk / scheduling),
// minus the encoder's own output delay
function videoT0(segments, encoderDelayMs = 0) {
  let best = Infinity;
  for (const s of segments || []) if (Number.isFinite(s.wallEnd)) best = Math.min(best, s.wallEnd - s.end * 1000);
  return Number.isFinite(best) ? best - encoderDelayMs : null;
}
// frames an encoder holds before its first packet comes out (rough, at the capture fps)
function encoderDelayMs(encoder, fps) {
  const frames = { h264_nvenc: 2, h264_amf: 2, h264_qsv: 3, libx264: 1 }[encoder] ?? 2;
  return (frames * 1000) / (Number(fps) || 60);
}
// seconds to shift the audio by in the clip's concat (negative = earlier). audioT0 = wall ms of the helper's sample 0.
// userOffsetMs: the "audio offset" setting (positive = audio later).
function audioShift(vT0, aT0, userOffsetMs = 0) {
  if (!Number.isFinite(vT0) || !Number.isFinite(aT0)) return round3((Number(userOffsetMs) || 0) / 1000);
  const skew = vT0 - aT0; // > 0: video started after the audio -> pull the audio earlier
  if (Math.abs(skew) > 3000) return round3((Number(userOffsetMs) || 0) / 1000); // nonsense - don't touch it
  return round3((-skew + (Number(userOffsetMs) || 0)) / 1000);
}
const round3 = n => Math.round(n * 1000) / 1000;

module.exports = { parseList, pickClip, filesToPrune, videoT0, encoderDelayMs, audioShift };
