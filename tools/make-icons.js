// Generates assets/icons/{prev,play,pause,next}.png (32x32, white on transparent) for the
// taskbar thumbnail buttons. Run once: node tools/make-icons.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 32;
const SS = 4; // supersampling for smooth edges

const inTri = (x, y, [a, b, c]) => {
  const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  const p = [x, y];
  const d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
const inRect = (x, y, x0, y0, x1, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1;

const SHAPES = {
  play: (x, y) => inTri(x, y, [[10, 6], [10, 26], [26, 16]]),
  pause: (x, y) => inRect(x, y, 9, 7, 14, 25) || inRect(x, y, 18, 7, 23, 25),
  next: (x, y) => inTri(x, y, [[6, 7], [6, 25], [20, 16]]) || inRect(x, y, 21, 7, 26, 25),
  prev: (x, y) => inTri(x, y, [[26, 7], [26, 25], [12, 16]]) || inRect(x, y, 6, 7, 11, 25),
};

function render(fn) {
  const px = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let hit = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          if (fn(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS)) hit++;
        }
      }
      const i = (y * SIZE + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = 255;
      px[i + 3] = Math.round((hit / (SS * SS)) * 255);
    }
  }
  return px;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

function png(px) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0); ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  for (let y = 0; y < SIZE; y++) {
    raw[y * (SIZE * 4 + 1)] = 0; // filter: none
    px.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const out = path.join(__dirname, '..', 'assets', 'icons');
fs.mkdirSync(out, { recursive: true });
for (const [name, fn] of Object.entries(SHAPES)) {
  fs.writeFileSync(path.join(out, `${name}.png`), png(render(fn)));
  console.log('wrote', `assets/icons/${name}.png`);
}
