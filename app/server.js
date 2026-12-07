'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const detector = require('../shared/detector.js');
const builtinBlocklist = require('../shared/blocklist.json');
const blocklistLoader = require('../shared/blocklist-loader.js');
const dnsCodec = require('../shared/dns-codec.js');
const { createWhatsAppBridge } = require('./whatsapp-bridge.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DATA_PATH = path.join(__dirname, 'data', 'db.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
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
    alertLogs: []
  };
}

function createDefaultDb() {
  return {
    version: 2,
    communityReports: [],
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
        return Object.assign(createDefaultDb(), parsed);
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
  fs.writeFileSync(dataPath, JSON.stringify(db, null, 2), 'utf8');
}

function getOrCreateProfile(db, profileId) {
  const id = sanitizeProfileId(profileId);
  if (!db.profiles[id]) {
    db.profiles[id] = createDefaultProfile(id);
  } else {
    // Garante campos novos em perfis antigos
    const base = createDefaultProfile(id);
    db.profiles[id] = Object.assign(base, db.profiles[id], {
      highRiskSchedule: Object.assign(base.highRiskSchedule, db.profiles[id].highRiskSchedule || {})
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

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Escudo-Profile'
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
  const dohCache = new Map(); // key: "domain:qtype" -> { buf, expiresAt }
  const dohBlockDedup = new Map(); // key: "profileId:domain" -> timestamp

  // Reconecta automaticamente o WhatsApp no boot se o QR Code ja foi escaneado anteriormente
  if (options.autoStartWhatsapp !== false && waBridge.hasSavedSession()) {
    waBridge.start().catch(() => {});
  }

  const dispatchAlert = (prof, ev, msg) => dispatchGuardianAlert(prof, ev, msg, { waBridge });
  const clientState = (prof) => sanitizeStateForClient(db, prof, waBridge);

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Escudo-Profile'
      });
      res.end();
      return;
    }

    const rawProfileId = req.headers['x-escudo-profile'] || parsedUrl.searchParams.get('profile') || 'default';
    let profile = getOrCreateProfile(db, rawProfileId);

    // Se a chamada veio de servico local do PC ou app Android sem perfil especifico
    // e o perfil 'default' nao tem WhatsApp configurado, sincroniza com o perfil ativo que tem Guardiao configurado
    if (
      rawProfileId === 'default' &&
      !profile.guardianPhone &&
      (pathname === '/api/blocked-attempt' || pathname === '/api/analyze-screen' || pathname === '/api/panic-alert')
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

        if (domain && !isSelfOrCore && dohProfile.protectionActive) {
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

      // --- Perfil Nativo Apple iOS (.mobileconfig) para iPhone / iPad ---
      if (pathname === '/api/ios-profile.mobileconfig' && req.method === 'GET') {
        const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3845').split(',')[0].trim();
        const xml = dnsCodec.buildIosMobileConfig({
          host: forwardedHost,
          profileId: profile.profileId
        });
        res.writeHead(200, {
          'Content-Type': 'application/x-apple-aspen-config; charset=utf-8',
          'Content-Disposition': 'attachment; filename="escudo-livre-iphone.mobileconfig"',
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
          version: '1.2.0',
          profilesCount: Object.keys(db.profiles).length,
          communityReportsCount: db.communityReports.length,
          megaBlocklistCount: blocklistLoader.getMegaBlocklistSet().size,
          whatsappStatus: waBridge.getStatus().status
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
        saveDb(dataPath, db);
        return sendJson(res, 200, clientState(profile));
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
        return sendJson(res, 200, {
          ok: true,
          message: 'Escudo ativado! A partir de agora a proteção assume o controle automaticamente.',
          state: clientState(profile)
        });
      }

      if (pathname === '/api/profile' && req.method === 'POST') {
        const body = await readJsonBody(req);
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
        saveDb(dataPath, db);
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
        return sendJson(res, 201, { ok: true, entry, total: profile.blockedAttempts.length });
      }

      if (pathname === '/api/journal' && req.method === 'POST') {
        const body = await readJsonBody(req);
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

      // --- Shared Detector script for Browser ---
      if (pathname === '/shared/detector.js' && req.method === 'GET') {
        const filePath = path.join(ROOT_DIR, 'shared', 'detector.js');
        const content = fs.readFileSync(filePath);
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(content);
        return;
      }

      // --- Static Files (PWA Frontend) ---
      let relPath = pathname === '/' ? '/index.html' : pathname;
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
