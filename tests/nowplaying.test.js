const assert = require('node:assert/strict');
const vm = require('node:vm');
const { test } = require('node:test');
const NP = require('../src/main/nowplaying.js');

test('album art is accepted only from YouTube and Google image servers over https', () => {
  for (const ok of [
    'https://lh3.googleusercontent.com/abc=w512-h512',
    'https://yt3.ggpht.com/xyz=s88',
    'https://i.ytimg.com/vi/pAgnJDJN4VA/mqdefault.jpg?sqp=1',
    'https://googleusercontent.com/x',
  ]) assert.ok(NP.safeArt(ok), ok);
  for (const bad of [
    'http://i.ytimg.com/vi/x/a.jpg',                    // not https
    'data:image/png;base64,AAAA', 'javascript:alert(1)', 'file:///C:/secret.png',
    'https://evil.example/i.ytimg.com/a.jpg',            // right words, wrong host
    'https://i.ytimg.com.evil.example/a.jpg',            // look-alike host
    'https://notgoogleusercontent.com/a.jpg',            // suffix without a dot boundary
    'https://user:pw@i.ytimg.com/a.jpg',                 // credentials in the url
    'https://i.ytimg.com/' + 'a'.repeat(700),            // absurdly long
    '', null, undefined, 42, {}, 'not a url',
  ]) assert.equal(NP.safeArt(bad), '', String(bad).slice(0, 40));
});

test('sanitize keeps a normal record and cleans everything else', () => {
  const good = NP.sanitize({ title: 'Back In Black', artist: 'AC/DC', album: 'Back In Black',
    art: 'https://lh3.googleusercontent.com/a', pos: 84.5, dur: 255, paused: false });
  assert.deepEqual(good, { title: 'Back In Black', artist: 'AC/DC', album: 'Back In Black',
    art: 'https://lh3.googleusercontent.com/a', pos: 84.5, dur: 255, paused: false });

  const messy = NP.sanitize({ title: 'x'.repeat(1000), artist: 5, album: null, art: 'http://evil.example/a.png',
    pos: -10, dur: 1e12, paused: 'yes' });
  assert.equal(messy.title.length, NP.MAX_TEXT);
  assert.equal(messy.artist, '');
  assert.equal(messy.album, '');
  assert.equal(messy.art, '');
  assert.equal(messy.pos, 0);
  assert.equal(messy.dur, NP.MAX_SECONDS);
  assert.equal(messy.paused, false, 'only a real boolean true means paused');

  const nan = NP.sanitize({ pos: NaN, dur: Infinity });
  assert.equal(nan.pos, 0);
  assert.equal(nan.dur, 0);
  for (const notRecord of [null, undefined, 'x', 5, [], [1, 2]]) assert.equal(NP.sanitize(notRecord), null);
});

test('controls: only previous, next, toggle and seek are allowed', () => {
  for (const action of ['prev', 'next', 'toggle']) assert.equal(typeof NP.controlJs(action), 'string', action);
  assert.ok(NP.controlJs('prev').includes('previoustrack'));
  assert.ok(NP.controlJs('next').includes('nexttrack'));
  for (const bad of ['', 'play', 'stop', 'eval', '__proto__', 'constructor', 'prev; alert(1)', null, undefined, 5, {}]) {
    assert.equal(NP.controlJs(bad, 10), null, String(bad));
  }
});

test('seek only ever puts a clamped number into the script', () => {
  assert.ok(NP.controlJs('seek', 12.5).includes('const t = 12.5;'));
  assert.ok(NP.controlJs('seek', -50).includes('const t = 0;'));
  assert.ok(NP.controlJs('seek', 1e12).includes('const t = ' + NP.MAX_SECONDS + ';'));
  for (const bad of ['5', '1;alert(1)', NaN, Infinity, -Infinity, null, undefined, {}, [], true]) {
    assert.equal(NP.controlJs('seek', bad), null, String(bad));
  }
});

test('toggle pauses whatever is playing, resumes when paused, and copes with video or audio elements', () => {
  const el = (paused) => ({ paused, log: [], play() { this.paused = false; this.log.push('play'); }, pause() { this.paused = true; this.log.push('pause'); } });
  const run = (els) => vm.runInNewContext(NP.controlJs('toggle'), { document: { querySelectorAll: () => els } });
  const playing = el(false); run([playing]); assert.deepEqual(playing.log, ['pause']);
  const paused = el(true); run([paused]); assert.deepEqual(paused.log, ['play']);
  const idle = el(true), live = el(false); run([idle, live]);          // the one that is playing wins
  assert.deepEqual(idle.log, []); assert.deepEqual(live.log, ['pause']);
  assert.doesNotThrow(() => run([]));                                   // nothing on the page
});

test('seek falls back to whichever media element is playing', () => {
  const idle = { paused: true, currentTime: 0 }, live = { paused: false, currentTime: 0 };
  vm.runInNewContext(NP.controlJs('seek', 15), { window: {}, document: { querySelectorAll: () => [idle, live] } });
  assert.equal(live.currentTime, 15);
  assert.equal(idle.currentTime, 0);
});

test('every generated script is valid JavaScript', () => {
  for (const js of [NP.CONTROL_JS.prev, NP.CONTROL_JS.next, NP.CONTROL_JS.toggle, NP.controlJs('seek', 33.25)]) {
    assert.doesNotThrow(() => new vm.Script(js));
  }
});

test('the seek script uses the site handler when it has one, and the video element otherwise', () => {
  const calls = [];
  const withHandler = { window: { __ytmHandlers: { seekto: (a) => calls.push(a) } }, document: { querySelector: () => ({}) } };
  vm.runInNewContext(NP.controlJs('seek', 42), withHandler);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ seekTime: 42 }]); // objects come from another vm context

  const video = { currentTime: 0 };
  vm.runInNewContext(NP.controlJs('seek', 42), { window: {}, document: { querySelectorAll: () => [video] } });
  assert.equal(video.currentTime, 42);

  assert.doesNotThrow(() => vm.runInNewContext(NP.controlJs('seek', 42), { window: {}, document: { querySelectorAll: () => [] } }));
});
