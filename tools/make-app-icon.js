// Dependency-free, supersampled app artwork. Run: node tools/make-app-icon.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZES = [16, 32, 48, 64, 128, 256];
const SS = 4;
const RED = [255, 59, 92]; // #ff3b5c
const PINK = [255, 122, 69]; // #ff7a45

function roundedRect(x, y, left, top, width, height, radius) {
  const dx = Math.max(left + radius - x, 0, x - (left + width - radius));
  const dy = Math.max(top + radius - y, 0, y - (top + height - radius));
  return dx * dx + dy * dy <= radius * radius;
}

function render(size) {
  const pixels = Buffer.alloc(size * size * 4);
  // Pixel-aligned widths/gaps keep all five bars distinct in the 16px icon.
  const barWidth = Math.max(1, Math.round(size * 0.075));
  const gap = Math.max(1, Math.round(size * 0.043));
  const left = Math.round((size - (5 * barWidth + 4 * gap)) / 2);
  const bars = [0.29, 0.46, 0.62, 0.40, 0.24].map((fraction, i) => {
    const height = Math.round(size * fraction);
    return { x: left + i * (barWidth + gap), y: (size - height) / 2, height };
  });
  const inset = size * 0.015;
  const samples = SS * SS;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let covered = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = x + (sx + 0.5) / SS;
          const py = y + (sy + 0.5) / SS;
          if (!roundedRect(px, py, inset, inset, size - inset * 2, size - inset * 2, size * 0.22)) continue;
          covered++;
          const bar = bars.some((b) => roundedRect(px, py, b.x, b.y, barWidth, b.height, barWidth / 2));
          if (bar) {
            const t = Math.max(0, Math.min(1, 0.5 + (px - py) / size));
            for (let c = 0; c < 3; c++) sum[c] += RED[c] + (PINK[c] - RED[c]) * t;
          } else {
            const t = (px + py) / (2 * size);
            sum[0] += 10 + 25 * t;
            sum[1] += 11 + 25 * t;
            sum[2] += 15 + 27 * t;
          }
        }
      }
      const offset = (y * size + x) * 4;
      // Average premultiplied samples, then store straight-alpha PNG pixels.
      if (covered) for (let c = 0; c < 3; c++) pixels[offset + c] = Math.round(sum[c] / covered);
      pixels[offset + 3] = Math.round(255 * covered / samples);
    }
  }
  return pixels;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

function png(size) {
  const pixels = render(size);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6; // 8-bit RGBA
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    pixels.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const directory = Buffer.alloc(6 + SIZES.length * 16);
directory.writeUInt16LE(1, 2); // ICO, not CUR
directory.writeUInt16LE(SIZES.length, 4);
const images = SIZES.map(png);
let offset = directory.length;
for (let i = 0; i < SIZES.length; i++) {
  const entry = 6 + i * 16;
  directory[entry] = directory[entry + 1] = SIZES[i] === 256 ? 0 : SIZES[i];
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(images[i].length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += images[i].length;
}
const out = path.join(__dirname, '..', 'assets', 'icons');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'app.png'), png(512));
fs.writeFileSync(path.join(out, 'app.ico'), Buffer.concat([directory, ...images]));
console.log('wrote assets/icons/app.png (512px) and assets/icons/app.ico (16, 32, 48, 64, 128, 256px)');
