const path = require('path');

const env = process.env;

module.exports = {
  port: parseInt(env.PORT || '3420', 10),
  host: env.HOST || '127.0.0.1',
  dataDir: env.DATA_DIR || '/var/lib/glint',
  webDir: env.WEB_DIR || path.join(__dirname, '..', '..', 'web'),
  // installer + latest.json live here; Apache serves /glint/download/* straight from it
  downloadDir: env.DOWNLOAD_DIR || '/var/www/html/glint/download',
  // public URLs
  publicBase: (env.PUBLIC_BASE || 'https://clips.nookara.cc').replace(/\/$/, ''),
  basePath: env.BASE_PATH || '', // '' = the app owns the host's root (Apache still proxies the old ikelene.net/glint/api/ to it, prefix stripped)
  // Glint's registered Nookara App (apps.js in VELORA)
  veloraAppId: env.VELORA_APP_ID || 'app_7c41e9b02fd86a35c1e7',
  // Nookara: API calls go to the app directly on the same box (loopback is a trusted proxy there, so
  // X-Forwarded-For carries the real visitor IP through to Nookara's own rate limits / bans).
  veloraApi: (env.VELORA_API || 'http://127.0.0.1:3100').replace(/\/$/, ''),
  veloraPublic: (env.VELORA_PUBLIC || 'https://nookara.cc').replace(/\/$/, ''),
  // only media under this prefix can be registered as a clip
  mediaPrefix: env.MEDIA_PREFIX || 'https://nookara.cc/uploads/videos/',
  // clips registered before the Nookara move carry the old host: still accepted, rewritten to the current one
  legacyPublic: 'https://velora.ikelene.net',
  // new uploads are handed out on the CDN (serves /uploads/ only): cdn.nookara.cc/uploads/videos/<file> is the same clip file as
  // nookara.cc/uploads/videos/<file>. cdnFetchBase = where Glint actually fetches CDN files from (tests point it at a fake).
  cdnPublic: (env.CDN_PUBLIC || 'https://cdn.nookara.cc').replace(/\/$/, ''),
  cdnFetchBase: (env.CDN_FETCH_BASE || '').replace(/\/$/, ''),

  tokenTtlMs: 5 * 60 * 1000,
  headTtlMs: 2 * 60 * 1000,
  sweepEveryMs: 15 * 60 * 1000,
  mediaListTtlMs: 60 * 1000, // /me/clips reconcile (Ember's picker calls it on open)
  lookupTtlMs: 2 * 60 * 1000,
  pageSize: 24,

  // drafts / rendering (one ffmpeg at a time, nice'd)
  ffmpeg: env.FFMPEG || 'ffmpeg',
  ffprobe: env.FFPROBE || 'ffprobe',
  nice: env.FF_NICE === undefined ? 10 : parseInt(env.FF_NICE, 10),
  ffThreads: parseInt(env.FF_THREADS || '2', 10),
  proxyTtlMs: 7 * 24 * 3600 * 1000,
  signTtlSec: 6 * 3600,
};
