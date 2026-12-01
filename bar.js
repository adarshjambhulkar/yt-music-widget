(() => {
  'use strict';
  const api = window.ytmWidget;
  const Viz = window.YtmViz;
  const $ = (id) => document.getElementById(id);

  const TABS = ['viz', 'col', 'win'];
  const CATS = { A: 'bars', D: 'bars', E: 'bars', F: 'bars', C: 'waves', G: 'waves', I: 'waves', M: 'waves', J: 'dots', T: 'dots', U: 'dots', O: 'meters', P: 'meters', Q: 'meters', R: 'meters', S: 'meters' };
  const CAT_LABEL = [['all', 'All'], ['bars', 'Bars'], ['waves', 'Waves'], ['dots', 'Dots'], ['meters', 'Meters']];

  const state = {
    wave: 'A', pal: 'ember', c: Viz.PRESETS[0].colors.slice(),
    pin: true, fade: true, edge: false, edgeLen: 40, invert: false, open: false,
    miniLayout: 'card', miniWave: 'bg', miniStrength: 45, mini: false,
    tab: 'viz', filter: 'all', resetAsk: false,
  };
  const engine = Viz.createEngine();
  api.onLevels((levels) => engine.setLevels(levels));

  /* ---------- top bar buttons ---------- */
  $('btn-back').addEventListener('click', () => api.back());
  $('btn-fwd').addEventListener('click', () => api.forward());
  $('btn-min').addEventListener('click', () => api.minimize());
  $('btn-close').addEventListener('click', () => api.close());
  $('gear').addEventListener('click', () => setOpen(!state.open));
  $('btn-mini').addEventListener('click', () => setMini(!state.mini));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.open) setOpen(false); });

  /* ---------- settings page: build the wave tiles, filters and color presets ---------- */
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  const tiles = Viz.STYLES.map((style) => {
    const btn = el('button', 'tile');
    btn.type = 'button'; btn.setAttribute('role', 'radio'); btn.setAttribute('aria-checked', 'false');
    btn.dataset.id = style.id; btn.title = style.name;
    const canvas = el('canvas'); canvas.setAttribute('aria-hidden', 'true');
    const nm = el('div', 'nm'), mark = el('i');
    mark.insertAdjacentHTML('beforeend', CHECK);
    nm.append(el('span', '', style.name), mark);
    btn.append(canvas, nm);
    $('tiles').appendChild(btn);
    btn.addEventListener('click', () => change({ wave: style.id }));
    return { btn, canvas, ctx: canvas.getContext('2d'), id: style.id, cat: CATS[style.id] || 'bars' };
  });

  const filters = CAT_LABEL.map(([key, label]) => {
    const b = el('button', 'pill', label);
    b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false');
    $('filters').appendChild(b);
    b.addEventListener('click', () => change({ filter: key }, true));
    return { b, key };
  });

  const presets = Viz.PRESETS.map((preset) => {
    const b = el('button', 'pre');
    b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false');
    const sw = el('i');
    sw.style.background = `linear-gradient(90deg,${preset.colors[0]},${preset.colors[1]})`;
    sw.style.setProperty('--a', preset.colors[2]);
    b.append(sw, document.createTextNode(preset.name));
    $('presets').appendChild(b);
    b.addEventListener('click', () => change({ pal: preset.id, c: preset.colors.slice() }));
    return { b, id: preset.id };
  });
  const customPre = el('button', 'pre');
  customPre.type = 'button'; customPre.setAttribute('role', 'radio');
  const customSwatch = el('i');
  customSwatch.style.background = 'conic-gradient(#ff3b5c,#ffd23c,#34d399,#22d3ee,#a78bfa,#ff3b5c)';
  customPre.append(customSwatch, document.createTextNode('Custom'));
  $('presets').appendChild(customPre);
  customPre.addEventListener('click', () => change({ pal: 'custom' }));

  ['c0', 'c1', 'c2'].forEach((id, i) => {
    $(id).addEventListener('input', (e) => {
      const c = state.c.slice(); c[i] = e.target.value;
      change({ pal: 'custom', c });
    });
    const hex = $('h' + i);
    hex.addEventListener('input', () => {
      let v = hex.value.trim();
      if (v && v[0] !== '#') v = '#' + v;
      const ok = /^#[0-9a-f]{6}$/i.test(v);
      hex.setAttribute('aria-invalid', String(!ok && hex.value !== ''));
      if (ok) { const c = state.c.slice(); c[i] = v.toLowerCase(); change({ pal: 'custom', c }, hex); }
    });
    hex.addEventListener('blur', () => { hex.setAttribute('aria-invalid', 'false'); hex.value = state.c[i]; });
  });
  $('reset-colors').addEventListener('click', () => change({ pal: 'ember', c: Viz.PRESETS[0].colors.slice() }));

  $('dir').addEventListener('click', (e) => { const b = e.target.closest('button[data-dir]'); if (b) change({ invert: b.dataset.dir === 'inverted' }); });
  $('mini-opts').addEventListener('click', (e) => { const b = e.target.closest('button[data-mini]'); if (b) change({ miniLayout: b.dataset.mini }); });
  $('mini-wave').addEventListener('click', (e) => { const b = e.target.closest('button[data-wave]'); if (b) change({ miniWave: b.dataset.wave }); });
  $('mini-str').addEventListener('input', (e) => change({ miniStrength: Number(e.target.value) }));
  $('sw-pin').addEventListener('click', () => change({ pin: !state.pin }));
  $('sw-fade').addEventListener('click', () => change({ fade: !state.fade }));
  $('sw-edge').addEventListener('click', () => change({ edge: !state.edge }));
  $('edge-len').addEventListener('input', (e) => change({ edgeLen: Number(e.target.value) }));

  /* ---------- tabs ---------- */
  function showTab(t) {
    if (!TABS.includes(t)) t = 'viz';
    state.tab = t;
    TABS.forEach((k) => {
      const on = k === t, tab = $('t-' + k);
      tab.setAttribute('aria-selected', String(on)); tab.tabIndex = on ? 0 : -1; $('p-' + k).hidden = !on;
    });
    if (state.resetAsk) { state.resetAsk = false; renderReset(); }
  }
  function pickTab(t, focus) {
    showTab(t);
    $('p-' + t).scrollTop = 0;
    if (focus) $('t-' + t).focus();
    api.setSettings({ tab: t });
  }
  document.querySelector('.tabs').addEventListener('click', (e) => { const b = e.target.closest('.tab'); if (b) pickTab(b.dataset.tab); });
  document.querySelector('.tabs').addEventListener('keydown', (e) => {
    const i = TABS.indexOf(state.tab);
    if (e.key === 'ArrowRight') { e.preventDefault(); pickTab(TABS[(i + 1) % TABS.length], true); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); pickTab(TABS[(i + TABS.length - 1) % TABS.length], true); }
  });

  /* ---------- reset all settings (two-step confirm, no browser dialogs) ---------- */
  let toastTimer = 0;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false; clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 1800);
  }
  function renderReset() {
    const act = $('reset-act'); act.replaceChildren();
    if (!state.resetAsk) {
      const b = el('button', 'btn danger', 'Reset all settings'); b.type = 'button';
      b.addEventListener('click', () => { state.resetAsk = true; renderReset(); });
      act.appendChild(b);
      return;
    }
    const sure = el('span', 'cap', 'Reset everything?'); sure.style.color = 'var(--w-fg)';
    const no = el('button', 'btn', 'Cancel'); no.type = 'button';
    const yes = el('button', 'btn fill', 'Reset'); yes.type = 'button';
    no.addEventListener('click', () => { state.resetAsk = false; renderReset(); });
    yes.addEventListener('click', () => {
      state.resetAsk = false; renderReset();
      api.resetSettings().then((s) => {
        if (s) { Object.assign(state, s, { filter: 'all' }); showTab(state.tab); render(); }
        toast('Settings reset');
      }).catch(() => toast('Could not reset'));
    });
    act.append(sure, no, yes);
  }

  /* ---------- state <-> UI <-> main process ---------- */
  function render(source) {
    const style = Viz.STYLES.find((s) => s.id === state.wave) || Viz.STYLES[0];
    tiles.forEach((t) => {
      t.btn.setAttribute('aria-checked', String(t.id === state.wave));
      t.btn.hidden = state.filter !== 'all' && t.cat !== state.filter;
    });
    filters.forEach(({ b, key }) => b.setAttribute('aria-checked', String(key === state.filter)));
    document.querySelectorAll('#dir button').forEach((b) => b.setAttribute('aria-checked', String((b.dataset.dir === 'inverted') === state.invert)));
    $('dir').classList.toggle('dim', !style.inverts);
    const cap = $('dircap'); cap.replaceChildren();
    cap.append(el('b', '', style.name), document.createTextNode(style.inverts
      ? (state.invert ? ' is inverted.' : ' runs the normal way. Choose Inverted to flip it.')
      : ' looks the same either way, so Direction does not change it.'));
    $('sw-fade').setAttribute('aria-checked', String(state.fade));
    $('sw-edge').setAttribute('aria-checked', String(state.edge));
    $('edge-row').hidden = !state.edge;
    $('edge-len').value = state.edgeLen; $('edge-out').textContent = state.edgeLen + ' px';
    $('sw-pin').setAttribute('aria-checked', String(state.pin));
    presets.forEach(({ b, id }) => b.setAttribute('aria-checked', String(id === state.pal)));
    customPre.setAttribute('aria-checked', String(state.pal === 'custom'));
    $('strip').style.background = `linear-gradient(90deg,${state.c[0]},${state.c[1]},${state.c[2]})`;
    ['c0', 'c1', 'c2'].forEach((id, i) => {
      if ($(id) !== document.activeElement) $(id).value = state.c[i];
      const h = $('h' + i);
      if (h !== source && h !== document.activeElement) { h.value = state.c[i]; h.setAttribute('aria-invalid', 'false'); }
    });
    const root = document.documentElement.style;
    root.setProperty('--c0', state.c[0]); root.setProperty('--c1', state.c[1]); root.setProperty('--c2', state.c[2]);
    document.querySelectorAll('#mini-opts button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mini === state.miniLayout)));
    document.querySelectorAll('#mini-wave button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.wave === state.miniWave)));
    const bg = state.miniWave === 'bg';
    $('mini-str').value = state.miniStrength; $('mini-str').disabled = !bg;
    $('str-out').textContent = state.miniStrength + '%';
    $('str-row').classList.toggle('off', !bg);
    $('str-hint').textContent = bg ? 'How strong the wave is behind the player' : 'Only used when the wave is in the whole view';
    renderMiniLayout();
  }
  // second argument: true when only the filter changed (it is not saved, so it is not sent)
  function change(patch, local) {
    const source = local && typeof local === 'object' ? local : undefined;
    Object.assign(state, patch);
    render(source);
    if (local === true) return;
    const { filter, ...saved } = patch;
    api.setSettings(saved);
  }
  function setOpen(open) {
    state.open = open;
    $('settings').hidden = !open;
    $('gear').classList.toggle('on', open);
    $('gear').setAttribute('aria-expanded', String(open));
    api.settingsOpen(open); // main process hides/shows the YT Music view under the bar
    if (open) {
      showTab(state.tab);
      const pg = $('p-' + state.tab); pg.scrollTop = 0;
      if (state.tab === 'viz') {
        const sel = tiles.find((t) => t.id === state.wave);
        if (sel && !sel.btn.hidden) requestAnimationFrame(() => { pg.scrollTop = Math.max(0, sel.btn.offsetTop - 140); });
      }
    }
  }

  /* ---------- mini view (now playing) ---------- */
  const ICON_MINI = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/>';
  const ICON_BOX = '<rect x="5" y="5" width="14" height="14" rx="2"/>'; // plain box: back to the full window
  const PLAY = '<path class="fill" d="M7 5v14l12-7z"/>';
  const PAUSE = '<path class="fill" d="M6 5h4v14H6zM14 5h4v14h-4z"/>';
  const now = { have: false, title: '', artist: '', art: '', pos: 0, dur: 0, paused: true, at: 0 };
  let shownKey = null, shownLayout = null, dragging = false, dragPos = 0;
  let lastPosText = '', lastPosPct = -1;
  const fmt = (v) => { const t = Math.max(0, Math.floor(v)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function setMini(on) {
    if (on === state.mini) return;
    if (on && state.open) { // leave the settings page without un-hiding the YT Music view
      state.open = false;
      $('settings').hidden = true;
      $('gear').classList.remove('on'); $('gear').setAttribute('aria-expanded', 'false');
    }
    state.mini = on;
    $('mini').hidden = !on;
    for (const id of ['btn-back', 'btn-fwd', 'gear']) $(id).hidden = on; // full view only
    $('ico-mini').innerHTML = on ? ICON_BOX : ICON_MINI;
    $('btn-mini').title = on ? 'Full view' : 'Mini player';
    $('btn-mini').setAttribute('aria-label', on ? 'Full view' : 'Mini player');
    api.viewMode(on ? 'mini' : 'full'); // main process resizes the window and hides/shows the YT Music view
    renderMiniLayout();
    if (on) { shownKey = null; renderNow(); }
  }

  function renderMiniLayout() {
    $('np').classList.toggle('slim', state.miniLayout === 'slim');
    const bg = state.miniWave === 'bg';
    $('mini').classList.toggle('bgwave', bg);
    $('mini').style.setProperty('--ws', String(state.miniStrength / 100));
    $('barc').classList.toggle('off', state.mini && bg); // the wave is behind the view, so the bar stays plain
    if (shownLayout !== state.miniLayout) { shownLayout = state.miniLayout; if (state.mini) requestAnimationFrame(measureTitle); }
  }

  // Long titles scroll sideways; short ones stay still.
  function measureTitle() {
    const box = $('np-ttl'), span = $('np-title');
    box.classList.remove('marq');
    const over = span.scrollWidth - box.clientWidth;
    if (over > 4) { box.style.setProperty('--d', over + 'px'); box.classList.add('marq'); }
  }

  function currentPos() {
    if (dragging) return dragPos;
    if (!now.have) return 0;
    const extra = now.paused ? 0 : (performance.now() - now.at) / 1000;
    return clamp(now.pos + extra, 0, now.dur > 0 ? now.dur : now.pos + extra);
  }

  function renderPos(p) {
    const pct = now.dur > 0 ? clamp(p / now.dur, 0, 1) * 100 : 0, text = fmt(p);
    if (text !== lastPosText) { lastPosText = text; $('np-t1').textContent = text; }
    if (Math.abs(pct - lastPosPct) > 0.05) {
      lastPosPct = pct;
      $('seek-fill').style.width = pct + '%'; $('seek-knob').style.left = pct + '%';
      $('seek').setAttribute('aria-valuenow', String(Math.round(pct)));
    }
  }

  function renderNow() {
    const empty = !now.have;
    const key = [empty, now.title, now.artist, now.art].join('|');
    if (key !== shownKey) { // only when the track changes, so the title scroll is not restarted
      shownKey = key;
      $('np-title').textContent = empty ? 'Nothing playing' : (now.title || 'Unknown title');
      $('np-artist').textContent = empty ? 'Open full view to play' : now.artist;
      const img = $('np-img');
      if (!empty && now.art) { img.src = now.art; img.hidden = false; } else { img.hidden = true; img.removeAttribute('src'); }
      requestAnimationFrame(measureTitle);
    }
    $('np-t2').textContent = fmt(now.dur);
    for (const id of ['b-prev', 'b-pp', 'b-next']) $(id).disabled = empty;
    const canSeek = !empty && now.dur > 0;
    $('seek').classList.toggle('off', !canSeek);
    $('seek').setAttribute('aria-disabled', String(!canSeek));
    $('pp-ico').innerHTML = now.paused ? PLAY : PAUSE;
    $('b-pp').setAttribute('aria-label', now.paused ? 'Play' : 'Pause');
    renderPos(currentPos());
  }

  function applyNow(info) {
    if (!info || typeof info !== 'object') return;
    Object.assign(now, {
      title: info.title, artist: info.artist, art: info.art, pos: info.pos, dur: info.dur,
      paused: info.paused, have: !!(info.title || info.dur > 0), at: performance.now(),
    });
    if (state.mini) renderNow();
  }
  api.onNowPlaying(applyNow);
  api.getNowPlaying().then(applyNow).catch(() => {});

  $('np-img').addEventListener('error', () => { $('np-img').hidden = true; });
  $('b-prev').addEventListener('click', () => api.control('prev'));
  $('b-next').addEventListener('click', () => api.control('next'));
  $('b-pp').addEventListener('click', () => {
    api.control('toggle');
    now.pos = currentPos(); now.at = performance.now(); now.paused = !now.paused; // show it at once
    renderNow();
  });

  // Seeking: click or drag the progress bar, or use the arrow keys.
  const seek = $('seek');
  const canSeek = () => now.have && now.dur > 0;
  const posAt = (e) => { const r = seek.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * now.dur; };
  const commitSeek = (t) => { api.control('seek', t); now.pos = t; now.at = performance.now(); };
  seek.addEventListener('pointerdown', (e) => {
    if (!canSeek()) return;
    dragging = true; seek.setPointerCapture(e.pointerId); dragPos = posAt(e); renderPos(dragPos);
  });
  seek.addEventListener('pointermove', (e) => { if (dragging) { dragPos = posAt(e); renderPos(dragPos); } });
  const endDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    try { seek.releasePointerCapture(e.pointerId); } catch (_) { /* already released */ }
    commitSeek(dragPos);
  };
  seek.addEventListener('pointerup', endDrag);
  seek.addEventListener('pointercancel', () => { dragging = false; });
  seek.addEventListener('keydown', (e) => {
    if (!canSeek() || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    commitSeek(clamp(currentPos() + (e.key === 'ArrowRight' ? 5 : -5), 0, now.dur));
    renderPos(currentPos()); e.preventDefault();
  });

  renderReset();
  render();
  api.getSettings().then((s) => { if (s) { Object.assign(state, s); showTab(state.tab); render(); } }).catch(() => {});
  api.getInfo().then((i) => { if (i && typeof i.version === 'string') $('about-ver').textContent = 'Version ' + i.version; }).catch(() => {});

  /* ---------- drawing ---------- */
  const barc = $('barc'), barCtx = barc.getContext('2d');
  const waveBg = $('wavebg'), bgCtx = waveBg.getContext('2d');
  function fit(canvas) {
    const k = window.devicePixelRatio || 1;
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    const pw = Math.round(w * k), ph = Math.round(h * k);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    return { w, h, k };
  }

  let last = 0;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    engine.step(dt, 0);
    if (state.mini) renderPos(currentPos());
    const bgWave = state.mini && state.miniWave === 'bg';
    if (!bgWave) {
      const bar = fit(barc);
      const edge = state.edge ? state.edgeLen : 0;
      // The mini view has no buttons on the left and fewer on the right, so less of the bar is faded.
      const buttons = state.fade ? (state.mini ? { left: 0, right: 84 } : { left: 56, right: 92 }) : null;
      Viz.paint(barCtx, {
        styleId: state.wave, W: bar.w, H: bar.h, dpr: bar.k, colors: state.c, engine,
        buttons, edge, invert: state.invert,
      });
    } else {
      // The wave fills the whole mini view (behind the art, title and buttons).
      const m = fit(waveBg);
      Viz.paint(bgCtx, {
        styleId: state.wave, W: m.w, H: m.h, dpr: m.k, colors: state.c, engine,
        buttons: null, edge: 0, invert: state.invert, fill: true,
      });
    }
    if (state.open && state.tab === 'viz') {
      for (const t of tiles) {
        if (t.btn.hidden) continue;
        const m = fit(t.canvas);
        Viz.paint(t.ctx, { styleId: t.id, W: m.w, H: m.h, dpr: m.k, colors: state.c, engine, buttons: null, edge: 0, invert: state.invert });
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
