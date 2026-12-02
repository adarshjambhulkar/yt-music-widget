const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DEFAULTS, PALETTES, sanitize, createStore } = require('../src/main/settings.js');
const Viz = require('../src/shared/viz.js');

test('sanitize returns defaults for junk input', () => {
  for (const junk of [undefined, null, 5, 'x', [], { wave: 'Z', c: 'no', pin: 'yes', edgeLen: 'wide' }]) {
    assert.deepEqual(sanitize(junk), DEFAULTS);
  }
});

test('sanitize keeps valid fields and clamps the fade length', () => {
  const s = sanitize({ wave: 'G', pal: 'ocean', c: ['#22D3EE', '#6366f1', '#a78bfa'], pin: false, fade: false, edge: true, edgeLen: 500 });
  assert.equal(s.wave, 'G');
  assert.equal(s.pal, 'ocean');
  assert.deepEqual(s.c, ['#22d3ee', '#6366f1', '#a78bfa']);
  assert.equal(s.pin, false);
  assert.equal(s.fade, false);
  assert.equal(s.edge, true);
  assert.equal(s.edgeLen, 140);
  assert.equal(sanitize({ edgeLen: 1 }).edgeLen, 8);
  assert.equal(sanitize({ edgeLen: 33.4 }).edgeLen, 33);
});

test('sanitize rejects bad colors as a set, removed or unknown wave ids, and unknown palettes', () => {
  assert.deepEqual(sanitize({ c: ['#fff', '#ff7a45', '#ff4fa3'] }).c, DEFAULTS.c);
  assert.deepEqual(sanitize({ c: ['#ff3b5c', '#ff7a45'] }).c, DEFAULTS.c);
  assert.deepEqual(sanitize({ c: ['red', 'green', 'blue'] }).c, DEFAULTS.c);
  for (const gone of ['B', 'H', 'K', 'L', 'N', 'Z', 'AB']) assert.equal(sanitize({ wave: gone }).wave, 'A', gone);
  for (const ok of ['O', 'P', 'Q', 'R', 'S', 'T', 'U', 'J']) assert.equal(sanitize({ wave: ok }).wave, ok, ok);
  assert.equal(sanitize({ wave: '' }).wave, 'A');
  assert.equal(sanitize({ pal: '__proto__' }).pal, 'ember');
});

test('sanitize never mutates the defaults or the base', () => {
  const base = sanitize({ wave: 'C' });
  const next = sanitize({ c: ['#000000', '#111111', '#222222'] }, base);
  assert.deepEqual(DEFAULTS.c, Viz.PRESETS[0].colors);
  assert.equal(base.c[0], '#ff3b5c');
  assert.equal(next.wave, 'C');
});

function fakeFs(initial) {
  const files = new Map(initial ? [['s.json', initial]] : []);
  return {
    files, writes: 0,
    readFileSync(f) { if (!files.has(f)) throw new Error('ENOENT'); return files.get(f); },
    writeFileSync(f, data) { this.writes++; files.set(f, data); },
  };
}
function fakeTimers() {
  let pending = null;
  return {
    setTimer: (fn) => { pending = fn; return 1; },
    clearTimer: () => { pending = null; },
    fire: () => { const fn = pending; pending = null; if (fn) fn(); },
    isPending: () => pending !== null,
  };
}

test('store starts from defaults on a missing or corrupt file, and loads a valid one', () => {
  assert.deepEqual(createStore('s.json', { fsImpl: fakeFs() }).get(), DEFAULTS);
  assert.deepEqual(createStore('s.json', { fsImpl: fakeFs('{not json') }).get(), DEFAULTS);
  const saved = createStore('s.json', { fsImpl: fakeFs(JSON.stringify({ wave: 'R', pin: false })) }).get();
  assert.equal(saved.wave, 'R');
  assert.equal(saved.pin, false);
  assert.equal(saved.fade, true);
});

test('store debounces writes: many sets, one write after the delay', () => {
  const fsImpl = fakeFs(), t = fakeTimers();
  const store = createStore('s.json', { fsImpl, ...t });
  store.set({ edgeLen: 20 }); store.set({ edgeLen: 30 }); store.set({ edgeLen: 40 });
  assert.equal(fsImpl.writes, 0);
  assert.ok(t.isPending());
  t.fire();
  assert.equal(fsImpl.writes, 1);
  assert.equal(JSON.parse(fsImpl.files.get('s.json')).edgeLen, 40);
});

test('store set merges patches, returns a copy, and ignores invalid fields', () => {
  const store = createStore('s.json', { fsImpl: fakeFs(), ...fakeTimers() });
  const a = store.set({ wave: 'F' });
  store.set({ pin: false, wave: 'bogus' });
  assert.equal(store.get().wave, 'F');
  assert.equal(store.get().pin, false);
  a.c[0] = '#000000'; // mutating the returned copy must not change the store
  assert.equal(store.get().c[0], '#ff3b5c');
});

test('flush writes immediately and cancels the pending timer; write errors are swallowed', () => {
  const fsImpl = fakeFs(), t = fakeTimers();
  const store = createStore('s.json', { fsImpl, ...t });
  store.set({ wave: 'H' });
  store.flush();
  assert.equal(fsImpl.writes, 1);
  assert.equal(t.isPending(), false);
  fsImpl.writeFileSync = () => { throw new Error('disk full'); };
  assert.doesNotThrow(() => store.flush());
});

test('invert is a boolean setting that defaults to off and ignores non-booleans', () => {
  assert.equal(DEFAULTS.invert, false);
  assert.equal(sanitize({ invert: true }).invert, true);
  assert.equal(sanitize({ invert: 'yes' }).invert, false);
  assert.equal(sanitize({ invert: 1 }).invert, false);
  const store = createStore('s.json', { fsImpl: fakeFs(), ...fakeTimers() });
  assert.equal(store.set({ invert: true }).invert, true);
  assert.equal(store.get().invert, true);
  // a settings file saved before the option existed loads with it off
  assert.equal(createStore('s.json', { fsImpl: fakeFs(JSON.stringify({ wave: 'P', pin: false })) }).get().invert, false);
});

test('mini layout defaults to the album-art card, accepts slim, and ignores anything else', () => {
  assert.equal(DEFAULTS.miniLayout, 'card');
  assert.equal(sanitize({ miniLayout: 'slim' }).miniLayout, 'slim');
  assert.equal(sanitize({ miniLayout: 'card' }).miniLayout, 'card');
  for (const bad of ['', 'Slim', 'big', 'card ', null, 1, true, {}, ['slim']]) assert.equal(sanitize({ miniLayout: bad }).miniLayout, 'card', String(bad));
  const store = createStore('s.json', { fsImpl: fakeFs(), ...fakeTimers() });
  assert.equal(store.set({ miniLayout: 'slim' }).miniLayout, 'slim');
  assert.equal(store.set({ miniLayout: 'huge' }).miniLayout, 'slim', 'an invalid value keeps the current one');
  // a settings file saved before the option existed loads with the default
  assert.equal(createStore('s.json', { fsImpl: fakeFs(JSON.stringify({ wave: 'P' })) }).get().miniLayout, 'card');
  assert.equal(createStore('s.json', { fsImpl: fakeFs(JSON.stringify({ miniLayout: 'slim' })) }).get().miniLayout, 'slim');
});

test('every color preset id is a valid palette, and the first one is the default', () => {
  for (const p of Viz.PRESETS) assert.ok(PALETTES.includes(p.id), p.id);
  assert.ok(PALETTES.includes('custom'));
  assert.equal(DEFAULTS.pal, Viz.PRESETS[0].id);
  // the ids saved by the older version still load
  for (const old of ['ember', 'ocean', 'mint', 'sunset', 'neon', 'rose', 'mono']) assert.equal(sanitize({ pal: old }).pal, old, old);
  for (const id of ['aurora', 'cyber', 'steel']) assert.equal(sanitize({ pal: id }).pal, id, id);
  assert.equal(sanitize({ pal: 'nope' }).pal, 'ember');
});

test('mini wave placement defaults to the whole view, accepts bar, and ignores anything else', () => {
  assert.equal(DEFAULTS.miniWave, 'bg');
  assert.equal(sanitize({ miniWave: 'bar' }).miniWave, 'bar');
  for (const bad of ['', 'BG', 'top', null, 1, true, {}, ['bar']]) assert.equal(sanitize({ miniWave: bad }).miniWave, 'bg', String(bad));
  const store = createStore('s.json', { fsImpl: fakeFs(), ...fakeTimers() });
  assert.equal(store.set({ miniWave: 'bar' }).miniWave, 'bar');
  assert.equal(store.set({ miniWave: 'sideways' }).miniWave, 'bar', 'an invalid value keeps the current one');
  assert.equal(createStore('s.json', { fsImpl: fakeFs(JSON.stringify({ wave: 'S', pal: 'custom' })) }).get().miniWave, 'bg', 'an older settings file gets the default');
});

test('mini wave strength is a whole percent from 15 to 100', () => {
  assert.equal(DEFAULTS.miniStrength, 45);
  assert.equal(sanitize({ miniStrength: 70 }).miniStrength, 70);
  assert.equal(sanitize({ miniStrength: 0 }).miniStrength, 15);
  assert.equal(sanitize({ miniStrength: -50 }).miniStrength, 15);
  assert.equal(sanitize({ miniStrength: 1000 }).miniStrength, 100);
  assert.equal(sanitize({ miniStrength: 44.6 }).miniStrength, 45);
  for (const bad of ['50', null, NaN, Infinity, {}, [50], true]) assert.equal(sanitize({ miniStrength: bad }).miniStrength, 45, String(bad));
  const store = createStore('s.json', { fsImpl: fakeFs(), ...fakeTimers() });
  assert.equal(store.set({ miniStrength: 80 }).miniStrength, 80);
  assert.equal(store.set({ miniStrength: 'loud' }).miniStrength, 80, 'an invalid value keeps the current one');
});

test('the last settings tab is remembered and only a real tab is accepted', () => {
  assert.equal(DEFAULTS.tab, 'viz');
  for (const t of ['viz', 'col', 'win']) assert.equal(sanitize({ tab: t }).tab, t);
  for (const bad of ['', 'colors', 'WIN', null, 2, {}, ['win']]) assert.equal(sanitize({ tab: bad }).tab, 'viz', String(bad));
});

test('resetting means saving the defaults over everything, including a custom palette', () => {
  const store = createStore('s.json', { fsImpl: fakeFs(), ...fakeTimers() });
  store.set({ wave: 'S', pal: 'custom', c: ['#8305eb', '#1463ff', '#e56161'], pin: false, invert: true, miniWave: 'bar', miniStrength: 90, miniLayout: 'slim', tab: 'win' });
  assert.deepEqual(store.set(DEFAULTS), DEFAULTS);
});
