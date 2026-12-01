const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const pkg = JSON.parse(read('package.json'));
const packaged = new Set(pkg.build.files);
const isPackaged = (file) => packaged.has(file) || [...packaged].some((g) => g.endsWith('/**/*') && file.startsWith(g.slice(0, -4)));

// Every file the app loads at run time. If one is missing from build.files the installer builds fine
// but the packaged app crashes on start.
function runtimeFiles() {
  const files = new Set(['main.js', 'package.json']);
  const add = (f) => { if (fs.existsSync(path.join(root, f))) files.add(f); };
  for (const m of read('main.js').matchAll(/require\('\.\/([\w-]+)'\)/g)) add(m[1] + '.js');
  for (const m of read('main.js').matchAll(/path\.join\(__dirname, '([\w.-]+)'\)/g)) add(m[1]);
  for (const m of read('main.js').matchAll(/path\.join\(__dirname, '([\w-]+)', '([\w.-]+)'\)/g)) add(m[1] + '/' + m[2]);
  for (const m of read('bar.html').matchAll(/(?:src|href)="([\w.-]+)"/g)) add(m[1]);
  return [...files];
}

test('every file the app loads at run time is included in the packaged build', () => {
  const needed = runtimeFiles();
  assert.ok(needed.includes('nowplaying.js') && needed.includes('settings.js') && needed.includes('viz.js'), 'scan found the modules');
  const missing = needed.filter((f) => !isPackaged(f));
  assert.deepEqual(missing, [], 'missing from build.files: ' + missing.join(', '));
});

test('the icons the app uses at run time are packaged', () => {
  for (const f of ['icons/app.ico', 'icons/app.png', 'icons/prev.png', 'icons/play.png', 'icons/pause.png', 'icons/next.png']) {
    assert.ok(fs.existsSync(path.join(root, f)), f + ' exists');
    assert.ok(isPackaged(f), f + ' is packaged');
  }
});

test('tests and tools are not shipped inside the app', () => {
  for (const f of ['tests/viz.test.js', 'tools/make-icons.js', 'dist/x']) assert.equal(isPackaged(f), false, f);
});
