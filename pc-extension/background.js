'use strict';

importScripts('detector.js');

const DEFAULT_SERVER_URL = 'http://localhost:3845';
let cachedConfig = null;
let builtinData = { domains: [], allowlistDomains: [] };
const recentlyHandledTabs = new Map();

const TAMPER_URL_PATTERNS = [
  /^chrome:\/\/extensions/i,
  /^edge:\/\/extensions/i,
  /^brave:\/\/extensions/i,
  /^opera:\/\/extensions/i,
  /^vivaldi:\/\/extensions/i,
  /^chrome:\/\/settings\/security/i,
  /^edge:\/\/settings\/privacy/i
];

async function loadBuiltinData() {
  if (builtinData.domains.length > 0) return builtinData;
  try {
    const res = await fetch(chrome.runtime.getURL('blocklist.json'));
    builtinData = await res.json();
  } catch (err) {
    console.error('[Escudo Livre Ext] Falha ao ler blocklist.json:', err);
  }
  return builtinData;
}

async function getConfig() {
  if (cachedConfig) return cachedConfig;
  const defaults = {
    protectionActive: true,
    antiTamperEnabled: false,
    blockSearchQueries: true,
    closeTabOnBlock: true,
    serverUrl: DEFAULT_SERVER_URL,
    profileId: 'default',
    personalReason: 'Quero recuperar minha paz mental e construir meu futuro longe das apostas.',
    customDomains: [],
    syncedDomains: [],
    blockedCount: 0,
    cooldownHours: 24,
    pendingDisableAt: null,
    highRiskSchedule: { enabled: true, startHour: 22, endHour: 6, weekendsAllDay: false, strictThreshold: 35 }
  };
  const stored = await chrome.storage.local.get(defaults);
  cachedConfig = stored;
  return stored;
}

async function saveConfig(partial) {
  const current = await getConfig();
  cachedConfig = Object.assign({}, current, partial);
  await chrome.storage.local.set(partial);
  return cachedConfig;
}

function isInHighRiskWindow(schedule) {
  if (!schedule || !schedule.enabled) return false;
  const now = new Date();
  const day = now.getDay();
  if (schedule.weekendsAllDay && (day === 0 || day === 6)) return true;
  const hour = now.getHours();
  const start = Number(schedule.startHour ?? 22);
  const end = Number(schedule.endHour ?? 6);
  if (start === end) return true;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

async function getAllBlockedDomains() {
  const builtin = await loadBuiltinData();
  const cfg = await getConfig();
  return Array.from(
    new Set([
      ...(builtin.domains || []),
      ...(cfg.syncedDomains || []),
      ...(cfg.customDomains || [])
    ])
  );
}

function buildHeaders(cfg) {
  return {
    'Content-Type': 'application/json',
    'X-Escudo-Profile': cfg.profileId || 'default'
  };
}

function checkIncognitoPermission() {
  return new Promise((resolve) => {
    if (chrome.extension && typeof chrome.extension.isAllowedIncognitoAccess === 'function') {
      chrome.extension.isAllowedIncognitoAccess((allowed) => resolve(Boolean(allowed)));
    } else {
      resolve(false);
    }
  });
}

async function syncWithServer() {
  const cfg = await getConfig();
  if (!cfg.serverUrl) return false;
  const base = cfg.serverUrl.replace(/\/$/, '');
  try {
    const res = await fetch(`${base}/api/blocklist`, {
      cache: 'no-store',
      headers: { 'X-Escudo-Profile': cfg.profileId || 'default' }
    });
    if (!res.ok) return false;
    const data = await res.json();
    if (Array.isArray(data.domains)) {
      await saveConfig({ syncedDomains: data.domains });
    }
    const stateRes = await fetch(`${base}/api/state`, {
      cache: 'no-store',
      headers: { 'X-Escudo-Profile': cfg.profileId || 'default' }
    });
    if (stateRes.ok) {
      const stateData = await stateRes.json();
      const updates = {};
      if (stateData.personalReason) updates.personalReason = stateData.personalReason;
      if (stateData.highRiskSchedule) updates.highRiskSchedule = stateData.highRiskSchedule;
      if (stateData.soberSince) updates.soberSince = stateData.soberSince;
      if (stateData.dailySpendBRL !== undefined) updates.dailySpendBRL = stateData.dailySpendBRL;
      if (stateData.guardianName !== undefined) updates.guardianName = stateData.guardianName;
      if (stateData.guardianPhone !== undefined) updates.guardianPhone = stateData.guardianPhone;
      if (Object.keys(updates).length > 0) await saveConfig(updates);
    }
    return true;
  } catch (_err) {
    return false;
  }
}

async function notifyServerAttempt(domain, score, sourceLabel) {
  const cfg = await getConfig();
  if (!cfg.serverUrl) return;
  try {
    await fetch(`${cfg.serverUrl.replace(/\/$/, '')}/api/blocked-attempt`, {
      method: 'POST',
      headers: buildHeaders(cfg),
      body: JSON.stringify({ domain, score, source: sourceLabel || 'extensao-pc' })
    });
  } catch (_err) {}
}

/**
 * Congela a pagina, FECHA a aba do cassino (para impedir botao Voltar e beforeunload)
 * e abre a tela acolhedora de respiracao em uma nova aba limpa.
 */
async function enforceBlockOnTab(tabId, analysis, sourceLabel) {
  const now = Date.now();
  const lastAt = recentlyHandledTabs.get(tabId) || 0;
  if (now - lastAt < 1500) return;
  recentlyHandledTabs.set(tabId, now);

  const reasonText = (analysis.reasons && analysis.reasons[0]) || 'Cassino ou site de apostas detectado';

  // 1. Congela imediatamente o DOM da pagina do cassino
  try {
    chrome.tabs.sendMessage(tabId, { type: 'FREEZE_PAGE', reason: reasonText }).catch(() => {});
  } catch (_err) {}

  const cfg = await getConfig();
  const nextCount = (cfg.blockedCount || 0) + 1;
  await saveConfig({ blockedCount: nextCount });
  notifyServerAttempt(analysis.domain, analysis.score, sourceLabel);

  const params = new URLSearchParams({
    domain: analysis.domain || '',
    score: String(analysis.score || 100),
    reason: reasonText
  });
  const targetUrl = chrome.runtime.getURL(`blocked.html?${params.toString()}`);

  // 2. Abre a tela de respiracao na mesma janela e FECHA a aba do cassino imediatamente
  try {
    let windowId;
    try {
      const tabInfo = await chrome.tabs.get(tabId);
      windowId = tabInfo.windowId;
    } catch (_err) {}

    if (cfg.closeTabOnBlock !== false) {
      // Cria a aba de intervencao antes de remover a aba do cassino (assim nunca fecha a janela inteira por acidente)
      await chrome.tabs.create({ url: targetUrl, windowId, active: true });
      await chrome.tabs.remove(tabId);
    } else {
      await chrome.tabs.update(tabId, { url: targetUrl });
    }
  } catch (_err) {
    // Fallback caso tabs.remove falhe
    try {
      await chrome.tabs.update(tabId, { url: targetUrl });
    } catch (_e2) {}
  }
}

async function evaluateNavigation(tabId, url, extra = {}) {
  if (!url) return { blocked: false };
  if (url.startsWith('chrome-extension://') || url.startsWith('extension://')) return { blocked: false };

  const cfg = await getConfig();
  if (!cfg.protectionActive) return { blocked: false };

  // 1. Protecao Anti-Sabotagem
  if (cfg.antiTamperEnabled && TAMPER_URL_PATTERNS.some((pat) => pat.test(url))) {
    const analysis = {
      domain: 'configurações-extensão',
      score: 100,
      reasons: ['Proteção Anti-Sabotagem ativa: tentativa de alterar ou desativar o bloqueador durante a trava.']
    };
    await enforceBlockOnTab(tabId, analysis, extra.incognito ? 'anti-sabotagem-anonima' : 'anti-sabotagem');
    return { blocked: true, reason: analysis.reasons[0] };
  }

  if (!/^https?:\/\//i.test(url)) return { blocked: false };

  const builtin = await loadBuiltinData();
  const blocklist = await getAllBlockedDomains();
  const highRiskNow = isInHighRiskWindow(cfg.highRiskSchedule);
  const threshold = highRiskNow ? (Number(cfg.highRiskSchedule?.strictThreshold) || 35) : 50;

  const analysis = self.EscudoDetector.analyzeTarget({
    url,
    title: extra.title || '',
    pageText: extra.pageText || '',
    blocklist,
    allowlist: builtin.allowlistDomains || [],
    threshold,
    checkSearchQueries: cfg.blockSearchQueries !== false
  });

  if (analysis.blocked) {
    const src = analysis.matchedRule === 'search-query'
      ? (extra.incognito ? 'busca-anonima' : 'busca-google')
      : (extra.incognito ? 'extensao-anonima' : 'extensao-pc');
    await enforceBlockOnTab(tabId, analysis, src);
    return { blocked: true, reason: analysis.reasons[0] };
  }

  return { blocked: false };
}

chrome.runtime.onInstalled.addListener(() => {
  loadBuiltinData();
  syncWithServer();
  chrome.alarms.create('escudoSync', { periodInMinutes: 15 });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'escudoSync') {
    syncWithServer();
  }
});

async function handleNavEvent(details) {
  if (details.frameId !== 0) return;
  let incognito = false;
  try {
    const tab = await chrome.tabs.get(details.tabId);
    incognito = Boolean(tab && tab.incognito);
  } catch (_err) {}
  evaluateNavigation(details.tabId, details.url, { incognito });
}

chrome.webNavigation.onBeforeNavigate.addListener(handleNavEvent);
chrome.webNavigation.onCommitted.addListener(handleNavEvent);
chrome.webNavigation.onHistoryStateUpdated.addListener(handleNavEvent);

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    evaluateNavigation(tabId, changeInfo.url, { incognito: Boolean(tab && tab.incognito) });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  recentlyHandledTabs.delete(tabId);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message.type === 'SCAN_PAGE' && sender.tab && sender.tab.id) {
      const res = await evaluateNavigation(sender.tab.id, message.url, {
        title: message.title,
        pageText: message.pageText,
        incognito: Boolean(sender.tab.incognito)
      });
      sendResponse(res);
      return;
    }

    if (message.type === 'GET_STATUS') {
      const cfg = await getConfig();
      const domains = await getAllBlockedDomains();
      const incognitoAllowed = await checkIncognitoPermission();
      sendResponse({
        ok: true,
        config: cfg,
        totalDomains: domains.length,
        highRiskNow: isInHighRiskWindow(cfg.highRiskSchedule),
        incognitoAllowed,
        extensionId: chrome.runtime.id
      });
      return;
    }

    if (message.type === 'ENABLE_ANTI_TAMPER') {
      await saveConfig({ antiTamperEnabled: true });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === 'SAVE_SYNC_SETTINGS') {
      const url = String(message.serverUrl || '').trim();
      const profileId = String(message.profileId || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'default';
      if (url && !/^https?:\/\//i.test(url)) {
        sendResponse({ ok: false, error: 'URL do servidor deve começar com http:// ou https://' });
        return;
      }
      await saveConfig({
        serverUrl: url || DEFAULT_SERVER_URL,
        profileId
      });
      const synced = await syncWithServer();
      const domains = await getAllBlockedDomains();
      sendResponse({ ok: true, synced, totalDomains: domains.length });
      return;
    }

    if (message.type === 'REPORT_DOMAIN') {
      const domain = self.EscudoDetector.normalizeDomain(message.url || message.domain || '');
      if (!domain) {
        sendResponse({ ok: false, error: 'Domínio inválido' });
        return;
      }
      const cfg = await getConfig();
      const updated = Array.from(new Set([domain, ...(cfg.customDomains || [])]));
      await saveConfig({ customDomains: updated });

      try {
        await fetch(`${cfg.serverUrl.replace(/\/$/, '')}/api/report`, {
          method: 'POST',
          headers: buildHeaders(cfg),
          body: JSON.stringify({ url: domain, category: 'Denúncia via Extensão PC' })
        });
      } catch (_err) {}

      if (message.tabId) {
        await enforceBlockOnTab(message.tabId, {
          domain,
          score: 100,
          reasons: ['Bloqueado por você via denúncia rápida']
        });
      }
      sendResponse({ ok: true, domain });
      return;
    }

    if (message.type === 'REQUEST_DISABLE') {
      const cfg = await getConfig();
      const now = Date.now();
      if (cfg.pendingDisableAt && cfg.pendingDisableAt <= now) {
        await saveConfig({ protectionActive: false, antiTamperEnabled: false, pendingDisableAt: null });
        sendResponse({ ok: true, disabled: true });
        return;
      }
      const waitMs = (cfg.cooldownHours || 24) * 60 * 60 * 1000;
      const unlockAt = now + waitMs;
      await saveConfig({ pendingDisableAt: unlockAt });
      sendResponse({ ok: true, disabled: false, pendingDisableAt: unlockAt });
      return;
    }

    if (message.type === 'ENABLE_PROTECTION') {
      await saveConfig({ protectionActive: true, pendingDisableAt: null });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === 'SYNC_NOW') {
      const synced = await syncWithServer();
      const domains = await getAllBlockedDomains();
      sendResponse({ ok: true, synced, totalDomains: domains.length });
      return;
    }

    sendResponse({ ok: false, error: 'Ação desconhecida' });
  })();

  return true;
});
