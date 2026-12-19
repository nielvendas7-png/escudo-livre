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
const PUBLIC_DIR = path.join(ROOT, 'app', 'public');
const ANDROID_DIR = path.join(ROOT, 'mobile-android');
const ANDROID_ASSETS_DIR = path.join(ANDROID_DIR, 'app', 'src', 'main', 'assets');

fs.copyFileSync(path.join(SHARED, 'detector.js'), path.join(EXT, 'detector.js'));
fs.copyFileSync(path.join(SHARED, 'blocklist.json'), path.join(EXT, 'blocklist.json'));

function fnv1a64Signed(str) {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  const buf = Buffer.from(str, 'utf8');
  for (let i = 0; i < buf.length; i++) {
    hash ^= BigInt(buf[i]);
    hash = (hash * prime) & mask;
  }
  return BigInt.asIntN(64, hash);
}

// Sincroniza a interface do Escudo Livre para dentro do App nativo Android (assets/)
if (fs.existsSync(ANDROID_DIR) && fs.existsSync(PUBLIC_DIR)) {
  const androidSharedDir = path.join(ANDROID_ASSETS_DIR, 'shared');
  fs.mkdirSync(androidSharedDir, { recursive: true });
  for (const fname of ['index.html', 'styles.css', 'app.js', 'icon.svg', 'manifest.webmanifest']) {
    const src = path.join(PUBLIC_DIR, fname);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(ANDROID_ASSETS_DIR, fname));
    }
  }
  fs.copyFileSync(path.join(SHARED, 'detector.js'), path.join(androidSharedDir, 'detector.js'));
  const blocklistJsonPath = path.join(SHARED, 'blocklist.json');
  if (fs.existsSync(blocklistJsonPath)) {
    fs.copyFileSync(blocklistJsonPath, path.join(ANDROID_ASSETS_DIR, 'blocklist.json'));
  }

  // Gera indice binario comprimido de 64 bits (FNV-1a ordenado) para o APK filtrar 736k+ dominios offline
  const megaPath = path.join(SHARED, 'blocklist-mega.txt');
  const hashSet = new Set();
  const addDomainHash = (raw) => {
    const clean = String(raw || '').trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    if (!clean || clean.startsWith('#') || !clean.includes('.')) return;
    hashSet.add(fnv1a64Signed(clean));
  };

  if (fs.existsSync(blocklistJsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(blocklistJsonPath, 'utf8'));
      if (Array.isArray(parsed.domains)) {
        for (const d of parsed.domains) addDomainHash(d);
      }
    } catch (_err) {}
  }

  if (fs.existsSync(megaPath)) {
    const lines = fs.readFileSync(megaPath, 'utf8').split(/\r?\n/);
    for (const line of lines) addDomainHash(line);
  }

  if (hashSet.size > 0) {
    const sorted = Array.from(hashSet);
    sorted.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const bin = Buffer.alloc(4 + sorted.length * 8);
    bin.writeUInt32BE(sorted.length, 0);
    for (let i = 0; i < sorted.length; i++) {
      bin.writeBigInt64BE(sorted[i], 4 + i * 8);
    }
    const oldGzPath = path.join(ANDROID_ASSETS_DIR, 'blocklist-hashes.bin.gz');
    if (fs.existsSync(oldGzPath)) {
      fs.unlinkSync(oldGzPath);
    }
    const outBinPath = path.join(ANDROID_ASSETS_DIR, 'blocklist-hashes.bin');
    fs.writeFileSync(outBinPath, bin);
    const mb = (bin.length / (1024 * 1024)).toFixed(2);
    console.log(`[Escudo Livre] Indice binario gerado: ${sorted.length} dominios (${mb} MB) em blocklist-hashes.bin.`);
  }
}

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

if (fs.existsSync(ANDROID_DIR)) {
  const androidResDir = path.join(ANDROID_DIR, 'app', 'src', 'main', 'res');
  const mipmapDensities = [
    ['mipmap-mdpi', 48],
    ['mipmap-hdpi', 72],
    ['mipmap-xhdpi', 96],
    ['mipmap-xxhdpi', 144],
    ['mipmap-xxxhdpi', 192]
  ];
  for (const [folder, sz] of mipmapDensities) {
    const outDir = path.join(androidResDir, folder);
    fs.mkdirSync(outDir, { recursive: true });
    const pngBuf = renderShieldPng(sz);
    fs.writeFileSync(path.join(outDir, 'ic_launcher.png'), pngBuf);
    fs.writeFileSync(path.join(outDir, 'ic_launcher_round.png'), pngBuf);
  }
}

console.log('[Escudo Livre] Arquivos compartilhados e icones PNG sincronizados em pc-extension/ e mobile-android/.');
