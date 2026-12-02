const { ipcRenderer, webFrame } = require('electron');

// Capture the site's own media-key handlers (next/previous/play/pause) so the app
// can trigger exactly what a hardware media key would. Runs in the page's main world,
// before the site's scripts.
webFrame.executeJavaScript(`
  // Keep playing when minimized / covered: the mobile site pauses on "hidden",
  // so make the page always look visible and swallow visibility events.
  (() => {
    Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
    Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
    Object.defineProperty(document, 'webkitHidden', { get: () => false, configurable: true });
    Object.defineProperty(document, 'webkitVisibilityState', { get: () => 'visible', configurable: true });
    const stop = (e) => e.stopImmediatePropagation();
    for (const ev of ['visibilitychange', 'webkitvisibilitychange']) {
      document.addEventListener(ev, stop, true);
      window.addEventListener(ev, stop, true);
    }
  })();

  (() => {
    const ms = navigator.mediaSession;
    if (!ms || window.__ytmHandlers) return;
    window.__ytmHandlers = {};
    const orig = ms.setActionHandler.bind(ms);
    ms.setActionHandler = (action, handler) => {
      window.__ytmHandlers[action] = handler;
      return orig(action, handler);
    };
  })();
`);

// Tell the main process when playback starts/stops (media events don't bubble: use capture).
const report = () => {
  const playing = Array.from(document.querySelectorAll('video, audio'))
    .some((el) => !el.paused && !el.ended);
  ipcRenderer.send('media-state', playing);
};
for (const ev of ['play', 'playing', 'pause', 'ended', 'emptied']) {
  document.addEventListener(ev, report, true);
}

const BANDS = 32; // frequency bands sent to the bar (keep in sync with shared/viz.js and main/main.js)

// Only JSON strings cross from the page's main world into this isolated preload.
window.addEventListener('ytm-audio-levels', (event) => {
  try {
    if (typeof event.detail !== 'string') return;
    const levels = JSON.parse(event.detail);
    if (Array.isArray(levels) && levels.length === BANDS &&
        levels.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) {
      ipcRenderer.send('audio-levels', levels);
    }
  } catch {}
});

webFrame.executeJavaScript(`
  (() => {
    try {
      let context;
      let analyser;
      let bins;
      let edges;
      let timer = null;
      const sources = new WeakMap();
      const pending = new WeakSet();
      const skipped = new WeakSet();
      const media = () => Array.from(document.querySelectorAll('video, audio'));
      const playing = (el) => !el.paused && !el.ended;
      const stop = () => {
        if (timer !== null) clearInterval(timer);
        timer = null;
      };
      const sample = () => {
        try {
          if (!media().some((el) => sources.has(el) && playing(el))) {
            stop();
            return;
          }
          analyser.getByteFrequencyData(bins);
          const levels = [];
          for (let band = 0; band < ${BANDS}; band++) {
            let power = 0;
            for (let i = edges[band]; i < edges[band + 1]; i++) {
              power += (bins[i] / 255) ** 2;
            }
            levels.push(Math.sqrt(power / (edges[band + 1] - edges[band])));
          }
          window.dispatchEvent(new CustomEvent('ytm-audio-levels', {
            detail: JSON.stringify(levels),
          }));
        } catch { stop(); }
      };
      const attach = async (el) => {
        if (pending.has(el) || skipped.has(el)) return;
        pending.add(el);
        try {
          // A non-CORS cross-origin element would be silenced by Web Audio.
          // Leave that media on its original route instead of risking playback.
          if (el.currentSrc) {
            const url = new URL(el.currentSrc, location.href);
            if (url.protocol !== 'blob:' && url.protocol !== 'data:' &&
                url.origin !== location.origin && !el.crossOrigin) return;
          }
          if (!context) context = new AudioContext();
          // Resume BEFORE capturing the element's native output.
          if (context.state === 'suspended') await context.resume();
          if (context.state !== 'running' || !playing(el)) return;
          if (!analyser) {
            const node = context.createAnalyser();
            node.fftSize = 256;
            node.smoothingTimeConstant = 0.8;
            // Wider range than the default (-100..-30 dB) so loud bass does not clip flat.
            node.minDecibels = -90;
            node.maxDecibels = -15;
            node.connect(context.destination);
            bins = new Uint8Array(node.frequencyBinCount);
            // Band edges follow a power curve (fine resolution for bass, wider for treble),
            // with at least one FFT bin in each band.
            const last = Math.min(bins.length, Math.floor(16000 * 256 / context.sampleRate));
            edges = [1];
            for (let i = 1; i <= ${BANDS}; i++) {
              edges.push(Math.max(edges[i - 1] + 1, Math.round(1 + (last - 1) * (i / ${BANDS}) ** 1.8)));
            }
            analyser = node;
          }
          if (!sources.has(el)) {
            // Mark before creation: never attempt a second source for this element.
            skipped.add(el);
            const source = context.createMediaElementSource(el);
            try {
              source.connect(analyser);
            } catch {
              // Source creation reroutes native audio. Restore an audible direct path.
              try { source.disconnect(); } catch {}
              source.connect(context.destination);
              return;
            }
            sources.set(el, source);
            skipped.delete(el);
          }
          if (timer === null) timer = setInterval(sample, 33);
        } catch {
          // Unsupported/blocked analysis must never reject the site's play call.
        } finally {
          pending.delete(el);
        }
      };
      const update = (event) => {
        try {
          if (!(event.target instanceof HTMLMediaElement)) return;
          if (playing(event.target)) void attach(event.target);
          else if (!media().some((el) => sources.has(el) && playing(el))) stop();
        } catch {}
      };
      for (const event of ['play', 'playing', 'pause', 'ended', 'emptied']) {
        document.addEventListener(event, update, true);
      }
      for (const el of media()) if (playing(el)) void attach(el);
    } catch {}
  })();
`).catch(() => {});

// ---- Now playing: title, artist, album art and position for the bar's mini view -----------------
// Runs in the page's main world. Event driven (the player's own `timeupdate` fires about 4 times a
// second while playing), so it needs no timer. Only a JSON string crosses to the isolated world.
webFrame.executeJavaScript(`
  (() => {
    try {
      const pickArt = (m) => {
        const list = m && m.artwork ? Array.from(m.artwork) : [];
        let best = '', area = -1;
        for (const a of list) {
          const dims = /(\\d+)x(\\d+)/.exec(a.sizes || '');
          const size = dims ? dims[1] * dims[2] : 0;
          if (size >= area) { area = size; best = String(a.src || ''); }
        }
        return best;
      };
      const collect = (event) => {
        try {
          const el = event && event.target;
          if (!(el instanceof HTMLMediaElement)) return;
          const m = navigator.mediaSession && navigator.mediaSession.metadata;
          window.dispatchEvent(new CustomEvent('ytm-now-playing', {
            detail: JSON.stringify({
              title: m ? String(m.title || '') : '',
              artist: m ? String(m.artist || '') : '',
              album: m ? String(m.album || '') : '',
              art: pickArt(m),
              pos: el.currentTime,
              dur: Number.isFinite(el.duration) ? el.duration : 0,
              paused: !!(el.paused || el.ended),
            }),
          }));
        } catch {}
      };
      for (const ev of ['play', 'playing', 'pause', 'seeked', 'timeupdate', 'durationchange', 'loadedmetadata', 'emptied', 'ended']) {
        document.addEventListener(ev, collect, true);
      }
    } catch {}
  })();
`).catch(() => {});

window.addEventListener('ytm-now-playing', (event) => {
  try {
    if (typeof event.detail !== 'string' || event.detail.length > 4000) return;
    const info = JSON.parse(event.detail);
    if (info && typeof info === 'object') ipcRenderer.send('now-playing', info);
  } catch {}
});
