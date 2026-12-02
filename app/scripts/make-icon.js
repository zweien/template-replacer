'use strict';
// 生成应用图标：build/icon.png (256×256) + build/icon.ico（内嵌 PNG，Vista+ 标准）。
// 纯 Node 实现（zlib 压缩 + 手写 PNG/ICO 容器），零第三方依赖。
// 设计：圆角方形蓝底渐变 + 白色双向箭头（替换语义），2× 超采样抗锯齿。
// 运行：npm run icons

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 256;
const SS = 2;
const DIM = SIZE * SS;

// ---------- 形状判定（坐标为 256 空间） ----------
function inRoundedRect(x, y, x0, y0, w, h, r) {
  const x1 = x0 + w;
  const y1 = y0 + h;
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.max(x0 + r, Math.min(x, x1 - r));
  const cy = Math.max(y0 + r, Math.min(y, y1 - r));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

// dir=+1 箭头向右（尖在右），dir=-1 向左
function inArrow(x, y, { y0, y1, x0, x1, tipX, headHalf, dir }) {
  const cy = (y0 + y1) / 2;
  const lo = Math.min(x0, x1);
  const hi = Math.max(x0, x1);
  if (x >= lo && x <= hi && y >= y0 && y <= y1) return true; // 箭杆
  const inHeadBand = dir > 0 ? (x >= x1 && x <= tipX) : (x >= tipX && x <= x0);
  if (!inHeadBand) return false;
  const t = dir > 0 ? (tipX - x) / (tipX - x1) : (x - tipX) / (x0 - tipX);
  return Math.abs(y - cy) <= headHalf * t;
}

const TOP = { y0: 88, y1: 124, x0: 60, x1: 150, tipX: 190, headHalf: 34, dir: 1 };
const BOTTOM = { y0: 158, y1: 194, x0: 196, x1: 106, tipX: 66, headHalf: 34, dir: -1 };

function sample(u, v) {
  // u,v ∈ [0,256) 归一坐标（超采样点的中心）
  if (!inRoundedRect(u, v, 4, 4, 248, 248, 58)) return [0, 0, 0, 0];
  const t = Math.min(1, Math.max(0, v / 256));
  const bg = [
    Math.round(29 + (96 - 29) * t),
    Math.round(78 + (165 - 78) * t),
    Math.round(216 + (250 - 216) * t),
  ];
  if (inArrow(u, v, TOP) || inArrow(u, v, BOTTOM)) return [255, 255, 255, 255];
  return [...bg, 255];
}

// ---------- 渲染（超采样 + 盒式降采样） ----------
const img = Buffer.alloc(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const [pr, pg, pb, pa] = sample((x * SS + sx + 0.5) / SS, (y * SS + sy + 0.5) / SS);
        r += pr; g += pg; b += pb; a += pa;
      }
    }
    const n = SS * SS;
    const o = (y * SIZE + x) * 4;
    img[o] = Math.round(r / n); img[o + 1] = Math.round(g / n);
    img[o + 2] = Math.round(b / n); img[o + 3] = Math.round(a / n);
  }
}

// ---------- PNG 编码 ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: None
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- ICO 容器（内嵌 PNG） ----------
function encodeICO(png) {
  const dir = Buffer.alloc(6);
  dir.writeUInt16LE(1, 2); // type: icon
  dir.writeUInt16LE(1, 4); // count
  const entry = Buffer.alloc(16);
  entry[0] = 0;  // width 256 → 0
  entry[1] = 0;  // height
  entry[4] = 1;  // planes
  entry[6] = 32; // bpp
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12); // offset: 6 + 16
  return Buffer.concat([dir, entry, png]);
}

// ---------- 输出 ----------
// 包装模式：把现成 PNG 直接包成 ICO（如 VI 图块光栅化产物）
// 用法：node scripts/make-icon.js --wrap-ico <in.png> <out.ico>
if (process.argv[2] === '--wrap-ico') {
  const [inPng, outIco] = process.argv.slice(3);
  fs.writeFileSync(outIco, encodeICO(fs.readFileSync(inPng)));
  console.log('ICO 已生成：' + outIco);
  process.exit(0);
}

const outDir = path.join(__dirname, '..', 'build');
fs.mkdirSync(outDir, { recursive: true });
const png = encodePNG(SIZE, SIZE, img);
fs.writeFileSync(path.join(outDir, 'icon.png'), png);
fs.writeFileSync(path.join(outDir, 'icon.ico'), encodeICO(png));
console.log(`图标已生成：build/icon.png (${png.length} B)、build/icon.ico`);
