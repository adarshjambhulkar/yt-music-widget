// SPIKE (throwaway): YT Music mobile view as small always-on-top card.
//
// Layout: the window's own page is the top bar (src/renderer/index.html, so native drag works).
// The YT Music site lives in a child WebContentsView placed *below* the bar,
// so the bar can never overlap the site.
const path = require('path');

const SRC = path.join(__dirname, '..');                     // src/
const ASSETS = path.join(__dirname, '..', '..', 'assets'); // assets/ (icons)
const settingsLib = require('./settings');
const nowPlaying = require('./nowplaying');
const { app, BrowserWindow, WebContentsView, globalShortcut, session, ipcMain, nativeImage } = require('electron');

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

const CARD = { width: 370, height: 565 }; // portrait card
const BAR_H = 28;

const PAGE_CSS = `
  ytmusic-mealbar-promo-renderer, .mobile-topbar-header-banner { display: none !important; }

  /* No scrollbars anywhere (scrolling itself still works). !important and the
     html/body/* selectors are needed because the site ships its own scrollbar rules. */
  html, body, * { scrollbar-width: none !important; }
  html::-webkit-scrollbar, body::-webkit-scrollbar, *::-webkit-scrollbar {
    display: none !important; width: 0 !important; height: 0 !important;
  }
`;

const BANDS = 32; // audio bands sent from the site view to the bar (keep in sync with shared/viz.js)

let win;
let page; // WebContentsView holding music.youtube.com
let store; // persistent settings (settings.js)
let lastNow = null; // most recent now-playing record from the site view
let viewMini = false; // true while the mini player view is showing
let fullBounds = null; // window size to restore when leaving the mini view

function layoutPage() {
  const [w, h] = win.getContentSize();
  page.setBounds({ x: 0, y: BAR_H, width: w, height: Math.max(0, h - BAR_H) });
}

function createWindow() {
  win = new BrowserWindow({
    ...CARD,
    frame: false,
    alwaysOnTop: store.get().pin,
    resizable: true,
    fullscreenable: false,
    maximizable: false,
    skipTaskbar: false,
    icon: path.join(ASSETS, 'icons', 'app.ico'),
    backgroundColor: '#0a0a0a',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      preload: path.join(SRC, 'preload', 'bar-preload.js'),
    },
  });
  win.setAlwaysOnTop(store.get().pin, 'screen-saver');
  win.loadFile(path.join(SRC, 'renderer', 'index.html'));

  page = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false, // keep audio/timers running when hidden
      preload: path.join(SRC, 'preload', 'site-preload.js'),
    },
  });
  win.contentView.addChildView(page);
  layoutPage();
  win.on('resize', layoutPage);

  const wc = page.webContents;
  wc.setUserAgent(MOBILE_UA);
  session.defaultSession.webRequest.onBeforeSendHeaders((details, cb) => {
    details.requestHeaders['User-Agent'] = MOBILE_UA;
    cb({ requestHeaders: details.requestHeaders });
  });

  wc.on('did-finish-load', () => wc.insertCSS(PAGE_CSS));

  // Back/forward keyboard shortcuts and mouse side buttons.
  const nav = wc.navigationHistory;
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !input.alt) return;
    if (input.key === 'ArrowLeft') { nav.goBack(); e.preventDefault(); }
    if (input.key === 'ArrowRight') { nav.goForward(); e.preventDefault(); }
  });
  win.on('app-command', (e, cmd) => {
    if (cmd === 'browser-backward') nav.goBack();
    if (cmd === 'browser-forward') nav.goForward();
  });
  ipcMain.on('nav-back', () => nav.goBack());
  ipcMain.on('nav-forward', () => nav.goForward());

  // Never go fullscreen: undo if the page manages to trigger it.
  win.on('enter-full-screen', () => win.setFullScreen(false));
  wc.on('enter-html-full-screen', () => win.setFullScreen(false));
  wc.on('dom-ready', () => {
    wc.executeJavaScript(`
      (() => {
        const noop = () => Promise.resolve();
        Element.prototype.requestFullscreen = noop;
        Element.prototype.webkitRequestFullscreen = noop;
        HTMLVideoElement.prototype.webkitEnterFullscreen = noop;
      })();
    `);
  });

  // Keep everything inside the card: no extra windows, open links in the same view.
  wc.setWindowOpenHandler(({ url }) => {
    wc.loadURL(url);
    return { action: 'deny' };
  });

  setupThumbButtons(wc);
  setupNowPlaying(wc);

  wc.loadURL('https://music.youtube.com');
}

// ---- Taskbar hover buttons: previous / play-pause / next -------------------
const icon = (name) => nativeImage.createFromPath(path.join(ASSETS, 'icons', `${name}.png`));

// Control scripts (previous / next / play-pause / seek) live in nowplaying.js.
const CONTROL_JS = nowPlaying.CONTROL_JS;

function setupThumbButtons(wc) {
  let playing = false;
  const run = (js) => wc.executeJavaScript(js).catch(() => {});

  const apply = () => {
    const ok = win.setThumbarButtons([
      { tooltip: 'Previous', icon: icon('prev'), click: () => run(CONTROL_JS.prev) },
      {
        tooltip: playing ? 'Pause' : 'Play',
        icon: icon(playing ? 'pause' : 'play'),
        click: () => run(CONTROL_JS.toggle),
      },
      { tooltip: 'Next', icon: icon('next'), click: () => run(CONTROL_JS.next) },
    ]);
    console.log('thumbar buttons set:', ok, playing ? '(playing)' : '(paused)');
  };

  // Window is visible once the bar has loaded; thumbar needs a shown window.
  win.webContents.once('did-finish-load', apply);
  ipcMain.on('media-state', (e, isPlaying) => {
    if (e.sender !== wc || isPlaying === playing) return;
    playing = isPlaying;
    if (!playing) win.webContents.send('audio-levels', Array(BANDS).fill(0));
    apply();
  });
  ipcMain.on('audio-levels', (e, levels) => {
    if (e.sender !== wc || !playing || !Array.isArray(levels) || levels.length !== BANDS ||
        !levels.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) return;
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('audio-levels', levels);
    }
  });
}

// Bridge for the bar page (see preload/bar-preload.js). Only the window's own page may use it.
const fromBar = (e) => win && !win.isDestroyed() && e.sender === win.webContents;

// ---- Now playing: relay the site view's report to the bar, and run the bar's controls ------------
function setupNowPlaying(wc) {
  ipcMain.on('now-playing', (e, info) => {
    if (e.sender !== wc) return;
    const clean = nowPlaying.sanitize(info);
    if (!clean) return;
    lastNow = clean;
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('now-playing', clean);
  });
  ipcMain.handle('now-playing-get', (e) => (fromBar(e) ? lastNow : null));
  ipcMain.on('media-control', (e, action, arg) => {
    if (!fromBar(e)) return;
    const js = nowPlaying.controlJs(action, arg);
    if (js) wc.executeJavaScript(js).catch(() => {});
  });
}

// ---- Mini view: shrink the window and hide the YT Music view (it keeps playing underneath) -----
const MINI_BODY = { card: 96, slim: 64 }; // height under the bar for each mini layout

function miniHeight() {
  return BAR_H + MINI_BODY[store.get().miniLayout === 'slim' ? 'slim' : 'card'];
}

function applyViewMode(mini) {
  if (mini === viewMini) return;
  viewMini = mini;
  if (mini) {
    fullBounds = win.getBounds();
    win.setResizable(true); // setBounds is unreliable on a non-resizable window
    win.setBounds({ x: fullBounds.x, y: fullBounds.y, width: fullBounds.width, height: miniHeight() });
    win.setResizable(false);
  } else {
    win.setResizable(true);
    if (fullBounds) win.setBounds(fullBounds);
    fullBounds = null;
  }
  if (page && !page.webContents.isDestroyed()) page.setVisible(!mini);
}

ipcMain.on('view-mode', (e, mode) => {
  if (fromBar(e)) applyViewMode(mode === 'mini');
});

// Saves a settings patch and applies what the window itself has to do about it.
function applySettings(patch) {
  const before = store.get();
  const next = store.set(patch);
  if (next.pin !== before.pin) win.setAlwaysOnTop(next.pin, 'screen-saver');
  if (viewMini && next.miniLayout !== before.miniLayout) {
    const b = win.getBounds();
    win.setResizable(true);
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: miniHeight() });
    win.setResizable(false);
  }
  return next;
}

ipcMain.handle('settings-get', (e) => (fromBar(e) ? store.get() : null));
ipcMain.on('settings-set', (e, patch) => { if (fromBar(e)) applySettings(patch); });
ipcMain.handle('settings-reset', (e) => (fromBar(e) ? applySettings(settingsLib.DEFAULTS) : null));
ipcMain.handle('app-info', (e) => (fromBar(e) ? { version: app.getVersion() } : null));
// The settings page is drawn by the bar page; hide the YT Music view while it is open.
// The view keeps running underneath, so music keeps playing.
ipcMain.on('settings-open', (e, open) => {
  if (fromBar(e) && page && !page.webContents.isDestroyed()) page.setVisible(!open && !viewMini);
});
ipcMain.on('win-minimize', (e) => { if (fromBar(e)) win.minimize(); });
ipcMain.on('win-close', (e) => { if (fromBar(e)) app.quit(); });

// Keep using the original profile folder (sign-in, cookies) even though package.json now
// has a productName, which would otherwise move userData to a new "YT Music Widget" folder.
app.setPath('userData', path.join(app.getPath('appData'), 'ytm-widget'));

// Don't let Windows "window is covered" detection mark the page hidden.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

// One window only: launching a second copy just brings the first one forward
// (two copies would fight over the same profile folder).
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
});

app.whenReady().then(() => {
  if (!gotLock) return;
  app.setAppUserModelId('com.local.ytm-widget');
  store = settingsLib.createStore(path.join(app.getPath('userData'), 'settings.json'));
  createWindow();
  globalShortcut.register('Control+Alt+Q', () => app.quit());
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { if (store) store.flush(); });
app.on('will-quit', () => globalShortcut.unregisterAll());
