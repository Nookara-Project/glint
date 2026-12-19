// Which hardware encoder + capture chain actually works on THIS PC (selection logic pure + tested in
// test/encprobe.test.js; the ffmpeg runs are injected). A synthetic test encode isn't enough: AMF on some AMD drivers
// passes a lavfi test and then fails on real Desktop Duplication frames ("Error encoding a frame"), so every hardware
// encoder is tried on ~1 s of the real capture, chain by chain (lib/ffargs.js CHAINS), and only counts if one passes.
// The result is cached per GPU + driver + ffmpeg build, so startup stays fast.
const { CHAINS } = require('./ffargs');

const PROBE_VERSION = 2; // bump when chains / probe args change: re-probes everyone once
const ORDER = ['h264_nvenc', 'h264_amf', 'h264_qsv'];

const cacheKey = (gpu, ffStamp) => JSON.stringify([PROBE_VERSION, gpu?.vendor || 0, gpu?.device || 0, gpu?.driver || '', gpu?.name || '', ffStamp || '']);

/**
 * available: encoders ffmpeg has + that passed the quick synthetic test (always includes libx264)
 * tryChain(encoder, chain) -> Promise<null (ok) | string (why it failed)>
 * -> { list: [{ encoder, chain }] best first (libx264 last), failures: { encoder: { chain: reason } }, captureOk }
 * captureOk false = even libx264 couldn't grab the screen (locked / no display): results aren't trustworthy, don't cache
 */
async function probeAll(available, tryChain) {
  const failures = {};
  const base = await tryChain('libx264', 'download');
  if (base) {
    return { list: [...ORDER.filter(e => available.includes(e)).map(e => ({ encoder: e, chain: CHAINS[e][0] })), { encoder: 'libx264', chain: 'download' }], failures: { libx264: { download: base } }, captureOk: false };
  }
  const list = [];
  for (const enc of ORDER) {
    if (!available.includes(enc)) continue;
    for (const chain of CHAINS[enc]) {
      const why = await tryChain(enc, chain);
      if (!why) { list.push({ encoder: enc, chain }); break; }
      (failures[enc] = failures[enc] || {})[chain] = why;
    }
  }
  list.push({ encoder: 'libx264', chain: 'download' });
  return { list, failures, captureOk: true };
}

// a log line per encoder: what was picked, or why each chain failed
function describe(result, available) {
  const lines = [];
  for (const enc of [...ORDER, 'libx264']) {
    const picked = result.list.find(x => x.encoder === enc);
    const f = result.failures[enc];
    if (picked && result.captureOk) lines.push(`${enc}: ${picked.chain}${f ? ` (failed first: ${Object.entries(f).map(([c, w]) => `${c}: ${w}`).join('; ')})` : ''}`);
    else if (f) lines.push(`${enc}: unusable - ${Object.entries(f).map(([c, w]) => `${c}: ${w}`).join('; ')}`);
    else if (!available.includes(enc)) lines.push(`${enc}: not available (no such GPU / driver, or the synthetic test failed)`);
  }
  if (!result.captureOk) lines.push('screen capture failed during the probe - using the untested order this time, not cached');
  return lines;
}

module.exports = { probeAll, describe, cacheKey, PROBE_VERSION, ORDER };
