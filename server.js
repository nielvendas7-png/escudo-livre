'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { execFile, execFileSync, spawn } = require('child_process');

const detector = require('../shared/detector.js');
const builtinBlocklist = require('../shared/blocklist.json');
const blocklistLoader = require('../shared/blocklist-loader.js');
const dnsCodec = require('../shared/dns-codec.js');
const { INSTALL_GUIDES } = require('../shared/install-guides.js');
const { createWhatsAppBridge } = require('./whatsapp-bridge.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DATA_PATH = path.join(__dirname, 'data', 'db.json');

const APP_VERSION = '1.9.0';
const ANDROID_VERSION_CODE = 20;
const DEFAULT_ANDROID_APK_URL = 'https://github.com/nielvendas7-png/escudo-livre/releases/latest/download/EscudoLivre-Android.apk';
const DEFAULT_PC_INSTALLER_URL = 'https://github.com/nielvendas7-png/escudo-livre/releases/latest/download/EscudoLivre-Instalador-PC.exe';
const DEFAULT_PC_UPDATER_URL = 'https://github.com/nielvendas7-png/escudo-livre/releases/latest/download/EscudoLivre-Atualizador-PC.exe';
const DEVELOPER_NAME = 'A cartada Final das BETS';
const SUPPORT_WHATSAPP = String(process.env.SUPPORT_WHATSAPP || '5537991377565').replace(/\D/g, '') || '5537991377565';
const DEFAULT_REMOTE_LICENSE_SERVER = String(process.env.REMOTE_LICENSE_SERVER || 'https://cartada-final.onrender.com').replace(/\/+$/, '');
const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const HEARTBEAT_OFFLINE_THRESHOLD_MS = 15 * 60 * 1000;
const HEARTBEAT_CHECK_INTERVAL_MS = 2 * 60 * 1000;
const ONLINE_PRESENCE_WINDOW_MS = 15 * 60 * 1000;
const CLOCK_ROLLBACK_TOLERANCE_MS = 10 * 60 * 1000;
const LICENSE_HMAC_SECRET = process.env.LICENSE_HMAC_SECRET || 'escudo-livre-dm-2026-hmac-v1';

// Rastreador em tempo real de dispositivos/usuarios usando o app (ultimos 15 min)
const livePresence = new Map();

function normalizePresencePlatform(rawPlatform, userAgent) {
  const p = String(rawPlatform || '').trim().toLowerCase();
  const ua = String(userAgent || '').toLowerCase();
  if (p.includes('android') || ua.includes('android')) return 'android';
  if (p.includes('ios') || p.includes('iphone') || p.includes('ipad') || ua.includes('iphone') || ua.includes('ipad')) return 'ios';
  if (p.includes('win') || p === 'pc' || p.includes('desktop') || p.includes('sentinel') || ua.includes('windows')) return 'windows';
  if (p.includes('mac') || ua.includes('macintosh')) return 'windows';
  return 'web';
}

function recordClientPresence(db, info) {
  try {
    const now = Date.now();
    const deviceId = String(info.deviceId || '').trim().slice(0, 80);
    const profileId = String(info.profileId || '').trim().slice(0, 80);
    const licenseCode = normalizeLicenseCode(info.licenseCode || '');
    const platform = normalizePresencePlatform(info.platform, info.userAgent);
    const key = deviceId || (licenseCode ? `lic:${licenseCode}:${platform}` : '') || (profileId ? `prof:${profileId}:${platform}` : '');
    if (!key) return;

    const lic = licenseCode && db && db.licenses ? db.licenses[licenseCode] : null;
    if (lic && lic.status === 'active') {
      lic.lastCheckAt = new Date(now).toISOString();
    }

    const prev = livePresence.get(key) || {};
    livePresence.set(key, {
      id: key,
      deviceId: deviceId || prev.deviceId || '',
      profileId: profileId || prev.profileId || '',
      licenseCode: licenseCode || prev.licenseCode || '',
      buyerName: (lic && lic.buyerName) || info.buyerName || prev.buyerName || '',
      email: (lic && lic.email) || prev.email || '',
      platform,
      source: String(info.source || prev.source || 'app').slice(0, 32),
      version: String(info.version || prev.version || '').slice(0, 24),
      vpnRunning: info.vpnRunning !== undefined ? Boolean(info.vpnRunning) : Boolean(prev.vpnRunning),
      visualSentinelActive: info.visualSentinelActive !== undefined ? Boolean(info.visualSentinelActive) : Boolean(prev.visualSentinelActive),
      lastSeenAt: now
    });

    // Limpeza leve de sessoes muito antigas (> 60 min)
    if (livePresence.size > 500) {
      const cutoff = now - 60 * 60 * 1000;
      for (const [k, v] of livePresence.entries()) {
        if (!v || v.lastSeenAt < cutoff) livePresence.delete(k);
      }
    }
  } catch (_err) {
    // Telemetria de presenca nunca deve quebrar o fluxo principal
  }
}

function buildOnlineSnapshot(db, nowMs) {
  const now = nowMs || Date.now();
  const cutoff = now - ONLINE_PRESENCE_WINDOW_MS;
  const merged = new Map();

  // 1. Sessoes em memoria (tempo real: heartbeat, trial/check, state, validate)
  const seenProfilePlatform = new Set();
  for (const [k, item] of livePresence.entries()) {
    if (item && item.lastSeenAt >= cutoff) {
      merged.set(k, Object.assign({}, item));
      if (item.profileId) seenProfilePlatform.add(`${item.profileId}:${item.platform}`);
    }
  }

  // 2. Heartbeats persistidos nos perfis (sobrevive a reinicios do servidor, sem duplicar sessoes em memoria)
  const profiles = (db && db.profiles) || {};
  for (const prof of Object.values(profiles)) {
    if (!prof || !prof.deviceHeartbeats) continue;
    for (const [platKey, hb] of Object.entries(prof.deviceHeartbeats)) {
      const ts = Number(hb && hb.lastSeenAt) || 0;
      if (ts < cutoff) continue;
      const platform = normalizePresencePlatform(platKey, '');
      if (seenProfilePlatform.has(`${prof.profileId}:${platform}`)) continue;
      const key = `prof:${prof.profileId}:${platform}`;
      const existing = merged.get(key);
      if (!existing || ts > existing.lastSeenAt) {
        const licCode = normalizeLicenseCode(prof.licenseCode || '');
        const lic = licCode && db.licenses ? db.licenses[licCode] : null;
        merged.set(key, {
          id: key,
          deviceId: '',
          profileId: prof.profileId,
          licenseCode: licCode,
          buyerName: (lic && lic.buyerName) || prof.userName || '',
          email: (lic && lic.email) || '',
          platform,
          source: 'heartbeat',
          version: (hb && hb.version) || '',
          vpnRunning: Boolean(hb && hb.vpnRunning),
          visualSentinelActive: Boolean(hb && hb.visualSentinelActive),
          lastSeenAt: ts
        });
      }
    }
  }

  // 3. Licencas com lastCheckAt recente (caso nao exista entrada ainda)
  const onlineLicenseCodes = new Set();
  const onlineLicenseDeviceCounts = {};
  for (const item of merged.values()) {
    if (item.licenseCode) {
      onlineLicenseCodes.add(item.licenseCode);
      onlineLicenseDeviceCounts[item.licenseCode] = (onlineLicenseDeviceCounts[item.licenseCode] || 0) + 1;
    }
  }
  const licenses = (db && db.licenses) || {};
  for (const lic of Object.values(licenses)) {
    if (!lic || !lic.lastCheckAt) continue;
    const ts = Date.parse(lic.lastCheckAt);
    if (!Number.isFinite(ts) || ts < cutoff) continue;
    onlineLicenseCodes.add(lic.code);
    if (!onlineLicenseDeviceCounts[lic.code]) {
      const lastDev = Array.isArray(lic.devices) && lic.devices.length ? lic.devices[lic.devices.length - 1] : null;
      const platform = normalizePresencePlatform(lastDev && lastDev.platform, '');
      const key = (lastDev && lastDev.deviceId) || `lic:${lic.code}:${platform}`;
      if (!merged.has(key)) {
        merged.set(key, {
          id: key,
          deviceId: (lastDev && lastDev.deviceId) || '',
          profileId: '',
          licenseCode: lic.code,
          buyerName: lic.buyerName || '',
          email: lic.email || '',
          platform,
          source: 'license-check',
          version: '',
          vpnRunning: false,
          visualSentinelActive: false,
          lastSeenAt: ts
        });
        onlineLicenseDeviceCounts[lic.code] = 1;
      }
    }
  }

  const onlineByPlatform = { android: 0, windows: 0, ios: 0, web: 0 };
  const onlineUsers = Array.from(merged.values())
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
    .map((u) => {
      const plat = onlineByPlatform[u.platform] !== undefined ? u.platform : 'web';
      onlineByPlatform[plat] += 1;
      return {
        id: u.id,
        label: u.buyerName || (u.licenseCode ? u.licenseCode : `Visitante #${String(u.deviceId || u.profileId || u.id).slice(-6).toUpperCase()}`),
        email: u.email || '',
        licenseCode: u.licenseCode || '',
        platform: plat,
        source: u.source || 'app',
        version: u.version || '',
        vpnRunning: Boolean(u.vpnRunning),
        visualSentinelActive: Boolean(u.visualSentinelActive),
        lastSeenAt: new Date(u.lastSeenAt).toISOString(),
        agoSeconds: Math.max(0, Math.round((now - u.lastSeenAt) / 1000))
      };
    });

  return {
    onlineNow: onlineUsers.length,
    onlineByPlatform,
    onlineUsers: onlineUsers.slice(0, 100),
    onlineLicenseCodes,
    onlineLicenseDeviceCounts
  };
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function hashPinWindowsSha256(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = crypto.createHash('sha256').update(`${salt}:${String(pin)}`, 'utf8').digest('hex');
  return `${salt}:${digest}`;
}

function hashPin(pin, salt) {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), actualSalt, 32).toString('hex');
  return `${actualSalt}:${hash}`;
}

function verifyPin(pin, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expectedHex] = stored.split(':');
  const actualHex = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  const a = Buffer.from(actualHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sanitizeProfileId(raw) {
  const cleaned = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (cleaned.length >= 6 && cleaned.length <= 48) return cleaned;
  return 'default';
}

function createDefaultProfile(profileId) {
  return {
    profileId,
    setupCompleted: false,
    userName: '',
    createdAt: new Date().toISOString(),
    soberSince: new Date().toISOString(),
    dailySpendBRL: 50,
    personalReason: 'Quero recuperar minha paz mental, proteger minha família e construir meu futuro longe das apostas.',
    protectionActive: true,
    shieldMode: 'cooldown', // 'normal' | 'cooldown' | 'guardian'
    cooldownHours: 24,
    pendingUnlockAt: null,
    unlockedUntil: null,
    guardianName: '',
    guardianRelation: 'familiar',
    guardianPhone: '',
    guardianWhatsappApiKey: '',
    guardianNtfyTopic: '',
    guardianEmail: '',
    guardianWebhookUrl: '',
    guardianTelegramBotToken: '',
    guardianTelegramChatId: '',
    guardianNotifyOnAttempt: true,
    guardianNotifyOnPanic: true,
    guardianNotifyOnUnlock: true,
    lastAttemptAlertAt: 0,
    lastTamperAlertAt: 0,
    guardianPinHash: null,
    highRiskSchedule: {
      enabled: true,
      startHour: 22, // 22:00
      endHour: 6,    // 06:00 (madrugada)
      weekendsAllDay: false,
      strictThreshold: 35
    },
    customBlockedDomains: [],
    blockedAttempts: [],
    journal: [],
    alertLogs: [],
    deviceHeartbeats: {}
  };
}

function createDefaultDb() {
  return {
    version: 2,
    communityReports: [],
    licenses: {},
    orders: {},
    trials: {},
    localClockHighWaterMs: 0,
    localIntegrityMac: '',
    profiles: {
      default: createDefaultProfile('default')
    }
  };
}

function loadDb(dataPath) {
  try {
    if (fs.existsSync(dataPath)) {
      const parsed = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
      if (parsed && parsed.profiles) {
        const merged = Object.assign(createDefaultDb(), parsed);
        if (!merged.licenses || typeof merged.licenses !== 'object') merged.licenses = {};
        if (!merged.orders || typeof merged.orders !== 'object') merged.orders = {};
        if (!merged.trials || typeof merged.trials !== 'object') merged.trials = {};
        return merged;
      }
      // Migracao automatica de state.json v1 se existir
      if (parsed && parsed.soberSince) {
        const db = createDefaultDb();
        db.communityReports = Array.isArray(parsed.communityReports) ? parsed.communityReports : [];
        db.profiles.default = Object.assign(createDefaultProfile('default'), parsed, { profileId: 'default' });
        saveDb(dataPath, db);
        return db;
      }
    }
  } catch (err) {
    console.error('[Escudo Livre] Erro ao carregar banco local, recriando padrao:', err.message);
  }
  const initial = createDefaultDb();
  saveDb(dataPath, initial);
  return initial;
}

function saveDb(dataPath, db) {
  fs.mkdirSync(path.dirname(dataPath), { recursive: true });
  const payload = JSON.stringify(db, null, 2);
  const tmpPath = `${dataPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, dataPath);
  } catch (_err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_e2) {}
    fs.writeFileSync(dataPath, payload, 'utf8');
  }
}

function getOrCreateProfile(db, profileId) {
  const id = sanitizeProfileId(profileId);
  if (!db.profiles[id]) {
    db.profiles[id] = createDefaultProfile(id);
  } else {
    // Garante campos novos em perfis antigos
    const base = createDefaultProfile(id);
    db.profiles[id] = Object.assign(base, db.profiles[id], {
      highRiskSchedule: Object.assign(base.highRiskSchedule, db.profiles[id].highRiskSchedule || {}),
      deviceHeartbeats: Object.assign({}, base.deviceHeartbeats, db.profiles[id].deviceHeartbeats || {})
    });
  }
  return db.profiles[id];
}

function isInHighRiskWindow(schedule, nowDate = new Date()) {
  if (!schedule || !schedule.enabled) return false;
  const day = nowDate.getDay(); // 0 = domingo, 6 = sabado
  if (schedule.weekendsAllDay && (day === 0 || day === 6)) {
    return true;
  }
  const hour = nowDate.getHours();
  const start = Number(schedule.startHour);
  const end = Number(schedule.endHour);
  if (Number.isNaN(start) || Number.isNaN(end)) return false;

  if (start === end) return true; // 24h
  if (start < end) {
    return hour >= start && hour < end;
  }
  // Atravessa meia-noite (ex: 22h as 06h)
  return hour >= start || hour < end;
}

function getEffectiveThreshold(profile, nowDate = new Date()) {
  if (isInHighRiskWindow(profile.highRiskSchedule, nowDate)) {
    return Number(profile.highRiskSchedule.strictThreshold) || 35;
  }
  return 50;
}

const VISUAL_OCR_PATTERNS = [
  { pattern: /cupom\s*de\s*apostas?|suas\s*apostas|gerador\s*de\s*cupom/i, weight: 48, label: 'Interface de cupom de apostas esportivas detectada na tela' },
  { pattern: /cassino\s*ao\s*vivo|fast\s*games|esportes\s*ao\s*vivo|apostas?\s*esportivas?/i, weight: 42, label: 'Menu típico de cassino / apostas esportivas detectado na tela' },
  { pattern: /(100%\s*b[oô]nus|b[oô]nus\s*de\s*primeiro\s*dep[oó]sito|b[oô]nus\s*de\s*boas[- ]vindas|ganhe\s*fs|rodadas?\s*gr[aá]tis|giros?\s*gr[aá]tis)/i, weight: 36, label: 'Banner promocional de depósito/bônus de cassino na tela' },
  { pattern: /(fortune\s*tiger|jogo\s*do\s*tigr(inho|e)|fortune\s*(ox|rabbit|mouse|dragon)|wild\s*west\s*gold|sweet\s*bonanza|gates\s*of\s*olympus|sugar\s*rush)/i, weight: 50, label: 'Jogo de caça-níquel / slot detectado visualmente na tela' },
  { pattern: /(aviator|spaceman|mines|plinko|double|crash\s*game|roleta\s*ao\s*vivo|blackjack|baccarat)/i, weight: 36, label: 'Jogo de cassino/crash detectado visualmente na tela' },
  { pattern: /(pg\s*soft|pragmatic\s*play|spribe|evolution\s*gaming|melbet|betano|bet365|blaze|pixbet|1xbet|1win|rabona|superbet|estrelabet)/i, weight: 40, label: 'Marca ou provedor de apostas/cassino visível na tela' },
  { pattern: /(apostar?\s*agora|fazer\s*aposta|valor\s*da\s*aposta|ganho\s*potencial|cash\s*out|handicap|escanteios|ambas\s*marcam|odds?\s*totais)/i, weight: 38, label: 'Controles de aposta esportiva visíveis na tela' },
  { pattern: /(depositar?\s*(via\s*)?pix|dep[oó]sito\s*r[aá]pido|saque\s*instant[aâ]neo|minha\s*banca|saldo\s*b[oô]nus)/i, weight: 28, label: 'Painel de depósito/banca de apostas na tela' },
  // Assinatura visual universal das plataformas chinesas clandestinas de slots no Brasil (ex: 88OURO / qbnn4.com)
  { pattern: /(nosso\s*app.*super\s*pr[eêr][mn]ios?|ganhe\s*super\s*pr[eêr][mn]ios?)/i, weight: 45, label: 'Banner padrão de cassino clandestino ("Baixe Nosso APP, Ganhe Super Prêmios")' },
  { pattern: /mostrando\s+\S{1,4}\s+de\s+\d{2,4}\s+jogos/i, weight: 45, label: 'Catálogo típico de plataforma clandestina de slots ("Mostrando X de Y jogos")' },
  { pattern: /(77|88|99|777|888|999)\s*[o0]ur[o0]s?/i, weight: 42, label: 'Marca numérica típica de cassino clandestino (88OURO/777OURO)' },
  { pattern: /(r\$\s*[\d,.]*\s*dep[oó]sit[o0]|dep[oó]sit[o0][\s\S]{0,80}(saque|lan[cç]ar|jogos|convidar|promo[cç][aã]o))/i, weight: 36, label: 'Botão de Depósito/Saldo típico de plataforma de jogos de azar' },
  { pattern: /(promo[cç][aã]o[\s\S]{0,60}convidar[\s\S]{0,60}saque|convidar[\s\S]{0,60}saque[\s\S]{0,60}perfil)/i, weight: 52, label: 'Barra inferior de cassino clandestino (Promoção / Convidar / Saque / Perfil)' }
];

const SAFE_SCREEN_PROCESSES = new Set([
  'code', 'cursor', 'devenv', 'powershell', 'pwsh', 'cmd', 'windowsterminal', 'explorer', 'taskmgr'
]);

const SAFE_SCREEN_TEXT_PATTERNS = [
  /escudo\s*livre/i,
  /pausa\s*de\s*60\s*segundos/i,
  /jogadores\s*an[oô]nimos/i,
  /cvv\s*188/i
];

async function analyzeImageWithGeminiOptional(imageBase64) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !imageBase64) return null;
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [
            {
              text: 'Analise esta captura de tela. Ela mostra um site ou aplicativo de cassino online, jogo de slots/caça-níquel (ex: Fortune Tiger/Tigrinho), roleta, crash/Aviator ou casa de apostas esportivas? Responda APENAS um JSON válido no formato: {"isGambling": true/false, "confidence": 0-100, "reason": "motivo curto em portugues"}. Ignore telas de ajuda contra vício ou notícias.'
            },
            {
              inline_data: { mime_type: 'image/jpeg', data: imageBase64 }
            }
          ]
        }]
      }),
      signal: AbortSignal.timeout(7000)
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const match = rawText.match(/\{[\s\S]*\}/);
    if (!match) return null;
    return JSON.parse(match[0]);
  } catch (_err) {
    return null;
  }
}

function getMegaSetWithReports(db, profile) {
  const mega = blocklistLoader.getMegaBlocklistSet();
  const hasExtras = (db.communityReports && db.communityReports.length > 0) || (profile && profile.customBlockedDomains && profile.customBlockedDomains.length > 0);
  if (!hasExtras) return mega;
  // Verifica rapidamente sem clonar 736k entradas: adiciona denuncias no proprio cache em memoria
  for (const r of db.communityReports || []) {
    const norm = detector.normalizeDomain(r.domain);
    if (norm) mega.add(norm);
  }
  if (profile) {
    for (const d of profile.customBlockedDomains || []) {
      const norm = detector.normalizeDomain(d);
      if (norm) mega.add(norm);
    }
  }
  return mega;
}

function getCombinedBlocklist(db, profile) {
  const set = new Set();
  for (const d of builtinBlocklist.domains || []) {
    const norm = detector.normalizeDomain(d);
    if (norm) set.add(norm);
  }
  for (const r of db.communityReports || []) {
    const norm = detector.normalizeDomain(r.domain);
    if (norm) set.add(norm);
  }
  if (profile) {
    for (const d of profile.customBlockedDomains || []) {
      const norm = detector.normalizeDomain(d);
      if (norm) set.add(norm);
    }
  }
  return Array.from(set).sort();
}

function isUnlockAuthorized(profile, guardianPin) {
  const now = Date.now();

  if (profile.shieldMode === 'normal') return { ok: true, reason: 'Modo normal' };

  if (profile.unlockedUntil && new Date(profile.unlockedUntil).getTime() > now) {
    return { ok: true, reason: 'Janela de desbloqueio ativa' };
  }

  if (profile.shieldMode === 'guardian') {
    if (!profile.guardianPinHash) {
      return { ok: true, reason: 'PIN do guardião ainda não definido' };
    }
    if (guardianPin && verifyPin(guardianPin, profile.guardianPinHash)) {
      return { ok: true, reason: 'PIN do guardião validado' };
    }
    return {
      ok: false,
      code: 'GUARDIAN_PIN_REQUIRED',
      message: 'Modo Guardião ativo. Peça o código PIN ao seu guardião de confiança para alterar esta configuração.'
    };
  }

  if (profile.shieldMode === 'cooldown') {
    if (profile.pendingUnlockAt && new Date(profile.pendingUnlockAt).getTime() <= now) {
      return { ok: true, reason: 'Período de esfriamento concluído' };
    }
    return {
      ok: false,
      code: 'COOLDOWN_REQUIRED',
      message: profile.pendingUnlockAt
        ? `Trava de esfriamento em andamento. Liberação prevista em ${new Date(profile.pendingUnlockAt).toLocaleString('pt-BR')}.`
        : `Modo Trava de Tempo ativo (${profile.cooldownHours}h). Inicie o período de esfriamento antes de reduzir a proteção.`
    };
  }

  return { ok: true };
}

function normalizeBrazilWhatsappPhone(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length < 10) return '';
  return digits.length <= 11 ? '55' + digits : digits;
}

/**
 * Envia alerta automatico ao Guardiao via:
 * 1) WhatsApp automatico (CallMeBot gratuito, WhatsApp Cloud API da Meta ou Evolution API)
 * 2) Webhook (Discord / Slack / n8n / Make)
 * 3) Telegram Bot API
 */
async function dispatchGuardianAlert(profile, eventType, messageText, options = {}) {
  const channels = [];
  const timestamp = new Date().toISOString();
  const waPhone = normalizeBrazilWhatsappPhone(profile.guardianPhone);
  const fullWaMessage = `🛡️ Escudo Livre — Aviso de Apoio\n\n${messageText}\n\nSe puder, ligue ou mande uma mensagem com carinho para apoiá-lo neste momento.`;

  // 1. WhatsApp Proprio conectado via QR Code (Baileys — 100% automatico e gratuito)
  if (waPhone && options.waBridge && options.waBridge.getStatus().connected) {
    const waRes = await options.waBridge.sendMessage(waPhone, fullWaMessage);
    channels.push({ channel: 'whatsapp-qr', ok: Boolean(waRes.ok), error: waRes.error });
  }

  // 1a. WhatsApp automatico via CallMeBot (fallback opcional)
  if (waPhone && profile.guardianWhatsappApiKey) {
    try {
      const baseCallMeBot = options.callMeBotBaseUrl || process.env.CALLMEBOT_BASE_URL || 'https://api.callmebot.com/whatsapp.php';
      const url = `${baseCallMeBot}?phone=${encodeURIComponent(waPhone)}&text=${encodeURIComponent(fullWaMessage)}&apikey=${encodeURIComponent(profile.guardianWhatsappApiKey)}`;
      const resp = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(7000) });
      channels.push({ channel: 'whatsapp-callmebot', ok: resp.ok, status: resp.status });
    } catch (err) {
      channels.push({ channel: 'whatsapp-callmebot', ok: false, error: err.message });
    }
  }

  // 1b. WhatsApp Business Cloud API oficial da Meta (para distribuicao em escala)
  if (waPhone && process.env.WHATSAPP_CLOUD_TOKEN && process.env.WHATSAPP_CLOUD_PHONE_ID) {
    try {
      const cloudUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(process.env.WHATSAPP_CLOUD_PHONE_ID)}/messages`;
      const resp = await fetch(cloudUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.WHATSAPP_CLOUD_TOKEN}`
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: waPhone,
          type: 'text',
          text: { body: fullWaMessage }
        }),
        signal: AbortSignal.timeout(7000)
      });
      channels.push({ channel: 'whatsapp-cloud', ok: resp.ok, status: resp.status });
    } catch (err) {
      channels.push({ channel: 'whatsapp-cloud', ok: false, error: err.message });
    }
  }

  // 1c. Evolution API / servidor proprio de WhatsApp (para distribuicao em escala)
  if (waPhone && process.env.EVOLUTION_API_URL && process.env.EVOLUTION_API_KEY && process.env.EVOLUTION_INSTANCE) {
    try {
      const evoUrl = `${process.env.EVOLUTION_API_URL.replace(/\/$/, '')}/message/sendText/${encodeURIComponent(process.env.EVOLUTION_INSTANCE)}`;
      const resp = await fetch(evoUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: process.env.EVOLUTION_API_KEY
        },
        body: JSON.stringify({ number: waPhone, text: fullWaMessage }),
        signal: AbortSignal.timeout(7000)
      });
      channels.push({ channel: 'whatsapp-evolution', ok: resp.ok, status: resp.status });
    } catch (err) {
      channels.push({ channel: 'whatsapp-evolution', ok: false, error: err.message });
    }
  }

  // 1d. Notificacao Push Instantanea no celular do familiar (ntfy.sh — gratis, sem cadastro, Android e iPhone)
  if (profile.guardianNtfyTopic) {
    try {
      const topic = String(profile.guardianNtfyTopic).trim().replace(/[^a-zA-Z0-9_-]/g, '');
      if (topic.length >= 6) {
        const ntfyBase = process.env.NTFY_BASE_URL || 'https://ntfy.sh';
        const resp = await fetch(`${ntfyBase.replace(/\/$/, '')}/${encodeURIComponent(topic)}`, {
          method: 'POST',
          headers: {
            Title: 'Escudo Livre - Aviso de Apoio',
            Priority: 'high',
            Tags: 'shield,warning'
          },
          body: `${messageText}\nSe puder, ligue ou mande uma mensagem com carinho agora.`,
          signal: AbortSignal.timeout(5000)
        });
        channels.push({ channel: 'ntfy-push', ok: resp.ok, status: resp.status });
      }
    } catch (err) {
      channels.push({ channel: 'ntfy-push', ok: false, error: err.message });
    }
  }

  // 2. Webhook generico / Discord / Slack / n8n
  if (profile.guardianWebhookUrl && /^https?:\/\//i.test(profile.guardianWebhookUrl)) {
    try {
      const resp = await fetch(profile.guardianWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: `[Escudo Livre] ${messageText}`,
          text: `[Escudo Livre] ${messageText}`,
          event: eventType,
          guardianName: profile.guardianName || '',
          userName: profile.userName || '',
          timestamp
        }),
        signal: AbortSignal.timeout(5000)
      });
      channels.push({ channel: 'webhook', ok: resp.ok, status: resp.status });
    } catch (err) {
      channels.push({ channel: 'webhook', ok: false, error: err.message });
    }
  }

  // 3. Telegram Bot API
  if (profile.guardianTelegramBotToken && profile.guardianTelegramChatId) {
    try {
      const tgUrl = `https://api.telegram.org/bot${encodeURIComponent(profile.guardianTelegramBotToken)}/sendMessage`;
      const resp = await fetch(tgUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: profile.guardianTelegramChatId,
          text: fullWaMessage
        }),
        signal: AbortSignal.timeout(5000)
      });
      channels.push({ channel: 'telegram', ok: resp.ok, status: resp.status });
    } catch (err) {
      channels.push({ channel: 'telegram', ok: false, error: err.message });
    }
  }

  const logEntry = {
    id: crypto.randomUUID(),
    eventType,
    message: messageText,
    channels,
    delivered: channels.some((c) => c.ok),
    timestamp
  };
  profile.alertLogs.unshift(logEntry);
  profile.alertLogs = profile.alertLogs.slice(0, 40);
  return logEntry;
}

function formatWhoLabel(profile) {
  const name = (profile.userName || '').trim();
  const rel = (profile.guardianRelation || 'familiar').trim();
  return name ? `${name} (seu ${rel})` : `Seu ${rel}`;
}

function sanitizeStateForClient(db, profile, waBridge) {
  const now = new Date();
  const soberMs = Math.max(0, now.getTime() - new Date(profile.soberSince).getTime());
  const soberDays = soberMs / (1000 * 60 * 60 * 24);
  const estimatedSavedBRL = Number((soberDays * (Number(profile.dailySpendBRL) || 0)).toFixed(2));
  const megaSet = getMegaSetWithReports(db, profile);
  const highRiskActiveNow = isInHighRiskWindow(profile.highRiskSchedule, now);
  const waStatus = waBridge ? waBridge.getStatus() : { connected: false, status: 'disconnected' };

  return {
    appVersion: APP_VERSION,
    profileId: profile.profileId,
    setupCompleted: Boolean(profile.setupCompleted),
    userName: profile.userName || '',
    createdAt: profile.createdAt,
    soberSince: profile.soberSince,
    dailySpendBRL: profile.dailySpendBRL,
    personalReason: profile.personalReason,
    protectionActive: profile.protectionActive,
    shieldMode: profile.shieldMode,
    cooldownHours: profile.cooldownHours,
    pendingUnlockAt: profile.pendingUnlockAt,
    unlockedUntil: profile.unlockedUntil,
    guardianName: profile.guardianName,
    guardianRelation: profile.guardianRelation || 'familiar',
    guardianPhone: profile.guardianPhone,
    guardianNtfyTopic: profile.guardianNtfyTopic || '',
    whatsappBridge: {
      connected: Boolean(waStatus.connected),
      status: waStatus.status,
      connectedPhone: waStatus.connectedPhone || null
    },
    serverWhatsappEnabled: Boolean(
      waStatus.connected ||
      (process.env.WHATSAPP_CLOUD_TOKEN && process.env.WHATSAPP_CLOUD_PHONE_ID) ||
      (process.env.EVOLUTION_API_URL && process.env.EVOLUTION_API_KEY && process.env.EVOLUTION_INSTANCE)
    ),
    guardianWhatsappConfigured: Boolean(
      (normalizeBrazilWhatsappPhone(profile.guardianPhone) &&
        (waStatus.connected || profile.guardianWhatsappApiKey || (process.env.WHATSAPP_CLOUD_TOKEN && process.env.WHATSAPP_CLOUD_PHONE_ID) || process.env.EVOLUTION_API_URL)) ||
      (profile.guardianNtfyTopic && profile.guardianNtfyTopic.length >= 6)
    ),
    guardianEmail: profile.guardianEmail,
    guardianWebhookConfigured: Boolean(profile.guardianWebhookUrl),
    guardianTelegramConfigured: Boolean(profile.guardianTelegramBotToken && profile.guardianTelegramChatId),
    guardianNotifyOnAttempt: profile.guardianNotifyOnAttempt,
    guardianNotifyOnPanic: profile.guardianNotifyOnPanic,
    guardianNotifyOnUnlock: profile.guardianNotifyOnUnlock,
    guardianPinConfigured: Boolean(profile.guardianPinHash),
    highRiskSchedule: profile.highRiskSchedule,
    highRiskActiveNow,
    effectiveThreshold: getEffectiveThreshold(profile, now),
    customBlockedDomains: profile.customBlockedDomains,
    communityReports: (db.communityReports || []).slice(0, 50),
    blockedAttempts: (profile.blockedAttempts || []).slice(0, 50),
    journal: (profile.journal || []).slice(0, 50),
    alertLogs: (profile.alertLogs || []).slice(0, 20),
    deviceHeartbeats: profile.deviceHeartbeats || {},
    stats: {
      soberDays: Math.floor(soberDays),
      estimatedSavedBRL,
      blockedAttemptsCount: (profile.blockedAttempts || []).length,
      resistedCravingsCount: (profile.journal || []).filter((j) => j.resisted !== false).length,
      totalProtectedDomains: megaSet.size,
      communityReportsCount: (db.communityReports || []).length
    }
  };
}

const LICENSE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function normalizeLicenseCode(raw) {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
}

function generateLicenseCode() {
  const pick = (n) => {
    const bytes = crypto.randomBytes(n);
    let out = '';
    for (let i = 0; i < n; i++) {
      out += LICENSE_ALPHABET[bytes[i] % LICENSE_ALPHABET.length];
    }
    return out;
  };
  return `ESCUDO-${pick(4)}-${pick(4)}`;
}

function createOrGetLicenseForPayment(db, opts = {}) {
  db.licenses = db.licenses || {};
  const paymentId = opts.paymentId ? String(opts.paymentId).trim() : '';
  if (paymentId) {
    const existing = Object.values(db.licenses).find((l) => l && l.paymentId === paymentId);
    if (existing) return existing;
  }

  let code = generateLicenseCode();
  while (db.licenses[code]) {
    code = generateLicenseCode();
  }

  const maxDevices = Math.max(1, Math.min(10, Number(opts.maxDevices) || 2));
  const license = {
    code,
    paymentId: paymentId || `manual-${crypto.randomUUID()}`,
    provider: String(opts.provider || 'manual'),
    buyerName: String(opts.buyerName || '').trim().slice(0, 80),
    email: String(opts.email || '').trim().toLowerCase().slice(0, 120),
    amountBRL: Number(opts.amountBRL !== undefined ? opts.amountBRL : (Number(process.env.PRODUCT_PRICE_BRL) || 69.90)),
    status: 'active',
    maxDevices,
    devices: [],
    notes: String(opts.notes || '').trim().slice(0, 200),
    createdAt: new Date().toISOString()
  };
  db.licenses[code] = license;
  return license;
}

function isLocalHostname(hostHeader) {
  const host = String(hostHeader || '').split(',')[0].trim().split(':')[0].toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

function isAdminAuthorized(req) {
  const secret = process.env.ADMIN_SECRET ? String(process.env.ADMIN_SECRET) : '';
  if (!secret) {
    return isLocalHostname(req.headers['x-forwarded-host'] || req.headers.host);
  }
  const provided = String(req.headers['x-admin-secret'] || '');
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(secret, 'utf8');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

function getPublicBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return String(process.env.PUBLIC_BASE_URL).trim().replace(/\/+$/, '');
  }
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3845').split(',')[0].trim();
  const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const proto = fwdProto || (isLocalHostname(host) && !process.env.RENDER ? 'http' : 'https');
  return `${proto}://${host}`;
}

function buildDownloadLinks(baseUrl, code, profileId = 'default') {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const normalizedCode = normalizeLicenseCode(code || '');
  const customerProfile = normalizedCode
    ? sanitizeProfileId(`lic-${normalizedCode.toLowerCase()}`)
    : sanitizeProfileId(profileId || 'default');
  const encKey = encodeURIComponent(normalizedCode || '');
  const encProf = encodeURIComponent(customerProfile);
  return {
    pc: `${cleanBase}/api/download/EscudoLivre-Instalador-PC.exe?key=${encKey}`,
    android: `${cleanBase}/api/download/EscudoLivre-Android.apk?key=${encKey}`,
    ios: `${cleanBase}/api/ios-profile.mobileconfig?profile=${encProf}&key=${encKey}`,
    customerProfile,
    appSetupUrl: `${cleanBase}/app?profile=${encProf}`
  };
}

function activateLicenseOnDevice(db, codeRaw, deviceIdRaw, platformRaw) {
  const code = normalizeLicenseCode(codeRaw);
  const license = db.licenses && db.licenses[code];
  if (!license) {
    return { ok: false, statusCode: 404, error: 'Chave de ativação não encontrada. Verifique o código digitado.' };
  }
  if (license.status !== 'active') {
    return { ok: false, statusCode: 403, error: 'Esta chave de ativação foi revogada.' };
  }

  const deviceId = String(deviceIdRaw || 'default-device').trim().slice(0, 80) || 'default-device';
  const platform = String(platformRaw || 'desconhecido').trim().slice(0, 30);
  const already = (license.devices || []).find((d) => d.deviceId === deviceId);
  if (!already) {
    if ((license.devices || []).length >= (license.maxDevices || 2)) {
      return {
        ok: false,
        statusCode: 403,
        error: `Esta chave já atingiu o limite de ${license.maxDevices || 2} aparelhos (1 PC + 1 Celular).`
      };
    }
    license.devices.push({
      deviceId,
      platform,
      activatedAt: new Date().toISOString()
    });
  }
  return { ok: true, statusCode: 200, license };
}

let _cachedMachineDeviceId = null;

function getLocalMachineDeviceId() {
  if (_cachedMachineDeviceId) return _cachedMachineDeviceId;
  let machineRaw = '';
  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', timeout: 1500, windowsHide: true }
      );
      const match = /MachineGuid\s+REG_SZ\s+([A-Za-z0-9-]+)/i.exec(out);
      if (match && match[1]) machineRaw = match[1].trim();
    } catch (_err) {}
  }
  const seed = `${machineRaw}|${os.hostname()}|${os.platform()}|${os.homedir()}`;
  const digest = crypto.createHash('sha256').update(`escudo-dm-pc:${seed}`, 'utf8').digest('hex').slice(0, 24);
  _cachedMachineDeviceId = `pc-${digest}`;
  return _cachedMachineDeviceId;
}

function buildWhatsappReactivationUrl(deviceId) {
  const shortId = String(deviceId || 'APP').slice(-8).toUpperCase();
  const text = `Olá ${DEVELOPER_NAME}! Preciso de ajuda com minha chave de ativação do Cartada Final. ID do aparelho: ${shortId}`;
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`;
}

function signTrialReceipt(deviceId, status, expiresAtMs, licenseCode = '') {
  const payload = `${deviceId}|${status}|${expiresAtMs || 0}|${licenseCode || ''}`;
  return crypto.createHmac('sha256', LICENSE_HMAC_SECRET).update(payload, 'utf8').digest('hex');
}

function computeLocalIntegrityMac(db) {
  const trialEntries = Object.entries(db.trials || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, t]) => `${id}:${t && t.firstSeenMs ? t.firstSeenMs : 0}:${t && t.expiresAtMs ? t.expiresAtMs : 0}:${t && t.tampered ? 1 : 0}`)
    .join(';');
  const payload = `${db.localClockHighWaterMs || 0}|${trialEntries}`;
  return crypto.createHmac('sha256', LICENSE_HMAC_SECRET).update(payload, 'utf8').digest('hex');
}

function updateLocalClockIntegrity(db) {
  const now = Date.now();
  db.localClockHighWaterMs = Math.max(Number(db.localClockHighWaterMs) || 0, now);
  db.localIntegrityMac = computeLocalIntegrityMac(db);
}

function findActiveLicenseForDevice(db, deviceId, preferredCode = '') {
  const licenses = db.licenses || {};
  const prefNorm = normalizeLicenseCode(preferredCode);
  if (prefNorm && licenses[prefNorm] && licenses[prefNorm].status === 'active') {
    const lic = licenses[prefNorm];
    if (!deviceId || (lic.devices || []).some((d) => d.deviceId === deviceId)) {
      return lic;
    }
  }
  for (const lic of Object.values(licenses)) {
    if (!lic || lic.status !== 'active') continue;
    if ((lic.devices || []).some((d) => d.deviceId === deviceId)) {
      return lic;
    }
  }
  return null;
}

function findRevokedLicenseForDevice(db, deviceId, preferredCode = '') {
  const licenses = db.licenses || {};
  const prefNorm = normalizeLicenseCode(preferredCode);
  if (prefNorm && licenses[prefNorm] && licenses[prefNorm].status !== 'active') {
    return licenses[prefNorm];
  }
  if (deviceId) {
    for (const lic of Object.values(licenses)) {
      if (!lic || lic.status === 'active') continue;
      if ((lic.devices || []).some((d) => d.deviceId === deviceId)) {
        return lic;
      }
    }
  }
  return null;
}

function evaluateTrialForDevice(db, deviceIdRaw, platformRaw = 'app', opts = {}) {
  db.trials = db.trials || {};
  const deviceId = String(deviceIdRaw || '').trim().slice(0, 80) || getLocalMachineDeviceId();
  const shortDeviceId = deviceId.slice(-8).toUpperCase();
  const platform = String(platformRaw || 'app').trim().slice(0, 30);
  const now = Date.now();
  const whatsappUrl = buildWhatsappReactivationUrl(deviceId);

  const activeLic = findActiveLicenseForDevice(db, deviceId, opts.licenseCode || '');
  if (activeLic) {
    let dbChanged = false;
    const prevCheck = activeLic.lastCheckAt ? Date.parse(activeLic.lastCheckAt) : 0;
    if (!prevCheck || now - prevCheck > 60 * 1000) {
      activeLic.lastCheckAt = new Date(now).toISOString();
      dbChanged = true;
    }
    return {
      allowed: true,
      status: 'licensed',
      revoked: false,
      licenseCode: activeLic.code,
      buyerName: activeLic.buyerName || '',
      daysLeft: null,
      hoursLeft: null,
      remainingMs: null,
      expiresAt: null,
      expiresAtMs: null,
      serverTimeMs: now,
      deviceId,
      shortDeviceId,
      whatsappUrl,
      developer: DEVELOPER_NAME,
      message: null,
      receiptSig: signTrialReceipt(deviceId, 'licensed', 0, activeLic.code),
      dbChanged
    };
  }

  const revokedLic = findRevokedLicenseForDevice(db, deviceId, opts.licenseCode || '');
  if (revokedLic) {
    const reason = revokedLic.revokedReason || 'Chave pausada no painel administrativo (reembolso Cakto).';
    return {
      allowed: false,
      status: 'revoked',
      revoked: true,
      licenseCode: revokedLic.code,
      buyerName: revokedLic.buyerName || '',
      revokedReason: reason,
      daysLeft: 0,
      hoursLeft: 0,
      remainingMs: 0,
      expiresAt: null,
      expiresAtMs: 0,
      serverTimeMs: now,
      deviceId,
      shortDeviceId,
      whatsappUrl,
      developer: DEVELOPER_NAME,
      message: `Acesso pausado: ${reason} Fale com ${DEVELOPER_NAME} no WhatsApp para regularizar.`,
      receiptSig: signTrialReceipt(deviceId, 'revoked', 0, revokedLic.code),
      dbChanged: false
    };
  }

  // Modo comercial Cakto (padrão): garantia de 7 dias fica no checkout da Cakto,
  // e o software exige uma chave ESCUDO-XXXX-XXXX ativa para liberar a proteção.
  if (process.env.ALLOW_FREE_TRIAL !== 'true') {
    return {
      allowed: false,
      status: 'activation_required',
      revoked: false,
      licenseCode: '',
      daysLeft: 0,
      hoursLeft: 0,
      remainingMs: 0,
      expiresAt: null,
      expiresAtMs: 0,
      serverTimeMs: now,
      deviceId,
      shortDeviceId,
      whatsappUrl,
      developer: DEVELOPER_NAME,
      message: 'Insira a chave ESCUDO-XXXX-XXXX entregue após a compra na Cakto para liberar a proteção.',
      receiptSig: signTrialReceipt(deviceId, 'activation_required', 0, ''),
      dbChanged: false
    };
  }

  let dbChanged = false;

  if (opts.checkLocalTamper) {
    const prevHigh = Number(db.localClockHighWaterMs) || 0;
    const savedMac = String(db.localIntegrityMac || '');
    const clockRolledBack = prevHigh > 0 && now < prevHigh - CLOCK_ROLLBACK_TOLERANCE_MS;
    const macTampered = savedMac && savedMac !== computeLocalIntegrityMac(db);
    if (clockRolledBack || macTampered || (db.trials[deviceId] && db.trials[deviceId].tampered)) {
      if (db.trials[deviceId] && !db.trials[deviceId].tampered) {
        db.trials[deviceId].tampered = true;
        dbChanged = true;
      }
      return {
        allowed: false,
        status: 'tampered',
        daysLeft: 0,
        hoursLeft: 0,
        remainingMs: 0,
        expiresAt: db.trials[deviceId] ? db.trials[deviceId].expiresAt : null,
        expiresAtMs: db.trials[deviceId] ? db.trials[deviceId].expiresAtMs : 0,
        serverTimeMs: now,
        deviceId,
        shortDeviceId,
        whatsappUrl,
        developer: DEVELOPER_NAME,
        message: 'Alteração de data/relógio ou arquivo detectada. Insira uma chave de reativação válida com A cartada Final das BETS.',
        receiptSig: signTrialReceipt(deviceId, 'tampered', 0, ''),
        dbChanged
      };
    }
  }

  let entry = db.trials[deviceId];
  if (!entry) {
    const expiresAtMs = now + TRIAL_DURATION_MS;
    entry = {
      deviceId,
      platform,
      firstSeenMs: now,
      firstSeenAt: new Date(now).toISOString(),
      expiresAtMs,
      expiresAt: new Date(expiresAtMs).toISOString(),
      lastSeenMs: now,
      tampered: false
    };
    db.trials[deviceId] = entry;
    dbChanged = true;
  } else {
    if (now - (Number(entry.lastSeenMs) || 0) > 60 * 1000) {
      entry.lastSeenMs = Math.max(Number(entry.lastSeenMs) || 0, now);
      dbChanged = true;
    }
  }

  if (entry.tampered) {
    return {
      allowed: false,
      status: 'tampered',
      daysLeft: 0,
      hoursLeft: 0,
      remainingMs: 0,
      expiresAt: entry.expiresAt,
      expiresAtMs: entry.expiresAtMs,
      serverTimeMs: now,
      deviceId,
      shortDeviceId,
      whatsappUrl,
      developer: DEVELOPER_NAME,
      message: 'Alteração de data/relógio detectada. Insira uma chave de reativação válida com A cartada Final das BETS.',
      receiptSig: signTrialReceipt(deviceId, 'tampered', 0, ''),
      dbChanged
    };
  }

  const remainingMs = Math.max(0, Number(entry.expiresAtMs) - now);
  const allowed = remainingMs > 0;
  const status = allowed ? 'trial' : 'expired';
  const daysLeft = allowed ? Math.ceil(remainingMs / (24 * 60 * 60 * 1000)) : 0;
  const hoursLeft = allowed ? Math.ceil(remainingMs / (60 * 60 * 1000)) : 0;

  if (dbChanged || opts.checkLocalTamper) {
    updateLocalClockIntegrity(db);
    dbChanged = true;
  }

  return {
    allowed,
    status,
    daysLeft,
    hoursLeft,
    remainingMs,
    firstSeenAt: entry.firstSeenAt,
    expiresAt: entry.expiresAt,
    expiresAtMs: entry.expiresAtMs,
    serverTimeMs: now,
    deviceId,
    shortDeviceId,
    whatsappUrl,
    developer: DEVELOPER_NAME,
    message: allowed
      ? null
      : 'Seu período de 7 dias grátis terminou. Adquira sua Licença Vitalícia por R$ 69,90 (pagamento único vitalício) com A cartada Final das BETS no WhatsApp.',
    receiptSig: signTrialReceipt(deviceId, status, entry.expiresAtMs, ''),
    dbChanged
  };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Escudo-Profile, X-Admin-Secret'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Payload muito grande'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (_err) {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function readBinaryBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Pacote DNS muito grande'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const DOH_UPSTREAMS = [
  'https://1.1.1.1/dns-query',
  'https://dns.google/dns-query'
];

const DOH_ALWAYS_SAFE_SUFFIXES = [
  'onrender.com',
  'apple.com',
  'icloud.com',
  'mzstatic.com',
  'whatsapp.com',
  'whatsapp.net',
  'cloudflare-dns.com',
  'dns.google',
  'googleapis.com',
  'gstatic.com'
];

async function forwardDohUpstream(queryBuf) {
  let lastErr = null;
  for (const upstreamUrl of DOH_UPSTREAMS) {
    try {
      const resp = await fetch(upstreamUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/dns-message',
          'Accept': 'application/dns-message'
        },
        body: queryBuf,
        signal: AbortSignal.timeout(3000)
      });
      if (resp.ok) {
        const arrBuf = await resp.arrayBuffer();
        return Buffer.from(arrBuf);
      }
      lastErr = new Error(`Upstream HTTP ${resp.status}`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Falha ao consultar DNS upstream');
}

function createServer(options = {}) {
  const envDataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : null;
  const dataPath =
    options.dataPath ||
    process.env.ESCUDO_DATA_PATH ||
    (envDataDir ? path.join(envDataDir, 'db.json') : DEFAULT_DATA_PATH);
  const db = loadDb(dataPath);
  const waAuthDir = options.waAuthDir || path.join(path.dirname(dataPath), 'wa-auth');
  const waBridge = options.waBridge || createWhatsAppBridge({ authDir: waAuthDir });
  const dohForwarder = options.dohForwarder || forwardDohUpstream;
  const mpFetch = options.mpFetch || ((...args) => fetch(...args));
  const remoteLicenseServer =
    options.remoteLicenseServer !== undefined
      ? String(options.remoteLicenseServer || '').replace(/\/+$/, '')
      : DEFAULT_REMOTE_LICENSE_SERVER;
  const remoteFetch = options.remoteFetch || mpFetch;
  const remoteSyncCache = new Map(); // key: deviceId -> lastSyncMs
  const dohCache = new Map(); // key: "domain:qtype" -> { buf, expiresAt }
  const dohBlockDedup = new Map(); // key: "profileId:domain" -> timestamp

  function shouldSyncLicenseRemotely(req) {
    if (!remoteLicenseServer) return false;
    if (options.remoteLicenseServer) return true;
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    // Em PC instalado do cliente, o servidor roda localmente na porta 3845
    return rawHost === 'localhost:3845' || rawHost === '127.0.0.1:3845';
  }

  async function syncLocalPcLicenseWithRemote(req, deviceId, platform, preferredCode, force = false) {
    if (!shouldSyncLicenseRemotely(req)) return false;
    const code = normalizeLicenseCode(preferredCode || '');
    const existing = findActiveLicenseForDevice(db, deviceId, code) || findRevokedLicenseForDevice(db, deviceId, code);
    const checkCode = code || (existing && existing.code) || '';
    if (!checkCode) return false;

    const nowMs = Date.now();
    const lastSync = remoteSyncCache.get(deviceId) || 0;
    if (!force && nowMs - lastSync < 60 * 1000) return false;
    remoteSyncCache.set(deviceId, nowMs);

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const r = await remoteFetch(`${remoteLicenseServer}/api/trial/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, platform: platform || 'windows', licenseCode: checkCode }),
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!r || !r.ok) return false;
      const remoteData = await r.json().catch(() => null);
      if (!remoteData) return false;

      db.licenses = db.licenses || {};
      const lic = db.licenses[checkCode];
      if (remoteData.status === 'revoked' || remoteData.revoked === true) {
        if (lic) {
          lic.status = 'revoked';
          lic.revokedAt = new Date().toISOString();
          lic.revokedReason = remoteData.revokedReason || 'Chave pausada no painel ADM (reembolso Cakto)';
        } else {
          db.licenses[checkCode] = {
            code: checkCode,
            status: 'revoked',
            provider: 'cakto',
            buyerName: remoteData.buyerName || '',
            revokedAt: new Date().toISOString(),
            revokedReason: remoteData.revokedReason || 'Chave pausada no painel ADM (reembolso Cakto)',
            devices: [{ deviceId, platform: platform || 'windows', activatedAt: new Date().toISOString() }]
          };
        }
        saveDb(dataPath, db);
        return true;
      }
      if (remoteData.status === 'licensed' && remoteData.allowed === true) {
        if (lic && lic.status !== 'active') {
          lic.status = 'active';
          lic.revokedAt = null;
          lic.revokedReason = '';
          saveDb(dataPath, db);
          return true;
        }
      }
    } catch (_err) {
      // Sem internet momentaneamente: mantem ultimo estado validado em cache local
    }
    return false;
  }

  // Reconecta automaticamente o WhatsApp no boot se o QR Code ja foi escaneado anteriormente
  if (options.autoStartWhatsapp !== false && waBridge.hasSavedSession()) {
    waBridge.start().catch(() => {});
  }

  const dispatchAlert = (prof, ev, msg) => dispatchGuardianAlert(prof, ev, msg, { waBridge });
  const clientState = (prof) => sanitizeStateForClient(db, prof, waBridge);

  const heartbeatOfflineThresholdMs =
    Number(options.heartbeatOfflineThresholdMs) > 0
      ? Number(options.heartbeatOfflineThresholdMs)
      : HEARTBEAT_OFFLINE_THRESHOLD_MS;
  const heartbeatCheckIntervalMs =
    Number(options.heartbeatCheckIntervalMs) > 0
      ? Number(options.heartbeatCheckIntervalMs)
      : HEARTBEAT_CHECK_INTERVAL_MS;

  async function checkOfflineHeartbeats() {
    let dirty = false;
    const nowMs = Date.now();
    for (const prof of Object.values(db.profiles || {})) {
      if (!prof || !prof.setupCompleted || !prof.protectionActive || prof.shieldMode !== 'guardian') continue;
      if (!prof.deviceHeartbeats || typeof prof.deviceHeartbeats !== 'object') continue;
      for (const [platform, info] of Object.entries(prof.deviceHeartbeats)) {
        if (
          info &&
          info.armed &&
          info.lastSeenAt &&
          !info.offlineAlertSent &&
          nowMs - Number(info.lastSeenAt) >= heartbeatOfflineThresholdMs
        ) {
          info.offlineAlertSent = true;
          info.lastOfflineAlertAt = nowMs;
          const entry = {
            id: crypto.randomUUID(),
            domain: 'protecao-offline',
            source: `${platform}-heartbeat-watchdog`,
            score: 100,
            timestamp: new Date().toISOString()
          };
          prof.blockedAttempts = prof.blockedAttempts || [];
          prof.blockedAttempts.unshift(entry);
          prof.blockedAttempts = prof.blockedAttempts.slice(0, 500);

          const platformLabel =
            platform === 'android' ? 'celular Android' : platform === 'windows' ? 'PC Windows' : platform;
          const mins = Math.max(1, Math.round((nowMs - Number(info.lastSeenAt)) / 60000));
          const msg = `🚨 ALERTA URGENTE: ${formatWhoLabel(prof)} parou de enviar sinal de vida no ${platformLabel} há ${mins} min (o Cartada Final pode ter sido desinstalado, fechado à força ou perdido a conexão).`;
          await dispatchAlert(prof, 'tamper_attempt', msg);
          dirty = true;
        }
      }
    }
    if (dirty) {
      saveDb(dataPath, db);
    }
  }

  const heartbeatTimer = setInterval(() => {
    checkOfflineHeartbeats().catch(() => {});
  }, heartbeatCheckIntervalMs);
  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref();
  }

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Escudo-Profile, X-Admin-Secret'
      });
      res.end();
      return;
    }

    const rawProfileId = req.headers['x-escudo-profile'] || parsedUrl.searchParams.get('profile') || 'default';
    const isNewProfile = !db.profiles[sanitizeProfileId(rawProfileId)];
    let profile = getOrCreateProfile(db, rawProfileId);

    // Se a chamada veio de servico local do PC ou app Android sem perfil especifico
    // e o perfil 'default' nao tem WhatsApp configurado, sincroniza com o perfil ativo que tem Guardiao configurado
    if (
      rawProfileId === 'default' &&
      !profile.guardianPhone &&
      (pathname === '/api/blocked-attempt' || pathname === '/api/analyze-screen' || pathname === '/api/panic-alert' || pathname === '/api/tamper-alert' || pathname === '/api/heartbeat')
    ) {
      const configuredProfile = Object.values(db.profiles || {}).find((p) => p && p.guardianPhone);
      if (configuredProfile) {
        profile = configuredProfile;
      }
    }

    try {
      // --- DNS-over-HTTPS (RFC 8484) para iPhone (.mobileconfig), Android e Navegadores ---
      if ((pathname === '/dns-query' || pathname.startsWith('/dns-query/')) && (req.method === 'POST' || req.method === 'GET')) {
        let queryBuf = null;
        if (req.method === 'POST') {
          queryBuf = await readBinaryBody(req);
        } else {
          const dnsParam = parsedUrl.searchParams.get('dns') || '';
          if (dnsParam) {
            const b64 = dnsParam.replace(/-/g, '+').replace(/_/g, '/');
            queryBuf = Buffer.from(b64, 'base64');
          }
        }

        if (!queryBuf || queryBuf.length < 12) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Missing or invalid DNS query');
          return;
        }

        const pathProfileRaw = pathname.startsWith('/dns-query/') ? decodeURIComponent(pathname.slice('/dns-query/'.length).split('/')[0]) : '';
        let dohProfile = pathProfileRaw ? getOrCreateProfile(db, pathProfileRaw) : profile;
        if (!dohProfile.guardianPhone) {
          const configured = Object.values(db.profiles || {}).find((p) => p && p.guardianPhone);
          if (configured && (!pathProfileRaw || pathProfileRaw === 'default')) {
            dohProfile = configured;
          }
        }

        const question = dnsCodec.extractDnsQuestion(queryBuf);
        const domain = question ? question.domain : null;
        const reqHostOnly = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().split(':')[0].toLowerCase();

        const isSelfOrCore =
          !domain ||
          domain === reqHostOnly ||
          domain.endsWith('.' + reqHostOnly) ||
          DOH_ALWAYS_SAFE_SUFFIXES.some((s) => domain === s || domain.endsWith('.' + s));

        let dohLicenseRevoked = false;
        const licenseMatch = /^lic-([a-z0-9-]+)$/i.exec(dohProfile.profileId || '');
        if (licenseMatch) {
          const licCode = normalizeLicenseCode(licenseMatch[1]);
          const lic = licCode && db.licenses ? db.licenses[licCode] : null;
          if (lic && lic.status !== 'active') {
            dohLicenseRevoked = true;
          }
        }

        if (domain && !isSelfOrCore && dohProfile.protectionActive && !dohLicenseRevoked) {
          const megaSet = getMegaSetWithReports(db, dohProfile);
          const allowSet = blocklistLoader.getAllowlistSet();
          const threshold = getEffectiveThreshold(dohProfile);
          const verdict = detector.analyzeTarget({
            url: `https://${domain}`,
            blocklist: megaSet,
            allowlist: allowSet,
            threshold
          });

          if (verdict.blocked) {
            const nxBuf = dnsCodec.buildNxDomainResponse(queryBuf);
            res.writeHead(200, {
              'Content-Type': 'application/dns-message',
              'Content-Length': nxBuf.length,
              'Cache-Control': 'max-age=10'
            });
            res.end(nxBuf);

            // Registra tentativa e dispara alerta automatico no WhatsApp do Guardiao (dedup 15s por dominio)
            const dedupKey = `${dohProfile.profileId}:${domain}`;
            const now = Date.now();
            const prevTs = dohBlockDedup.get(dedupKey) || 0;
            if (now - prevTs >= 15000) {
              dohBlockDedup.set(dedupKey, now);
              if (dohBlockDedup.size > 1000) dohBlockDedup.clear();

              const attempt = {
                id: crypto.randomUUID(),
                domain,
                score: verdict.score,
                source: 'celular-doh',
                timestamp: new Date(now).toISOString()
              };
              dohProfile.blockedAttempts.unshift(attempt);
              dohProfile.blockedAttempts = dohProfile.blockedAttempts.slice(0, 200);
              saveDb(dataPath, db);

              if (dohProfile.guardianNotifyOnAttempt !== false && now - (dohProfile.lastAttemptAlertAt || 0) >= 5 * 60 * 1000) {
                dohProfile.lastAttemptAlertAt = now;
                saveDb(dataPath, db);
                const who = dohProfile.userName ? `${dohProfile.userName}` : 'A pessoa protegida';
                const alertText = `🚨 Escudo Livre (Celular): ${who} tentou acessar um site de apostas (${domain}) pelo celular. O acesso foi BLOQUEADO automaticamente. Entre em contato agora com carinho para apoiar.`;
                dispatchAlert(dohProfile, 'attempt', alertText)
                  .then(() => saveDb(dataPath, db))
                  .catch(() => {});
              }
            }
            return;
          }
        }

        // Consulta segura: verifica cache rapido (60s) ou encaminha para Cloudflare/Google DoH
        const cacheKey = question ? `${question.domain}:${question.qtype}` : null;
        const now = Date.now();
        if (cacheKey) {
          const hit = dohCache.get(cacheKey);
          if (hit && hit.expiresAt > now && hit.buf.length >= 2) {
            const patched = Buffer.from(hit.buf);
            patched[0] = queryBuf[0];
            patched[1] = queryBuf[1];
            res.writeHead(200, {
              'Content-Type': 'application/dns-message',
              'Content-Length': patched.length,
              'Cache-Control': 'no-store'
            });
            res.end(patched);
            return;
          }
        }

        const upstreamResp = await dohForwarder(queryBuf);
        if (cacheKey && upstreamResp && upstreamResp.length >= 12) {
          if (dohCache.size >= 2000) dohCache.clear();
          dohCache.set(cacheKey, { buf: upstreamResp, expiresAt: now + 60000 });
        }
        res.writeHead(200, {
          'Content-Type': 'application/dns-message',
          'Content-Length': upstreamResp.length,
          'Cache-Control': 'no-store'
        });
        res.end(upstreamResp);
        return;
      }

      // --- Download direto dos arquivos TXT de instrucao (/api/guia/pc|android|iphone|geral|atualizar) ---
      if (pathname.startsWith('/api/guia/') && req.method === 'GET') {
        const slug = pathname.slice('/api/guia/'.length).replace(/[^a-z0-9_-]/gi, '').toLowerCase();
        const guide = INSTALL_GUIDES[slug];
        if (!guide) {
          return sendJson(res, 404, { error: 'Guia não encontrado.' });
        }
        const buf = Buffer.from(guide.content, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': `attachment; filename="${guide.filename}"`,
          'Content-Length': buf.length,
          'Cache-Control': 'no-store'
        });
        res.end(buf);
        return;
      }

      // --- Perfil Nativo Apple iOS (.mobileconfig) para iPhone / iPad ---
      if (pathname === '/api/ios-profile.mobileconfig' && req.method === 'GET') {
        const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3845').split(',')[0].trim();
        const xml = dnsCodec.buildIosMobileConfig({
          host: forwardedHost,
          profileId: profile.profileId
        });
        res.writeHead(200, {
          'Content-Type': 'application/x-apple-aspen-config',
          'Content-Disposition': 'inline; filename="escudo-livre-iphone.mobileconfig"',
          'Cache-Control': 'no-store'
        });
        res.end(xml);
        return;
      }

      // --- API Routes ---
      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          service: 'escudo-livre',
          version: APP_VERSION,
          androidVersionCode: ANDROID_VERSION_CODE,
          profilesCount: Object.keys(db.profiles).length,
          communityReportsCount: db.communityReports.length,
          megaBlocklistCount: blocklistLoader.getMegaBlocklistSet().size,
          whatsappStatus: waBridge.getStatus().status
        });
      }

      if (pathname === '/api/version' && req.method === 'GET') {
        const latestVersion = String(process.env.LATEST_VERSION || APP_VERSION).trim();
        const latestAndroidCode = Number(process.env.ANDROID_VERSION_CODE) || ANDROID_VERSION_CODE;
        const latestPcVersion = String(process.env.LATEST_PC_VERSION || latestVersion).trim();
        return sendJson(res, 200, {
          ok: true,
          appVersion: APP_VERSION,
          latestVersion,
          androidVersionCode: latestAndroidCode,
          pcVersion: latestPcVersion,
          notes: String(
            process.env.RELEASE_NOTES ||
              'Ativação em 1 botão, bloqueio anti-DoH reforçado e atualização automática sem perder dados.'
          ),
          androidApkUrl: String(process.env.ANDROID_DOWNLOAD_URL || DEFAULT_ANDROID_APK_URL),
          pcInstallerUrl: String(process.env.PC_DOWNLOAD_URL || DEFAULT_PC_INSTALLER_URL),
          pcUpdaterUrl: String(process.env.PC_UPDATER_URL || DEFAULT_PC_UPDATER_URL)
        });
      }

      if (pathname === '/api/system/self-update' && req.method === 'POST') {
        const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || '';
        if (process.platform !== 'win32' || !isLocalHostname(hostHeader)) {
          return sendJson(res, 403, { error: 'Atualização local disponível apenas no aplicativo Windows.' });
        }
        const updaterExe = path.join(ROOT_DIR, 'EscudoLivre-Atualizador-PC.exe');
        if (fs.existsSync(updaterExe)) {
          try {
            const child = spawn(updaterExe, ['--auto'], {
              cwd: ROOT_DIR,
              detached: true,
              stdio: 'ignore',
              windowsHide: false
            });
            child.unref();
            return sendJson(res, 200, {
              ok: true,
              mode: 'local-updater',
              message: 'Atualizador iniciado! Aceite a janela do Windows para atualizar mantendo seu PIN e configurações.'
            });
          } catch (err) {
            return sendJson(res, 500, { error: `Falha ao abrir atualizador: ${err.message}` });
          }
        }
        return sendJson(res, 200, {
          ok: true,
          mode: 'download-fallback',
          downloadUrl: String(process.env.PC_UPDATER_URL || DEFAULT_PC_UPDATER_URL),
          message: 'Baixe e abra o Atualizador PC para atualizar mantendo tudo.'
        });
      }

      if (pathname === '/api/whatsapp/status' && req.method === 'GET') {
        return sendJson(res, 200, waBridge.getStatus());
      }

      if (pathname === '/api/whatsapp/connect' && req.method === 'POST') {
        const st = await waBridge.start();
        return sendJson(res, 200, st);
      }

      if (pathname === '/api/whatsapp/disconnect' && req.method === 'POST') {
        const st = await waBridge.disconnect();
        return sendJson(res, 200, st);
      }

      if (pathname === '/api/state' && req.method === 'GET') {
        const isLocalHost = isLocalHostname(req.headers['x-forwarded-host'] || req.headers.host);
        const queryDeviceId = parsedUrl.searchParams.get('deviceId') || '';
        const effectiveDeviceId = queryDeviceId
          ? String(queryDeviceId).trim().slice(0, 80)
          : isLocalHost
            ? getLocalMachineDeviceId()
            : profile.profileId;
        await syncLocalPcLicenseWithRemote(req, effectiveDeviceId, isLocalHost ? 'windows' : 'web', profile.licenseCode, false);
        const trial = evaluateTrialForDevice(
          db,
          effectiveDeviceId,
          isLocalHost ? 'windows' : 'web',
          { licenseCode: profile.licenseCode, checkLocalTamper: isLocalHost }
        );
        if (isNewProfile || trial.dbChanged) saveDb(dataPath, db);
        const statePayload = clientState(profile);
        statePayload.developer = DEVELOPER_NAME;
        statePayload.whatsappReactivationUrl = trial.whatsappUrl;
        statePayload.trial = trial;
        recordClientPresence(db, {
          deviceId: effectiveDeviceId,
          profileId: profile.profileId,
          licenseCode: (trial && trial.licenseCode) || profile.licenseCode,
          buyerName: profile.userName || '',
          platform: isLocalHost ? 'windows' : '',
          userAgent: req.headers['user-agent'],
          source: 'app-web'
        });
        return sendJson(res, 200, statePayload);
      }

      if (pathname === '/api/blocklist' && req.method === 'GET') {
        const domains = getCombinedBlocklist(db, profile);
        const highRiskActiveNow = isInHighRiskWindow(profile.highRiskSchedule);
        return sendJson(res, 200, {
          version: builtinBlocklist.version,
          protectionActive: profile.protectionActive,
          highRiskActiveNow,
          effectiveThreshold: getEffectiveThreshold(profile),
          count: domains.length,
          domains,
          allowlistDomains: builtinBlocklist.allowlistDomains || []
        });
      }

      if (pathname === '/api/blocklist/export' && req.method === 'GET') {
        const format = (parsedUrl.searchParams.get('format') || 'hosts').toLowerCase();
        const domains = getCombinedBlocklist(db, profile);
        let content = '';
        let filename = 'escudo-livre-hosts.txt';

        if (format === 'adguard' || format === 'nextdns') {
          filename = 'escudo-livre-adguard.txt';
          content = [
            '! Title: Escudo Livre - Bloqueio de Cassinos Online e Clandestinos',
            `! Updated: ${new Date().toISOString()}`,
            `! Entries: ${domains.length}`,
            ...domains.map((d) => `||${d}^`)
          ].join('\n');
        } else if (format === 'plain') {
          filename = 'escudo-livre-dominios.txt';
          content = domains.join('\n');
        } else {
          filename = 'escudo-livre-hosts.txt';
          content = [
            '# Escudo Livre - Lista de Bloqueio de Cassinos Online e Clandestinos',
            `# Atualizado em: ${new Date().toISOString()}`,
            ...domains.flatMap((d) => [`0.0.0.0 ${d}`, `0.0.0.0 www.${d}`])
          ].join('\n');
        }

        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Access-Control-Allow-Origin': '*'
        });
        res.end(content);
        return;
      }

      if (pathname === '/api/analyze-screen' && req.method === 'POST') {
        const body = await readJsonBody(req);

        if (body.licenseCode || process.env.REQUIRE_LICENSE === 'true') {
          if (!body.licenseCode) {
            return sendJson(res, 402, {
              error: 'Informe sua Chave de Ativação (ESCUDO-XXXX-XXXX) para ativar a proteção.',
              code: 'LICENSE_REQUIRED'
            });
          }
          const act = activateLicenseOnDevice(db, body.licenseCode, profile.profileId, body.platform || 'app');
          if (!act.ok) {
            return sendJson(res, act.statusCode, { error: act.error });
          }
          profile.licenseCode = act.license.code;
        }
        const proc = String(body.processName || '').trim().toLowerCase().replace(/\.exe$/, '');
        const windowTitle = String(body.windowTitle || '').trim();
        const browserUrl = String(body.browserUrl || '').trim();
        const ocrText = String(body.ocrText || '').trim().slice(0, 15000);
        const threshold = getEffectiveThreshold(profile);

        // Protecao contra falsos positivos: ignora editores/terminais e a propria janela do Escudo Livre
        if (SAFE_SCREEN_PROCESSES.has(proc) || SAFE_SCREEN_TEXT_PATTERNS.some((p) => p.test(windowTitle))) {
          return sendJson(res, 200, { blocked: false, score: 0, reasons: ['Janela segura ignorada'] });
        }

        const reasons = [];
        let score = 0;
        let detectedDomain = '';

        // 1. Se tiver URL da barra de endereco, roda o detector completo (736k dominios + heuristica + buscas)
        if (browserUrl) {
          const urlRes = detector.analyzeTarget({
            url: browserUrl,
            title: windowTitle,
            pageText: ocrText,
            blocklist: getMegaSetWithReports(db, profile),
            allowlist: blocklistLoader.getAllowlistSet(),
            threshold
          });
          if (urlRes.isAllowlisted) {
            return sendJson(res, 200, { blocked: false, score: 0, reasons: urlRes.reasons });
          }
          detectedDomain = urlRes.domain || '';
          if (urlRes.score > 0) {
            score = Math.max(score, urlRes.score);
            reasons.push(...urlRes.reasons);
          }
        }

        // 2. Analise visual do texto OCR + titulo da janela
        const combinedVisual = `${windowTitle}\n${ocrText}`;
        let visualScore = 0;
        for (const rule of VISUAL_OCR_PATTERNS) {
          if (rule.pattern.test(combinedVisual)) {
            visualScore += rule.weight;
            reasons.push(rule.label);
          }
        }

        // Se a tela for claramente ajuda/tratamento, reduz pontuacao visual
        let safeHits = 0;
        for (const sp of SAFE_SCREEN_TEXT_PATTERNS) {
          if (sp.test(combinedVisual)) safeHits++;
        }
        if (safeHits >= 1) {
          visualScore = Math.max(0, visualScore - 60);
        }

        score = Math.min(100, Math.max(score, visualScore));

        // 3. IA de Visao opcional (Gemini) se GEMINI_API_KEY estiver configurada e ainda houver duvida
        if (score < threshold && body.imageBase64 && process.env.GEMINI_API_KEY) {
          const aiRes = await analyzeImageWithGeminiOptional(body.imageBase64);
          if (aiRes && aiRes.isGambling && Number(aiRes.confidence) >= 70) {
            score = Math.max(score, Number(aiRes.confidence));
            reasons.push(`IA Visual: ${aiRes.reason || 'Cassino ou animação de aposta detectada na imagem'}`);
          }
        }

        // Exige confianca alta (>= 65) no visual puro para nunca interromper sites normais de trabalho/compras
        const blocked = score >= 65 || (detectedDomain && score >= threshold);

        if (blocked) {
          const targetLabel = detectedDomain || windowTitle.slice(0, 50) || 'tela-cassino';
          // Auto-aprende o dominio clandestino e compartilha com o Filtro DNS local imediatamente
          if (detectedDomain && detectedDomain.includes('.') && !detectedDomain.endsWith('.example')) {
            const allowMatch = detector.matchesDomainList(detectedDomain, blocklistLoader.getAllowlistSet());
            if (!allowMatch) {
              if (!profile.customBlockedDomains.includes(detectedDomain)) {
                profile.customBlockedDomains.unshift(detectedDomain);
              }
              blocklistLoader.getMegaBlocklistSet().add(detectedDomain);
              const alreadyReported = (db.communityReports || []).some((r) => r.domain === detectedDomain);
              if (!alreadyReported) {
                db.communityReports.unshift({
                  id: crypto.randomUUID(),
                  domain: detectedDomain,
                  category: 'Auto-bloqueado pelo Sentinela Visual',
                  notes: (reasons[0] || '').slice(0, 120),
                  reportedAt: new Date().toISOString()
                });
                db.communityReports = db.communityReports.slice(0, 1000);
              }
            }
          }

          profile.blockedAttempts.unshift({
            id: crypto.randomUUID(),
            domain: targetLabel,
            source: 'sentinela-visual',
            score,
            timestamp: new Date().toISOString()
          });
          profile.blockedAttempts = profile.blockedAttempts.slice(0, 500);

          if (profile.guardianNotifyOnAttempt) {
            const nowMs = Date.now();
            if (nowMs - (profile.lastAttemptAlertAt || 0) >= 5 * 60 * 1000) {
              profile.lastAttemptAlertAt = nowMs;
              await dispatchAlert(
                profile,
                'visual_sentinel_block',
                `${formatWhoLabel(profile)} tentou acessar um site de apostas agora (${targetLabel}). O Escudo Livre bloqueou e fechou a tela.`
              );
            }
          }
          saveDb(dataPath, db);
        }

        return sendJson(res, 200, {
          blocked,
          score,
          domain: detectedDomain,
          reasons: Array.from(new Set(reasons)).slice(0, 5)
        });
      }

      if (pathname === '/api/analyze' && req.method === 'POST') {
        const body = await readJsonBody(req);

        if (body.licenseCode || process.env.REQUIRE_LICENSE === 'true') {
          if (!body.licenseCode) {
            return sendJson(res, 402, {
              error: 'Informe sua Chave de Ativação (ESCUDO-XXXX-XXXX) para ativar a proteção.',
              code: 'LICENSE_REQUIRED'
            });
          }
          const act = activateLicenseOnDevice(db, body.licenseCode, profile.profileId, body.platform || 'app');
          if (!act.ok) {
            return sendJson(res, act.statusCode, { error: act.error });
          }
          profile.licenseCode = act.license.code;
        }
        const threshold = typeof body.threshold === 'number' ? body.threshold : getEffectiveThreshold(profile);
        const result = detector.analyzeTarget({
          url: body.url || body.domain || '',
          title: body.title || '',
          pageText: body.pageText || '',
          blocklist: getMegaSetWithReports(db, profile),
          allowlist: blocklistLoader.getAllowlistSet(),
          threshold
        });
        return sendJson(res, 200, Object.assign(result, {
          thresholdUsed: threshold,
          highRiskActiveNow: isInHighRiskWindow(profile.highRiskSchedule)
        }));
      }

      if (pathname === '/api/onboarding/complete' && req.method === 'POST') {
        if (profile.setupCompleted || profile.guardianPinHash) {
          return sendJson(res, 403, {
            error: 'A configuração inicial e o PIN do Guardião já estão travados e não podem ser redefinidos.',
            code: 'PIN_ALREADY_LOCKED'
          });
        }
        const body = await readJsonBody(req);

        if (body.licenseCode || process.env.REQUIRE_LICENSE === 'true') {
          if (!body.licenseCode) {
            return sendJson(res, 402, {
              error: 'Informe sua Chave de Ativação (ESCUDO-XXXX-XXXX) para ativar a proteção.',
              code: 'LICENSE_REQUIRED'
            });
          }
          const act = activateLicenseOnDevice(db, body.licenseCode, profile.profileId, body.platform || 'app');
          if (!act.ok) {
            return sendJson(res, act.statusCode, { error: act.error });
          }
          profile.licenseCode = act.license.code;
        }

        if (typeof body.userName === 'string') {
          profile.userName = body.userName.trim().slice(0, 60);
        }
        if (typeof body.guardianRelation === 'string' && body.guardianRelation.trim()) {
          profile.guardianRelation = body.guardianRelation.trim().slice(0, 30);
        }
        if (typeof body.guardianWhatsappApiKey === 'string' && body.guardianWhatsappApiKey.trim()) {
          profile.guardianWhatsappApiKey = body.guardianWhatsappApiKey.trim().slice(0, 80);
        }
        if (typeof body.personalReason === 'string' && body.personalReason.trim()) {
          profile.personalReason = body.personalReason.trim().slice(0, 500);
        }
        if (body.dailySpendBRL !== undefined) {
          const val = Number(body.dailySpendBRL);
          if (!Number.isNaN(val) && val >= 0 && val <= 100000) {
            profile.dailySpendBRL = val;
          }
        }
        if (typeof body.guardianName === 'string') {
          profile.guardianName = body.guardianName.trim().slice(0, 80);
        }
        if (typeof body.personalReason === 'string' && body.personalReason.trim()) {
          profile.personalReason = body.personalReason.trim().slice(0, 300);
        }
        if (typeof body.userName === 'string') {
          profile.userName = body.userName.trim().slice(0, 60);
        }
        if (typeof body.guardianRelation === 'string' && body.guardianRelation.trim()) {
          profile.guardianRelation = body.guardianRelation.trim().slice(0, 30);
        }
        if (typeof body.guardianPhone === 'string') {
          profile.guardianPhone = body.guardianPhone.trim().slice(0, 30);
        }
        if (typeof body.guardianWhatsappApiKey === 'string') {
          profile.guardianWhatsappApiKey = body.guardianWhatsappApiKey.trim().slice(0, 80);
        }
        if (typeof body.guardianNtfyTopic === 'string') {
          profile.guardianNtfyTopic = body.guardianNtfyTopic.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        }
        if (['cooldown', 'guardian'].includes(body.shieldMode)) {
          profile.shieldMode = body.shieldMode;
        }
        if ([12, 24, 48, 72].includes(Number(body.cooldownHours))) {
          profile.cooldownHours = Number(body.cooldownHours);
        }
        if (body.shieldMode === 'guardian') {
          const pin = String(body.guardianPin || '').trim();
          if (pin.length < 4) {
            return sendJson(res, 400, {
              error: 'No Modo Guardião, peça ao seu guardião para definir um PIN com pelo menos 4 dígitos.'
            });
          }
          profile.guardianPinHash = hashPin(pin);
          profile.guardianPinWindowsHash = hashPinWindowsSha256(pin);
        }

        // Ativa automaticamente todas as defesas: proteção ligada + Modo Madrugada + alertas
        profile.protectionActive = true;
        profile.highRiskSchedule.enabled = true;
        profile.guardianNotifyOnPanic = true;
        profile.guardianNotifyOnUnlock = true;
        profile.guardianNotifyOnAttempt = true;
        profile.pendingUnlockAt = null;
        profile.unlockedUntil = null;
        profile.setupCompleted = true;

        saveDb(dataPath, db);
        if (process.platform === 'win32' && !options.skipWindowsSync && profile.guardianPinWindowsHash) {
          try {
            execFile('schtasks.exe', ['/run', '/tn', 'EscudoLivreWatchdog'], { windowsHide: true, timeout: 5000 }, () => {});
          } catch (_e) {}
        }
        return sendJson(res, 200, {
          ok: true,
          message: 'Escudo ativado! A partir de agora a proteção assume o controle automaticamente.',
          state: clientState(profile)
        });
      }

      if (pathname === '/api/profile' && req.method === 'POST') {
        const body = await readJsonBody(req);

        if (body.licenseCode || process.env.REQUIRE_LICENSE === 'true') {
          if (!body.licenseCode) {
            return sendJson(res, 402, {
              error: 'Informe sua Chave de Ativação (ESCUDO-XXXX-XXXX) para ativar a proteção.',
              code: 'LICENSE_REQUIRED'
            });
          }
          const act = activateLicenseOnDevice(db, body.licenseCode, profile.profileId, body.platform || 'app');
          if (!act.ok) {
            return sendJson(res, act.statusCode, { error: act.error });
          }
          profile.licenseCode = act.license.code;
        }
        const weakeningProtection = body.protectionActive === false && profile.protectionActive === true;

        if (weakeningProtection) {
          const auth = isUnlockAuthorized(profile, body.guardianPin);
          if (!auth.ok) {
            return sendJson(res, 403, { error: auth.message, code: auth.code });
          }
        }

        if (typeof body.personalReason === 'string' && body.personalReason.trim()) {
          profile.personalReason = body.personalReason.trim().slice(0, 500);
        }
        if (body.dailySpendBRL !== undefined) {
          const val = Number(body.dailySpendBRL);
          if (!Number.isNaN(val) && val >= 0 && val <= 100000) {
            profile.dailySpendBRL = val;
          }
        }
        if (body.soberSince) {
          const d = new Date(body.soberSince);
          if (!Number.isNaN(d.getTime()) && d.getTime() <= Date.now() + 60000) {
            profile.soberSince = d.toISOString();
          }
        }
        if (typeof body.protectionActive === 'boolean') {
          profile.protectionActive = body.protectionActive;
          if (body.protectionActive === true) {
            profile.pendingUnlockAt = null;
            profile.unlockedUntil = null;
          }
        }

        saveDb(dataPath, db);
        return sendJson(res, 200, { ok: true, state: clientState(profile) });
      }

      if (pathname === '/api/schedule' && req.method === 'POST') {
        const body = await readJsonBody(req);

        if (body.licenseCode || process.env.REQUIRE_LICENSE === 'true') {
          if (!body.licenseCode) {
            return sendJson(res, 402, {
              error: 'Informe sua Chave de Ativação (ESCUDO-XXXX-XXXX) para ativar a proteção.',
              code: 'LICENSE_REQUIRED'
            });
          }
          const act = activateLicenseOnDevice(db, body.licenseCode, profile.profileId, body.platform || 'app');
          if (!act.ok) {
            return sendJson(res, act.statusCode, { error: act.error });
          }
          profile.licenseCode = act.license.code;
        }
        const disabling = body.enabled === false && profile.highRiskSchedule.enabled === true;
        if (disabling) {
          const auth = isUnlockAuthorized(profile, body.guardianPin);
          if (!auth.ok) {
            return sendJson(res, 403, { error: auth.message, code: auth.code });
          }
        }

        if (typeof body.enabled === 'boolean') {
          profile.highRiskSchedule.enabled = body.enabled;
        }
        if (body.startHour !== undefined) {
          const sh = Math.max(0, Math.min(23, Math.floor(Number(body.startHour))));
          if (!Number.isNaN(sh)) profile.highRiskSchedule.startHour = sh;
        }
        if (body.endHour !== undefined) {
          const eh = Math.max(0, Math.min(23, Math.floor(Number(body.endHour))));
          if (!Number.isNaN(eh)) profile.highRiskSchedule.endHour = eh;
        }
        if (typeof body.weekendsAllDay === 'boolean') {
          profile.highRiskSchedule.weekendsAllDay = body.weekendsAllDay;
        }
        if (body.strictThreshold !== undefined) {
          const st = Math.max(20, Math.min(50, Math.floor(Number(body.strictThreshold))));
          if (!Number.isNaN(st)) profile.highRiskSchedule.strictThreshold = st;
        }

        saveDb(dataPath, db);
        return sendJson(res, 200, {
          ok: true,
          message: 'Horário de proteção reforçada atualizado!',
          state: clientState(profile)
        });
      }

      if (pathname === '/api/guardian/setup' && req.method === 'POST') {
        const body = await readJsonBody(req);

        if (body.licenseCode || process.env.REQUIRE_LICENSE === 'true') {
          if (!body.licenseCode) {
            return sendJson(res, 402, {
              error: 'Informe sua Chave de Ativação (ESCUDO-XXXX-XXXX) para ativar a proteção.',
              code: 'LICENSE_REQUIRED'
            });
          }
          const act = activateLicenseOnDevice(db, body.licenseCode, profile.profileId, body.platform || 'app');
          if (!act.ok) {
            return sendJson(res, act.statusCode, { error: act.error });
          }
          profile.licenseCode = act.license.code;
        }
        const newMode = body.shieldMode || profile.shieldMode;
        const modeRank = { normal: 0, cooldown: 1, guardian: 2 };
        const isWeakening = (modeRank[newMode] ?? 0) < (modeRank[profile.shieldMode] ?? 0);

        if (isWeakening) {
          const auth = isUnlockAuthorized(profile, body.currentGuardianPin);
          if (!auth.ok) {
            return sendJson(res, 403, { error: auth.message, code: auth.code });
          }
        }

        if (['normal', 'cooldown', 'guardian'].includes(newMode)) {
          profile.shieldMode = newMode;
        }
        if (typeof body.guardianName === 'string') {
          profile.guardianName = body.guardianName.trim().slice(0, 80);
        }
        if (typeof body.personalReason === 'string' && body.personalReason.trim()) {
          profile.personalReason = body.personalReason.trim().slice(0, 300);
        }
        if (typeof body.userName === 'string') {
          profile.userName = body.userName.trim().slice(0, 60);
        }
        if (typeof body.guardianRelation === 'string' && body.guardianRelation.trim()) {
          profile.guardianRelation = body.guardianRelation.trim().slice(0, 30);
        }
        if (typeof body.guardianPhone === 'string') {
          profile.guardianPhone = body.guardianPhone.trim().slice(0, 30);
        }
        if (typeof body.guardianWhatsappApiKey === 'string') {
          profile.guardianWhatsappApiKey = body.guardianWhatsappApiKey.trim().slice(0, 80);
        }
        if (typeof body.guardianNtfyTopic === 'string') {
          profile.guardianNtfyTopic = body.guardianNtfyTopic.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        }
        if (typeof body.guardianEmail === 'string') {
          profile.guardianEmail = body.guardianEmail.trim().slice(0, 120);
        }
        if (typeof body.guardianWebhookUrl === 'string') {
          const trimmed = body.guardianWebhookUrl.trim();
          if (!trimmed || /^https?:\/\//i.test(trimmed)) {
            profile.guardianWebhookUrl = trimmed.slice(0, 400);
          }
        }
        if (typeof body.guardianTelegramBotToken === 'string') {
          profile.guardianTelegramBotToken = body.guardianTelegramBotToken.trim().slice(0, 160);
        }
        if (typeof body.guardianTelegramChatId === 'string') {
          profile.guardianTelegramChatId = body.guardianTelegramChatId.trim().slice(0, 60);
        }
        if (typeof body.guardianNotifyOnAttempt === 'boolean') {
          profile.guardianNotifyOnAttempt = body.guardianNotifyOnAttempt;
        }
        if (typeof body.guardianNotifyOnPanic === 'boolean') {
          profile.guardianNotifyOnPanic = body.guardianNotifyOnPanic;
        }
        if (typeof body.guardianNotifyOnUnlock === 'boolean') {
          profile.guardianNotifyOnUnlock = body.guardianNotifyOnUnlock;
        }
        if (body.cooldownHours !== undefined) {
          const h = Number(body.cooldownHours);
          if ([12, 24, 48, 72].includes(h)) {
            profile.cooldownHours = h;
          }
        }
        if (typeof body.newGuardianPin === 'string' && body.newGuardianPin.trim().length >= 4) {
          if (profile.guardianPinHash && !verifyPin(body.currentGuardianPin || '', profile.guardianPinHash)) {
            return sendJson(res, 403, {
              error: 'Para alterar um PIN já cadastrado, informe o PIN atual do guardião.',
              code: 'CURRENT_PIN_REQUIRED'
            });
          }
          profile.guardianPinHash = hashPin(body.newGuardianPin.trim());
          profile.guardianPinWindowsHash = hashPinWindowsSha256(body.newGuardianPin.trim());
        }

        if (profile.shieldMode === 'guardian' && !profile.guardianPinHash) {
          return sendJson(res, 400, {
            error: 'Defina um PIN de pelo menos 4 dígitos para o Guardião antes de ativar o Modo Guardião.'
          });
        }

        profile.pendingUnlockAt = null;
        profile.unlockedUntil = null;
        if (profile.guardianPinHash || profile.guardianPhone) {
          profile.setupCompleted = true;
        }
        saveDb(dataPath, db);
        if (process.platform === 'win32' && !options.skipWindowsSync && profile.guardianPinWindowsHash) {
          try {
            execFile('schtasks.exe', ['/run', '/tn', 'EscudoLivreWatchdog'], { windowsHide: true, timeout: 5000 }, () => {});
          } catch (_e) {}
        }
        return sendJson(res, 200, { ok: true, state: clientState(profile) });
      }

      if (pathname === '/api/guardian/test-alert' && req.method === 'POST') {
        const log = await dispatchAlert(
          profile,
          'test',
          `Teste do Modo Segurança Familiar do Escudo Livre! Olá ${profile.guardianName || 'Guardião'}, você receberá avisos automáticos aqui sempre que ${formatWhoLabel(profile)} tentar acessar ou pesquisar sites de apostas.`
        );
        saveDb(dataPath, db);
        return sendJson(res, 200, {
          ok: true,
          log,
          message: log.channels.length === 0
            ? 'Conecte o WhatsApp pelo botão "Conectar WhatsApp (QR Code)" acima e salve o número do familiar com DDD.'
            : log.delivered
            ? 'Mensagem de teste enviada com sucesso no WhatsApp do familiar!'
            : 'Não conseguimos entregar agora. Verifique se o WhatsApp está conectado e se o número com DDD está correto.',
          state: clientState(profile)
        });
      }

      if (pathname === '/api/panic-alert' && req.method === 'POST') {
        let log = null;
        if (profile.guardianNotifyOnPanic) {
          log = await dispatchAlert(
            profile,
            'panic',
            `${formatWhoLabel(profile)} acionou o Botão SOS agora porque está com forte vontade de apostar.`
          );
          saveDb(dataPath, db);
        }
        return sendJson(res, 200, { ok: true, log, state: clientState(profile) });
      }

      if (pathname === '/api/unlock/request' && req.method === 'POST') {
        const body = await readJsonBody(req);

        if (body.licenseCode || process.env.REQUIRE_LICENSE === 'true') {
          if (!body.licenseCode) {
            return sendJson(res, 402, {
              error: 'Informe sua Chave de Ativação (ESCUDO-XXXX-XXXX) para ativar a proteção.',
              code: 'LICENSE_REQUIRED'
            });
          }
          const act = activateLicenseOnDevice(db, body.licenseCode, profile.profileId, body.platform || 'app');
          if (!act.ok) {
            return sendJson(res, act.statusCode, { error: act.error });
          }
          profile.licenseCode = act.license.code;
        }

        if (profile.shieldMode === 'guardian') {
          if (!body.guardianPin || !verifyPin(body.guardianPin, profile.guardianPinHash)) {
            if (profile.guardianNotifyOnUnlock) {
              await dispatchAlert(
                profile,
                'unlock_denied',
                'AVISO: Houve uma tentativa de desbloquear a proteção do Escudo Livre com PIN incorreto.'
              );
              saveDb(dataPath, db);
            }
            return sendJson(res, 403, {
              error: 'PIN do guardião incorreto. Converse com seu guardião antes de tomar qualquer decisão.',
              code: 'INVALID_PIN'
            });
          }
          profile.unlockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
          if (profile.guardianNotifyOnUnlock) {
            await dispatchAlert(
              profile,
              'unlock_authorized',
              'Janela temporária de 15 minutos liberada com o PIN do Guardião.'
            );
          }
          saveDb(dataPath, db);
          return sendJson(res, 200, {
            ok: true,
            message: 'Liberação temporária de 15 minutos autorizada pelo guardião.',
            state: clientState(profile)
          });
        }

        if (profile.shieldMode === 'cooldown') {
          const hours = Number(profile.cooldownHours) || 24;
          profile.pendingUnlockAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
          if (profile.guardianNotifyOnUnlock) {
            await dispatchAlert(
              profile,
              'cooldown_started',
              `AVISO DE ESFRIAMENTO: Foi solicitado desbloqueio da proteção (espera de ${hours}h). Vale conversar com carinho para apoiar.`
            );
          }
          saveDb(dataPath, db);
          return sendJson(res, 200, {
            ok: true,
            message: `Período de esfriamento de ${hours} horas iniciado. Se a vontade passar, você pode cancelar a qualquer momento.`,
            state: clientState(profile)
          });
        }

        return sendJson(res, 200, {
          ok: true,
          message: 'Modo normal não exige desbloqueio.',
          state: clientState(profile)
        });
      }

      if (pathname === '/api/unlock/cancel' && req.method === 'POST') {
        profile.pendingUnlockAt = null;
        profile.unlockedUntil = null;
        profile.protectionActive = true;
        saveDb(dataPath, db);
        return sendJson(res, 200, {
          ok: true,
          message: 'Pedido de desbloqueio cancelado! Sua proteção continua firme.',
          state: clientState(profile)
        });
      }

      if (pathname === '/api/report' && req.method === 'POST') {
        const body = await readJsonBody(req);

        if (body.licenseCode || process.env.REQUIRE_LICENSE === 'true') {
          if (!body.licenseCode) {
            return sendJson(res, 402, {
              error: 'Informe sua Chave de Ativação (ESCUDO-XXXX-XXXX) para ativar a proteção.',
              code: 'LICENSE_REQUIRED'
            });
          }
          const act = activateLicenseOnDevice(db, body.licenseCode, profile.profileId, body.platform || 'app');
          if (!act.ok) {
            return sendJson(res, act.statusCode, { error: act.error });
          }
          profile.licenseCode = act.license.code;
        }
        const domain = detector.normalizeDomain(body.url || body.domain || '');
        if (!domain || !domain.includes('.')) {
          return sendJson(res, 400, { error: 'Informe um domínio ou link válido (ex: tigrinho777.vip).' });
        }

        const allowMatch = detector.matchesDomainList(domain, builtinBlocklist.allowlistDomains || []);
        if (allowMatch) {
          return sendJson(res, 400, {
            error: `O domínio "${domain}" faz parte da lista segura (${allowMatch}) e não pode ser bloqueado.`
          });
        }

        if (!profile.customBlockedDomains.includes(domain)) {
          profile.customBlockedDomains.unshift(domain);
        }

        const reportEntry = {
          id: crypto.randomUUID(),
          domain,
          category: String(body.category || 'Cassino Clandestino').slice(0, 60),
          notes: String(body.notes || '').trim().slice(0, 300),
          reportedAt: new Date().toISOString()
        };
        db.communityReports.unshift(reportEntry);
        db.communityReports = db.communityReports.slice(0, 1000);
        saveDb(dataPath, db);

        return sendJson(res, 201, {
          ok: true,
          message: `"${domain}" bloqueado imediatamente e adicionado à lista comunitária.`,
          report: reportEntry,
          state: clientState(profile)
        });
      }

      if (pathname === '/api/blocked-attempt' && req.method === 'POST') {
        const body = await readJsonBody(req);

        if (body.licenseCode || process.env.REQUIRE_LICENSE === 'true') {
          if (!body.licenseCode) {
            return sendJson(res, 402, {
              error: 'Informe sua Chave de Ativação (ESCUDO-XXXX-XXXX) para ativar a proteção.',
              code: 'LICENSE_REQUIRED'
            });
          }
          const act = activateLicenseOnDevice(db, body.licenseCode, profile.profileId, body.platform || 'app');
          if (!act.ok) {
            return sendJson(res, act.statusCode, { error: act.error });
          }
          profile.licenseCode = act.license.code;
        }
        const rawTarget = String(body.url || body.domain || '').trim();
        const domain = (rawTarget.includes('.') ? detector.normalizeDomain(rawTarget) : rawTarget.slice(0, 80)) || 'desconhecido';
        const entry = {
          id: crypto.randomUUID(),
          domain,
          source: String(body.source || 'web').slice(0, 30),
          score: Number(body.score) || 100,
          timestamp: new Date().toISOString()
        };
        profile.blockedAttempts.unshift(entry);
        profile.blockedAttempts = profile.blockedAttempts.slice(0, 500);

        const learnedDomains = [];
        const shouldAutoLearn = body.autoBlock === true || String(body.source || '').includes('visual-sentinel');
        if (shouldAutoLearn) {
          const candidates = [rawTarget, ...(Array.isArray(body.domains) ? body.domains : [])];
          for (const rawCand of candidates) {
            const sCand = String(rawCand || '').trim();
            if (!sCand.includes('.')) continue;
            const norm = detector.normalizeDomain(sCand);
            if (!norm || !norm.includes('.')) continue;
            const allowMatch = detector.matchesDomainList(norm, builtinBlocklist.allowlistDomains || []);
            if (allowMatch) continue;

            if (!profile.customBlockedDomains.includes(norm)) {
              profile.customBlockedDomains.unshift(norm);
              learnedDomains.push(norm);
            }

            const alreadyReported = db.communityReports.slice(0, 100).some((r) => r.domain === norm);
            if (!alreadyReported) {
              db.communityReports.unshift({
                id: crypto.randomUUID(),
                domain: norm,
                category: 'Auto-Bloqueio Visual',
                notes: 'Detectado e aprendido automaticamente pelo Sentinela Visual',
                reportedAt: new Date().toISOString()
              });
              db.communityReports = db.communityReports.slice(0, 1000);
            }
          }
        }

        if (profile.guardianNotifyOnAttempt && body.source !== 'detector-web') {
          const nowMs = Date.now();
          if (nowMs - (profile.lastAttemptAlertAt || 0) >= 5 * 60 * 1000) {
            profile.lastAttemptAlertAt = nowMs;
            const actionLabel = String(body.source || '').includes('busca')
              ? `pesquisou por sites de apostas agora (${domain})`
              : `tentou acessar um site de apostas agora (${domain})`;
            await dispatchAlert(
              profile,
              'blocked_attempt',
              `${formatWhoLabel(profile)} ${actionLabel}. O Escudo Livre bloqueou automaticamente.`
            );
          }
        }

        saveDb(dataPath, db);
        return sendJson(res, 201, { ok: true, entry, learnedDomains, total: profile.blockedAttempts.length });
      }

      if (pathname === '/api/tamper-alert' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const reason = String(body.reason || 'Tentativa de desinstalar ou desligar o Escudo Livre').trim().slice(0, 180);
        const platform = String(body.platform || 'dispositivo').trim().slice(0, 40);
        const source = String(body.source || 'anti-uninstall').trim().slice(0, 40);

        const entry = {
          id: crypto.randomUUID(),
          domain: 'tentativa-desinstalacao',
          source,
          score: 100,
          timestamp: new Date().toISOString()
        };
        profile.blockedAttempts.unshift(entry);
        profile.blockedAttempts = profile.blockedAttempts.slice(0, 500);

        let alerted = false;
        const nowMs = Date.now();
        if (nowMs - (profile.lastTamperAlertAt || 0) >= 60 * 1000) {
          profile.lastTamperAlertAt = nowMs;
          const msg = `🚨 ALERTA URGENTE: ${formatWhoLabel(profile)} tentou desinstalar ou desativar o Escudo Livre (${platform}). Motivo: ${reason}. A trava do PIN do Guardião bloqueou a tentativa.`;
          await dispatchAlert(profile, 'tamper_attempt', msg);
          alerted = true;
        }

        saveDb(dataPath, db);
        return sendJson(res, 201, { ok: true, alerted, entry });
      }

      if (pathname === '/api/heartbeat' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const platform =
          String(body.platform || 'dispositivo')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '')
            .slice(0, 32) || 'dispositivo';
        profile.deviceHeartbeats = profile.deviceHeartbeats || {};
        const prev = profile.deviceHeartbeats[platform];
        profile.deviceHeartbeats[platform] = {
          lastSeenAt: Date.now(),
          armed: body.armed !== false,
          vpnRunning: Boolean(body.vpnRunning),
          visualSentinelActive: Boolean(body.visualSentinelActive),
          version: String(body.version || '').trim().slice(0, 24),
          offlineAlertSent: false,
          lastOfflineAlertAt: prev ? (prev.lastOfflineAlertAt || 0) : 0
        };
        saveDb(dataPath, db);
        recordClientPresence(db, {
          deviceId: body.deviceId || '',
          profileId: profile.profileId,
          licenseCode: body.licenseCode || profile.licenseCode,
          buyerName: profile.userName || '',
          platform,
          userAgent: req.headers['user-agent'],
          version: body.version || '',
          vpnRunning: Boolean(body.vpnRunning),
          visualSentinelActive: Boolean(body.visualSentinelActive),
          source: 'heartbeat'
        });
        return sendJson(res, 200, {
          ok: true,
          serverTime: Date.now(),
          device: profile.deviceHeartbeats[platform]
        });
      }

      if (pathname === '/api/journal' && req.method === 'POST') {
        const body = await readJsonBody(req);

        if (body.licenseCode || process.env.REQUIRE_LICENSE === 'true') {
          if (!body.licenseCode) {
            return sendJson(res, 402, {
              error: 'Informe sua Chave de Ativação (ESCUDO-XXXX-XXXX) para ativar a proteção.',
              code: 'LICENSE_REQUIRED'
            });
          }
          const act = activateLicenseOnDevice(db, body.licenseCode, profile.profileId, body.platform || 'app');
          if (!act.ok) {
            return sendJson(res, act.statusCode, { error: act.error });
          }
          profile.licenseCode = act.license.code;
        }
        const entry = {
          id: crypto.randomUUID(),
          emotion: String(body.emotion || 'Ansiedade').slice(0, 50),
          trigger: String(body.trigger || 'Anúncio ou link').slice(0, 80),
          intensity: Math.min(5, Math.max(1, Number(body.intensity) || 3)),
          resisted: body.resisted !== false,
          notes: String(body.notes || '').trim().slice(0, 500),
          createdAt: new Date().toISOString()
        };
        profile.journal.unshift(entry);
        profile.journal = profile.journal.slice(0, 300);
        saveDb(dataPath, db);
        return sendJson(res, 201, { ok: true, entry, state: clientState(profile) });
      }

      // --- Loja, Checkout Mercado Pago / Kiwify, Licenças e Downloads ---
      if (pathname === '/api/store/config' && req.method === 'GET') {
        const priceBRL = Number(process.env.PRODUCT_PRICE_BRL) || 69.90;
        return sendJson(res, 200, {
          productName: 'Escudo Livre — Proteção PC + Celular (Android e iPhone)',
          priceBRL,
          mercadopagoConfigured: Boolean(process.env.MERCADOPAGO_ACCESS_TOKEN),
          kiwifyConfigured: Boolean(process.env.KIWIFY_WEBHOOK_TOKEN),
          commercialMode: process.env.COMMERCIAL_MODE === 'true'
        });
      }

      if (pathname === '/api/checkout/mercadopago' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const buyerName = String(body.buyerName || '').trim().slice(0, 80);
        const buyerEmail = String(body.buyerEmail || '').trim().toLowerCase().slice(0, 120);
        if (!buyerName || !buyerEmail || !buyerEmail.includes('@')) {
          return sendJson(res, 400, { error: 'Informe seu nome completo e um e-mail válido.' });
        }

        const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
        if (!accessToken) {
          return sendJson(res, 503, {
            error: 'Pagamento online ainda não configurado. Adicione MERCADOPAGO_ACCESS_TOKEN nas variáveis do servidor (Render → Environment).'
          });
        }

        const priceBRL = Number(process.env.PRODUCT_PRICE_BRL) || 69.90;
        const orderId = `ord-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
        const baseUrl = getPublicBaseUrl(req);

        db.orders = db.orders || {};
        db.orders[orderId] = {
          orderId,
          buyerName,
          email: buyerEmail,
          amountBRL: priceBRL,
          status: 'pending',
          licenseCode: null,
          preferenceId: null,
          createdAt: new Date().toISOString()
        };

        const prefPayload = {
          items: [
            {
              title: 'Cartada Final — Proteção Anti-Cassino (PC + Android + iPhone)',
              quantity: 1,
              currency_id: 'BRL',
              unit_price: priceBRL
            }
          ],
          payer: {
            name: buyerName,
            email: buyerEmail
          },
          external_reference: orderId,
          notification_url: `${baseUrl}/api/webhook/mercadopago`,
          back_urls: {
            success: `${baseUrl}/baixar?order=${orderId}`,
            pending: `${baseUrl}/baixar?order=${orderId}`,
            failure: `${baseUrl}/loja?erro=pagamento`
          },
          auto_return: 'approved'
        };

        const mpRes = await mpFetch('https://api.mercadopago.com/checkout/preferences', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${accessToken}`
          },
          body: JSON.stringify(prefPayload)
        });
        const mpData = await mpRes.json().catch(() => ({}));
        if (!mpRes.ok || (!mpData.init_point && !mpData.sandbox_init_point)) {
          return sendJson(res, 502, {
            error: mpData.message || 'Não foi possível criar o link de pagamento no Mercado Pago.'
          });
        }

        db.orders[orderId].preferenceId = mpData.id || null;
        saveDb(dataPath, db);
        return sendJson(res, 200, {
          ok: true,
          orderId,
          checkoutUrl: mpData.init_point || mpData.sandbox_init_point
        });
      }

      if (pathname === '/api/webhook/mercadopago' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const paymentId = String(
          (body && body.data && body.data.id) ||
          parsedUrl.searchParams.get('data.id') ||
          parsedUrl.searchParams.get('id') ||
          ''
        ).trim();

        const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
        if (!paymentId || !accessToken) {
          return sendJson(res, 200, { ok: true, ignored: true });
        }

        const payRes = await mpFetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
          headers: { 'Authorization': `Bearer ${accessToken}` }
        });
        const payment = await payRes.json().catch(() => ({}));
        if (!payRes.ok || payment.status !== 'approved') {
          return sendJson(res, 200, { ok: true, status: payment.status || 'pending' });
        }

        const extRef = String(payment.external_reference || '').trim();
        const existingOrder = extRef && db.orders ? db.orders[extRef] : null;
        const license = createOrGetLicenseForPayment(db, {
          paymentId: `mp:${payment.id || paymentId}`,
          provider: 'mercadopago',
          buyerName: (existingOrder && existingOrder.buyerName) || (payment.payer && payment.payer.first_name) || '',
          email: (existingOrder && existingOrder.email) || (payment.payer && payment.payer.email) || '',
          amountBRL: payment.transaction_amount || (existingOrder && existingOrder.amountBRL) || 69.90,
          maxDevices: 2
        });

        if (existingOrder) {
          existingOrder.status = 'paid';
          existingOrder.licenseCode = license.code;
          existingOrder.paymentId = String(payment.id || paymentId);
          existingOrder.paidAt = new Date().toISOString();
        }

        saveDb(dataPath, db);
        return sendJson(res, 200, { ok: true, licenseCode: license.code });
      }

      if (pathname === '/api/webhook/kiwify' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const expectedToken = process.env.KIWIFY_WEBHOOK_TOKEN ? String(process.env.KIWIFY_WEBHOOK_TOKEN) : '';
        if (expectedToken) {
          const providedToken = String(
            parsedUrl.searchParams.get('signature') ||
            parsedUrl.searchParams.get('token') ||
            req.headers['x-kiwify-token'] ||
            body.token ||
            ''
          ).trim();
          if (providedToken !== expectedToken) {
            return sendJson(res, 401, { error: 'Token Kiwify inválido.' });
          }
        }

        const orderStatus = String(body.order_status || (body.order && body.order.order_status) || '').toLowerCase();
        if (!['paid', 'approved', 'completed'].includes(orderStatus)) {
          return sendJson(res, 200, { ok: true, ignored: true, orderStatus });
        }

        const customer = body.Customer || body.customer || {};
        const paymentId = String(body.order_id || body.order_ref || crypto.randomUUID());
        const license = createOrGetLicenseForPayment(db, {
          paymentId: `kiwify:${paymentId}`,
          provider: 'kiwify',
          buyerName: customer.full_name || customer.name || '',
          email: customer.email || '',
          amountBRL: Number(body.Commissions && body.Commissions.charge_amount ? body.Commissions.charge_amount / 100 : (Number(process.env.PRODUCT_PRICE_BRL) || 69.90)),
          maxDevices: 2
        });
        saveDb(dataPath, db);
        return sendJson(res, 200, { ok: true, licenseCode: license.code });
      }

      // --- Webhook Cakto (gera chave na aprovação e PAUSA automaticamente no reembolso/chargeback) ---
      if (pathname === '/api/webhook/cakto' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const expectedSecret = String(process.env.CAKTO_WEBHOOK_SECRET || '').trim();
        if (expectedSecret) {
          const gotSecret = String(
            parsedUrl.searchParams.get('secret') ||
            req.headers['x-cakto-secret'] ||
            body.secret ||
            ''
          ).trim();
          if (gotSecret !== expectedSecret) {
            return sendJson(res, 401, { error: 'Secret Cakto inválido.' });
          }
        }

        const payloadData = (body && typeof body.data === 'object' && body.data) ? body.data : body;
        const rawEvent = String(
          body.event || body.type || payloadData.event || payloadData.status || ''
        ).toLowerCase().trim();
        const rawStatus = String(payloadData.status || body.status || '').toLowerCase().trim();
        const customer = payloadData.customer || payloadData.buyer || body.customer || {};
        const buyerEmail = String(customer.email || payloadData.email || body.email || '').trim().toLowerCase();
        const buyerName = String(customer.name || customer.full_name || payloadData.buyerName || '').trim();
        const orderRef = String(payloadData.id || payloadData.refId || payloadData.order_id || body.order_id || '').trim();
        const caktoPaymentId = orderRef ? `cakto:${orderRef}` : '';

        const isRefundOrCancel =
          rawEvent.includes('refund') ||
          rawEvent.includes('chargeback') ||
          rawEvent.includes('cancel') ||
          rawEvent.includes('dispute') ||
          rawStatus === 'refunded' ||
          rawStatus === 'chargedback' ||
          rawStatus === 'canceled' ||
          rawStatus === 'cancelled';

        if (isRefundOrCancel) {
          db.licenses = db.licenses || {};
          const revokedCodes = [];
          for (const lic of Object.values(db.licenses)) {
            if (!lic) continue;
            const matchById = caktoPaymentId && lic.paymentId === caktoPaymentId;
            const matchByEmail = buyerEmail && String(lic.email || '').trim().toLowerCase() === buyerEmail;
            if (matchById || matchByEmail) {
              lic.status = 'revoked';
              lic.revokedAt = new Date().toISOString();
              lic.revokedReason = rawEvent.includes('chargeback') ? 'Chargeback Cakto' : 'Reembolso Cakto';
              revokedCodes.push(lic.code);
            }
          }
          if (revokedCodes.length > 0) saveDb(dataPath, db);
          return sendJson(res, 200, { ok: true, action: 'revoked', revokedCodes, event: rawEvent || rawStatus });
        }

        const isApproved =
          rawEvent.includes('approved') ||
          rawEvent.includes('paid') ||
          rawStatus === 'paid' ||
          rawStatus === 'approved';

        if (!isApproved) {
          return sendJson(res, 200, { ok: true, ignored: true, event: rawEvent || rawStatus });
        }

        const rawAmount = Number(payloadData.amount || payloadData.baseAmount || body.amount || 0);
        const amountBRL = rawAmount > 0 ? (rawAmount > 500 ? rawAmount / 100 : rawAmount) : (Number(process.env.PRODUCT_PRICE_BRL) || 69.90);
        const license = createOrGetLicenseForPayment(db, {
          paymentId: caktoPaymentId || `cakto:${crypto.randomUUID()}`,
          provider: 'cakto',
          buyerName,
          email: buyerEmail,
          amountBRL,
          maxDevices: 2
        });
        saveDb(dataPath, db);
        return sendJson(res, 200, { ok: true, action: 'created', licenseCode: license.code });
      }

      if (pathname === '/api/order/status' && req.method === 'GET') {
        const orderId = String(parsedUrl.searchParams.get('order') || '').trim();
        const paymentId = String(parsedUrl.searchParams.get('payment_id') || parsedUrl.searchParams.get('collection_id') || '').trim();
        if (!orderId || !db.orders || !db.orders[orderId]) {
          return sendJson(res, 404, { error: 'Pedido não encontrado.' });
        }

        const order = db.orders[orderId];
        if (order.status !== 'paid' && paymentId && process.env.MERCADOPAGO_ACCESS_TOKEN) {
          try {
            const payRes = await mpFetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
              headers: { 'Authorization': `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}` }
            });
            const payment = await payRes.json().catch(() => ({}));
            if (payRes.ok && payment.status === 'approved') {
              const license = createOrGetLicenseForPayment(db, {
                paymentId: `mp:${payment.id || paymentId}`,
                provider: 'mercadopago',
                buyerName: order.buyerName,
                email: order.email,
                amountBRL: payment.transaction_amount || order.amountBRL,
                maxDevices: 2
              });
              order.status = 'paid';
              order.licenseCode = license.code;
              order.paymentId = String(payment.id || paymentId);
              order.paidAt = new Date().toISOString();
              saveDb(dataPath, db);
            }
          } catch (_err) {}
        }

        const baseUrl = getPublicBaseUrl(req);
        const paid = order.status === 'paid' && Boolean(order.licenseCode);
        return sendJson(res, 200, {
          ok: true,
          orderId: order.orderId,
          status: order.status,
          paid,
          licenseCode: paid ? order.licenseCode : null,
          buyerName: order.buyerName,
          email: order.email,
          downloads: paid ? buildDownloadLinks(baseUrl, order.licenseCode, profile.profileId) : null
        });
      }

      if (pathname === '/api/trial/check' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const isLocalHost = isLocalHostname(req.headers['x-forwarded-host'] || req.headers.host);
        const devId = body.deviceId || (isLocalHost ? getLocalMachineDeviceId() : profile.profileId);
        const plat = body.platform || (isLocalHost ? 'windows' : 'app');
        await syncLocalPcLicenseWithRemote(req, devId, plat, body.licenseCode || profile.licenseCode, Boolean(body.forceRemoteCheck));
        const trial = evaluateTrialForDevice(db, devId, plat, {
          licenseCode: body.licenseCode || profile.licenseCode,
          checkLocalTamper: Boolean(body.checkLocalTamper)
        });
        if (trial.dbChanged) saveDb(dataPath, db);
        recordClientPresence(db, {
          deviceId: devId,
          profileId: profile.profileId,
          licenseCode: (trial && trial.licenseCode) || body.licenseCode || profile.licenseCode,
          buyerName: profile.userName || '',
          platform: plat,
          userAgent: req.headers['user-agent'],
          source: 'trial-check'
        });
        return sendJson(res, 200, trial);
      }

      if (pathname === '/api/license/validate' && req.method === 'GET') {
        const code = normalizeLicenseCode(parsedUrl.searchParams.get('code') || '');
        const license = code && db.licenses ? db.licenses[code] : null;
        if (!license) {
          return sendJson(res, 404, { valid: false, error: 'Chave de ativação não encontrada.' });
        }
        const valid = license.status === 'active';
        if (valid) {
          recordClientPresence(db, {
            deviceId: parsedUrl.searchParams.get('deviceId') || '',
            profileId: profile.profileId,
            licenseCode: license.code,
            buyerName: license.buyerName || '',
            platform: parsedUrl.searchParams.get('platform') || '',
            userAgent: req.headers['user-agent'],
            source: 'license-validate'
          });
        }
        const usedDevices = (license.devices || []).length;
        const maxDevices = license.maxDevices || 2;
        const baseUrl = getPublicBaseUrl(req);
        return sendJson(res, valid ? 200 : 403, {
          ok: valid,
          valid,
          status: license.status,
          code: license.code,
          buyerName: license.buyerName,
          maxDevices,
          usedDevices,
          remainingSlots: Math.max(0, maxDevices - usedDevices),
          downloads: valid ? buildDownloadLinks(baseUrl, license.code, profile.profileId) : null,
          error: valid ? undefined : 'Esta chave de ativação foi revogada.'
        });
      }

      if (pathname === '/api/license/activate' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const isLocalHost = isLocalHostname(req.headers['x-forwarded-host'] || req.headers.host);
        const targetDeviceId = body.deviceId || (isLocalHost ? getLocalMachineDeviceId() : profile.profileId);
        const targetPlatform = body.platform || (isLocalHost ? 'windows' : 'app');
        const normalizedInputCode = normalizeLicenseCode(body.code || '');

        // Em PC local instalado, valida a chave diretamente contra o servidor central (Render/ADM)
        if (shouldSyncLicenseRemotely(req) && normalizedInputCode) {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 7000);
            const remoteRes = await remoteFetch(`${remoteLicenseServer}/api/license/activate`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                code: normalizedInputCode,
                deviceId: targetDeviceId,
                platform: targetPlatform
              }),
              signal: controller.signal
            });
            clearTimeout(timer);
            const remoteJson = await remoteRes.json().catch(() => ({}));
            if (!remoteRes.ok || !remoteJson.valid) {
              return sendJson(res, remoteRes.status || 403, {
                valid: false,
                error: remoteJson.error || 'Chave inválida, pausada ou atingiu o limite de aparelhos.'
              });
            }
            // Sincroniza chave validada no cache local do PC
            db.licenses = db.licenses || {};
            db.licenses[normalizedInputCode] = {
              code: normalizedInputCode,
              paymentId: `remote:${normalizedInputCode}`,
              provider: 'cakto',
              buyerName: (remoteJson.license && remoteJson.license.buyerName) || '',
              email: '',
              amountBRL: 69.90,
              maxDevices: (remoteJson.license && remoteJson.license.maxDevices) || 2,
              status: 'active',
              revokedAt: null,
              revokedReason: '',
              createdAt: new Date().toISOString(),
              lastCheckAt: new Date().toISOString(),
              devices: [{ deviceId: targetDeviceId, platform: targetPlatform, activatedAt: new Date().toISOString() }]
            };
          } catch (_err) {
            // Se o PC estiver sem internet, cai para validacao local se existir no db
          }
        }

        const result = activateLicenseOnDevice(db, body.code, targetDeviceId, targetPlatform);
        if (!result.ok) {
          return sendJson(res, result.statusCode, { valid: false, error: result.error });
        }
        const lic = result.license;
        profile.licenseCode = lic.code;
        if (db.trials && db.trials[targetDeviceId]) {
          db.trials[targetDeviceId].tampered = false;
        }
        updateLocalClockIntegrity(db);
        const trial = evaluateTrialForDevice(db, targetDeviceId, targetPlatform, {
          licenseCode: lic.code
        });
        saveDb(dataPath, db);
        const baseUrl = getPublicBaseUrl(req);
        return sendJson(res, 200, {
          ok: true,
          valid: true,
          license: {
            code: lic.code,
            buyerName: lic.buyerName,
            maxDevices: lic.maxDevices,
            usedDevices: lic.devices.length,
            status: lic.status
          },
          trial,
          downloads: buildDownloadLinks(baseUrl, lic.code, profile.profileId)
        });
      }

      if (
        (pathname === '/api/download/pc' ||
          pathname === '/api/download/EscudoLivre-Instalador-PC.exe' ||
          pathname === '/api/download/android' ||
          pathname === '/api/download/EscudoLivre-Android.apk') &&
        req.method === 'GET'
      ) {
        const isPc = pathname === '/api/download/pc' || pathname === '/api/download/EscudoLivre-Instalador-PC.exe';
        const keyParam = normalizeLicenseCode(parsedUrl.searchParams.get('key') || '');
        const isLocalOwner = isLocalHostname(req.headers['x-forwarded-host'] || req.headers.host);
        const license = keyParam && db.licenses ? db.licenses[keyParam] : null;

        if (!isLocalOwner && (!license || license.status !== 'active')) {
          return sendJson(res, 403, { error: 'Chave de ativação válida obrigatória para baixar.' });
        }

        const filename = isPc ? 'EscudoLivre-Instalador-PC.exe' : 'EscudoLivre-Android.apk';
        const localDownloadPath = path.join(__dirname, 'downloads', filename);
        if (fs.existsSync(localDownloadPath)) {
          const stat = fs.statSync(localDownloadPath);
          res.writeHead(200, {
            'Content-Type': isPc ? 'application/vnd.microsoft.portable-executable' : 'application/vnd.android.package-archive',
            'Content-Disposition': `attachment; filename="${filename}"`,
            'Content-Length': stat.size
          });
          fs.createReadStream(localDownloadPath).pipe(res);
          return;
        }

        const redirectUrl = isPc
          ? (process.env.PC_DOWNLOAD_URL || 'https://github.com/nielvendas7-png/escudo-livre/releases/latest/download/EscudoLivre-Instalador-PC.exe')
          : (process.env.ANDROID_DOWNLOAD_URL || 'https://github.com/nielvendas7-png/escudo-livre/releases/latest/download/EscudoLivre-Android.apk');
        res.writeHead(302, { Location: redirectUrl });
        res.end();
        return;
      }

      // --- Painel Admin (Vendas e Licenças) ---
      if (pathname.startsWith('/api/admin/')) {
        if (!isAdminAuthorized(req)) {
          return sendJson(res, 401, { error: 'Acesso administrativo negado. Informe a senha ADMIN_SECRET.' });
        }

        if (pathname === '/api/admin/summary' && req.method === 'GET') {
          const onlineSnap = buildOnlineSnapshot(db, Date.now());
          const licenses = Object.values(db.licenses || {})
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
            .map((l) => Object.assign({}, l, {
              isOnline: onlineSnap.onlineLicenseCodes.has(l.code),
              onlineDevicesCount: onlineSnap.onlineLicenseDeviceCounts[l.code] || 0
            }));
          const activeLicenses = licenses.filter((l) => l.status === 'active');
          const revokedLicenses = licenses.filter((l) => l.status !== 'active');
          const totalRevenueBRL = Number(activeLicenses.reduce((acc, l) => acc + (Number(l.amountBRL) || 0), 0).toFixed(2));
          const totalDevicesActivated = licenses.reduce((acc, l) => acc + ((l.devices && l.devices.length) || 0), 0);
          const orders = Object.values(db.orders || {}).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 50);

          return sendJson(res, 200, {
            ok: true,
            serverTime: new Date().toISOString(),
            stats: {
              onlineNow: onlineSnap.onlineNow,
              onlineByPlatform: onlineSnap.onlineByPlatform,
              totalLicenses: licenses.length,
              activeLicenses: activeLicenses.length,
              revokedLicenses: revokedLicenses.length,
              totalRevenueBRL,
              totalDevicesActivated
            },
            onlineUsers: onlineSnap.onlineUsers,
            licenses,
            orders
          });
        }

        if (pathname === '/api/admin/licenses/create' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const license = createOrGetLicenseForPayment(db, {
            paymentId: `manual-${crypto.randomUUID()}`,
            provider: body.provider || 'manual',
            buyerName: body.buyerName || '',
            email: body.email || '',
            amountBRL: body.amountBRL !== undefined ? Number(body.amountBRL) : (Number(process.env.PRODUCT_PRICE_BRL) || 69.90),
            maxDevices: body.maxDevices !== undefined ? Number(body.maxDevices) : 2,
            notes: body.notes || ''
          });
          saveDb(dataPath, db);
          return sendJson(res, 201, { ok: true, license });
        }

        if (pathname === '/api/admin/licenses/revoke' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const code = normalizeLicenseCode(body.code || '');
          const license = code && db.licenses ? db.licenses[code] : null;
          if (!license) {
            return sendJson(res, 404, { error: 'Chave não encontrada.' });
          }
          if (body.status === 'active') {
            license.status = 'active';
            license.revokedAt = null;
            license.revokedReason = '';
          } else {
            license.status = 'revoked';
            license.revokedAt = new Date().toISOString();
            license.revokedReason = String(body.reason || 'Pausada no ADM (reembolso Cakto)').slice(0, 140);
          }
          saveDb(dataPath, db);
          return sendJson(res, 200, { ok: true, license });
        }
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'Endpoint não encontrado.' });
      }

      // --- Politica de Privacidade oficial (Google Play Store + Meta Ads + LGPD) ---
      if ((pathname === '/privacidade' || pathname === '/politica-de-privacidade') && req.method === 'GET') {
        const privacyHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Política de Privacidade — Cartada Final</title>
  <style>
    body{font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#eaeaea;color:#131617;margin:0;padding:28px 18px;line-height:1.6}
    main{max-width:780px;margin:0 auto;background:#fff;border:1px solid #d8d8d8;border-radius:14px;padding:30px 26px;box-shadow:0 12px 30px rgba(19,22,23,.08)}
    h1{margin:0 0 8px;font-size:1.75rem;color:#131617}
    h2{margin:24px 0 8px;font-size:1.1rem;color:#146c5e}
    p,li{font-size:.95rem;color:#2b3134}
    ul{padding-left:20px}
    .badge{display:inline-block;background:#6fc414;color:#131617;font-weight:700;font-size:.78rem;padding:4px 10px;border-radius:999px;margin-bottom:12px}
    .back{display:inline-block;margin-top:20px;color:#146c5e;font-weight:700;text-decoration:none}
  </style>
</head>
<body>
  <main>
    <span class="badge">LGPD · Google Play · Transparência Total</span>
    <h1>Política de Privacidade — Cartada Final</h1>
    <p><strong>Responsável:</strong> ${DEVELOPER_NAME} · <strong>Versão:</strong> ${APP_VERSION}</p>
    <p>O aplicativo e software <strong>Cartada Final</strong> foi desenvolvido exclusivamente para bloquear o acesso a sites e aplicativos de apostas online e apoiar o usuário e sua família na proteção digital diária.</p>

    <h2>1. Filtro VPN Local (VpnService no Android e Filtro DNS no PC)</h2>
    <p>O serviço de VPN local intercepta apenas consultas DNS dentro do próprio aparelho para bloquear domínios de apostas e cassinos online. <strong>Não redirecionamos seu tráfego de internet para servidores externos</strong> e não vendemos nem compartilhamos histórico de navegação.</p>

    <h2>2. Sentinela Visual 100% em Memória RAM Local</h2>
    <p>Quando ativada pelo usuário, a Sentinela Visual realiza reconhecimento óptico de texto (OCR) <strong>100% offline dentro do aparelho</strong> apenas para identificar interfaces de cassinos clandestinos ou tentativas de desinstalação protegidas pelo PIN do Guardião.</p>
    <ul>
      <li><strong>Nenhuma captura de tela, imagem ou vídeo é gravada em disco.</strong></li>
      <li><strong>Nenhuma imagem da tela é enviada para servidores externos ou terceiros.</strong></li>
      <li>Cada quadro analisado é descartado imediatamente da memória RAM após a verificação.</li>
    </ul>

    <h2>3. Dados de Licença e Modo Guardião (Opcionais)</h2>
    <p>Armazenamos apenas os dados estritamente necessários fornecidos pelo próprio usuário para validação da chave de licença adquirida pela Cakto (limite de dispositivos) e, quando o Modo Guardião é ativado voluntariamente, o número/contato do familiar escolhido para receber avisos de tentativa ou sabotagem.</p>

    <h2>4. Seus Direitos (LGPD) e Exclusão de Dados</h2>
    <p>Você pode solicitar esclarecimentos ou a exclusão completa dos dados de perfil e licença a qualquer momento entrando em contato pelo nosso suporte oficial no WhatsApp: <strong>(37) 99137-7565</strong>.</p>

    <a class="back" href="/">← Voltar para a página inicial</a>
  </main>
</body>
</html>`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(privacyHtml);
        return;
      }

      // --- Shared Detector script for Browser ---
      if (pathname === '/shared/detector.js' && req.method === 'GET') {
        const filePath = path.join(ROOT_DIR, 'shared', 'detector.js');
        const content = fs.readFileSync(filePath);
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(content);
        return;
      }

      // --- Static Files (PWA Frontend + Loja Comercial + Portal Download + Admin) ---
      let relPath = pathname;
      if (pathname === '/') {
        const useCommercialHome = process.env.COMMERCIAL_MODE === 'true' && !isLocalHostname(req.headers['x-forwarded-host'] || req.headers.host);
        relPath = useCommercialHome ? '/loja.html' : '/index.html';
      } else if (pathname === '/loja') {
        relPath = '/loja.html';
      } else if (pathname === '/baixar') {
        relPath = '/baixar.html';
      } else if (pathname === '/admin') {
        relPath = '/admin.html';
      } else if (pathname === '/app') {
        relPath = '/index.html';
      }
      relPath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
      let fullPath = path.join(PUBLIC_DIR, relPath);

      if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        fullPath = path.join(PUBLIC_DIR, 'index.html');
      }

      const ext = path.extname(fullPath).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      const content = fs.readFileSync(fullPath);
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store, no-cache, must-revalidate'
      });
      res.end(content);
    } catch (err) {
      console.error('[Escudo Livre] Erro na requisição:', err);
      sendJson(res, 400, { error: err.message || 'Erro interno no servidor' });
    }
  });

  server.on('close', () => {
    clearInterval(heartbeatTimer);
  });

  return server;
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3845;
  const HOST = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : undefined); // No Render escuta em 0.0.0.0; local aceita IPv6 (::1) e IPv4 (127.0.0.1)
  const server = createServer();
  const onListening = () => {
    console.log('');
    console.log('==============================================================');
    console.log('  ESCUDO LIVRE v1.2 - Proteção contra Cassinos e Recaídas');
    console.log('==============================================================');
    console.log(`  App Web / PWA local : http://127.0.0.1:${PORT} (ou http://localhost:${PORT})`);
    console.log(`  API de Bloqueio     : http://127.0.0.1:${PORT}/api/blocklist`);
    console.log('  Pressione Ctrl+C para encerrar.');
    console.log('');
  };
  if (HOST) server.listen(PORT, HOST, onListening);
  else server.listen(PORT, onListening);
}

module.exports = {
  createServer,
  hashPin,
  verifyPin,
  isInHighRiskWindow,
  sanitizeProfileId
};
