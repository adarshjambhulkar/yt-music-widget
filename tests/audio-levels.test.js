const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');

function site(options = {}) {
  const document = new EventTarget();
  const window = new EventTarget();
  const sent = [];
  const timers = new Map();
  const sources = [];
  const contexts = [];
  class Media {
    paused = true;
    ended = false;
    currentSrc = 'blob:https://music.youtube.com/track';
    crossOrigin = null;
    currentTime = 0;
    duration = NaN;
  }
  const media = new Media();
  const navigator = {};
  document.querySelector = () => media;
  document.querySelectorAll = () => [media];
  class AudioContext {
    state = options.suspended ? 'suspended' : 'running';
    sampleRate = 48000;
    destination = {};
    constructor() { contexts.push(this); }
    async resume() {
      if (options.resumeFails) throw new Error('resume denied');
      this.state = 'running';
    }
    createAnalyser() {
      if (options.analyserFails) throw new Error('analyser unavailable');
      return this.analyser = {
        frequencyBinCount: 128,
        connect() {},
        getByteFrequencyData(bytes) { bytes.fill(128); },
      };
    }
    createMediaElementSource(element) {
      const source = {
        element, connections: [],
        connect: (node) => {
          if (options.connectFails && node === this.analyser) throw new Error('connect failed');
          source.connections.push(node);
        },
        disconnect() { source.connections.length = 0; },
      };
      sources.push(source);
      return source;
    }
  }
  const sandbox = vm.createContext({
    window, document, navigator, AudioContext, HTMLMediaElement: Media,
    CustomEvent, URL, location: { origin: 'https://music.youtube.com', href: 'https://music.youtube.com/' },
    setInterval: (callback, delay) => { const id = {}; timers.set(id, { callback, delay }); return id; },
    clearInterval: (id) => timers.delete(id),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'preload', 'site-preload.js'), 'utf8'),
    vm.createContext({
      window, document,
      require: () => ({
        ipcRenderer: { send: (channel, value) => sent.push([channel, JSON.parse(JSON.stringify(value))]) },
        webFrame: { executeJavaScript: async (code) => vm.runInContext(code, sandbox) },
      }),
    }));
  return {
    window, document, navigator, media, sent, sources, contexts, timers,
    async event(type) {
      media.paused = !['play', 'playing'].includes(type);
      const event = new Event(type);
      Object.defineProperty(event, 'target', { value: media });
      document.dispatchEvent(event);
      await new Promise(setImmediate);
    },
  };
}

test('routes audio once, sends thirty-two real bands at 30 Hz, and stops on pause', async () => {
  const s = site();
  await s.event('play');
  await s.event('playing');
  assert.equal(s.contexts.length, 1);
  assert.equal(s.sources.length, 1);
  assert.equal(s.sources[0].connections[0], s.contexts[0].analyser);
  assert.equal(s.contexts[0].analyser.fftSize, 256);
  assert.equal(s.contexts[0].analyser.smoothingTimeConstant, 0.8);
  assert.equal(s.timers.size, 1);
  const timer = [...s.timers.values()][0];
  assert.equal(timer.delay, 33);
  timer.callback();
  const levels = s.sent.filter(([channel]) => channel === 'audio-levels').at(-1)[1];
  assert.equal(levels.length, 32);
  assert.ok(levels.every((n) => n > 0 && n <= 1));
  await s.event('pause');
  assert.equal(s.timers.size, 0);
  await s.event('play');
  assert.equal(s.contexts.length, 1);
  assert.equal(s.sources.length, 1);
});

test('analyser creation failure leaves the original media route untouched', async () => {
  const s = site({ analyserFails: true });
  await s.event('play');
  assert.equal(s.contexts.length, 1);
  assert.equal(s.sources.length, 0);
  assert.equal(s.timers.size, 0);
});

test('a rejected resume never captures the native audio route', async () => {
  const s = site({ suspended: true, resumeFails: true });
  await s.event('play');
  assert.equal(s.contexts.length, 1);
  assert.equal(s.sources.length, 0);
  assert.equal(s.timers.size, 0);
});

test('a failed analyser connection falls back to the destination without retrying the source', async () => {
  const s = site({ connectFails: true });
  await s.event('play');
  await s.event('playing');
  assert.equal(s.sources.length, 1);
  assert.equal(s.sources[0].connections[0], s.contexts[0].destination);
  assert.equal(s.timers.size, 0);
});

test('cross-origin media without CORS stays on its native audio route', async () => {
  const s = site();
  s.media.currentSrc = 'https://other.example/track.mp3';
  await s.event('play');
  assert.equal(s.sources.length, 0);
  assert.equal(s.timers.size, 0);
});

test('isolated bridge accepts only JSON arrays of thirty-two finite normalized levels', () => {
  const s = site();
  const dispatch = (detail) => s.window.dispatchEvent(new CustomEvent('ytm-audio-levels', { detail }));
  dispatch('bad JSON');
  dispatch(JSON.stringify([0.5]));
  dispatch(JSON.stringify(Array(32).fill(2)));
  dispatch(Array(32).fill(0.5));
  assert.equal(s.sent.filter(([channel]) => channel === 'audio-levels').length, 0);
  dispatch(JSON.stringify(Array(32).fill(0.5)));
  assert.deepEqual(s.sent.at(-1), ['audio-levels', Array(32).fill(0.5)]);
});

test('main process filters senders and malformed bands, and resets once on pause', () => {
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  const sent = [];
  const fakeSite = {};
  const fakeWindow = {
    isDestroyed: () => false,
    setThumbarButtons: () => true,
    webContents: {
      once() {}, isDestroyed: () => false,
      send: (channel, value) => sent.push([channel, Array.from(value)]),
    },
  };
  const sandbox = vm.createContext({
    fakeSite, fakeWindow, __dirname: path.join(__dirname, '..', 'src', 'main'),
    console: { log() {} },
    require: (name) => name === 'path' ? path : {
      ipcMain, nativeImage: { createFromPath() {} },
      app: {
        commandLine: { appendSwitch() {} }, whenReady: () => ({ then() {} }), on() {},
        getPath: () => '', setPath() {}, requestSingleInstanceLock: () => true, quit() {},
      },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8'), sandbox);
  vm.runInContext('win = fakeWindow; setupThumbButtons(fakeSite);', sandbox);
  const levels = Array(32).fill(0.5);
  ipcMain.emit('audio-levels', { sender: fakeSite }, levels);
  assert.equal(sent.length, 0);
  ipcMain.emit('media-state', { sender: fakeSite }, true);
  ipcMain.emit('audio-levels', { sender: {} }, levels);
  ipcMain.emit('audio-levels', { sender: fakeSite }, [1]);
  ipcMain.emit('audio-levels', { sender: fakeSite }, Array(32).fill(NaN));
  assert.equal(sent.length, 0);
  ipcMain.emit('audio-levels', { sender: fakeSite }, levels);
  assert.deepEqual(sent.pop(), ['audio-levels', levels]);
  ipcMain.emit('media-state', { sender: {} }, false);
  assert.equal(sent.length, 0);
  ipcMain.emit('media-state', { sender: fakeSite }, false);
  ipcMain.emit('media-state', { sender: fakeSite }, false);
  ipcMain.emit('audio-levels', { sender: fakeSite }, levels);
  assert.deepEqual(sent, [['audio-levels', Array(32).fill(0)]]);
});

test('bar preload passes only the levels array and supports unsubscribing', () => {
  const ipcRenderer = new EventEmitter();
  let api;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'preload', 'bar-preload.js'), 'utf8'), {
    require: () => ({ ipcRenderer, contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } } }),
  });
  const calls = [];
  const unsubscribe = api.onLevels((...args) => calls.push(args));
  const levels = Array(32).fill(0.5);
  ipcRenderer.emit('audio-levels', { privilegedEvent: true }, levels);
  assert.deepEqual(calls, [[levels]]);
  unsubscribe();
  ipcRenderer.emit('audio-levels', {}, levels);
  assert.equal(calls.length, 1);
});

// ---- now playing (title, artist, album art, position) -------------------------------------------
async function fire(s, type) {
  const event = new Event(type);
  Object.defineProperty(event, 'target', { value: s.media });
  s.document.dispatchEvent(event);
  await new Promise(setImmediate);
}
const nowPlaying = (s) => s.sent.filter(([channel]) => channel === 'now-playing');

test('now playing: title, artist, album and the largest album art are reported with the position', async () => {
  const s = site();
  s.navigator.mediaSession = { metadata: {
    title: 'Back In Black', artist: 'AC/DC', album: 'Back In Black',
    artwork: [
      { src: 'https://lh3.googleusercontent.com/small', sizes: '96x96' },
      { src: 'https://lh3.googleusercontent.com/big', sizes: '512x512' },
      { src: 'https://lh3.googleusercontent.com/mid', sizes: '226x226' },
    ],
  } };
  s.media.paused = false; s.media.currentTime = 84.5; s.media.duration = 255;
  await fire(s, 'timeupdate');
  assert.equal(nowPlaying(s).length, 1);
  assert.deepEqual(nowPlaying(s)[0][1], {
    title: 'Back In Black', artist: 'AC/DC', album: 'Back In Black',
    art: 'https://lh3.googleusercontent.com/big', pos: 84.5, dur: 255, paused: false,
  });
});

test('now playing: a paused or ended player reports paused, and a missing length reports 0', async () => {
  const s = site();
  s.navigator.mediaSession = { metadata: { title: 'T', artist: 'A', album: '', artwork: [] } };
  s.media.paused = true; s.media.duration = NaN;
  await fire(s, 'pause');
  assert.equal(nowPlaying(s).at(-1)[1].paused, true);
  assert.equal(nowPlaying(s).at(-1)[1].dur, 0);
  assert.equal(nowPlaying(s).at(-1)[1].art, '');
  s.media.paused = false; s.media.ended = true;
  await fire(s, 'ended');
  assert.equal(nowPlaying(s).at(-1)[1].paused, true);
});

test('now playing: no media info at all still reports a record, and never throws', async () => {
  const s = site();                       // no navigator.mediaSession
  await fire(s, 'loadedmetadata');
  assert.equal(nowPlaying(s).length, 1);
  assert.equal(nowPlaying(s)[0][1].title, '');
  s.navigator.mediaSession = { metadata: null };
  await fire(s, 'timeupdate');
  assert.equal(nowPlaying(s).at(-1)[1].title, '');
});

test('now playing: it listens to the player events and needs no timer', async () => {
  const s = site();
  for (const type of ['play', 'pause', 'seeked', 'timeupdate', 'durationchange', 'loadedmetadata', 'emptied', 'ended']) {
    const before = nowPlaying(s).length;
    await fire(s, type);
    assert.equal(nowPlaying(s).length, before + 1, type);
  }
  assert.equal(s.timers.size, 0, 'no timers were started for now-playing');
});

test('now playing: the isolated bridge forwards only small JSON objects', () => {
  const s = site();
  const dispatch = (detail) => s.window.dispatchEvent(new CustomEvent('ytm-now-playing', { detail }));
  dispatch('bad JSON'); dispatch(42); dispatch({ title: 'object, not string' });
  dispatch('5'); dispatch('null'); dispatch('"text"'); dispatch('x'.repeat(5000));
  assert.equal(nowPlaying(s).length, 0);
  dispatch(JSON.stringify({ title: 'ok', pos: 1 }));
  assert.equal(nowPlaying(s).length, 1);
  assert.equal(nowPlaying(s)[0][1].title, 'ok');
});
