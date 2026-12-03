# YT Music Widget

YouTube Music as a small always-on-top desktop card for Windows, with a live audio visualizer in the top bar.

**Current release: v1.0.0** &nbsp;·&nbsp; [Changelog](CHANGELOG.md) &nbsp;·&nbsp; [Releases](https://github.com/adarshjambhulkar/yt-music-widget/releases) &nbsp;·&nbsp; MIT license

It opens `music.youtube.com` in its mobile view inside a frameless Electron window. Sign in once and it stays signed in.

## Features

- **Small portrait card** (370 × 565 by default), always on top, with a custom top bar (back, forward, mini player, settings, minimize, close).
- **Live visualizer** in the top bar, driven by the audio that is actually playing. 16 wave styles (bars, waves, dots, meters), a Normal / Inverted direction, 19 color presets plus custom colors with hex entry, and fade options.
- **Mini player**: a small Now playing view with album art, title, artist, a seekable progress bar and previous / play / next. Two layouts (with album art, or slim). The wave can sit in the top bar or behind the whole view, with a Strength setting.
- **Taskbar buttons**: previous, play / pause and next on the taskbar thumbnail.
- **Keeps playing** when minimized or covered.
- **Settings page** with three tabs (Visualizer, Colors, Window). Changes save automatically. Settings and sign-in live in `%APPDATA%\ytm-widget`.

Shortcuts: `Alt+Left` back, `Alt+Right` forward, `Esc` closes settings, `Ctrl+Alt+Q` quits.

## Project structure

```
src/
  main/        Electron main process: window, settings store, now-playing relay and controls
    main.js
    settings.js
    nowplaying.js
  preload/     bridges between the main process and the pages
    bar-preload.js     API for the top bar and settings page
    site-preload.js    runs inside music.youtube.com (audio levels, now playing, media keys)
  renderer/    the window's own page: top bar, settings, mini player
    index.html
    styles.css
    renderer.js
  shared/
    viz.js     wave styles, color presets and the audio engine (used by the renderer and the main process)
assets/icons/  app icon and taskbar button icons
tools/         scripts that generate the icons
tests/         unit tests (node --test)
```

## Run from source

Requires Node.js 18 or newer.

```bash
git clone https://github.com/adarshjambhulkar/yt-music-widget.git
cd yt-music-widget
npm install
npm start
```

## Test

```bash
npm test
```

## Build the installer

```bash
npm run dist     # installer (nsis) and portable exe in dist/
npm run pack     # unpacked app only, for a quick check
```

The builds are not code signed, so Windows SmartScreen may warn the first time you run them.

## Releases

| Version | Notes |
|---|---|
| **v1.0.0** | 2026-12-01. First release: portrait card, visualizer with 16 styles and 19 color presets, mini player, taskbar buttons, redesigned settings. |

The version number comes from `version` in `package.json`; releases are tagged `vX.Y.Z`.

Publishing is automatic: pushing a tag such as `v1.0.0` runs `.github/workflows/release.yml`, which tests the code, builds the Windows installer and creates the GitHub Release with the installer attached and the notes from `CHANGELOG.md`. Only the installer is published, not the portable build.

## License

Released under the [MIT License](LICENSE).

## Privacy

The app stores only your settings and the normal browser profile (cookies for music.youtube.com) on your own machine. No credentials, tokens or keys are part of this repository.

## Disclaimer

An unofficial personal project, not affiliated with or endorsed by YouTube or Google. It shows the YouTube Music website in a window and does not download or alter any media.
