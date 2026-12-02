const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(root, f));
const pkg = JSON.parse(read('package.json'));
const norm = (f) => f.split(path.sep).join('/');

// A file is packaged when build.files lists it, or a "dir/**/*" pattern covers it.
const patterns = pkg.build.files;
const isPackaged = (file) => patterns.some((g) => g === file || (g.endsWith('/**/*') && file.startsWith(g.slice(0, -4))));

function walk(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(dir + '/' + e.name) : [dir + '/' + e.name]));
}

// Every file the app loads at run time, found by reading the code. If one is missing from build.files the
// installer still builds, but the packaged app crashes on start.
function runtimeFiles() {
  const files = new Set(['package.json', pkg.main]);
  const resolveFrom = (from, rel) => norm(path.posix.normalize(path.posix.join(path.posix.dirname(from), rel)));
  const addRequire = (from, rel) => {
    const base = resolveFrom(from, rel);
    for (const c of [base, base + '.js']) if (exists(c)) { files.add(c); return; }
    files.add(base + '.js');                          // not found: reported as missing by the caller
  };
  for (const f of ['src/main/main.js', 'src/main/settings.js', 'src/main/nowplaying.js']) {
    for (const m of read(f).matchAll(/require\('(\.[^']+)'\)/g)) addRequire(f, m[1]);
  }
  // path.join(SRC, 'a', 'b.js') and path.join(ASSETS, 'icons', 'x.png') in main.js
  const main = read('src/main/main.js');
  for (const m of main.matchAll(/path\.join\((SRC|ASSETS)((?:, '[\w.-]+')+)\)/g)) {
    const parts = [...m[2].matchAll(/'([\w.-]+)'/g)].map((x) => x[1]);
    files.add((m[1] === 'SRC' ? 'src/' : 'assets/') + parts.join('/'));
  }
  for (const m of main.matchAll(/path\.join\(ASSETS, 'icons', `\$\{name\}\.png`\)/g)) {
    for (const n of ['prev', 'play', 'pause', 'next']) files.add(`assets/icons/${n}.png`);
  }
  // files the renderer page pulls in
  for (const m of read('src/renderer/index.html').matchAll(/(?:src|href)="([^"]+)"/g)) files.add(resolveFrom('src/renderer/index.html', m[1]));
  return [...files];
}

test('the package entry point exists and is packaged', () => {
  assert.equal(pkg.main, 'src/main/main.js');
  assert.ok(exists(pkg.main));
  assert.ok(isPackaged(pkg.main));
});

test('every file the app loads at run time exists and is included in the packaged build', () => {
  const needed = runtimeFiles();
  for (const f of ['src/main/settings.js', 'src/main/nowplaying.js', 'src/shared/viz.js', 'src/preload/bar-preload.js', 'src/preload/site-preload.js', 'src/renderer/index.html', 'src/renderer/renderer.js', 'src/renderer/styles.css']) {
    assert.ok(needed.includes(f), 'scan found ' + f);
  }
  assert.deepEqual(needed.filter((f) => !exists(f)), [], 'referenced but not on disk');
  assert.deepEqual(needed.filter((f) => !isPackaged(f)), [], 'missing from build.files');
});

test('the icons the app uses at run time are packaged', () => {
  for (const f of ['app.ico', 'app.png', 'prev.png', 'play.png', 'pause.png', 'next.png']) {
    assert.ok(exists('assets/icons/' + f), f + ' exists');
    assert.ok(isPackaged('assets/icons/' + f), f + ' is packaged');
  }
  assert.equal(pkg.build.win.icon, 'assets/icons/app.ico');
  assert.ok(exists(pkg.build.win.icon));
});

test('source files are grouped by where they run', () => {
  const group = (dir) => walk(dir).map((f) => f.slice(dir.length + 1));
  assert.deepEqual(group('src/main').sort(), ['main.js', 'nowplaying.js', 'settings.js']);
  assert.deepEqual(group('src/preload').sort(), ['bar-preload.js', 'site-preload.js']);
  assert.deepEqual(group('src/renderer').sort(), ['index.html', 'renderer.js', 'styles.css']);
  assert.deepEqual(group('src/shared'), ['viz.js']);
  // nothing else lives at the top of src/
  assert.deepEqual(fs.readdirSync(path.join(root, 'src')).sort(), ['main', 'preload', 'renderer', 'shared']);
});

test('tests and tools are not shipped inside the app', () => {
  for (const f of ['tests/viz.test.js', 'tools/make-icons.js', 'dist/x', 'README.md']) assert.equal(isPackaged(f), false, f);
});
