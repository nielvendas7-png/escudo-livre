'use strict';

/**
 * Sincroniza shared/detector.js e shared/blocklist.json para a extensao de navegador
 * e gera os icones PNG validos (16x16, 48x48, 128x128) sem dependencias externas.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const EXT = path.join(ROOT, 'pc-extension');
const ICONS_DIR = path.join(EXT, 'icons');

fs.copyFileSync(path.join(SHARED, 'detector.js'), path.join(EXT, 'detector.js'));
fs.copyFileSync(path.join(SHARED, 'blocklist.json'), path.join(EXT, 'blocklist.json'));

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderShieldPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1; // -1..1
      const ny = (y / (size - 1)) * 2 - 1; // -1..1
      const px = rowStart + 1 + x * 4;

      // Fundo arredondado verde-petroleo (#0f766e -> #0b3b49)
      const cornerDist = Math.max(Math.abs(nx), Math.abs(ny));
      const inRounded = cornerDist <= 0.88 || Math.hypot(Math.max(0, Math.abs(nx) - 0.65), Math.max(0, Math.abs(ny) - 0.65)) <= 0.35;

      if (!inRounded) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Gradiente suave de fundo
      let r = Math.round(15 - ny * 4);
      let g = Math.round(118 - ny * 28);
      let b = Math.round(110 - ny * 18);

      // Forma de escudo branco/ciano no centro
      const shieldWidth = ny < 0 ? 0.56 : Math.max(0, 0.56 * (1 - Math.pow(ny / 0.72, 1.45)));
      const inShield = ny >= -0.62 && ny <= 0.68 && Math.abs(nx) <= shieldWidth;
      const onShieldBorder = inShield && (
        Math.abs(Math.abs(nx) - shieldWidth) < 0.12 ||
        Math.abs(ny + 0.62) < 0.12 ||
        (ny > 0.54 && Math.abs(nx) < 0.15)
      );

      // Checkmark dentro do escudo
      const d1 = Math.abs((ny - 0.15) - (nx + 0.05));
      const seg1 = nx >= -0.26 && nx <= -0.04 && d1 < 0.095;
      const d2 = Math.abs((ny - 0.15) + 1.15 * (nx + 0.05));
      const seg2 = nx >= -0.06 && nx <= 0.28 && d2 < 0.095;

      if (seg1 || seg2) {
        r = 240; g = 253; b = 250;
      } else if (onShieldBorder) {
        r = 94; g = 234; b = 212;
      }

      raw[px] = Math.max(0, Math.min(255, r));
      raw[px + 1] = Math.max(0, Math.min(255, g));
      raw[px + 2] = Math.max(0, Math.min(255, b));
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

fs.mkdirSync(ICONS_DIR, { recursive: true });
for (const size of [16, 48, 128]) {
  fs.writeFileSync(path.join(ICONS_DIR, `icon${size}.png`), renderShieldPng(size));
}

console.log('[Escudo Livre] Arquivos compartilhados e icones PNG sincronizados em pc-extension/.');
