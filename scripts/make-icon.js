// assets/icon.png üretir (kırmızı yuvarlak kare + beyaz oynat üçgeni), bağımlılık yok.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const N = 128;
const R = 28;
const raw = Buffer.alloc((N * 4 + 1) * N);

function inRoundRect(x, y) {
  const cx = Math.min(Math.max(x, R), N - 1 - R);
  const cy = Math.min(Math.max(y, R), N - 1 - R);
  return (x - cx) ** 2 + (y - cy) ** 2 <= R * R;
}
function inTriangle(x, y) {
  const [ax, ay, bx, by, cx, cy] = [48, 36, 48, 92, 96, 64];
  const d = (px, py, qx, qy, rx, ry) => (px - rx) * (qy - ry) - (qx - rx) * (py - ry);
  const d1 = d(x, y, ax, ay, bx, by);
  const d2 = d(x, y, bx, by, cx, cy);
  const d3 = d(x, y, cx, cy, ax, ay);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

for (let y = 0; y < N; y++) {
  const row = y * (N * 4 + 1);
  raw[row] = 0;
  for (let x = 0; x < N; x++) {
    const o = row + 1 + x * 4;
    if (!inRoundRect(x, y)) continue; // saydam
    const white = inTriangle(x, y);
    raw[o] = white ? 255 : 229;
    raw[o + 1] = white ? 255 : 50;
    raw[o + 2] = white ? 255 : 45;
    raw[o + 3] = 255;
  }
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0);
ihdr.writeUInt32BE(N, 4);
ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0)),
]);
fs.mkdirSync(path.join(__dirname, '..', 'assets'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'assets', 'icon.png'), png);
console.log('assets/icon.png yazıldı');
