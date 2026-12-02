// Visualizer: color presets, the wave styles, and the audio smoothing engine.
// Shared by the renderer (a plain script in renderer/index.html, as window.YtmViz), the main process (settings.js reads the preset list) and the tests (require).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.YtmViz = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BANDS = 32;   // audio bands received from the site view (low -> high frequency)
  const PEAK_HOLD = 0.6;  // seconds a peak dot stays at its highest point
  const PEAK_FALL = 0.35; // then it drifts back by this much of the full range per second

  // [start, end, accent]: the bar gradient runs start -> end; the accent is used for peak dots and highlights.
  const PRESETS = [
    { id: 'ember', name: 'Ember', colors: ['#ff3b5c', '#ff7a45', '#ffd166'] },
    { id: 'sunset', name: 'Sunset', colors: ['#ff9a3c', '#ff3cac', '#ffe14d'] },
    { id: 'fire', name: 'Fire', colors: ['#ff2d2d', '#ffb020', '#fff1a8'] },
    { id: 'lava', name: 'Lava', colors: ['#ff512f', '#dd2476', '#ffb199'] },
    { id: 'coral', name: 'Coral', colors: ['#ff6f61', '#ffb88c', '#ff3d7f'] },
    { id: 'gold', name: 'Gold', colors: ['#f59e0b', '#fde047', '#fff7ae'] },
    { id: 'rose', name: 'Rose', colors: ['#ff6b9d', '#c44dff', '#ffd0e6'] },
    { id: 'candy', name: 'Candy', colors: ['#ff5fa2', '#5ee7ff', '#fff27a'] },
    { id: 'grape', name: 'Grape', colors: ['#8b5cf6', '#ec4899', '#f5d0fe'] },
    { id: 'midnight', name: 'Midnight', colors: ['#3b82f6', '#8b5cf6', '#93c5fd'] },
    { id: 'ocean', name: 'Ocean', colors: ['#22d3ee', '#6366f1', '#a78bfa'] },
    { id: 'ice', name: 'Ice', colors: ['#7dd3fc', '#67e8f9', '#ffffff'] },
    { id: 'aurora', name: 'Aurora', colors: ['#34d399', '#818cf8', '#f0abfc'] },
    { id: 'mint', name: 'Mint', colors: ['#34d399', '#a3e635', '#2dd4bf'] },
    { id: 'forest', name: 'Forest', colors: ['#16a34a', '#84cc16', '#fde047'] },
    { id: 'neon', name: 'Neon', colors: ['#39ff14', '#00e5ff', '#ff00e5'] },
    { id: 'cyber', name: 'Cyber', colors: ['#ff2bd6', '#00e5ff', '#faff00'] },
    { id: 'steel', name: 'Steel', colors: ['#94a3b8', '#38bdf8', '#e2e8f0'] },
    { id: 'mono', name: 'Mono', colors: ['#ffffff', '#9ca3af', '#d1d5db'] },
  ];

  // Level, Segmented and Centre meters normally draw a few thick rows. With E.fill (a tall area such as the
  // mini view's background) they draw thin rows instead, as many as fit. Edge LED meters keep their normal
  // LED size and end dots; they only get a few more rows, spread over the height (see style S).
  const FILL_TH = 3, FILL_GAP = 2;
  const rowCount = (E, n) => (E.fill ? Math.max(n, Math.floor((E.H + FILL_GAP) / (FILL_TH + FILL_GAP))) : n);

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const rgba = (h, a) => { const [r, g, b] = rgbOf(h); return `rgba(${r},${g},${b},${a})`; };
  const mix = (a, b, t) => {
    const A = rgbOf(a), B = rgbOf(b);
    return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
  };
  function rr(ctx, x, y, w, h, r) {
    if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); }
    else ctx.fillRect(x, y, w, h);
  }

  /* ---------- engine: real audio levels -> smoothed spectrum ---------- */
  function createEngine() {
    const e = {
      bins: new Float32Array(BANDS), targets: new Float32Array(BANDS), peaks: new Float32Array(BANDS),
      phase: 0, level: 0, playing: false,
      // Delayed end dots for the 3-row LED meters: each holds its highest point, then drifts back.
      rowPk: new Float32Array(3), rowHold: new Float32Array(3),
      // The same end dots for other row counts (the tall version has 4 or 5 rows): { pk, hold } per count.
      rowTrack: new Map(),
      // Hold-and-fall peak per band for "Peak dots (hold)".
      hpk: new Float32Array(BANDS), hhold: new Float32Array(BANDS),
      // Hold-and-fall peak per row for the horizontal "Peak dots (hold)" (same four rows as Level meters).
      hrowPk: new Float32Array(4), hrowHold: new Float32Array(4),
    };
    // Accepts exactly BANDS finite values in 0..1; anything else is ignored.
    e.setLevels = (levels) => {
      if (!levels || levels.length !== BANDS) return false;
      for (let i = 0; i < BANDS; i++) if (!Number.isFinite(levels[i]) || levels[i] < 0 || levels[i] > 1) return false;
      let any = false;
      for (let i = 0; i < BANDS; i++) { e.targets[i] = levels[i]; if (levels[i] > 0.001) any = true; }
      e.playing = any;
      return true;
    };
    // Starts tracking end dots for `n` rows (a style asks for this when it draws; the dots appear from the next frame).
    e.trackRows = (n) => {
      if (!e.rowTrack.has(n)) e.rowTrack.set(n, { pk: new Float32Array(n), hold: new Float32Array(n) });
      return e.rowTrack.get(n);
    };
    e.step = (dt) => {
      if (e.playing) e.phase += dt;
      for (let i = 0; i < BANDS; i++) {
        const t = e.targets[i];
        e.bins[i] += (t - e.bins[i]) * (1 - Math.exp(-dt / (t > e.bins[i] ? 0.03 : 0.14)));
        e.peaks[i] = Math.max(e.bins[i], e.peaks[i] - dt * 0.6);
        holdPeak(e.hpk, e.hhold, i, e.bins[i], dt);
      }
      let s = 0; for (let i = 0; i < 8; i++) s += e.bins[i];
      e.level = clamp((s / 8) * 1.5, 0, 1);
      for (let i = 0; i < 3; i++) holdPeak(e.rowPk, e.rowHold, i, group(e, i, 3).v, dt);
      for (let i = 0; i < 4; i++) holdPeak(e.hrowPk, e.hrowHold, i, group(e, i, 4).v, dt);
      for (const [n, t] of e.rowTrack) for (let i = 0; i < n; i++) holdPeak(t.pk, t.hold, i, group(e, i, n).v, dt);
    };
    return e;
  }

  // Peak-hold: jump up with the level, stay put for PEAK_HOLD seconds, then fall slowly.
  function holdPeak(pk, hold, i, v, dt) {
    if (v >= pk[i]) { pk[i] = v; hold[i] = PEAK_HOLD; }
    else if (hold[i] > 0) hold[i] -= dt;
    else pk[i] = Math.max(v, pk[i] - dt * PEAK_FALL);
  }

  const binAt = (e, f) => {
    const x = clamp(f, 0, 1) * (BANDS - 1), i = Math.floor(x), j = Math.min(BANDS - 1, i + 1), k = x - i;
    return e.bins[i] * (1 - k) + e.bins[j] * k;
  };
  const peakAt = (e, f) => e.peaks[Math.round(clamp(f, 0, 1) * (BANDS - 1))];
  const waveAt = (e, xn, p) => {
    const a = Math.min(1, binAt(e, xn) * 1.3);
    return a * (0.6 * Math.sin(xn * 38 + p * 7) + 0.3 * Math.sin(xn * 91 - p * 11) + 0.18 * Math.sin(xn * 173 + p * 17));
  };

  // Average level and peak of the i-th of n equal frequency groups (low -> high).
  // Higher groups are naturally quieter, so they get a gain boost to read at a similar size.
  function group(e, i, n) {
    const per = BANDS / n, from = Math.floor(i * per), to = Math.floor((i + 1) * per), gain = 1 + (i / Math.max(1, n - 1)) * 1.4;
    let v = 0, pk = 0;
    for (let b = from; b < to; b++) { v += e.bins[b]; pk += e.peaks[b]; }
    const c = Math.max(1, to - from);
    return { v: clamp((v / c) * gain, 0, 1), pk: clamp((pk / c) * gain, 0, 1) };
  }

  /* ---------- wave styles: draw(ctx, gradient, E) with E = { W, H, mid, e, C, inv } ----------
     Invert direction (E.inv):
       flipV  styles grow from the bottom      -> inverted they hang from the top (paint() flips them)
       flipH  styles fill left to right        -> inverted they fill right to left (paint() flips them)
       other styles handle `inv` themselves (centre <-> edge), or ignore it (pure waves and glows). */
  const STYLES = [
    { id: 'A', name: 'Mirror bars', inverts: true, draw(ctx, g, E) {
        // normal: bars grow up and down from the middle line. inverted: from the top and bottom edges inward.
        const { W, H, e, inv } = E, n = Math.max(24, Math.round(W / 5.5)), step = W / n, bw = step * 0.58;
        ctx.fillStyle = g;
        for (let i = 0; i < n; i++) {
          const v = binAt(e, i / (n - 1)), x = i * step + (step - bw) / 2;
          if (inv) {
            const hh = 1 + v * (H / 2 - 2);
            rr(ctx, x, 0, bw, hh, bw / 2); rr(ctx, x, H - hh, bw, hh, bw / 2);
          } else {
            const h = 2 + v * (H - 5);
            rr(ctx, x, (H - h) / 2, bw, h, bw / 2);
          }
        }
      } },
    { id: 'C', name: 'Layered ribbons', inverts: false, draw(ctx, g, E) {
        const { W, H, mid, e, C } = E;
        const rib = [{ c: C[0], k: 1, o: 0 }, { c: C[2], k: 1.35, o: 1.9 }, { c: C[1], k: 0.8, o: 3.6 }];
        ctx.globalCompositeOperation = 'lighter';
        for (const r of rib) {
          ctx.fillStyle = r.c; ctx.globalAlpha = 0.42; ctx.beginPath();
          for (let x = 0; x <= W; x += 2) {
            const s = Math.abs(waveAt(e, x / W, e.phase * r.k + r.o)) * (H * 0.46) + 0.8;
            x === 0 ? ctx.moveTo(x, mid - s) : ctx.lineTo(x, mid - s);
          }
          for (let x = W; x >= 0; x -= 2) {
            const s = Math.abs(waveAt(e, x / W, e.phase * r.k + r.o)) * (H * 0.46) + 0.8;
            ctx.lineTo(x, mid + s);
          }
          ctx.closePath(); ctx.fill();
        }
      } },
    { id: 'D', name: 'Mountain spectrum', inverts: true, flipV: true, draw(ctx, g, E) {
        const { W, H, e, C } = E;
        const fill = ctx.createLinearGradient(0, 0, 0, H);
        fill.addColorStop(0, rgba(C[0], 0.85)); fill.addColorStop(1, rgba(C[1], 0.08));
        ctx.beginPath(); ctx.moveTo(0, H);
        for (let x = 0; x <= W; x += 2) ctx.lineTo(x, H - 1 - binAt(e, x / W) * (H - 4));
        ctx.lineTo(W, H); ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
        ctx.beginPath();
        for (let x = 0; x <= W; x += 2) {
          const y = H - 1 - binAt(e, x / W) * (H - 4);
          x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.lineWidth = 1.2; ctx.strokeStyle = g; ctx.stroke();
      } },
    { id: 'E', name: 'LED columns', inverts: true, flipV: true, draw(ctx, g, E) {
        const { W, H, e, C } = E, cols = Math.max(16, Math.round(W / 8)), rows = 7, cw = W / cols, ch = H / rows, d = 2.1;
        for (let c = 0; c < cols; c++) {
          const lit = Math.round(binAt(e, c / (cols - 1)) * rows);
          for (let r = 0; r < rows; r++) {
            ctx.fillStyle = r < lit ? (r > rows * 0.6 ? C[2] : r > rows * 0.3 ? C[0] : C[1]) : 'rgba(255,255,255,.08)';
            ctx.fillRect(c * cw + (cw - d) / 2, H - (r + 1) * ch + (ch - d) / 2, d, d);
          }
        }
      } },
    { id: 'F', name: 'Radiate from centre', inverts: true, draw(ctx, g, E) {
        // bass in the middle, highs toward both ends. inverted: bars grow from the top and bottom edges inward.
        const { W, H, e, C, inv } = E, n = Math.max(12, Math.floor(W / 2 / 5.5)), step = (W / 2) / n, bw = step * 0.6;
        for (let i = 0; i < n; i++) {
          const v = binAt(e, i / (n - 1));
          ctx.fillStyle = mix(C[0], C[1], i / n); ctx.globalAlpha = 1 - (i / n) * 0.55;
          const xr = W / 2 + i * step + (step - bw) / 2, xl = W / 2 - (i + 1) * step + (step - bw) / 2;
          if (inv) {
            const hh = 1 + v * (H / 2 - 2);
            rr(ctx, xr, 0, bw, hh, bw / 2); rr(ctx, xr, H - hh, bw, hh, bw / 2);
            rr(ctx, xl, 0, bw, hh, bw / 2); rr(ctx, xl, H - hh, bw, hh, bw / 2);
          } else {
            const h = 2 + v * (H - 5);
            rr(ctx, xr, (H - h) / 2, bw, h, bw / 2); rr(ctx, xl, (H - h) / 2, bw, h, bw / 2);
          }
        }
      } },
    { id: 'G', name: 'Flowing waves', inverts: false, draw(ctx, g, E) {
        const { W, H, mid, e, C } = E;
        const lv = Math.max(e.level * 1.15, e.playing ? 0.05 : 0.02);
        const layers = [
          { f: 2.2, s: 1.0, a: 1.0, w: 1.9, c: C[0] }, { f: 3.4, s: -1.3, a: 0.7, w: 1.3, c: C[2] },
          { f: 1.6, s: 0.7, a: 0.55, w: 1.3, c: C[1] }, { f: 5.1, s: 1.9, a: 0.35, w: 1, c: C[1] },
        ];
        ctx.globalCompositeOperation = 'lighter';
        for (const l of layers) {
          ctx.strokeStyle = l.c; ctx.lineWidth = l.w; ctx.beginPath();
          for (let x = 0; x <= W; x += 2) {
            const xn = x / W, env = Math.pow(Math.sin(Math.PI * xn), 1.4);
            const y = mid + Math.sin(xn * Math.PI * 4 * l.f + e.phase * l.s * 3) * H * 0.45 * l.a * lv * env;
            x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      } },
    { id: 'I', name: 'Stereo lines', inverts: false, draw(ctx, g, E) {
        const { W, H, e, C } = E;
        const rows = [[H * 0.27, e.phase, C[0]], [H * 0.73, e.phase + 2.3, C[1]]];
        ctx.lineWidth = 1.3; ctx.lineJoin = 'round';
        for (const [yc, p, col] of rows) {
          ctx.strokeStyle = col; ctx.beginPath();
          for (let x = 0; x <= W; x += 2) {
            const y = yc - waveAt(e, x / W, p) * H * 0.24;
            x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      } },
    { id: 'J', name: 'Peak dots', inverts: true, flipV: true, draw(ctx, g, E) {
        const { W, H, e, C } = E, cols = Math.max(16, Math.round(W / 8.3)), cw = W / cols;
        for (let c = 0; c < cols; c++) {
          const f = c / (cols - 1), v = binAt(e, f), pk = peakAt(e, f);
          ctx.fillStyle = mix(C[0], C[1], c / cols); ctx.globalAlpha = 0.28;
          const h = 1 + v * (H - 4); ctx.fillRect(c * cw + cw * 0.22, H - 1 - h, cw * 0.56, h);
          ctx.globalAlpha = 1;
          ctx.beginPath(); ctx.arc(c * cw + cw / 2, H - 2.2 - pk * (H - 6), 1.5, 0, Math.PI * 2); ctx.fill();
        }
      } },
    { id: 'T', name: 'Peak dots (hold)', inverts: true, flipV: true, draw(ctx, g, E) {
        // A bold dot per column that jumps up with the sound, holds there for a moment, then drifts
        // back down. A bar shows the live level so you can see the dot lagging behind it.
        const { W, H, e, C } = E, cols = Math.max(16, Math.round(W / 8.3)), cw = W / cols;
        for (let c = 0; c < cols; c++) {
          const f = c / (cols - 1), v = binAt(e, f), pk = e.hpk[Math.round(f * (BANDS - 1))];
          ctx.fillStyle = mix(C[0], C[1], c / cols);
          ctx.globalAlpha = 0.3;
          const h = 1 + v * (H - 4); ctx.fillRect(c * cw + cw * 0.2, H - 1 - h, cw * 0.6, h);
          ctx.globalAlpha = 1;
          ctx.beginPath(); ctx.arc(c * cw + cw / 2, H - 3 - pk * (H - 7), 2.5, 0, Math.PI * 2); ctx.fill();
        }
      } },
    { id: 'M', name: 'Glow wash', inverts: false, draw(ctx, g, E) {
        const { W, H, mid, e, C } = E;
        ctx.globalAlpha = 0.1 + e.level * 0.5; ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
        ctx.translate(W * (0.5 + 0.4 * Math.sin(e.phase * 0.9)), mid); ctx.scale(7, 1);
        const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, H * 0.95);
        rg.addColorStop(0, rgba(C[2], 0.55 + e.level * 0.4)); rg.addColorStop(1, rgba(C[2], 0));
        ctx.fillStyle = rg; ctx.fillRect(-W, -H, 2 * W, 2 * H);
      } },

    /* ---- horizontal bars: frequency groups drawn as rows that grow sideways ---- */
    { id: 'O', name: 'Level meters', inverts: true, flipH: true, draw(ctx, g, E) {
        const { W, H, e, C } = E, n = rowCount(E, 4), th = E.fill ? FILL_TH : 4, gap = 2, y0 = (H - (n * th + (n - 1) * gap)) / 2;
        for (let i = 0; i < n; i++) {
          const { v, pk } = group(e, i, n), y = y0 + i * (th + gap);
          ctx.fillStyle = 'rgba(255,255,255,.07)'; rr(ctx, 0, y, W, th, th / 2);
          ctx.fillStyle = g; rr(ctx, 0, y, Math.max(th, v * W), th, th / 2);
          ctx.fillStyle = C[2]; ctx.fillRect(clamp(pk * W - 1, 0, W - 2), y - 0.5, 2, th + 1);
        }
      } },
    { id: 'P', name: 'Segmented meters', inverts: true, flipH: true, draw(ctx, g, E) {
        const { W, H, e, C } = E, n = rowCount(E, 3), th = E.fill ? FILL_TH : 6, gap = 2, seg = 6, sg = 2;
        const count = Math.max(10, Math.floor((W + sg) / (seg + sg))), y0 = (H - (n * th + (n - 1) * gap)) / 2;
        for (let i = 0; i < n; i++) {
          const { v, pk } = group(e, i, n), y = y0 + i * (th + gap);
          const lit = Math.round(v * count), pkIdx = clamp(Math.round(pk * count) - 1, 0, count - 1);
          for (let s = 0; s < count; s++) {
            const x = s * (seg + sg);
            if (s === pkIdx && pk > 0.02) ctx.fillStyle = C[2];
            else ctx.fillStyle = s < lit ? mix(C[0], C[1], s / count) : 'rgba(255,255,255,.07)';
            ctx.fillRect(x, y, seg, th);
          }
        }
      } },
    { id: 'Q', name: 'Centre meters', inverts: true, draw(ctx, g, E) {
        // normal: four rows grow outward from the middle. inverted: they grow from both edges inward.
        const { W, H, e, C, inv } = E, n = rowCount(E, 4), th = E.fill ? FILL_TH : 4, gap = 2, y0 = (H - (n * th + (n - 1) * gap)) / 2, half = W / 2;
        const sym = ctx.createLinearGradient(0, 0, W, 0);
        sym.addColorStop(0, C[0]); sym.addColorStop(0.5, C[1]); sym.addColorStop(1, C[0]);
        for (let i = 0; i < n; i++) {
          const { v } = group(e, i, n), y = y0 + i * (th + gap), len = Math.max(th / 2, v * half);
          ctx.fillStyle = 'rgba(255,255,255,.06)'; rr(ctx, 0, y, W, th, th / 2);
          ctx.fillStyle = sym;
          if (inv) { rr(ctx, 0, y, len, th, th / 2); rr(ctx, W - len, y, len, th, th / 2); }
          else rr(ctx, half - len, y, len * 2, th, th / 2);
        }
      } },
    { id: 'R', name: 'Edge meters', inverts: true, draw(ctx, g, E) {
        // normal: two thick bars pulled in from the edges (bass left, treble right).
        // inverted: they grow from the middle out toward the edges.
        const { W, H, e, C, inv } = E, th = 10, y = (H - th) / 2, half = W / 2;
        const lo = group(e, 0, 2).v, hi = group(e, 1, 2).v, ll = Math.max(th, lo * half), rl = Math.max(th, hi * half);
        ctx.fillStyle = 'rgba(255,255,255,.06)'; rr(ctx, 0, y, W, th, th / 2);
        ctx.shadowColor = C[0]; ctx.shadowBlur = 8;
        const lg = ctx.createLinearGradient(0, 0, half, 0);
        lg.addColorStop(0, C[0]); lg.addColorStop(1, C[1]);
        const rg = ctx.createLinearGradient(W, 0, half, 0);
        rg.addColorStop(0, C[2]); rg.addColorStop(1, C[1]);
        ctx.fillStyle = lg; rr(ctx, inv ? half - ll : 0, y, ll, th, th / 2);
        ctx.fillStyle = rg; rr(ctx, inv ? half : W - rl, y, rl, th, th / 2);
      } },
    { id: 'S', name: 'Edge LED meters', inverts: true, draw(ctx, g, E) {
        // normal: three rows of LED dashes pulled in from both edges. inverted: they grow from the middle
        // outward. A round dot at the end of each row holds its highest point, then slowly follows back.
        // In a tall area (E.fill) the LEDs stay the same size and keep their end dots; there are just a few more
        // rows (5, or 4 in a short area). The rows stay close together, with the same 2 px gap as everywhere
        // else, and sit in the middle with empty space above and below.
        const { W, H, e, C, inv } = E, th = 6, seg = 5, sg = 2, half = W / 2;
        const n = E.fill ? (H >= 80 ? 5 : 4) : 3;
        const pitch = th + 2, y0 = (H - (n * th + (n - 1) * 2)) / 2;
        const rowPk = E.fill ? e.trackRows(n).pk : e.rowPk;
        const count = Math.max(6, Math.floor((half + sg) / (seg + sg)));
        const xl = (s) => (inv ? half - seg - s * (seg + sg) : s * (seg + sg));
        const xr = (s) => (inv ? half + s * (seg + sg) : W - seg - s * (seg + sg));
        for (let i = 0; i < n; i++) {
          const y = y0 + i * pitch, lit = Math.round(group(e, i, n).v * count);
          for (let s = 0; s < count; s++) {
            ctx.fillStyle = s < lit ? mix(C[0], C[1], s / count) : 'rgba(255,255,255,.07)';
            ctx.fillRect(xl(s), y, seg, th); ctx.fillRect(xr(s), y, seg, th);
          }
          const pk = rowPk[i];
          if (pk > 0.03) {
            const idx = clamp(Math.round(pk * count) - 1, 0, count - 1), cy = y + th / 2;
            ctx.fillStyle = C[2];
            ctx.beginPath(); ctx.arc(xl(idx) + seg / 2, cy, th / 2 - 0.4, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.arc(xr(idx) + seg / 2, cy, th / 2 - 0.4, 0, Math.PI * 2); ctx.fill();
          }
        }
      } },
    { id: 'U', name: 'Peak dots (hold), horizontal', inverts: true, draw(ctx, g, E) {
        // Four rows with the same bar thickness as Level meters, drawn from both sides like Edge LED
        // meters. normal: each side runs from its edge toward the middle. inverted: from the middle out
        // to the edges. Each row has a bar for the live level and a dot that slides out to the peak,
        // holds there for a moment, then drifts back.
        const { W, H, e, C, inv } = E, n = 4, th = 4, gap = 2, r = 2.8, half = W / 2;
        const y0 = (H - (n * th + (n - 1) * gap)) / 2;
        for (let i = 0; i < n; i++) {
          const y = y0 + i * (th + gap), len = Math.max(th, group(e, i, n).v * half);
          const d = clamp(e.hrowPk[i] * half, r, half - r), cy = y + th / 2;
          ctx.fillStyle = mix(C[0], C[1], i / (n - 1));
          ctx.globalAlpha = 0.4;
          if (inv) { rr(ctx, half - len, y, len, th, th / 2); rr(ctx, half, y, len, th, th / 2); }
          else { rr(ctx, 0, y, len, th, th / 2); rr(ctx, W - len, y, len, th, th / 2); }
          ctx.globalAlpha = 1;
          ctx.beginPath(); ctx.arc(inv ? half - d : d, cy, r, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(inv ? half + d : W - d, cy, r, 0, Math.PI * 2); ctx.fill();
        }
      } },
  ];
  const styleById = (id) => STYLES.find((s) => s.id === id) || STYLES[0];

  // Erase the wave toward the left and right edges (destination-out).
  function fadeEnds(ctx, W, H, left, right, max) {
    ctx.save(); ctx.globalCompositeOperation = 'destination-out';
    if (left > 0) {
      const a = ctx.createLinearGradient(0, 0, left, 0);
      a.addColorStop(0, `rgba(0,0,0,${max})`); a.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = a; ctx.fillRect(0, 0, left, H);
    }
    if (right > 0) {
      const b = ctx.createLinearGradient(W - right, 0, W, 0);
      b.addColorStop(0, 'rgba(0,0,0,0)'); b.addColorStop(1, `rgba(0,0,0,${max})`);
      ctx.fillStyle = b; ctx.fillRect(W - right, 0, right, H);
    }
    ctx.restore();
  }

  // o: { styleId, W, H, dpr, colors, engine, buttons: {left,right} | null, edge: px | 0, invert: bool, fill?: bool }
  function paint(ctx, o) {
    const { W, H } = o, C = o.colors, inv = !!o.invert, style = styleById(o.styleId);
    ctx.setTransform(o.dpr, 0, 0, o.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, C[0]); g.addColorStop(1, C[1]);
    ctx.save();
    if (inv && style.flipV) { ctx.translate(0, H); ctx.scale(1, -1); }
    if (inv && style.flipH) { ctx.translate(W, 0); ctx.scale(-1, 1); }
    style.draw(ctx, g, { W, H, mid: H / 2, e: o.engine, C, inv, fill: !!o.fill });
    ctx.restore();
    if (o.buttons) fadeEnds(ctx, W, H, o.buttons.left, o.buttons.right, 0.94);
    if (o.edge > 0) { const L = clamp(o.edge, 4, W / 2); fadeEnds(ctx, W, H, L, L, 1); }
  }

  return { BANDS, PRESETS, STYLES, createEngine, paint };
});
