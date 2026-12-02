// Persistent widget settings: validation + a debounced JSON store. Main process only.
const fs = require('node:fs');
const Viz = require('../shared/viz'); // color presets (the same list the bar page shows)

// Valid wave style ids (keep in sync with shared/viz.js). A saved id that no longer exists falls back to 'A'.
const WAVES = ['A', 'C', 'D', 'E', 'F', 'G', 'I', 'J', 'T', 'M', 'O', 'P', 'Q', 'R', 'S', 'U'];
const PALETTES = [...Viz.PRESETS.map((p) => p.id), 'custom'];
const DEFAULTS = Object.freeze({
  wave: 'A', pal: 'ember', c: Viz.PRESETS[0].colors.slice(),
  pin: true, fade: true, edge: false, edgeLen: 40, invert: false,
  miniLayout: 'card', // mini player: 'card' (with album art) or 'slim'
  miniWave: 'bg',     // mini player wave: 'bar' (top bar only) or 'bg' (behind the whole view)
  miniStrength: 45,   // how strong the wave behind the mini view is, in percent
  tab: 'viz',         // settings tab shown last
});
const MINI_LAYOUTS = ['card', 'slim'];
const MINI_WAVES = ['bar', 'bg'];
const TABS = ['viz', 'col', 'win'];
const STRENGTH = { min: 15, max: 100 };

const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

// Returns a complete, valid settings object: `base` with every valid field of `input` applied.
function sanitize(input, base = DEFAULTS) {
  const s = { ...base, c: [...base.c] };
  const i = input && typeof input === 'object' ? input : {};
  if (typeof i.wave === 'string' && WAVES.includes(i.wave)) s.wave = i.wave;
  if (PALETTES.includes(i.pal)) s.pal = i.pal;
  if (MINI_LAYOUTS.includes(i.miniLayout)) s.miniLayout = i.miniLayout;
  if (MINI_WAVES.includes(i.miniWave)) s.miniWave = i.miniWave;
  if (TABS.includes(i.tab)) s.tab = i.tab;
  if (typeof i.miniStrength === 'number' && Number.isFinite(i.miniStrength)) {
    s.miniStrength = Math.round(Math.min(STRENGTH.max, Math.max(STRENGTH.min, i.miniStrength)));
  }
  if (Array.isArray(i.c) && i.c.length === 3 && i.c.every(isHex)) s.c = i.c.map((c) => c.toLowerCase());
  for (const key of ['pin', 'fade', 'edge', 'invert']) if (typeof i[key] === 'boolean') s[key] = i[key];
  if (typeof i.edgeLen === 'number' && Number.isFinite(i.edgeLen)) {
    s.edgeLen = Math.round(Math.min(140, Math.max(8, i.edgeLen)));
  }
  return s;
}

function createStore(file, opts = {}) {
  const { fsImpl = fs, delay = 250, setTimer = setTimeout, clearTimer = clearTimeout } = opts;
  let data;
  try { data = sanitize(JSON.parse(fsImpl.readFileSync(file, 'utf8'))); } catch { data = sanitize({}); }
  let timer = null;

  const flush = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
    try { fsImpl.writeFileSync(file, JSON.stringify(data, null, 2)); } catch { /* disk errors are not fatal */ }
  };
  return {
    get: () => ({ ...data, c: [...data.c] }),
    set(patch) {
      data = sanitize(patch, data);
      if (timer !== null) clearTimer(timer);
      timer = setTimer(flush, delay); // sliders/pickers fire many events: write once they settle
      return { ...data, c: [...data.c] };
    },
    flush,
  };
}

module.exports = { DEFAULTS, WAVES, PALETTES, MINI_LAYOUTS, MINI_WAVES, TABS, STRENGTH, sanitize, createStore };
