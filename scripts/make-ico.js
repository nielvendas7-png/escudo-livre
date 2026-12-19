'use strict';

/**
 * Gera pc-installer/escudo.ico combinando os icones PNG 16x16, 48x48 e 128x128
 * de pc-extension/icons/ (sem dependencias externas).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ICONS_DIR = path.join(ROOT, 'pc-extension', 'icons');
const OUT_ICO = path.join(ROOT, 'pc-installer', 'escudo.ico');

const sizes = [16, 48, 128];
const missing = sizes.some((s) => !fs.existsSync(path.join(ICONS_DIR, `icon${s}.png`)));
if (missing) {
  require('./sync-shared.js');
}

const images = sizes.map((size) => ({
  size,
  buf: fs.readFileSync(path.join(ICONS_DIR, `icon${size}.png`))
}));

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // Reserved
header.writeUInt16LE(1, 2); // Type: 1 = ICO
header.writeUInt16LE(images.length, 4);

const entrySize = 16;
let offset = header.length + entrySize * images.length;
const entries = [];

for (const img of images) {
  const entry = Buffer.alloc(entrySize);
  entry[0] = img.size >= 256 ? 0 : img.size; // Width
  entry[1] = img.size >= 256 ? 0 : img.size; // Height
  entry[2] = 0; // Color palette
  entry[3] = 0; // Reserved
  entry.writeUInt16LE(1, 4); // Color planes
  entry.writeUInt16LE(32, 6); // Bits per pixel
  entry.writeUInt32LE(img.buf.length, 8);
  entry.writeUInt32LE(offset, 12);
  entries.push(entry);
  offset += img.buf.length;
}

fs.mkdirSync(path.dirname(OUT_ICO), { recursive: true });
fs.writeFileSync(OUT_ICO, Buffer.concat([header, ...entries, ...images.map((i) => i.buf)]));
console.log(`[Escudo Livre] Icone Windows gerado em ${OUT_ICO}`);
