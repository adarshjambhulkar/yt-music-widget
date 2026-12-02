// Now-playing data and player controls. Pure functions, main process only.
//
// The site view reports what is playing (title, artist, art address, position) and the bar page
// asks for controls (previous, next, play/pause, seek). Everything that crosses between them is
// validated here, because the site view runs untrusted web content.

const MAX_TEXT = 200;
const MAX_URL = 600;
const MAX_SECONDS = 86400;
// Album art may only come from YouTube's / Google's image servers, over https.
const ART_HOSTS = [/(^|\.)googleusercontent\.com$/, /(^|\.)ggpht\.com$/, /(^|\.)ytimg\.com$/];

function safeArt(url) {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_URL) return '';
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    return ART_HOSTS.some((re) => re.test(u.hostname)) ? u.href : '';
  } catch { return ''; }
}

const text = (v) => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : '');
const seconds = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(MAX_SECONDS, Math.max(0, v)) : 0);

// Returns a clean now-playing record, or null if the input is not an object.
function sanitize(info) {
  if (!info || typeof info !== 'object' || Array.isArray(info)) return null;
  return {
    title: text(info.title), artist: text(info.artist), album: text(info.album),
    art: safeArt(info.art), pos: seconds(info.pos), dur: seconds(info.dur), paused: info.paused === true,
  };
}

// Scripts run inside the site view. They prefer the site's own media-key handlers (captured in
// preload/site-preload.js), with a DOM fallback.
const CONTROL_JS = {
  prev: `(() => {
    const h = window.__ytmHandlers || {};
    if (h.previoustrack) return h.previoustrack();
    const b = document.querySelector('.previous-button, [aria-label="Previous song"], [aria-label="Previous"]');
    if (b) b.click();
  })()`,
  next: `(() => {
    const h = window.__ytmHandlers || {};
    if (h.nexttrack) return h.nexttrack();
    const b = document.querySelector('.next-button, [aria-label="Next song"], [aria-label="Next"]');
    if (b) b.click();
  })()`,
  toggle: `(() => {
    const els = Array.from(document.querySelectorAll('video, audio'));
    const v = els.find((e) => !e.paused) || els[0];
    if (v) v.paused ? v.play() : v.pause();
  })()`,
};

// The only number ever placed into a script is the clamped seek time.
function seekJs(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec)) return null;
  const t = seconds(sec);
  return `(() => {
    const t = ${t};
    const h = window.__ytmHandlers || {};
    if (h.seekto) return h.seekto({ seekTime: t });
    const els = Array.from(document.querySelectorAll('video, audio'));
    const v = els.find((e) => !e.paused) || els[0];
    if (v) v.currentTime = t;
  })()`;
}

// Maps a request from the bar page to a script, or null if it is not an allowed request.
function controlJs(action, arg) {
  if (action === 'prev' || action === 'next' || action === 'toggle') return CONTROL_JS[action];
  if (action === 'seek') return seekJs(arg);
  return null;
}

module.exports = { sanitize, safeArt, controlJs, seekJs, CONTROL_JS, MAX_TEXT, MAX_SECONDS };
