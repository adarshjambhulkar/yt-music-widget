const assert = require('node:assert/strict');
const { test } = require('node:test');
const Viz = require('../src/shared/viz.js');

// A canvas 2D context that records calls and never throws.
function recorder() {
  const calls = [];
  const state = {};
  const ctx = new Proxy(state, {
    get(target, prop) {
      if (prop === 'calls') return calls;
      if (prop in target) return target[prop];
      return (...args) => {
        calls.push([prop, args]);
        if (String(prop).startsWith('create')) return { addColorStop() {} };
        return undefined;
      };
    },
    set(target, prop, value) { target[prop] = value; calls.push(['set:' + String(prop), [value]]); return true; },
  });
  return ctx;
}

const COLORS = ['#ff3b5c', '#ff7a45', '#ff4fa3'];
const loud = (n = Viz.BANDS) => Array.from({ length: n }, (_, i) => Math.max(0.05, 0.9 - i / n));

function warmed(levels) {
  const engine = Viz.createEngine();
  if (levels) engine.setLevels(levels);
  for (let i = 0; i < 90; i++) engine.step(1 / 60, 400);
  return engine;
}
const paintStyle = (id, engine, over = {}) => {
  const ctx = recorder();
  Viz.paint(ctx, { styleId: id, W: 400, H: 28, dpr: 1.5, colors: COLORS, engine, buttons: null, edge: 0, ...over });
  return ctx;
};

test('there are 16 styles with stable ids, each with a name and a draw function', () => {
  assert.equal(Viz.STYLES.length, 16);
  assert.equal(Viz.STYLES.map((s) => s.id).join(''), 'ACDEFGIJTMOPQRSU');
  for (const removed of ['B', 'H', 'K', 'L', 'N']) assert.ok(!Viz.STYLES.some((s) => s.id === removed));
  for (const s of Viz.STYLES) {
    assert.equal(typeof s.name, 'string');
    assert.ok(s.name.length > 2);
    assert.equal(typeof s.draw, 'function');
  }
});

test('every style paints with audio, when idle, and at narrow and wide bar sizes', () => {
  const active = warmed(loud());
  const idle = warmed(null);
  for (const s of Viz.STYLES) {
    for (const W of [120, 400, 1000]) {
      for (const [label, engine] of [['active', active], ['idle', idle]]) {
        const ctx = paintStyle(s.id, engine, { W });
        assert.ok(ctx.calls.length > 3, `${s.id} ${label} W=${W} drew nothing`);
        const bad = ctx.calls.flatMap(([, args]) => args).filter((a) => typeof a === 'number' && !Number.isFinite(a));
        assert.equal(bad.length, 0, `${s.id} ${label} W=${W} produced a non-finite coordinate`);
      }
    }
  }
});

test('wave shapes react to audio: loud input draws different geometry than silence', () => {
  const active = warmed(loud()), idle = warmed(null);
  for (const id of ['A', 'D', 'E', 'F', 'J', 'T', 'O', 'P', 'Q', 'R', 'S', 'U']) {
    const a = JSON.stringify(paintStyle(id, active).calls);
    const b = JSON.stringify(paintStyle(id, idle).calls);
    assert.ok(a !== b, `${id} looks the same with and without audio`);
  }
});

test('button fade and end fade erase with destination-out; no fade means no erase', () => {
  const engine = warmed(loud());
  const erases = (ctx) => ctx.calls.filter(([name]) => name === 'fillRect').length;
  const plain = paintStyle('D', engine);
  const withButtons = paintStyle('D', engine, { buttons: { left: 56, right: 92 } });
  const withEdge = paintStyle('D', engine, { edge: 40 });
  assert.equal(erases(withButtons) - erases(plain), 2);
  assert.equal(erases(withEdge) - erases(plain), 2);
  // an oversized edge fade is clamped to half the bar
  const huge = paintStyle('D', engine, { edge: 9999 });
  const rects = huge.calls.filter(([name]) => name === 'fillRect').slice(-2);
  assert.ok(rects.every(([, args]) => args[2] <= 200));
});

test('engine accepts only 32 finite levels in 0..1', () => {
  const e = Viz.createEngine();
  assert.equal(e.setLevels(loud()), true);
  assert.equal(e.setLevels([0.5]), false);
  assert.equal(e.setLevels(Array(Viz.BANDS).fill(NaN)), false);
  assert.equal(e.setLevels(Array(Viz.BANDS).fill(1.5)), false);
  assert.equal(e.setLevels(null), false);
  assert.equal(e.playing, true); // rejected input did not change the state
});

test('engine rises quickly, falls slowly, and settles to silence', () => {
  const e = Viz.createEngine();
  e.setLevels(Array(Viz.BANDS).fill(1));
  e.step(0.03, 400);
  const rise = e.bins[0];
  assert.ok(rise > 0.5);
  e.setLevels(Array(Viz.BANDS).fill(0));
  e.step(0.03, 400);
  assert.ok(e.bins[0] > rise * 0.7, 'fell too fast');
  for (let i = 0; i < 400; i++) e.step(1 / 60, 400);
  assert.ok(e.bins[0] < 0.001);
  assert.equal(e.playing, false);
});

test('presets have three valid hex colors and unique ids', () => {
  const ids = new Set();
  for (const p of Viz.PRESETS) {
    assert.ok(!ids.has(p.id)); ids.add(p.id);
    assert.equal(p.colors.length, 3);
    assert.ok(p.colors.every((c) => /^#[0-9a-f]{6}$/i.test(c)));
  }
});


test('horizontal meter styles grow with the audio level', () => {
  const active = warmed(loud()), idle = warmed(null);
  // total width of every drawn bar that is not the full-width track
  const filled = (ctx) => ctx.calls
    .filter(([name]) => name === 'roundRect')
    .map(([, a]) => a[2]).filter((w) => w < 399).reduce((a, b) => a + b, 0);
  for (const id of ['O', 'Q', 'R']) {
    assert.ok(filled(paintStyle(id, active)) > filled(paintStyle(id, idle)) + 20, id + ' did not grow with the level');
  }
});

test('segmented meters light more segments when louder', () => {
  const lit = (ctx) => ctx.calls.filter(([name, a]) => name === 'set:fillStyle' && a[0].startsWith('rgb(')).length;
  assert.ok(lit(paintStyle('P', warmed(loud()))) > lit(paintStyle('P', warmed(null))));
});

test('removed saved styles are not part of the engine any more', () => {
  const e = Viz.createEngine();
  assert.equal(e.pulses, undefined);
  assert.equal(e.hist, undefined);
});

test('edge LED end dots hold their peak, drift back slowly, and never sit below the level', () => {
  const e = Viz.createEngine();
  e.setLevels(loud());
  for (let i = 0; i < 30; i++) e.step(1 / 60, 400);
  const peak = e.rowPk[0];
  assert.ok(peak > 0.3, 'dot did not rise with the level');
  e.setLevels(Array(Viz.BANDS).fill(0));
  for (let i = 0; i < 18; i++) e.step(1 / 60, 400);            // 0.3 s of silence: still holding
  assert.ok(e.rowPk[0] >= peak * 0.9, 'dot dropped during the hold time');
  let below = 0;
  for (let i = 0; i < 60 * 4; i++) {                            // 4 more seconds
    e.step(1 / 60, 400);
    for (let r = 0; r < 3; r++) if (e.rowPk[r] < 0) below++;
  }
  assert.equal(below, 0);
  assert.ok(e.rowPk[0] < peak * 0.3, 'dot never came back down');
  assert.ok(e.rowPk[0] >= 0);
});

test('edge LED meters draw an end dot per row on each side when loud, none when silent', () => {
  const arcs = (ctx) => ctx.calls.filter(([name]) => name === 'arc').length;
  assert.equal(arcs(paintStyle('S', warmed(loud()))), 6);
  assert.equal(arcs(paintStyle('S', warmed(null))), 0);
});

test('Invert direction changes every directional style and leaves the symmetrical ones alone', () => {
  const engine = warmed(loud());
  const unaffected = new Set(['C', 'G', 'I', 'M']);
  for (const st of Viz.STYLES) {
    const normal = JSON.stringify(paintStyle(st.id, engine).calls);
    const inverted = JSON.stringify(paintStyle(st.id, engine, { invert: true }).calls);
    if (unaffected.has(st.id)) {
      assert.equal(st.inverts, false, st.id);
      assert.ok(normal === inverted, st.id + ' should look the same inverted');
    } else {
      assert.equal(st.inverts, true, st.id);
      assert.ok(normal !== inverted, st.id + ' did not change when inverted');
    }
  }
});

test('inverted styles stay inside the bar and keep finite numbers at every width', () => {
  const engine = warmed(loud());
  for (const st of Viz.STYLES) {
    for (const W of [120, 400, 1000]) {
      const ctx = paintStyle(st.id, engine, { W, invert: true });
      const bad = ctx.calls.flatMap(([, a]) => a).filter((x) => typeof x === 'number' && !Number.isFinite(x));
      assert.equal(bad.length, 0, st.id + ' W=' + W);
    }
  }
});

test('Mirror bars normally grow from the middle, inverted they grow from the top and bottom edges', () => {
  const engine = warmed(loud());
  const rects = (ctx) => ctx.calls.filter(([n]) => n === 'roundRect').map(([, a]) => a);
  const normal = rects(paintStyle('A', engine)), inverted = rects(paintStyle('A', engine, { invert: true }));
  assert.ok(normal.every(([, y, , h]) => Math.abs(y + h / 2 - 14) < 0.01), 'normal bars are centred on the middle line');
  assert.equal(inverted.length, normal.length * 2);
  assert.ok(inverted.every(([, y, , h]) => y === 0 || Math.abs(y + h - 28) < 0.01), 'inverted bars touch the top or bottom edge');
});

test('Centre meters grow outward from the middle, inverted they grow inward from the edges', () => {
  const engine = warmed(loud());
  const fills = (ctx) => ctx.calls.filter(([n, a]) => n === 'roundRect' && a[2] < 399).map(([, a]) => a);
  const normal = fills(paintStyle('Q', engine)), inverted = fills(paintStyle('Q', engine, { invert: true }));
  assert.ok(normal.every(([x, , w]) => Math.abs(x + w / 2 - 200) < 0.01), 'normal bars are centred');
  assert.ok(inverted.every(([x, , w]) => x === 0 || Math.abs(x + w - 400) < 0.01), 'inverted bars touch an edge');
});

test('Peak dots (hold) per-band dots hold, then fall slowly, and never sit below the level', () => {
  const e = Viz.createEngine();
  e.setLevels(loud());
  for (let i = 0; i < 30; i++) e.step(1 / 60, 400);
  const peak = e.hpk[0];
  assert.ok(peak > 0.3);
  e.setLevels(Array(Viz.BANDS).fill(0));
  for (let i = 0; i < 30; i++) e.step(1 / 60, 400);              // 0.5 s: still held
  assert.ok(e.hpk[0] >= peak * 0.9, 'dropped during the hold time');
  for (let i = 0; i < 60 * 4; i++) {
    e.step(1 / 60, 400);
    for (let b = 0; b < Viz.BANDS; b++) assert.ok(e.hpk[b] >= e.bins[b] - 1e-6, 'dot below the level');
  }
  assert.ok(e.hpk[0] < peak * 0.3, 'never came back down');
});

test('horizontal Peak dots (hold): four rows, a dot on each side of each, moving with the level', () => {
  const dotX = (ctx) => ctx.calls.filter(([n]) => n === 'arc').map(([, a]) => a[0]);
  const loudDots = dotX(paintStyle('U', warmed(loud()))), idleDots = dotX(paintStyle('U', warmed(null)));
  assert.equal(loudDots.length, 8);
  assert.equal(idleDots.length, 8);
  assert.ok(idleDots.every((x) => Math.abs(x - 2.8) < 1e-6 || Math.abs(x - 397.2) < 1e-6), 'idle dots rest at the two edges');
  assert.ok(loudDots[0] > 50, 'bass dot did not move out');
  const inverted = dotX(paintStyle('U', warmed(loud()), { invert: true }));
  assert.equal(inverted.length, 8); // mirroring is done by a canvas flip, so the dots are still drawn
});

test('horizontal Peak dots (hold) rows hold their dot, then fall', () => {
  const e = Viz.createEngine();
  e.setLevels(loud());
  for (let i = 0; i < 30; i++) e.step(1 / 60, 400);
  const peak = e.hrowPk[0];
  assert.ok(peak > 0.3);
  e.setLevels(Array(Viz.BANDS).fill(0));
  for (let i = 0; i < 30; i++) e.step(1 / 60, 400);
  assert.ok(e.hrowPk[0] >= peak * 0.9);
  for (let i = 0; i < 60 * 4; i++) e.step(1 / 60, 400);
  assert.ok(e.hrowPk[0] < peak * 0.3);
});

test('Peak dots (hold) draws bold marks: wide live bars and dots at least 4 px across', () => {
  const engine = warmed(loud());
  const v = paintStyle('T', engine);
  const bars = v.calls.filter(([n]) => n === 'fillRect').map(([, a]) => a);
  assert.ok(bars.length > 0 && bars.every(([, , w]) => w >= 3.5), 'vertical live bars too thin');
  const dots = v.calls.filter(([n]) => n === 'arc').map(([, a]) => a[2]);
  assert.ok(dots.length > 0 && dots.every((r) => r * 2 >= 4.5), 'vertical dots too small');
  const h = paintStyle('U', engine);
  const rowBars = h.calls.filter(([n]) => n === 'roundRect').map(([, a]) => a[3]);
  assert.ok(rowBars.length === 8 && rowBars.every((th) => th >= 4), 'horizontal live bars thinner than Level meters');
  assert.ok(h.calls.filter(([n]) => n === 'arc').every(([, a]) => a[2] * 2 >= 5), 'horizontal dots too small');
});

test('horizontal Peak dots (hold) uses the same bar thickness and row layout as Level meters', () => {
  const engine = warmed(loud());
  const rows = (id) => paintStyle(id, engine).calls.filter(([n]) => n === 'roundRect').map(([, a]) => [a[1], a[3]]);
  const level = rows('O').filter(([, th]) => th === 4);                 // track and fill rows of Level meters
  const hold = rows('U');
  assert.ok(hold.length === 8);
  for (const [y, th] of hold) assert.ok(level.some(([ly, lth]) => Math.abs(ly - y) < 0.01 && lth === th), 'row at y=' + y + ' does not line up with Level meters');
});

test('horizontal Peak dots (hold) runs edge to centre normally and centre to edge when inverted', () => {
  const engine = warmed(loud());
  const bars = (ctx) => ctx.calls.filter(([n]) => n === 'roundRect').map(([, a]) => a);
  const normal = bars(paintStyle('U', engine)), inverted = bars(paintStyle('U', engine, { invert: true }));
  assert.ok(normal.every(([x, , w]) => x === 0 || Math.abs(x + w - 400) < 1e-6), 'normal bars should start at an edge');
  assert.ok(inverted.every(([x, , w]) => Math.abs(x + w - 200) < 1e-6 || x === 200), 'inverted bars should start at the middle');
  const dots = (ctx) => ctx.calls.filter(([n]) => n === 'arc').map(([, a]) => a[0]);
  const nd = dots(paintStyle('U', engine)), id = dots(paintStyle('U', engine, { invert: true }));
  assert.ok(nd[0] < 200 && nd[1] > 200, 'one dot on each side');
  assert.ok(id[0] < 200 && id[1] > 200, 'inverted: one dot on each side of the middle');
  assert.ok(id[0] > 0 && id[1] < 400);
});

test('there are 19 color presets, and each accent stands apart from its gradient', () => {
  assert.equal(Viz.PRESETS.length, 19);
  assert.equal(Viz.PRESETS[0].id, 'ember');
  const ids = Viz.PRESETS.map((p) => p.id);
  for (const old of ['ember', 'ocean', 'mint', 'sunset', 'neon', 'rose', 'mono']) assert.ok(ids.includes(old), old);
  for (const p of Viz.PRESETS) {
    assert.notEqual(p.colors[2].toLowerCase(), p.colors[0].toLowerCase(), p.id + ' accent equals start');
    assert.notEqual(p.colors[2].toLowerCase(), p.colors[1].toLowerCase(), p.id + ' accent equals end');
    assert.ok(p.name.length > 2 && p.name.length <= 9, p.id + ' name must fit its swatch');
  }
});

test('fill mode draws thin rows, as many as fit, for the meter styles', () => {
  const engine = warmed(loud());
  const tracks = (ctx) => ctx.calls.filter(([name, a]) => name === 'roundRect' && a[2] >= 399); // the full-width tracks (the level bars are shorter)
  for (const [H, atLeast] of [[96, 17], [64, 11]]) {
    const normal = tracks(paintStyle('O', engine, { H }));
    const filled = tracks(paintStyle('O', engine, { H, fill: true }));
    assert.equal(normal.length, 4, 'without fill there are still four rows');
    assert.ok(filled.length >= atLeast, `H=${H}: only ${filled.length} rows`);
    assert.ok(filled.every(([, a]) => a[3] === 3), 'fill rows are 3 px tall');
    assert.ok(filled.every(([, a]) => a[1] >= 0 && a[1] + a[3] <= H), 'every row is inside the area');
  }
});

test('every style paints finite shapes in a tall area, with and without fill, normal and inverted', () => {
  const active = warmed(loud()), idle = warmed(null);
  for (const s of Viz.STYLES) {
    for (const H of [64, 96]) {
      for (const fill of [false, true]) {
        for (const invert of [false, true]) {
          for (const engine of [active, idle]) {
            const ctx = paintStyle(s.id, engine, { W: 360, H, fill, invert });
            assert.ok(ctx.calls.length > 3, `${s.id} H=${H} fill=${fill} drew nothing`);
            const bad = ctx.calls.flatMap(([, args]) => args).filter((a) => typeof a === 'number' && !Number.isFinite(a));
            assert.equal(bad.length, 0, `${s.id} H=${H} fill=${fill} produced a non-finite number`);
          }
        }
      }
    }
  }
});

test('fill mode leaves the other styles and the normal bar drawing unchanged', () => {
  const engine = warmed(loud());
  const shape = (ctx) => JSON.stringify(ctx.calls);
  for (const id of ['A', 'C', 'D', 'E', 'F', 'G', 'I', 'J', 'T', 'M', 'R', 'U']) {
    assert.equal(shape(paintStyle(id, engine, { fill: true })), shape(paintStyle(id, engine)), id);
  }
  for (const id of ['O', 'P', 'Q', 'S']) {
    assert.equal(shape(paintStyle(id, engine, { fill: false })), shape(paintStyle(id, engine)), id + ' without fill');
  }
});

test('Edge LED meters in a tall area keep the normal LED size, end dots and row spacing, with only a few more rows', () => {
  const engine = warmed(loud());
  paintStyle('S', engine, { W: 360, H: 96, fill: true });                  // the first paint starts tracking the dots
  for (let i = 0; i < 40; i++) engine.step(1 / 60, 360);
  const leds = (ctx) => ctx.calls.filter(([name, a]) => name === 'fillRect' && a[2] === 5 && a[3] === 6);
  const dots = (ctx) => ctx.calls.filter(([name]) => name === 'arc');
  const rowsOf = (ctx) => new Set(leds(ctx).map(([, a]) => a[1])).size;
  const sameSize = paintStyle('S', engine, { W: 360, H: 96, fill: true });
  assert.equal(rowsOf(sameSize), 5, 'five rows in the card');
  assert.ok(leds(sameSize).length > 100, 'LEDs are the usual 5 x 6 size');
  assert.ok(dots(sameSize).length >= 2 * 4, 'the delayed end dots are still drawn, on both sides');
  assert.equal(rowsOf(paintStyle('S', engine, { W: 360, H: 64, fill: true })), 4, 'four rows in the slim view');
  assert.equal(rowsOf(paintStyle('S', engine, { W: 360, H: 28 })), 3, 'the bar still has its three rows');
  // rows stay close together (2 px apart, like the other meters) and sit in the middle with space above and below
  const ys = [...new Set(leds(sameSize).map(([, a]) => a[1]))].sort((a, b) => a - b);
  const gaps = ys.slice(1).map((y, i) => +(y - ys[i] - 6).toFixed(3));
  assert.ok(gaps.every((g) => g === 2), 'rows are 2 px apart: ' + gaps);
  const above = ys[0], below = 96 - (ys.at(-1) + 6);
  assert.ok(above > 20 && Math.abs(above - below) < 0.01, 'centred with space above and below: ' + above + ' / ' + below);
});

test('Edge LED meters: the end dots hold their highest point and then follow back down, in a tall area too', () => {
  const e = Viz.createEngine();
  e.trackRows(5);
  e.setLevels(loud());
  for (let i = 0; i < 30; i++) e.step(1 / 60, 360);
  const high = e.rowTrack.get(5).pk[0];
  assert.ok(high > 0.3, 'a peak was caught');
  e.setLevels(Array(Viz.BANDS).fill(0));
  for (let i = 0; i < 18; i++) e.step(1 / 60, 360);          // 0.3 s of silence: still holding
  assert.equal(e.rowTrack.get(5).pk[0], high);
  for (let i = 0; i < 60 * 4; i++) e.step(1 / 60, 360);      // then it drifts back
  assert.ok(e.rowTrack.get(5).pk[0] < high / 2);
});
