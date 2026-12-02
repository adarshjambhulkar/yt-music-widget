const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const realNowPlaying = require('../src/main/nowplaying.js');
const realSettings = require('../src/main/settings.js');

// Loads main.js in a sandbox with fake Electron pieces, then wires the fakes in.
function load(layout = 'card') {
  const ipcMain = new EventEmitter();
  const handlers = new Map();
  ipcMain.handle = (channel, fn) => handlers.set(channel, fn);

  const barSent = [];
  const barContents = { isDestroyed: () => false, once() {}, send: (...args) => barSent.push(args) };
  const bounds = { x: 100, y: 80, width: 440, height: 700 };
  const win = {
    resizable: true, sizeCalls: [], resizeFlags: [], pinCalls: [],
    webContents: barContents,
    isDestroyed: () => false,
    getBounds: () => ({ ...bounds }),
    setBounds(b) { Object.assign(bounds, b); win.sizeCalls.push({ ...b }); },
    setResizable(v) { win.resizable = v; win.resizeFlags.push(v); },
    setThumbarButtons: () => true,
    setAlwaysOnTop(v) { win.pinCalls.push(v); },
  };
  const pageVisible = [];
  const page = { setVisible: (v) => pageVisible.push(v), webContents: { isDestroyed: () => false } };
  const siteScripts = [];
  const site = { executeJavaScript: (js) => { siteScripts.push(js); return Promise.resolve(); } };
  const settings = { miniLayout: layout };
  const store = {
    get: () => ({ ...settings }),
    set: (patch) => Object.assign(settings, patch),
  };

  const sandbox = vm.createContext({
    __dirname: path.join(__dirname, '..', 'src', 'main'), console: { log() {} },
    fakeWin: win, fakePage: page, fakeSite: site, fakeStore: store,
    require: (name) => {
      if (name === 'path') return path;
      if (name === './nowplaying') return realNowPlaying;
      if (name === './settings') return realSettings;
      return {
        ipcMain, nativeImage: { createFromPath() {} },
        app: {
          commandLine: { appendSwitch() {} }, whenReady: () => ({ then() {} }), on() {},
          getPath: () => '', getVersion: () => '9.9.9', setPath() {}, requestSingleInstanceLock: () => true, quit() {},
        },
      };
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8'), sandbox);
  vm.runInContext('win = fakeWin; page = fakePage; store = fakeStore; setupNowPlaying(fakeSite);', sandbox);
  return { ipcMain, handlers, win, bounds, barSent, barContents, pageVisible, site, siteScripts, settings };
}
const fromBar = (t) => ({ sender: t.barContents });

test('mini view shrinks the window under the bar, keeps position and width, and hides the YT Music view', () => {
  const t = load('card');
  t.ipcMain.emit('view-mode', fromBar(t), 'mini');
  assert.deepEqual(t.win.sizeCalls.at(-1), { x: 100, y: 80, width: 440, height: 28 + 96 });
  assert.deepEqual(t.pageVisible, [false]);
  assert.equal(t.win.resizable, false, 'the mini view is not resizable');
});

test('slim mini view is shorter than the album-art one', () => {
  const t = load('slim');
  t.ipcMain.emit('view-mode', fromBar(t), 'mini');
  assert.equal(t.win.sizeCalls.at(-1).height, 28 + 64);
});

test('going back to the full view restores the exact previous size and shows the page again', () => {
  const t = load('card');
  t.ipcMain.emit('view-mode', fromBar(t), 'mini');
  t.ipcMain.emit('view-mode', fromBar(t), 'full');
  assert.deepEqual(t.win.sizeCalls.at(-1), { x: 100, y: 80, width: 440, height: 700 });
  assert.equal(t.win.resizable, true);
  assert.deepEqual(t.pageVisible, [false, true]);
});

test('switching views twice in the same direction does nothing extra', () => {
  const t = load('card');
  t.ipcMain.emit('view-mode', fromBar(t), 'full');          // already full
  assert.equal(t.win.sizeCalls.length, 0);
  t.ipcMain.emit('view-mode', fromBar(t), 'mini');
  t.ipcMain.emit('view-mode', fromBar(t), 'mini');          // already mini
  assert.equal(t.win.sizeCalls.length, 1);
});

test('the full size is remembered from the moment mini is entered, even if it was resized', () => {
  const t = load('card');
  t.bounds.width = 520; t.bounds.height = 810;             // the user resized the window
  t.ipcMain.emit('view-mode', fromBar(t), 'mini');
  t.ipcMain.emit('view-mode', fromBar(t), 'full');
  assert.deepEqual(t.win.sizeCalls.at(-1), { x: 100, y: 80, width: 520, height: 810 });
});

test('only the bar page may switch views', () => {
  const t = load('card');
  t.ipcMain.emit('view-mode', { sender: {} }, 'mini');
  assert.equal(t.win.sizeCalls.length, 0);
  assert.equal(t.pageVisible.length, 0);
});

test('the settings page cannot un-hide the YT Music view while the mini view is showing', () => {
  const t = load('card');
  t.ipcMain.emit('view-mode', fromBar(t), 'mini');
  t.ipcMain.emit('settings-open', fromBar(t), false);
  assert.equal(t.pageVisible.at(-1), false);
  t.ipcMain.emit('view-mode', fromBar(t), 'full');
  t.ipcMain.emit('settings-open', fromBar(t), true);
  assert.equal(t.pageVisible.at(-1), false, 'settings open hides the page');
  t.ipcMain.emit('settings-open', fromBar(t), false);
  assert.equal(t.pageVisible.at(-1), true, 'settings closed shows it again');
});

test('changing the mini layout while the mini view is up resizes it', () => {
  const t = load('card');
  t.ipcMain.emit('view-mode', fromBar(t), 'mini');
  t.ipcMain.emit('settings-set', fromBar(t), { miniLayout: 'slim' });
  assert.equal(t.win.sizeCalls.at(-1).height, 28 + 64);
  assert.equal(t.win.resizable, false);
});

test('now playing: the site view report is cleaned and relayed to the bar', () => {
  const t = load();
  t.ipcMain.emit('now-playing', { sender: t.site }, {
    title: 'Back In Black', artist: 'AC/DC', album: '', art: 'https://lh3.googleusercontent.com/a', pos: 5, dur: 255, paused: false,
  });
  assert.deepEqual(t.barSent.at(-1), ['now-playing', {
    title: 'Back In Black', artist: 'AC/DC', album: '', art: 'https://lh3.googleusercontent.com/a', pos: 5, dur: 255, paused: false,
  }]);
  t.ipcMain.emit('now-playing', { sender: t.site }, { title: 'x', art: 'http://evil.example/a.png', pos: 1, dur: 2 });
  assert.equal(t.barSent.at(-1)[1].art, '', 'art from a disallowed address is dropped');
});

test('now playing: reports from anywhere but the site view are ignored, and so are non-records', () => {
  const t = load();
  t.ipcMain.emit('now-playing', { sender: {} }, { title: 'spoof' });
  t.ipcMain.emit('now-playing', { sender: t.barContents }, { title: 'spoof' });
  t.ipcMain.emit('now-playing', { sender: t.site }, null);
  t.ipcMain.emit('now-playing', { sender: t.site }, 'hello');
  t.ipcMain.emit('now-playing', { sender: t.site }, [1, 2]);
  assert.equal(t.barSent.length, 0);
});

test('now playing: the bar can ask for the latest record, nobody else can', () => {
  const t = load();
  const get = t.handlers.get('now-playing-get');
  assert.equal(get(fromBar(t)), null, 'nothing yet');
  t.ipcMain.emit('now-playing', { sender: t.site }, { title: 'Song', artist: 'Band', pos: 1, dur: 10 });
  assert.equal(get(fromBar(t)).title, 'Song');
  assert.equal(get({ sender: t.site }), null);
  assert.equal(get({ sender: {} }), null);
});

test('controls from the bar run the right script in the site view', () => {
  const t = load();
  t.ipcMain.emit('media-control', fromBar(t), 'prev');
  t.ipcMain.emit('media-control', fromBar(t), 'toggle');
  t.ipcMain.emit('media-control', fromBar(t), 'next');
  t.ipcMain.emit('media-control', fromBar(t), 'seek', 61.5);
  assert.equal(t.siteScripts.length, 4);
  assert.ok(t.siteScripts[0].includes('previoustrack'));
  assert.ok(t.siteScripts[1].includes('pause()'));
  assert.ok(t.siteScripts[2].includes('nexttrack'));
  assert.ok(t.siteScripts[3].includes('const t = 61.5;'));
});

test('controls: unknown actions, bad seek values and other senders run nothing', () => {
  const t = load();
  t.ipcMain.emit('media-control', fromBar(t), 'eval', '1+1');
  t.ipcMain.emit('media-control', fromBar(t), 'seek', 'abc');
  t.ipcMain.emit('media-control', fromBar(t), 'seek', NaN);
  t.ipcMain.emit('media-control', { sender: t.site }, 'next');
  t.ipcMain.emit('media-control', { sender: {} }, 'toggle');
  assert.equal(t.siteScripts.length, 0);
});

test('the window opens as a 370 by 565 card', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  assert.match(src, /const CARD = { width: 370, height: 565 }/);
});

test('the bar can reset all settings to the defaults, and nobody else can', () => {
  const t = load('slim');
  const reset = t.handlers.get('settings-reset');
  t.settings.miniWave = 'bar'; t.settings.miniStrength = 90; t.settings.tab = 'win'; t.settings.pin = false;
  assert.equal(reset({ sender: {} }), null);
  assert.equal(reset({ sender: t.site }), null);
  assert.equal(t.settings.miniWave, 'bar', 'a foreign sender changed nothing');
  const next = reset(fromBar(t));
  assert.equal(next.miniWave, realSettings.DEFAULTS.miniWave);
  assert.equal(next.miniStrength, 45);
  assert.equal(next.tab, 'viz');
  assert.equal(next.miniLayout, 'card');
  assert.equal(t.win.pinCalls.at(-1), true, 'always on top is turned back on');
});

test('resetting while the mini view is up resizes it for the default layout', () => {
  const t = load('slim');
  t.ipcMain.emit('view-mode', fromBar(t), 'mini');
  assert.equal(t.win.sizeCalls.at(-1).height, 28 + 64);
  t.handlers.get('settings-reset')(fromBar(t));
  assert.equal(t.win.sizeCalls.at(-1).height, 28 + 96);
  assert.equal(t.win.resizable, false);
});

test('app info gives the bar the version, and only the bar', () => {
  const t = load();
  const info = t.handlers.get('app-info');
  assert.equal(info(fromBar(t)).version, '9.9.9');
  assert.equal(info({ sender: t.site }), null);
  assert.equal(info({ sender: {} }), null);
});
