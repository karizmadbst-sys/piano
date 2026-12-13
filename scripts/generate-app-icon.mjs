import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function distToQuadraticBezier(px, py, x0, y0, cx, cy, x1, y1) {
  let minD2 = Infinity;
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const bx = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    const by = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    const dx = px - bx;
    const dy = py - by;
    const d2 = dx * dx + dy * dy;
    if (d2 < minD2) minD2 = d2;
  }
  return Math.sqrt(minD2);
}

function blendPixel(buf, offset, r, g, b, a) {
  if (a <= 0) return;
  const alpha = Math.min(1, Math.max(0, a));
  const inv = 1 - alpha;
  buf[offset] = Math.round(buf[offset] * inv + r * alpha);
  buf[offset + 1] = Math.round(buf[offset + 1] * inv + g * alpha);
  buf[offset + 2] = Math.round(buf[offset + 2] * inv + b * alpha);
  buf[offset + 3] = Math.min(255, Math.round(buf[offset + 3] + (255 - buf[offset + 3]) * alpha));
}

export function renderKoernerIconPng(size = 512) {
  const width = size;
  const height = size;
  const raw = Buffer.alloc(height * (1 + width * 4), 0);
  const stride = 1 + width * 4;

  const cornerRadius = size * 0.1875;
  const scale = size / 32;

  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Signed distance to rounded rect [0..size, 0..size]
      const qx = Math.abs(px - size * 0.5) - (size * 0.5 - cornerRadius);
      const qy = Math.abs(py - size * 0.5) - (size * 0.5 - cornerRadius);
      const outD =
        Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
        Math.min(Math.max(qx, qy), 0) -
        cornerRadius;

      const off = rowStart + 1 + x * 4;
      const bgAlpha = Math.min(1, Math.max(0, 0.5 - outD));
      if (bgAlpha <= 0) continue;

      // #18181B charcoal base with subtle warm radial highlight near top center
      const glowDx = (px - size * 0.5) / (size * 0.5);
      const glowDy = (py - size * 0.36) / (size * 0.5);
      const glow = Math.max(0, 1 - Math.hypot(glowDx, glowDy)) * 0.25;
      raw[off] = Math.round(24 + glow * 44);
      raw[off + 1] = Math.round(24 + glow * 32);
      raw[off + 2] = Math.round(27 + glow * 16);
      raw[off + 3] = Math.round(bgAlpha * 255);

      const u = px / scale;
      const v = py / scale;

      // Outer warm brass acoustic arch: M6 21 C11 11, 21 11, 26 21 -> approx quad (6,21) (16,6) (26,21)
      const dOuter = distToQuadraticBezier(u, v, 5.5, 21.5, 16, 6.5, 26.5, 21.5);
      const outerHalfW = 1.25;
      const outerAlpha = Math.min(1, Math.max(0, (outerHalfW + 0.45 - dOuter) / 0.9)) * bgAlpha;
      blendPixel(raw, off, 212, 163, 106, outerAlpha);

      // Inner ivory acoustic arch: M9 24 C13 16, 19 16, 23 24
      const dInner = distToQuadraticBezier(u, v, 8.8, 24.2, 16, 12.2, 23.2, 24.2);
      const innerHalfW = 0.85;
      const innerAlpha = Math.min(1, Math.max(0, (innerHalfW + 0.45 - dInner) / 0.9)) * bgAlpha;
      blendPixel(raw, off, 250, 249, 246, innerAlpha);

      // Horizontal keyboard / stage datum accent line near base
      const dBase = Math.abs(v - 24.2) + Math.max(0, Math.abs(u - 16) - 6.8);
      const baseAlpha = Math.min(1, Math.max(0, (0.55 - dBase) / 0.6)) * bgAlpha * 0.65;
      blendPixel(raw, off, 212, 163, 106, baseAlpha);
    }
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = zlib.deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function generateDesktopIcon(outputPath = path.resolve(process.cwd(), 'build', 'icon.png'), size = 512) {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const png = renderKoernerIconPng(size);
  await fs.writeFile(outputPath, png);
  return outputPath;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const out = await generateDesktopIcon();
  console.log(`Generated app icon: ${out}`);
}
