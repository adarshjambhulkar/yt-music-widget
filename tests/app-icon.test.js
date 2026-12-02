const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { test } = require('node:test');

function decode(buffer, size) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const compressed = [];
  let offset = 8;
  let ended = false;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    assert.equal(buffer.readUInt32BE(offset + 8 + length),
      zlib.crc32(buffer.subarray(offset + 4, offset + 8 + length)) >>> 0);
    if (type === 'IHDR') {
      assert.equal(data.readUInt32BE(0), size);
      assert.equal(data.readUInt32BE(4), size);
      assert.equal(data[8], 8);
      assert.equal(data[9], 6);
    }
    if (type === 'IDAT') compressed.push(data);
    if (type === 'IEND') ended = true;
    offset += length + 12;
  }
  assert.ok(ended);
  const raw = zlib.inflateSync(Buffer.concat(compressed));
  assert.equal(raw.length, (size * 4 + 1) * size);
  for (let y = 0; y < size; y++) assert.equal(raw[y * (size * 4 + 1)], 0);
  assert.equal(raw[4], 0, 'rounded corner must be transparent');
  return raw;
}

test('app PNG is a valid 512px RGBA image with transparent corners', () => {
  decode(fs.readFileSync(path.join(__dirname, '..', 'assets', 'icons', 'app.png')), 512);
});

test('ICO contains six valid PNG entries and five distinct bars at 16px', () => {
  const ico = fs.readFileSync(path.join(__dirname, '..', 'assets', 'icons', 'app.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 6);
  let end = 6 + 6 * 16;
  [16, 32, 48, 64, 128, 256].forEach((size, i) => {
    const entry = 6 + i * 16;
    assert.equal(ico[entry] || 256, size);
    assert.equal(ico[entry + 1] || 256, size);
    assert.equal(ico.readUInt16LE(entry + 4), 1);
    assert.equal(ico.readUInt16LE(entry + 6), 32);
    const length = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);
    assert.equal(offset, end);
    end = offset + length;
    const raw = decode(ico.subarray(offset, end), size);
    if (size === 16) {
      const row = 8 * (16 * 4 + 1) + 1;
      let runs = 0, previous = false;
      for (let x = 0; x < 16; x++) {
        const red = raw[row + x * 4] > 160;
        if (red && !previous) runs++;
        previous = red;
      }
      assert.equal(runs, 5);
    }
  });
  assert.equal(end, ico.length);
});
