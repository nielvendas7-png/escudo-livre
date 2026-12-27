'use strict';

let currentState = null;
let panicTimerId = null;
let breathTimerId = null;
let waPollTimerId = null;

const STRONG_REFLECTIONS = [
  {
    tag: 'PENSE NA SUA FAMÍLIA',
    text: 'Nenhum jogo vale a lágrima de quem depende de você. Feche o site e proteja sua casa.'
  },
  {
    tag: 'PROTEJA SEU ESFORÇO',
    text: 'O cassino tenta levar em minutos o que você levou meses trabalhando duro para conquistar.'
  },
  {
    tag: 'NÃO CAI NA ARMADILHA',
    text: '"Só mais uma para recuperar" é a mentira que dobra a dívida. Pare agora e corte o prejuízo.'
  },
  {
    tag: 'SEU SUOR VALE MAIS',
    text: 'Cada real na sua conta custou horas da sua vida. Não entregue seu salário para um cassino.'
  },
  {
    tag: 'LEMBRE DA ÚLTIMA VEZ',
    text: 'Lembre do nó na garganta depois de perder tudo. Você não precisa passar por isso hoje.'
  },
  {
    tag: 'O ALGORITMO É FEITO PRA VOCÊ PERDER',
    text: 'O sistema dá pequenas vitórias no início para sugar até o último centavo. Você vence quando não joga.'
  },
  {
    tag: 'QUEM TE AMA PRECISA DE VOCÊ EM PAZ',
    text: 'Sua família não precisa de um prêmio milagroso — precisa de você presente e tranquilo.'
  },
  {
    tag: 'O IMPULSO PASSA EM MINUTOS',
    text: 'A fissura dura poucos minutos, mas o arrependimento de perder seu dinheiro dura meses. Respire fundo.'
  },
  {
    tag: 'PROTEJA SUA DIGNIDADE',
    text: 'Dívida de aposta tira o sono e rouba sua paz. Escolha ser forte hoje e dormir de cabeça erguida.'
  },
  {
    tag: 'PENSE EM AMANHÃ DE MANHÃ',
    text: 'Acorde amanhã com orgulho por ter resistido hoje — não tentando explicar mais uma recaída.'
  },
  {
    tag: 'A CASA NUNCA PERDE',
    text: 'Quem paga o luxo dos donos de apostas são famílias endividadas. Pare de sustentar o lucro deles.'
  },
  {
    tag: 'DIGA NÃO AGORA',
    text: 'Cada vez que você fecha a tela no pico da vontade, o vício perde força e você retoma o controle.'
  }
];

let lastReflectionIndex = -1;

function pickStrongReflection() {
  if (STRONG_REFLECTIONS.length <= 1) return STRONG_REFLECTIONS[0];
  let idx = Math.floor(Math.random() * STRONG_REFLECTIONS.length);
  if (idx === lastReflectionIndex) {
    idx = (idx + 1) % STRONG_REFLECTIONS.length;
  }
  lastReflectionIndex = idx;
  return STRONG_REFLECTIONS[idx];
}

function renderHomeAdvice() {
  const tagEl = $('homeAdviceTag');
  const txtEl = $('homeAdviceText');
  if (!tagEl || !txtEl) return;
  const picked = pickStrongReflection();
  tagEl.textContent = picked.tag;
  txtEl.textContent = picked.text;
}

function $(id) {
  return document.getElementById(id);
}

const nativeBridge =
  typeof window !== 'undefined' &&
  window.EscudoAndroid &&
  typeof window.EscudoAndroid.isNativeApp === 'function' &&
  window.EscudoAndroid.isNativeApp()
    ? window.EscudoAndroid
    : null;

function getNativeStatus() {
  if (!nativeBridge) return null;
  try {
    return JSON.parse(nativeBridge.getStatusJson() || '{}');
  } catch (_err) {
    return {};
  }
}

function getApiBaseUrl() {
  if (!nativeBridge) return '';
  const st = getNativeStatus();
  const raw = String((st && st.serverUrl) || '').trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(raw) ? raw : '';
}

function getOrCreateProfileId() {
  // No PC local (localhost), usa SEMPRE 'default' para sincronizar com Ativar-Blindagem-Completa.bat, DNS e Sentinela Visual.
  // No App Android ou na nuvem, cada aparelho usa um codigo privado unico salvo localmente (ou ?profile= da compra).
  const isLocalPc = !nativeBridge && (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  if (isLocalPc) {
    return 'default';
  }
  const urlProfileRaw = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('profile') : null;
  if (urlProfileRaw) {
    const cleanedUrlProf = String(urlProfileRaw).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (cleanedUrlProf.length >= 6 && cleanedUrlProf.length <= 48) {
      localStorage.setItem('escudo_profile_id', cleanedUrlProf);
      if (nativeBridge) {
        try {
          nativeBridge.saveServerConfig(getApiBaseUrl(), cleanedUrlProf);
        } catch (_err) {}
      }
      return cleanedUrlProf;
    }
  }
  if (nativeBridge) {
    const st = getNativeStatus();
    if (st && st.profileId && st.profileId !== 'default' && st.profileId.length >= 6) {
      localStorage.setItem('escudo_profile_id', st.profileId);
      return st.profileId;
    }
  }
  let id = localStorage.getItem('escudo_profile_id');
  if (!id || id.length < 6) {
    const rand = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
    id = 'escudo-' + rand;
    localStorage.setItem('escudo_profile_id', id);
  }
  if (nativeBridge) {
    try {
      nativeBridge.saveServerConfig(getApiBaseUrl(), id);
    } catch (_err) {}
  }
  return id;
}

function buildDefaultNativeState(profileId) {
  const nowIso = new Date().toISOString();
  const nativeSt = getNativeStatus() || {};
  return {
    profileId,
    setupCompleted: Boolean(nativeSt.armed),
    userName: '',
    createdAt: nowIso,
    soberSince: nowIso,
    dailySpendBRL: 50,
    personalReason: 'Quero recuperar minha paz mental, proteger minha família e construir meu futuro longe das apostas.',
    protectionActive: true,
    shieldMode: 'guardian',
    cooldownHours: 24,
    pendingUnlockAt: null,
    unlockedUntil: null,
    guardianName: '',
    guardianRelation: 'familiar',
    guardianPhone: '',
    guardianNtfyTopic: '',
    whatsappBridge: { connected: false, status: 'disconnected', connectedPhone: null },
    serverWhatsappEnabled: false,
    guardianWhatsappConfigured: false,
    guardianEmail: '',
    guardianWebhookConfigured: false,
    guardianTelegramConfigured: false,
    guardianNotifyOnAttempt: true,
    guardianNotifyOnPanic: true,
    guardianNotifyOnUnlock: true,
    guardianPinConfigured: Boolean(nativeSt.armed),
    highRiskSchedule: { enabled: true, startHour: 22, endHour: 6, weekendsAllDay: false, strictThreshold: 35 },
    highRiskActiveNow: false,
    effectiveThreshold: 50,
    customBlockedDomains: [],
    communityReports: [],
    blockedAttempts: [],
    journal: [],
    alertLogs: [],
    stats: {
      soberDays: 0,
      estimatedSavedBRL: 0,
      blockedAttemptsCount: 0,
      resistedCravingsCount: 0,
      totalProtectedDomains: 736000,
      communityReportsCount: 0
    }
  };
}

function loadNativeState(profileId) {
  if (!nativeBridge) return null;
  try {
    const raw = nativeBridge.getLocalStateJson();
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        parsed.profileId = profileId;
        return Object.assign(buildDefaultNativeState(profileId), parsed);
      }
    }
  } catch (_err) {}
  return buildDefaultNativeState(profileId);
}

function saveNativeState(state) {
  if (!nativeBridge || !state || typeof state !== 'object') return;
  try {
    state.stats = Object.assign({}, state.stats || {}, {
      blockedAttemptsCount: Array.isArray(state.blockedAttempts) ? state.blockedAttempts.length : (state.stats && state.stats.blockedAttemptsCount) || 0,
      resistedCravingsCount: Array.isArray(state.journal) ? state.journal.filter((j) => j.resisted !== false).length : (state.stats && state.stats.resistedCravingsCount) || 0
    });
    nativeBridge.saveLocalStateJson(JSON.stringify(state));
  } catch (_err) {}
}

function handleNativeOfflineApi(reqPath, options = {}) {
  const profileId = getOrCreateProfileId();
  const state = loadNativeState(profileId);
  let body = {};
  if (options.body) {
    try {
      body = JSON.parse(options.body);
    } catch (_err) {}
  }

  if (reqPath === '/api/state') {
    return state;
  }
  if (reqPath === '/api/onboarding/complete') {
    if (state.setupCompleted && state.guardianPinConfigured) {
      throw new Error('O PIN do Guardião já está travado e não pode ser substituído.');
    }
    state.setupCompleted = true;
    if (typeof body.userName === 'string') state.userName = body.userName.trim();
    if (typeof body.guardianRelation === 'string') state.guardianRelation = body.guardianRelation;
    if (typeof body.personalReason === 'string' && body.personalReason.trim()) state.personalReason = body.personalReason.trim();
    if (body.dailySpendBRL !== undefined && !Number.isNaN(Number(body.dailySpendBRL))) state.dailySpendBRL = Number(body.dailySpendBRL);
    if (typeof body.guardianName === 'string') state.guardianName = body.guardianName.trim();
    if (typeof body.guardianPhone === 'string') state.guardianPhone = body.guardianPhone.trim();
    state.shieldMode = 'guardian';
    state.guardianPinConfigured = true;
    state.protectionActive = true;
    saveNativeState(state);
    return {
      ok: true,
      message: 'Cartada Final ativado! Libere agora as permissões no aparelho.',
      state
    };
  }
  if (reqPath === '/api/profile') {
    if (body.protectionActive === false && state.shieldMode === 'guardian') {
      if (!nativeBridge.verifyAndDisarm(String(body.guardianPin || ''))) {
        throw new Error('PIN do Guardião incorreto. Proteção mantida ativa.');
      }
      state.protectionActive = false;
    } else if (typeof body.protectionActive === 'boolean') {
      state.protectionActive = body.protectionActive;
    }
    if (typeof body.personalReason === 'string' && body.personalReason.trim()) state.personalReason = body.personalReason.trim();
    if (body.dailySpendBRL !== undefined && !Number.isNaN(Number(body.dailySpendBRL))) state.dailySpendBRL = Number(body.dailySpendBRL);
    if (body.soberSince) state.soberSince = body.soberSince;
    saveNativeState(state);
    return { ok: true, state };
  }
  if (reqPath === '/api/schedule') {
    state.highRiskSchedule = Object.assign({}, state.highRiskSchedule, {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : state.highRiskSchedule.enabled,
      startHour: body.startHour !== undefined ? Number(body.startHour) : state.highRiskSchedule.startHour,
      endHour: body.endHour !== undefined ? Number(body.endHour) : state.highRiskSchedule.endHour,
      weekendsAllDay: body.weekendsAllDay !== undefined ? Boolean(body.weekendsAllDay) : state.highRiskSchedule.weekendsAllDay
    });
    saveNativeState(state);
    return { ok: true, message: 'Horário salvo localmente.', state };
  }
  if (reqPath === '/api/guardian/setup') {
    if (typeof body.userName === 'string') state.userName = body.userName.trim();
    if (typeof body.guardianName === 'string') state.guardianName = body.guardianName.trim();
    if (typeof body.guardianPhone === 'string') state.guardianPhone = body.guardianPhone.trim();
    if (typeof body.guardianEmail === 'string') state.guardianEmail = body.guardianEmail.trim();
    saveNativeState(state);
    return { ok: true, state };
  }
  if (reqPath === '/api/journal') {
    const entry = {
      id: 'local-' + Date.now(),
      emotion: body.emotion || 'Ansiedade',
      trigger: body.trigger || 'Outro',
      intensity: Number(body.intensity) || 3,
      resisted: body.resisted !== false,
      notes: String(body.notes || '').trim(),
      createdAt: new Date().toISOString()
    };
    state.journal.unshift(entry);
    state.journal = state.journal.slice(0, 100);
    saveNativeState(state);
    return { ok: true, entry, state };
  }
  if (reqPath === '/api/analyze') {
    if (window.EscudoDetector && typeof window.EscudoDetector.analyzeTarget === 'function') {
      return window.EscudoDetector.analyzeTarget({
        url: body.url || '',
        pageText: body.pageText || '',
        blocklist: state.customBlockedDomains || [],
        threshold: state.effectiveThreshold || 50
      });
    }
    return { blocked: false, score: 0, domain: '', reasons: ['Análise local indisponível.'] };
  }
  if (reqPath === '/api/report') {
    const dom = String(body.url || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    if (dom && !state.customBlockedDomains.includes(dom)) {
      state.customBlockedDomains.unshift(dom);
      state.communityReports.unshift({ domain: dom, reportedAt: new Date().toISOString() });
    }
    saveNativeState(state);
    return { ok: true, message: `${dom} adicionado localmente.`, state };
  }
  if (reqPath === '/api/blocked-attempt') {
    const dom = String(body.url || body.domain || 'desconhecido');
    state.blockedAttempts.unshift({ domain: dom, score: Number(body.score) || 100, timestamp: new Date().toISOString() });
    saveNativeState(state);
    return { ok: true, total: state.blockedAttempts.length };
  }
  if (reqPath === '/api/panic-alert') {
    const log = { eventType: 'panic', delivered: false, channels: [], timestamp: new Date().toISOString() };
    state.alertLogs.unshift(log);
    saveNativeState(state);
    return { ok: true, log, state };
  }
  if (reqPath === '/api/unlock/request') {
    if (state.shieldMode === 'guardian') {
      if (!nativeBridge.verifyAndDisarm(String(body.guardianPin || ''))) {
        throw new Error('PIN do Guardião incorreto.');
      }
      state.protectionActive = false;
      saveNativeState(state);
      return { ok: true, message: 'Proteção pausada pelo Guardião.', state };
    }
    return { ok: true, message: 'Operação concluída.', state };
  }
  if (reqPath === '/api/unlock/cancel') {
    state.pendingUnlockAt = null;
    state.unlockedUntil = null;
    state.protectionActive = true;
    saveNativeState(state);
    return { ok: true, message: 'Proteção mantida firme!', state };
  }
  if (reqPath.startsWith('/api/whatsapp')) {
    throw new Error('Sem conexão com o servidor. Confira o endereço do servidor na aba Instalar.');
  }
  if (reqPath === '/api/license/activate') {
    throw new Error('Conecte à internet para validar sua Chave de Ativação no servidor.');
  }
  return { ok: true, state };
}

function formatBRL(value) {
  return Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });
}

function showToast(message, isError = false) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden', 'error');
  if (isError) el.classList.add('error');
  clearTimeout(showToast._tid);
  showToast._tid = setTimeout(() => el.classList.add('hidden'), 3800);
}

async function api(reqPath, options = {}) {
  const profileId = getOrCreateProfileId();
  const baseUrl = getApiBaseUrl();

  if (nativeBridge && !baseUrl) {
    return handleNativeOfflineApi(reqPath, options);
  }

  const fetchOpts = {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Escudo-Profile': profileId,
      ...(options.headers || {})
    }
  };
  if (nativeBridge && !fetchOpts.signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    fetchOpts.signal = AbortSignal.timeout(7000);
  }

  try {
    const res = await fetch(baseUrl + reqPath, fetchOpts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Não foi possível concluir a ação.');
    }
    if (nativeBridge) {
      if (reqPath === '/api/state' && data && data.profileId) {
        saveNativeState(data);
      } else if (data && data.state) {
        saveNativeState(data.state);
      }
    }
    return data;
  } catch (err) {
    if (nativeBridge && (err.name === 'TypeError' || err.name === 'TimeoutError' || err.name === 'AbortError' || String(err.message).includes('Failed to fetch'))) {
      return handleNativeOfflineApi(reqPath, options);
    }
    throw err;
  }
}

function buildWhatsappHelpUrl(phone, guardianName) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  const fullPhone = digits.length <= 11 ? '55' + digits : digits;
  const text = encodeURIComponent(
    `Oi ${guardianName || ''}, estou com vontade forte de apostar agora e acionei o Cartada Final. Pode falar comigo um minuto?`.trim()
  );
  return `https://wa.me/${fullPhone}?text=${text}`;
}

function buildMailtoHelpUrl(email, guardianName) {
  const clean = String(email || '').trim();
  if (!clean || !clean.includes('@')) return '';
  const subject = encodeURIComponent('Cartada Final — Preciso de apoio agora');
  const body = encodeURIComponent(
    `Oi ${guardianName || ''},\n\nEstou passando por uma vontade forte de apostar agora e acionei o SOS do Cartada Final. Se puder, me manda uma mensagem.\n\nObrigado.`
  );
  return `mailto:${clean}?subject=${subject}&body=${body}`;
}

function toDatetimeLocalValue(isoString) {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function updateLiveCounter() {
  if (!currentState) return;
  const start = new Date(currentState.soberSince).getTime();
  if (Number.isNaN(start)) return;
  const diffSec = Math.max(0, Math.floor((Date.now() - start) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;

  $('tDays').textContent = String(days);
  $('tHours').textContent = String(hours).padStart(2, '0');
  $('tMins').textContent = String(mins).padStart(2, '0');
  $('tSecs').textContent = String(secs).padStart(2, '0');
  updateMilestones(diffSec);
}

function updateMilestones(diffSec) {
  const grid = $('milestonesGrid');
  if (!grid) return;
  const elapsedHours = diffSec / 3600;
  const badges = grid.querySelectorAll('.milestone-badge');
  let nextGoal = null;
  let prevGoalHours = 0;

  badges.forEach((el) => {
    const reqHours = Number(el.getAttribute('data-hours')) || 24;
    const unlocked = elapsedHours >= reqHours;
    el.classList.toggle('is-unlocked', unlocked);
    if (unlocked) {
      prevGoalHours = reqHours;
    } else if (!nextGoal) {
      const title = (el.querySelector('strong') && el.querySelector('strong').textContent) || `${reqHours}h`;
      const sub = (el.querySelector('span:last-child') && el.querySelector('span:last-child').textContent) || '';
      nextGoal = { reqHours, title, sub };
    }
  });

  const fill = $('milestoneBarFill');
  const lbl = $('milestoneNextLabel');
  if (!nextGoal) {
    if (fill) fill.style.width = '100%';
    if (lbl) lbl.textContent = 'Todas as 6 conquistas desbloqueadas!';
    return;
  }
  const span = Math.max(1, nextGoal.reqHours - prevGoalHours);
  const pct = Math.max(4, Math.min(99, Math.round(((elapsedHours - prevGoalHours) / span) * 100)));
  if (fill) fill.style.width = `${pct}%`;
  const remHours = Math.max(1, Math.ceil(nextGoal.reqHours - elapsedHours));
  const remText = remHours >= 24 ? `${Math.ceil(remHours / 24)}d` : `${remHours}h`;
  if (lbl) lbl.textContent = `Próxima: ${nextGoal.title} (${nextGoal.sub}) · faltam ${remText}`;
}

function populateHourSelects() {
  const startSel = $('scheduleStartHour');
  const endSel = $('scheduleEndHour');
  if (!startSel || startSel.options.length > 0) return;
  for (let h = 0; h < 24; h++) {
    const label = `${String(h).padStart(2, '0')}:00`;
    startSel.add(new Option(label, String(h)));
    endSel.add(new Option(label, String(h)));
  }
}

function renderState(state) {
  currentState = state;
  $('currentProfileIdInput').value = state.profileId || getOrCreateProfileId();

  // Nao bloqueia a primeira tela com formulario gigante — usuario entra direto no app
  // e configura os dados da pessoa protegida na hora de adicionar o Guardiao
  if ($('onboardingModal')) {
    $('onboardingModal').classList.add('hidden');
  }
  if ($('addGuardianHomeCard')) {
    $('addGuardianHomeCard').classList.toggle('hidden', Boolean(state.guardianPinConfigured));
  }
  if ($('currentPinFieldWrap')) {
    $('currentPinFieldWrap').classList.toggle('hidden', !state.guardianPinConfigured);
  }

  // Badges topo
  const activeProfileId = state.profileId || getOrCreateProfileId();
  const baseOrigin = getApiBaseUrl() || window.location.origin;
  if ($('downloadIosProfileBtn')) {
    $('downloadIosProfileBtn').href = `${baseOrigin}/api/ios-profile.mobileconfig?profile=${encodeURIComponent(activeProfileId)}`;
  }
  if ($('mobileDohUrlInput')) {
    $('mobileDohUrlInput').value = `${baseOrigin}/dns-query/${encodeURIComponent(activeProfileId)}`;
  }
  refreshAndroidPermissionsUi();
  refreshLicenseUi(state.trial);
  $('highRiskBadge').classList.toggle('hidden', !state.highRiskActiveNow);
  const badge = $('shieldBadge');
  const badgeText = $('shieldBadgeText');
  if (state.protectionActive) {
    badge.classList.remove('pill-paused');
    badge.classList.add('pill-active');
    badgeText.textContent =
      state.shieldMode === 'guardian'
        ? 'Guardião'
        : state.shieldMode === 'cooldown'
        ? `Trava ${state.cooldownHours}h`
        : 'Protegido';
  } else {
    badge.classList.remove('pill-active');
    badge.classList.add('pill-paused');
    badgeText.textContent = 'Pausado';
  }

  // Hero & Stats
  $('displayReason').textContent = `"${state.personalReason}"`;
  $('panicReasonText').textContent = state.personalReason ? `Seu compromisso: "${state.personalReason}"` : '';
  $('statBlocked').textContent = String(state.stats.blockedAttemptsCount);
  $('statResisted').textContent = String(state.stats.resistedCravingsCount);
  const totalDom = Number(state.stats.totalProtectedDomains || 0);
  $('statDomains').textContent = totalDom.toLocaleString('pt-BR');
  if ($('statDomainsHome')) {
    $('statDomainsHome').textContent = totalDom >= 100000
      ? `${Math.floor(totalDom / 1000)} mil+`
      : (totalDom > 0 ? totalDom.toLocaleString('pt-BR') : '736 mil+');
  }

  // Meta
  $('inputReason').value = state.personalReason || '';
  $('inputSoberDate').value = toDatetimeLocalValue(state.soberSince);

  // Indicador de aviso automático para o Guardião (sem precisar de clique manual)
  if ($('guardianAutoChip')) {
    if (state.guardianPhone || state.guardianName) {
      $('guardianQuickName').textContent = state.guardianName || 'Guardião';
      $('guardianAutoChip').classList.remove('hidden');
    } else {
      $('guardianAutoChip').classList.add('hidden');
    }
  }

  // Form proteção
  $('shieldModeSelect').value = state.shieldMode || 'cooldown';
  $('cooldownHoursSelect').value = String(state.cooldownHours || 24);
  if ($('userNameInput')) $('userNameInput').value = state.userName || '';
  if ($('guardianRelationSelect')) $('guardianRelationSelect').value = state.guardianRelation || 'familiar';
  $('guardianNameInput').value = state.guardianName || '';
  $('guardianPhoneInput').value = state.guardianPhone || '';
  if ($('guardianNtfyInput')) $('guardianNtfyInput').value = state.guardianNtfyTopic || '';
  $('guardianEmailInput').value = state.guardianEmail || '';

  // Atualiza status e previa do Modo Seguranca Familiar (WhatsApp QR Code)
  const waPill = $('waAutoStatusPill');
  const waBridge = state.whatsappBridge || { connected: false, status: 'disconnected' };
  if (waPill) {
    if (waBridge.connected) {
      waPill.textContent = `WhatsApp Conectado (${waBridge.connectedPhone || 'Online'})`;
      waPill.classList.remove('pill-paused');
      waPill.classList.add('pill-active');
      if ($('connectWaBtn')) $('connectWaBtn').classList.add('hidden');
      if ($('disconnectWaBtn')) $('disconnectWaBtn').classList.remove('hidden');
      if ($('waQrBox')) $('waQrBox').classList.add('hidden');
    } else if (state.serverWhatsappEnabled) {
      waPill.textContent = 'WhatsApp Servidor Ativo';
      waPill.classList.remove('pill-paused');
      waPill.classList.add('pill-active');
    } else {
      waPill.textContent = waBridge.status === 'qr' ? 'Escaneie o QR Code' : 'Desconectado';
      waPill.classList.remove('pill-active');
      waPill.classList.add('pill-paused');
      if ($('connectWaBtn')) $('connectWaBtn').classList.remove('hidden');
      if ($('disconnectWaBtn')) $('disconnectWaBtn').classList.add('hidden');
    }
  }
  const waPrev = $('waMessagePreview');
  if (waPrev) {
    const who = state.userName ? `${state.userName} (seu ${state.guardianRelation || 'familiar'})` : `Seu ${state.guardianRelation || 'familiar'}`;
    waPrev.textContent = `"Cartada Final — Aviso de Apoio: ${who} tentou acessar ou pesquisar um site de apostas agora. O acesso foi bloqueado automaticamente. Se puder, ligue ou mande uma mensagem com carinho."`;
  }
  $('notifyPanicCheck').checked = state.guardianNotifyOnPanic !== false;
  $('notifyUnlockCheck').checked = state.guardianNotifyOnUnlock !== false;
  $('notifyAttemptCheck').checked = state.guardianNotifyOnAttempt !== false;
  $('cooldownHoursField').classList.toggle('hidden', state.shieldMode !== 'cooldown');

  // Horário de risco
  const sched = state.highRiskSchedule || { enabled: true, startHour: 22, endHour: 6, weekendsAllDay: false };
  $('scheduleEnabledCheck').checked = Boolean(sched.enabled);
  $('scheduleStartHour').value = String(sched.startHour ?? 22);
  $('scheduleEndHour').value = String(sched.endHour ?? 6);
  $('scheduleWeekendsCheck').checked = Boolean(sched.weekendsAllDay);
  $('scheduleStatusText').textContent = state.highRiskActiveNow
    ? `Reforçado agora (sensibilidade ${state.effectiveThreshold}/100)`
    : sched.enabled
    ? `Ativo das ${String(sched.startHour).padStart(2, '0')}h às ${String(sched.endHour).padStart(2, '0')}h`
    : 'Desativado';

  // Status da trava
  const now = Date.now();
  const hasPendingCooldown = state.pendingUnlockAt && new Date(state.pendingUnlockAt).getTime() > now;
  const hasActiveWindow = state.unlockedUntil && new Date(state.unlockedUntil).getTime() > now;

  $('guardianPinUnlockGroup').classList.toggle('hidden', state.shieldMode !== 'guardian');
  $('cancelUnlockBtn').classList.toggle('hidden', !(hasPendingCooldown || hasActiveWindow));

  if (hasActiveWindow) {
    $('lockStatusBox').textContent = `Liberado temporariamente até ${new Date(state.unlockedUntil).toLocaleTimeString('pt-BR')}.`;
  } else if (hasPendingCooldown) {
    $('lockStatusBox').textContent = `Esfriamento ativo até ${new Date(state.pendingUnlockAt).toLocaleString('pt-BR')}.`;
  } else if (state.shieldMode === 'guardian') {
    $('lockStatusBox').textContent = `Protegido com PIN de ${state.guardianName || 'seu Guardião'}.`;
  } else if (state.shieldMode === 'cooldown') {
    $('lockStatusBox').textContent = `Trava ativa: espera obrigatória de ${state.cooldownHours}h para pausar.`;
  } else {
    $('lockStatusBox').textContent = 'Sem trava para alterações.';
  }

  $('toggleProtectionBtn').textContent = state.protectionActive ? 'Pausar' : 'Reativar';

  // Alert logs
  const alertLogsList = $('alertLogsList');
  alertLogsList.innerHTML = '';
  if (!state.alertLogs || state.alertLogs.length === 0) {
    alertLogsList.innerHTML = '<li><span class="sub-text">Nenhum alerta ainda.</span></li>';
  } else {
    state.alertLogs.slice(0, 4).forEach((al) => {
      const li = document.createElement('li');
      const statusTxt = al.channels && al.channels.length > 0 ? (al.delivered ? 'Enviado' : 'Falhou') : 'Registrado';
      li.innerHTML = `<span><strong>${escapeHtml(al.eventType)}</strong> (${statusTxt})</span><small>${new Date(al.timestamp).toLocaleTimeString('pt-BR')}</small>`;
      alertLogsList.appendChild(li);
    });
  }

  // Reports
  const reportsList = $('reportsList');
  reportsList.innerHTML = '';
  if (!state.communityReports || state.communityReports.length === 0) {
    reportsList.innerHTML = '<li><span class="sub-text">Nenhuma denúncia ainda.</span></li>';
  } else {
    state.communityReports.slice(0, 6).forEach((r) => {
      const li = document.createElement('li');
      li.innerHTML = `<strong>${escapeHtml(r.domain)}</strong><small>${new Date(r.reportedAt).toLocaleDateString('pt-BR')}</small>`;
      reportsList.appendChild(li);
    });
  }

  // Attempts
  const attemptsList = $('attemptsList');
  attemptsList.innerHTML = '';
  if (!state.blockedAttempts || state.blockedAttempts.length === 0) {
    attemptsList.innerHTML = '<li><span class="sub-text">Nenhuma tentativa ainda.</span></li>';
  } else {
    state.blockedAttempts.slice(0, 6).forEach((a) => {
      const li = document.createElement('li');
      li.innerHTML = `<strong>${escapeHtml(a.domain)}</strong><small>${new Date(a.timestamp).toLocaleTimeString('pt-BR')}</small>`;
      attemptsList.appendChild(li);
    });
  }

  // Journal
  const journalList = $('journalList');
  journalList.innerHTML = '';
  if (!state.journal || state.journal.length === 0) {
    journalList.innerHTML = '<p class="sub-text">Nenhum registro ainda.</p>';
  } else {
    state.journal.slice(0, 15).forEach((entry) => {
      const div = document.createElement('div');
      div.className = 'journal-entry';
      const badgeClass = entry.resisted ? 'pill-mini' : 'pill-mini relapse';
      div.innerHTML = `
        <div class="journal-meta">
          <span class="${badgeClass}">${entry.resisted ? 'Resisti' : 'Recaída'}</span>
          <small class="sub-text">${new Date(entry.createdAt).toLocaleString('pt-BR')}</small>
        </div>
        <div><strong>${escapeHtml(entry.emotion)}</strong> • ${escapeHtml(entry.trigger)} (${entry.intensity}/5)</div>
        ${entry.notes ? `<div class="sub-text" style="margin-top:4px;">${escapeHtml(entry.notes)}</div>` : ''}
      `;
      journalList.appendChild(div);
    });
  }

  updateLiveCounter();
}

// --- Modal SOS / Respiração (com trava de retenção de 30s quando disparado por recaída) ---
let panicLockSecondsLeft = 0;

function openPanicModal(strictHold = false) {
  $('panicModal').classList.remove('hidden');

  const picked = pickStrongReflection();
  if ($('panicStrongTag')) $('panicStrongTag').textContent = picked.tag;
  if ($('panicStrongMessage')) $('panicStrongMessage').textContent = picked.text;

  const autoBanner = $('panicAutoAlertBanner');
  if (autoBanner) {
    if (currentState && (currentState.guardianPhone || currentState.guardianWhatsappConfigured)) {
      const gName = currentState.guardianName || 'seu Guardião';
      autoBanner.textContent = `Enviando aviso automático para ${gName} no WhatsApp...`;
      autoBanner.classList.remove('hidden');
    } else {
      autoBanner.classList.add('hidden');
    }
  }

  api('/api/panic-alert', { method: 'POST', body: '{}' })
    .then((data) => {
      if (data && data.state) renderState(data.state);
      if (autoBanner && data && data.log) {
        const gName = (data.state && data.state.guardianName) || 'seu Guardião';
        if (data.log.delivered) {
          autoBanner.textContent = `✓ ${gName} foi avisado automaticamente no WhatsApp!`;
        } else if (data.state && data.state.guardianPhone) {
          autoBanner.textContent = `Aviso registrado para ${gName} (conecte o QR Code na aba Proteção para envio automático no WhatsApp).`;
        }
      }
    })
    .catch(() => {});

  let remaining = 60;
  panicLockSecondsLeft = strictHold ? 30 : 0;
  $('panicCountdown').textContent = `${remaining}s`;

  const closeBtn = $('closePanicBtn');
  const victoryBtn = $('panicVictoryBtn');
  const holdNotice = $('panicHoldNotice');

  function updateHoldLockUi() {
    if (panicLockSecondsLeft > 0) {
      closeBtn.disabled = true;
      closeBtn.style.opacity = '0.35';
      victoryBtn.disabled = true;
      victoryBtn.textContent = `Respire por mais ${panicLockSecondsLeft}s antes de sair...`;
      if (holdNotice) {
        holdNotice.textContent = 'Pausa obrigatória de lucidez ativa para segurar o impulso. Seu Guardião pode ser avisado automaticamente.';
        holdNotice.classList.remove('hidden');
      }
    } else {
      closeBtn.disabled = false;
      closeBtn.style.opacity = '1';
      victoryBtn.disabled = false;
      victoryBtn.textContent = 'A vontade passou — Registrar vitória';
      if (holdNotice) holdNotice.classList.add('hidden');
    }
  }
  updateHoldLockUi();

  const phases = [
    { label: 'Inspire', cls: 'expand' },
    { label: 'Segure', cls: 'expand' },
    { label: 'Expire', cls: 'contract' },
    { label: 'Segure', cls: 'contract' }
  ];
  let phaseIdx = 0;
  let phaseSec = 4;

  function applyBreath() {
    const p = phases[phaseIdx];
    $('breathPhase').textContent = p.label;
    $('breathCount').textContent = String(phaseSec);
    const circle = $('breathCircle');
    circle.classList.remove('expand', 'contract');
    circle.classList.add(p.cls);
  }

  applyBreath();
  clearInterval(panicTimerId);
  clearInterval(breathTimerId);

  panicTimerId = setInterval(() => {
    remaining = Math.max(0, remaining - 1);
    $('panicCountdown').textContent = remaining > 0 ? `${remaining}s` : 'Concluído';
    if (panicLockSecondsLeft > 0) {
      panicLockSecondsLeft -= 1;
      updateHoldLockUi();
    }
  }, 1000);

  breathTimerId = setInterval(() => {
    phaseSec -= 1;
    if (phaseSec <= 0) {
      phaseIdx = (phaseIdx + 1) % phases.length;
      phaseSec = 4;
    }
    applyBreath();
  }, 1000);
}

function closePanicModal() {
  if (panicLockSecondsLeft > 0) {
    showToast(`Respire comigo por mais ${panicLockSecondsLeft} segundos antes de fechar.`);
    return;
  }
  $('panicModal').classList.add('hidden');
  clearInterval(panicTimerId);
  clearInterval(breathTimerId);
}

function refreshAndroidPermissionsUi() {
  const permCard = $('androidPermissionsCard');
  const webCards = $('webInstallCards');
  const nativeCard = $('nativeInstalledCard');

  if (!nativeBridge) {
    if (permCard) permCard.classList.add('hidden');
    if (webCards) webCards.classList.remove('hidden');
    if (nativeCard) nativeCard.classList.add('hidden');
    return;
  }

  if (permCard) permCard.classList.remove('hidden');
  if (webCards) webCards.classList.add('hidden');
  if (nativeCard) nativeCard.classList.remove('hidden');

  const st = getNativeStatus() || {};
  if ($('nativeServerUrlInput') && document.activeElement !== $('nativeServerUrlInput')) {
    $('nativeServerUrlInput').value = st.serverUrl || '';
  }

  const vpnOk = Boolean(st.vpnRunning);
  const visualOk = Boolean(st.visualSentinelActive);
  const overlayOk = Boolean(st.overlayGranted);
  const armedOk = Boolean(st.armed);
  const batteryOk = Boolean(st.batteryUnrestricted);
  const megaCount = Number(st.megaBlocklistCount) || 0;
  const allPermsOk = vpnOk && visualOk && overlayOk;
  const allOk = allPermsOk && armedOk;

  const setChip = (id, ok, okLabel, pendingLabel) => {
    const el = $(id);
    if (!el) return;
    el.textContent = ok ? `✓ ${okLabel}` : `• ${pendingLabel}`;
    el.classList.toggle('is-ok', Boolean(ok));
    el.classList.toggle('is-pending', !ok);
  };

  setChip('chipVpn', vpnOk, megaCount >= 100000 ? `VPN ${Math.floor(megaCount / 1000)}k` : 'VPN Ativa', 'VPN 736k');
  setChip('chipVisual', visualOk, 'Sentinela', 'Sentinela');
  setChip('chipOverlay', overlayOk, 'Sobreposição', 'Sobreposição');
  setChip('chipPin', armedOk, 'Trava PIN', 'Falta PIN');

  const activateAllBtn = $('permActivateAllBtn');
  if (activateAllBtn) {
    activateAllBtn.classList.toggle('is-active', allOk);
    activateAllBtn.textContent = allOk
      ? '✓ Blindagem 24h + Trava Anti-Exclusão Ativas'
      : allPermsOk
        ? 'Definir PIN do Guardião (Ativar Trava)'
        : 'Ativar Proteção Completa';
  }
  const battBtn = $('permBatteryBtn');
  if (battBtn) {
    battBtn.textContent = batteryOk ? '✓ Bateria Liberada' : 'Bateria sem restrição';
  }
  const restrictedGuide = $('restrictedSettingsGuide');
  if (restrictedGuide) {
    restrictedGuide.classList.toggle('hidden', overlayOk);
  }

  const badge = $('androidPermBadge');
  const summary = $('androidPermSummary');
  if (badge) {
    badge.textContent = allOk ? 'Ativo 24h' : vpnOk ? 'Parcial' : 'Pendente';
    badge.classList.toggle('pill-active', allOk || vpnOk);
    badge.classList.toggle('pill-paused', !vpnOk);
  }
  if (summary) {
    summary.textContent = allOk
      ? 'Continua protegendo em segundo plano e bloqueia tentativas de exclusão sem PIN.'
      : allPermsOk
        ? 'Proteção ligada! Defina o PIN do Guardião para ativar a trava anti-exclusão.'
        : 'Toque no botão abaixo para ativar toda a proteção em sequência.';
  }
}

window.onEscudoNativeResume = function () {
  refreshAndroidPermissionsUi();
  refreshLicenseUi(latestServerTrial);
};

let latestServerTrial = null;
let latestLicenseAllowed = true;
let latestDeviceId = '';

function refreshLicenseUi(serverTrial) {
  if (serverTrial) latestServerTrial = serverTrial;
  const st = getNativeStatus();
  const lic = (st && st.license) ? st.license : latestServerTrial;
  if (!lic) return;

  latestLicenseAllowed = lic.allowed !== false;
  if (lic.deviceId) latestDeviceId = lic.deviceId;

  const banner = $('trialStatusBanner');
  const statusTxt = $('trialStatusText');
  const subTxt = $('trialSubText');
  const openBtn = $('openLicenseModalBtn');

  if (banner) {
    banner.classList.remove('hidden');
    banner.classList.toggle('trial-expired', !latestLicenseAllowed);
  }
  if (statusTxt && subTxt) {
    if (lic.status === 'licensed') {
      statusTxt.textContent = '✓ Acesso Ativo';
      subTxt.textContent = `Chave ${lic.licenseCode || ''} · A cartada Final das BETS`;
      if (openBtn) openBtn.classList.add('hidden');
    } else if (lic.status === 'revoked' || lic.revoked) {
      statusTxt.textContent = '⏸ Acesso Pausado (Chave Bloqueada)';
      subTxt.textContent = lic.revokedReason || 'Cancelada por reembolso ou bloqueio ADM';
      if (openBtn) {
        openBtn.classList.remove('hidden');
        openBtn.textContent = 'Regularizar';
      }
    } else if (!latestLicenseAllowed) {
      statusTxt.textContent = lic.status === 'tampered' ? 'Verificação de segurança' : 'Ativação por chave necessária';
      subTxt.textContent = 'Insira a chave ESCUDO-XXXX-XXXX da Cakto';
      if (openBtn) {
        openBtn.classList.remove('hidden');
        openBtn.textContent = 'Ativar chave';
      }
    } else {
      statusTxt.textContent = '✓ Cartada Final Ativo';
      subTxt.textContent = 'A cartada Final das BETS';
      if (openBtn) {
        openBtn.classList.remove('hidden');
        openBtn.textContent = 'Chave';
      }
    }
  }

  if ($('licenseDeviceIdBadge')) {
    $('licenseDeviceIdBadge').textContent = `ID: ${lic.shortDeviceId || lic.deviceId || '—'}`;
  }
  if ($('licenseWhatsappBtn') && lic.whatsappUrl) {
    $('licenseWhatsappBtn').href = lic.whatsappUrl;
  }

  const modal = $('licenseLockModal');
  const closeBtn = $('closeLicenseModalBtn');
  const continueBtn = $('continueTrialBtn');
  const titleEl = $('licenseLockTitle');
  const subEl = $('licenseLockSubtitle');

  if (modal) {
    if (!latestLicenseAllowed) {
      if (titleEl) {
        if (lic.status === 'revoked' || lic.revoked) {
          titleEl.textContent = 'Acesso Pausado';
        } else if (lic.status === 'tampered') {
          titleEl.textContent = 'Verificação de Segurança';
        } else {
          titleEl.textContent = 'Ativar Cartada Final';
        }
      }
      if (subEl) {
        if (lic.status === 'revoked' || lic.revoked) {
          subEl.textContent = lic.revokedReason
            ? `${lic.revokedReason}. Insira uma nova chave ativa ou fale no WhatsApp.`
            : 'Esta chave foi pausada no painel administrativo (reembolso Cakto).';
        } else if (lic.status === 'tampered') {
          subEl.textContent = 'Alteração detectada. Insira sua chave ESCUDO-XXXX-XXXX para continuar.';
        } else {
          subEl.textContent = 'Digite a chave ESCUDO-XXXX-XXXX entregue após sua compra na Cakto.';
        }
      }
      if (closeBtn) closeBtn.classList.add('hidden');
      if (continueBtn) continueBtn.classList.add('hidden');
      modal.classList.remove('hidden');
    } else {
      if (titleEl) titleEl.textContent = 'Acesso Ativo';
      if (subEl) {
        subEl.textContent = `Chave ${lic.licenseCode || ''} validada e ativa neste aparelho.`;
      }
      if (closeBtn) closeBtn.classList.remove('hidden');
      if (continueBtn) continueBtn.classList.add('hidden');
    }
  }
}

window.onEscudoLicenseResult = function (res) {
  const btn = $('licenseActivateBtn');
  const msg = $('licenseActivateMsg');
  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Ativar';
  }
  if (!res) return;
  if (res.license) refreshLicenseUi(res.license);
  if (res.ok) {
    if (msg) {
      msg.textContent = res.message || 'Licença ativada com sucesso!';
      msg.style.color = 'var(--brand)';
    }
    if ($('licenseLockModal')) $('licenseLockModal').classList.add('hidden');
    showToast('Licença ativada com sucesso!');
    refreshAndroidPermissionsUi();
  } else {
    if (msg) {
      msg.textContent = res.message || 'Chave inválida.';
      msg.style.color = '#b91c1c';
    }
    showToast(res.message || 'Chave inválida.', true);
  }
};

window.openEscudoSos = function (strictHold) {
  openPanicModal(Boolean(strictHold));
};

let latestRemoteVersionInfo = null;
let autoUpdateTimerId = null;

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

window.onEscudoUpdateProgress = function (info) {
  if (!info) return;
  const pct = Math.max(0, Math.min(100, Number(info.percent) || 0));
  const progEl = $('updateProgressText');
  const btnEl = $('applyUpdateBtn');
  const modalStatus = $('autoUpdateStatus');
  const modalBar = $('autoUpdateBarFill');
  const modalBtn = $('autoUpdateNowBtn');
  if (progEl) {
    progEl.classList.remove('hidden');
    progEl.textContent = info.message || '';
    progEl.style.color = info.stage === 'error' ? '#b91c1c' : 'var(--brand)';
  }
  if (modalStatus) {
    modalStatus.textContent = info.message || '';
    modalStatus.style.color = info.stage === 'error' ? '#b91c1c' : 'var(--brand)';
  }
  if (modalBar) {
    modalBar.style.width = `${pct}%`;
  }
  const updateBtn = (el) => {
    if (!el) return;
    if (info.stage === 'downloading') {
      el.disabled = true;
      el.textContent = `Baixando ${pct}%`;
    } else if (info.stage === 'ready') {
      el.disabled = false;
      el.textContent = 'Instalar atualização';
    } else {
      el.disabled = false;
      el.textContent = 'Tentar novamente';
    }
  };
  updateBtn(btnEl);
  updateBtn(modalBtn);
};

async function checkForAppUpdates(manual = false) {
  const st = getNativeStatus();
  const isLocalPc = !nativeBridge && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const localVersion = (st && st.appVersionName) || (currentState && currentState.appVersion) || '1.8.5';
  const localAndroidCode = Number(st && st.appVersionCode) || 0;

  if ($('appVersionLabel')) {
    $('appVersionLabel').textContent = `v${localVersion}`;
  }

  const remoteBase = nativeBridge
    ? (getApiBaseUrl() || 'https://cartada-final.onrender.com')
    : 'https://cartada-final.onrender.com';

  try {
    const res = await fetch(`${remoteBase.replace(/\/+$/, '')}/api/version`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Falha ao consultar versão');
    const data = await res.json();
    latestRemoteVersionInfo = data;

    let hasUpdate = false;
    if (nativeBridge) {
      hasUpdate =
        (Number(data.androidVersionCode) > 0 && localAndroidCode > 0 && Number(data.androidVersionCode) > localAndroidCode) ||
        compareSemver(data.latestVersion, localVersion) > 0;
    } else if (isLocalPc) {
      hasUpdate = compareSemver(data.pcVersion || data.latestVersion, localVersion) > 0;
    }

    const banner = $('updateAvailableBanner');
    if (hasUpdate) {
      if (banner) {
        if ($('updateBannerTitle')) {
          $('updateBannerTitle').textContent = `Nova versão v${data.latestVersion} disponível`;
        }
        if ($('updateBannerSub')) {
          $('updateBannerSub').textContent = 'Atualiza sem perder seu PIN, WhatsApp e licença.';
        }
        banner.classList.remove('hidden');
      }

      const dismissKey = `escudo_update_dismissed_${data.latestVersion}_${data.androidVersionCode || 0}`;
      if (manual || !sessionStorage.getItem(dismissKey)) {
        openAutoUpdateModal(data, !manual);
      }
    } else if (manual) {
      showToast(`Você já está na versão mais recente (v${localVersion}).`);
    }
  } catch (_err) {
    if (manual) {
      showToast('Não foi possível verificar agora. Tente novamente com internet.', true);
    }
  }
}

function openAutoUpdateModal(data, autoStart) {
  const modal = $('autoUpdateModal');
  if (!modal) {
    if (autoStart) triggerAppUpdate();
    return;
  }
  if ($('autoUpdateTitle')) {
    $('autoUpdateTitle').textContent = `Atualizando para v${data.latestVersion}`;
  }
  if ($('autoUpdateNotes')) {
    $('autoUpdateNotes').textContent = data.notes || 'Atualização automática mantendo seu PIN, WhatsApp e licença.';
  }
  if ($('autoUpdateBarFill')) $('autoUpdateBarFill').style.width = '12%';
  if ($('autoUpdateStatus')) {
    $('autoUpdateStatus').textContent = autoStart
      ? 'Iniciando atualização automática...'
      : 'Pronto para atualizar mantendo todos os seus dados.';
  }
  modal.classList.remove('hidden');

  if (autoUpdateTimerId) {
    clearTimeout(autoUpdateTimerId);
    autoUpdateTimerId = null;
  }
  if (autoStart) {
    autoUpdateTimerId = setTimeout(() => {
      autoUpdateTimerId = null;
      if (!modal.classList.contains('hidden')) {
        triggerAppUpdate();
      }
    }, 1200);
  }
}

async function triggerAppUpdate() {
  const info = latestRemoteVersionInfo || {};
  const btnEl = $('applyUpdateBtn');
  const modalBtn = $('autoUpdateNowBtn');
  if (nativeBridge && typeof nativeBridge.downloadAndInstallUpdate === 'function') {
    const apkUrl = info.androidApkUrl || 'https://github.com/nielvendas7-png/escudo-livre/releases/latest/download/EscudoLivre-Android.apk';
    nativeBridge.downloadAndInstallUpdate(apkUrl);
    return;
  }

  const isLocalPc = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  if (isLocalPc) {
    if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Abrindo...'; }
    if (modalBtn) { modalBtn.disabled = true; modalBtn.textContent = 'Atualizando...'; }
    if ($('autoUpdateBarFill')) $('autoUpdateBarFill').style.width = '60%';
    if ($('autoUpdateStatus')) $('autoUpdateStatus').textContent = 'Abrindo atualizador oficial do Windows...';
    try {
      const res = await api('/api/system/self-update', { method: 'POST', body: '{}' });
      if ($('autoUpdateBarFill')) $('autoUpdateBarFill').style.width = '100%';
      if ($('autoUpdateStatus')) $('autoUpdateStatus').textContent = res.message || 'Atualizador iniciado!';
      showToast(res.message || 'Atualizador iniciado!');
      if (res.mode === 'download-fallback' && res.downloadUrl) {
        window.open(res.downloadUrl, '_blank', 'noopener');
      }
    } catch (err) {
      if ($('autoUpdateStatus')) $('autoUpdateStatus').textContent = err.message || 'Erro ao iniciar atualizador.';
      showToast(err.message || 'Erro ao iniciar atualizador.', true);
    } finally {
      if (btnEl) { btnEl.disabled = false; btnEl.textContent = 'Atualizar'; }
      if (modalBtn) { modalBtn.disabled = false; modalBtn.textContent = 'Atualizar agora'; }
    }
    return;
  }

  window.open(info.pcInstallerUrl || 'https://github.com/nielvendas7-png/escudo-livre/releases/latest', '_blank', 'noopener');
}

async function init() {
  populateHourSelects();
  getOrCreateProfileId();
  renderHomeAdvice();
  refreshAndroidPermissionsUi();
  refreshLicenseUi();

  if ($('nextAdviceBtn')) {
    $('nextAdviceBtn').addEventListener('click', () => {
      renderHomeAdvice();
    });
  }
  if ($('checkUpdatesBtn')) {
    $('checkUpdatesBtn').addEventListener('click', () => {
      checkForAppUpdates(true);
    });
  }
  if ($('applyUpdateBtn')) {
    $('applyUpdateBtn').addEventListener('click', () => {
      triggerAppUpdate();
    });
  }
  if ($('autoUpdateNowBtn')) {
    $('autoUpdateNowBtn').addEventListener('click', () => {
      if (autoUpdateTimerId) {
        clearTimeout(autoUpdateTimerId);
        autoUpdateTimerId = null;
      }
      triggerAppUpdate();
    });
  }
  if ($('autoUpdateLaterBtn')) {
    $('autoUpdateLaterBtn').addEventListener('click', () => {
      if (autoUpdateTimerId) {
        clearTimeout(autoUpdateTimerId);
        autoUpdateTimerId = null;
      }
      if (latestRemoteVersionInfo) {
        const key = `escudo_update_dismissed_${latestRemoteVersionInfo.latestVersion}_${latestRemoteVersionInfo.androidVersionCode || 0}`;
        sessionStorage.setItem(key, '1');
      }
      if ($('autoUpdateModal')) $('autoUpdateModal').classList.add('hidden');
    });
  }
  if ($('goToGuardianSetupBtn')) {
    $('goToGuardianSetupBtn').addEventListener('click', () => {
      const guardianTabBtn = document.querySelector('.nav-btn[data-tab="guardian"]');
      if (guardianTabBtn) guardianTabBtn.click();
      if ($('shieldModeSelect')) $('shieldModeSelect').value = 'guardian';
      if ($('userNameInput')) $('userNameInput').focus();
    });
  }
  setTimeout(() => { checkForAppUpdates(false); }, 800);

  if ($('openLicenseModalBtn')) {
    $('openLicenseModalBtn').addEventListener('click', () => {
      refreshLicenseUi(latestServerTrial);
      if ($('licenseLockModal')) $('licenseLockModal').classList.remove('hidden');
    });
  }
  if ($('closeLicenseModalBtn')) {
    $('closeLicenseModalBtn').addEventListener('click', () => {
      if (!latestLicenseAllowed) return;
      localStorage.setItem('escudo_license_info_seen', '1');
      if ($('licenseLockModal')) $('licenseLockModal').classList.add('hidden');
    });
  }
  if ($('continueTrialBtn')) {
    $('continueTrialBtn').addEventListener('click', () => {
      if (!latestLicenseAllowed) return;
      localStorage.setItem('escudo_license_info_seen', '1');
      if ($('licenseLockModal')) $('licenseLockModal').classList.add('hidden');
    });
  }
  if ($('licenseWhatsappBtn')) {
    $('licenseWhatsappBtn').addEventListener('click', (e) => {
      if (nativeBridge && typeof nativeBridge.openWhatsappForKey === 'function') {
        e.preventDefault();
        nativeBridge.openWhatsappForKey();
      }
    });
  }
  if ($('licenseLockForm')) {
    $('licenseLockForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = ($('licenseKeyInput').value || '').trim().toUpperCase();
      const msg = $('licenseActivateMsg');
      const btn = $('licenseActivateBtn');
      if (!code) {
        showToast('Digite a chave de reativação.', true);
        return;
      }
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Validando chave...';
      }
      if (msg) {
        msg.textContent = 'Verificando chave no servidor...';
        msg.style.color = '';
      }
      if (nativeBridge && typeof nativeBridge.activateLicenseKey === 'function') {
        nativeBridge.activateLicenseKey(code);
        return;
      }
      try {
        const res = await api('/api/license/activate', {
          method: 'POST',
          body: JSON.stringify({
            code,
            deviceId: latestDeviceId || getOrCreateProfileId(),
            platform: (location.hostname === 'localhost' || location.hostname === '127.0.0.1') ? 'windows' : 'web'
          })
        });
        localStorage.setItem('escudo_license_code', res.license.code);
        window.onEscudoLicenseResult({ ok: true, message: 'Licença ativada com sucesso!', license: res.trial });
        const fresh = await api('/api/state');
        renderState(fresh);
      } catch (err) {
        window.onEscudoLicenseResult({ ok: false, message: err.message });
      }
    });
  }

  if (nativeBridge) {
    if ($('permActivateAllBtn')) {
      $('permActivateAllBtn').addEventListener('click', () => {
        const st = getNativeStatus() || {};
        if (st.vpnRunning && st.visualSentinelActive && st.overlayGranted && !st.armed) {
          const guardianTabBtn = document.querySelector('.nav-btn[data-tab="guardian"]');
          if (guardianTabBtn) guardianTabBtn.click();
          if ($('shieldModeSelect')) $('shieldModeSelect').value = 'guardian';
          if ($('newGuardianPinInput')) $('newGuardianPinInput').focus();
          showToast('Defina o PIN do Guardião para ativar a trava anti-exclusão.');
          return;
        }
        if (st.vpnRunning && st.visualSentinelActive && st.overlayGranted && st.armed) {
          showToast('Proteção completa e trava anti-exclusão já estão ativas!');
          return;
        }
        if (typeof nativeBridge.startGuidedActivation === 'function') {
          nativeBridge.startGuidedActivation();
        } else {
          nativeBridge.requestVpnPermission();
        }
      });
    }
    if ($('permBatteryBtn')) {
      $('permBatteryBtn').addEventListener('click', () => {
        if (typeof nativeBridge.requestBatteryExemption === 'function') {
          nativeBridge.requestBatteryExemption();
        }
      });
    }
    if ($('permUnlockRestrictedBtn')) {
      $('permUnlockRestrictedBtn').addEventListener('click', () => {
        if (typeof nativeBridge.openAppDetailsSettings === 'function') {
          nativeBridge.openAppDetailsSettings();
        }
      });
    }
    if ($('permPrivateDnsBtn')) {
      $('permPrivateDnsBtn').addEventListener('click', () => {
        if (typeof nativeBridge.openPrivateDnsSettings === 'function') {
          nativeBridge.openPrivateDnsSettings();
        }
      });
    }
    if ($('permVpnBtn')) {
      $('permVpnBtn').addEventListener('click', () => {
        nativeBridge.requestVpnPermission();
      });
    }
    if ($('permVisualBtn')) {
      $('permVisualBtn').addEventListener('click', () => {
        if (typeof nativeBridge.requestVisualSentinel === 'function') {
          nativeBridge.requestVisualSentinel();
        }
      });
    }
    if ($('permOverlayBtn')) {
      $('permOverlayBtn').addEventListener('click', () => {
        if (typeof nativeBridge.requestOverlayPermission === 'function') {
          nativeBridge.requestOverlayPermission();
        }
      });
    }
    if ($('permAlwaysOnBtn')) {
      $('permAlwaysOnBtn').addEventListener('click', () => {
        if (typeof nativeBridge.openVpnSettings === 'function') {
          nativeBridge.openVpnSettings();
        }
      });
    }
    if ($('saveNativeServerBtn')) {
      $('saveNativeServerBtn').addEventListener('click', async () => {
        const rawUrl = ($('nativeServerUrlInput').value || '').trim().replace(/\/+$/, '');
        nativeBridge.saveServerConfig(rawUrl, getOrCreateProfileId());
        showToast('Conexão com o servidor salva!');
        try {
          const fresh = await api('/api/state');
          renderState(fresh);
        } catch (_err) {}
      });
    }
    const savedLicense = localStorage.getItem('escudo_license_code') || '';
    if (savedLicense && $('nativeLicenseInput')) {
      $('nativeLicenseInput').value = savedLicense;
      if ($('nativeLicenseStatus')) {
        $('nativeLicenseStatus').textContent = `✓ Licença salva: ${savedLicense}`;
        $('nativeLicenseStatus').style.color = 'var(--brand)';
      }
    }
    if ($('activateLicenseBtn')) {
      $('activateLicenseBtn').addEventListener('click', async () => {
        const code = ($('nativeLicenseInput').value || '').trim().toUpperCase();
        if (!code) {
          showToast('Digite sua Chave de Ativação (ESCUDO-XXXX-XXXX).', true);
          return;
        }
        try {
          const res = await api('/api/license/activate', {
            method: 'POST',
            body: JSON.stringify({
              code,
              deviceId: getOrCreateProfileId(),
              platform: 'android'
            })
          });
          localStorage.setItem('escudo_license_code', res.license.code);
          $('nativeLicenseInput').value = res.license.code;
          if ($('nativeLicenseStatus')) {
            $('nativeLicenseStatus').textContent = `✓ Licença Ativa (${res.license.usedDevices}/${res.license.maxDevices} aparelhos)`;
            $('nativeLicenseStatus').style.color = 'var(--brand)';
          }
          showToast('Licença ativada com sucesso!');
        } catch (err) {
          if ($('nativeLicenseStatus')) {
            $('nativeLicenseStatus').textContent = err.message;
            $('nativeLicenseStatus').style.color = '#b91c1c';
          }
          showToast(err.message, true);
        }
      });
    }
  }

  // Tabs
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $('tab-' + btn.dataset.tab).classList.add('active');
    });
  });

  // Assistente de Primeira Configuração (tudo numa única tela, sem perguntar no CMD)
  if ($('onboardingForm')) {
    $('onboardingForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = $('onboardingForm').querySelector('button[type="submit"]');
      const oldText = submitBtn ? submitBtn.textContent : '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Ativando proteção...';
      }
      try {
        const pin = ($('obGuardianPin').value || '').trim();
        const pinConfirm = ($('obGuardianPinConfirm') ? $('obGuardianPinConfirm').value : pin).trim();
        if (pin.length < 4) {
          showToast('O PIN do Guardião precisa ter pelo menos 4 dígitos.', true);
          return;
        }
        if (pin !== pinConfirm) {
          showToast('Os dois PINs não coincidem. Peça ao Guardião para digitar novamente.', true);
          return;
        }
        const phoneDigits = ($('obGuardianPhone').value || '').replace(/\D/g, '');
        if (phoneDigits.length < 10) {
          showToast('Informe o WhatsApp do familiar completo com DDD (ex: 37999998888).', true);
          return;
        }

        const data = await api('/api/onboarding/complete', {
          method: 'POST',
          body: JSON.stringify({
            userName: $('obUserName') ? $('obUserName').value : '',
            guardianRelation: $('obGuardianRelation') ? $('obGuardianRelation').value : 'familiar',
            personalReason: $('obReason').value,
            shieldMode: 'guardian',
            guardianName: $('obGuardianName').value,
            guardianPhone: $('obGuardianPhone').value,
            guardianPin: pin
          })
        });
        renderState(data.state);
        if (nativeBridge) {
          nativeBridge.saveServerConfig(getApiBaseUrl(), getOrCreateProfileId());
          nativeBridge.armWithPin(pin);
          refreshAndroidPermissionsUi();
        }
        showToast(data.message);
      } catch (err) {
        showToast(err.message, true);
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = oldText;
        }
      }
    });
  }

  // Editar meta (toggle limpo)
  $('openEditGoalBtn').addEventListener('click', () => {
    $('editGoalCard').classList.toggle('hidden');
  });
  $('closeEditGoalBtn').addEventListener('click', () => {
    $('editGoalCard').classList.add('hidden');
  });

  // SOS
  $('panicBtnTop').addEventListener('click', () => openPanicModal(false));
  $('panicBtnHero').addEventListener('click', () => openPanicModal(false));
  $('closePanicBtn').addEventListener('click', closePanicModal);
  $('panicModal').addEventListener('click', (e) => {
    if (e.target === $('panicModal')) closePanicModal();
  });

  $('panicVictoryBtn').addEventListener('click', async () => {
    try {
      const data = await api('/api/journal', {
        method: 'POST',
        body: JSON.stringify({
          emotion: 'Fissura aguda',
          trigger: 'SOS acionado',
          intensity: 5,
          resisted: true,
          notes: 'Pausa de respiração concluída.'
        })
      });
      renderState(data.state);
      closePanicModal();
      showToast('Vitória registrada!');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Salvar meta
  $('profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        personalReason: $('inputReason').value
      };
      if ($('inputSoberDate').value) {
        payload.soberSince = new Date($('inputSoberDate').value).toISOString();
      }
      const data = await api('/api/profile', { method: 'POST', body: JSON.stringify(payload) });
      renderState(data.state);
      $('editGoalCard').classList.add('hidden');
      showToast('Meta salva!');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Analisar ou Bloquear diretamente
  $('sampleClandestineBtn').addEventListener('click', () => {
    $('analyzeUrl').value = 'https://tigre777pix.vip/fortune-tiger';
    $('analyzeText').value = 'Plataforma nova pagando! Deposite via PIX e ganhe rodadas grátis no Fortune Tiger PG Soft.';
  });

  $('analyzeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = $('analyzeForm').querySelector('button[type="submit"]');
    const oldText = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Analisando...';
    }
    try {
      const result = await api('/api/analyze', {
        method: 'POST',
        body: JSON.stringify({
          url: $('analyzeUrl').value,
          pageText: $('analyzeText').value
        })
      });
      const box = $('analyzeResult');
      box.classList.remove('hidden', 'risk-danger', 'risk-safe', 'risk-warn');
      if (result.blocked) box.classList.add('risk-danger');
      else if (result.score >= 25) box.classList.add('risk-warn');
      else box.classList.add('risk-safe');

      const title = result.blocked
        ? `Bloqueado — Risco ${result.score}/100`
        : result.score >= 25
        ? `Suspeito — Risco ${result.score}/100`
        : `Seguro — Risco ${result.score}/100`;

      box.innerHTML = `
        <strong>${escapeHtml(title)}</strong> (${escapeHtml(result.domain || '—')})
        <ul style="margin:6px 0 0; padding-left:18px;">
          ${result.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
        </ul>
        ${result.blocked ? '<div style="margin-top:10px; font-size:0.82rem; opacity:0.9;">Este campo apenas testa o link. Para <strong>fechar e impedir o acesso automaticamente</strong> em qualquer aba (inclusive anônima), instale a extensão <code>pc-extension</code> na aba <strong>Instalar</strong>.</div>' : ''}
      `;

      if (result.blocked) {
        await api('/api/blocked-attempt', {
          method: 'POST',
          body: JSON.stringify({ url: result.domain, source: 'detector-web', score: result.score })
        });
        const fresh = await api('/api/state');
        renderState(fresh);
      }
    } catch (err) {
      showToast(err.message, true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = oldText;
      }
    }
  });

  $('quickBlockBtn').addEventListener('click', async () => {
    const rawUrl = $('analyzeUrl').value.trim();
    if (!rawUrl) {
      showToast('Digite ou cole o endereço do site primeiro.', true);
      return;
    }
    try {
      const data = await api('/api/report', {
        method: 'POST',
        body: JSON.stringify({ url: rawUrl, category: 'Cassino Clandestino' })
      });
      renderState(data.state);
      $('analyzeUrl').value = '';
      showToast(data.message);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Proteção & Guardião
  $('shieldModeSelect').addEventListener('change', (e) => {
    $('cooldownHoursField').classList.toggle('hidden', e.target.value !== 'cooldown');
  });

  $('guardianForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = $('guardianForm').querySelector('button[type="submit"]');
    const oldText = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Salvando...';
    }
    try {
      const newPin = ($('newGuardianPinInput').value || '').trim();
      const confirmPin = $('confirmGuardianPinInput') ? ($('confirmGuardianPinInput').value || '').trim() : newPin;
      if (newPin && newPin.length < 4) {
        showToast('O PIN do Guardião precisa ter pelo menos 4 dígitos.', true);
        return;
      }
      if (newPin && confirmPin !== newPin) {
        showToast('Os dois PINs não coincidem. Digite o mesmo PIN para confirmar.', true);
        return;
      }
      let chosenMode = $('shieldModeSelect').value;
      if (newPin && chosenMode !== 'guardian') {
        chosenMode = 'guardian';
        $('shieldModeSelect').value = 'guardian';
      }
      const payload = {
        shieldMode: chosenMode,
        cooldownHours: Number($('cooldownHoursSelect').value),
        userName: $('userNameInput') ? $('userNameInput').value : undefined,
        guardianRelation: $('guardianRelationSelect') ? $('guardianRelationSelect').value : undefined,
        guardianName: $('guardianNameInput').value,
        guardianPhone: $('guardianPhoneInput').value,
        guardianEmail: $('guardianEmailInput').value,
        guardianNotifyOnPanic: $('notifyPanicCheck').checked,
        guardianNotifyOnUnlock: $('notifyUnlockCheck').checked,
        guardianNotifyOnAttempt: $('notifyAttemptCheck').checked,
        newGuardianPin: newPin || undefined,
        currentGuardianPin: $('currentGuardianPinInput').value || undefined
      };
      if ($('guardianWaApiKeyInput') && $('guardianWaApiKeyInput').value.trim()) {
        payload.guardianWhatsappApiKey = $('guardianWaApiKeyInput').value.trim();
      }
      if ($('guardianNtfyInput')) {
        payload.guardianNtfyTopic = $('guardianNtfyInput').value.trim();
      }
      if ($('guardianWebhookInput').value.trim()) payload.guardianWebhookUrl = $('guardianWebhookInput').value.trim();
      if ($('guardianTgTokenInput').value.trim()) payload.guardianTelegramBotToken = $('guardianTgTokenInput').value.trim();
      if ($('guardianTgChatInput').value.trim()) payload.guardianTelegramChatId = $('guardianTgChatInput').value.trim();

      const data = await api('/api/guardian/setup', { method: 'POST', body: JSON.stringify(payload) });
      renderState(data.state);
      $('newGuardianPinInput').value = '';
      if ($('confirmGuardianPinInput')) $('confirmGuardianPinInput').value = '';
      $('currentGuardianPinInput').value = '';
      if (nativeBridge && newPin) {
        nativeBridge.saveServerConfig(getApiBaseUrl(), getOrCreateProfileId());
        nativeBridge.armWithPin(newPin);
        refreshAndroidPermissionsUi();
      }
      showToast(newPin ? 'Guardião salvo e trava por PIN ativada!' : 'Proteção atualizada!');
    } catch (err) {
      showToast(err.message, true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = oldText;
      }
    }
  });

  async function runTestAlert() {
    try {
      const data = await api('/api/guardian/test-alert', { method: 'POST', body: '{}' });
      renderState(data.state);
      showToast(data.message);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  $('testAlertBtn').addEventListener('click', runTestAlert);
  if ($('testWaBtnTop')) $('testWaBtnTop').addEventListener('click', runTestAlert);

  function renderWaPollStatus(wa) {
    const waPill = $('waAutoStatusPill');
    const qrBox = $('waQrBox');
    const qrImg = $('waQrImg');
    if (wa.connected) {
      clearInterval(waPollTimerId);
      if (qrBox) qrBox.classList.add('hidden');
      if ($('connectWaBtn')) $('connectWaBtn').classList.add('hidden');
      if ($('disconnectWaBtn')) $('disconnectWaBtn').classList.remove('hidden');
      if (waPill) {
        waPill.textContent = `WhatsApp Conectado (${wa.connectedPhone || 'Online'})`;
        waPill.classList.remove('pill-paused');
        waPill.classList.add('pill-active');
      }
      showToast('WhatsApp conectado com sucesso! Agora os avisos são 100% automáticos.');
      api('/api/state').then(renderState).catch(() => {});
      return;
    }
    if (wa.status === 'qr' && wa.qrDataUrl && qrBox && qrImg) {
      qrImg.src = wa.qrDataUrl;
      qrBox.classList.remove('hidden');
      if (waPill) waPill.textContent = 'Escaneie o QR Code no celular';
    } else if (wa.status === 'connecting' && waPill) {
      waPill.textContent = 'Gerando QR Code...';
    } else if (wa.lastError) {
      clearInterval(waPollTimerId);
      showToast(wa.lastError, true);
    }
  }

  if ($('connectWaBtn')) {
    $('connectWaBtn').addEventListener('click', async () => {
      try {
        showToast('Gerando QR Code do WhatsApp...');
        const st = await api('/api/whatsapp/connect', { method: 'POST', body: '{}' });
        renderWaPollStatus(st);
        clearInterval(waPollTimerId);
        let waPollTicks = 0;
        waPollTimerId = setInterval(async () => {
          waPollTicks += 1;
          if (waPollTicks > 45) {
            clearInterval(waPollTimerId);
            if ($('waQrBox')) $('waQrBox').classList.add('hidden');
            if ($('waAutoStatusPill')) $('waAutoStatusPill').textContent = 'QR Code expirado';
            showToast('QR Code expirou. Clique novamente em Conectar WhatsApp.', true);
            return;
          }
          try {
            const cur = await api('/api/whatsapp/status');
            renderWaPollStatus(cur);
          } catch (_err) {}
        }, 2000);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  if ($('disconnectWaBtn')) {
    $('disconnectWaBtn').addEventListener('click', async () => {
      try {
        clearInterval(waPollTimerId);
        await api('/api/whatsapp/disconnect', { method: 'POST', body: '{}' });
        const fresh = await api('/api/state');
        renderState(fresh);
        showToast('WhatsApp desconectado.');
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  $('scheduleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/schedule', {
        method: 'POST',
        body: JSON.stringify({
          enabled: $('scheduleEnabledCheck').checked,
          startHour: Number($('scheduleStartHour').value),
          endHour: Number($('scheduleEndHour').value),
          weekendsAllDay: $('scheduleWeekendsCheck').checked,
          guardianPin: $('unlockPinInput').value || undefined
        })
      });
      renderState(data.state);
      showToast('Horário salvo!');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('requestUnlockBtn').addEventListener('click', async () => {
    try {
      const data = await api('/api/unlock/request', {
        method: 'POST',
        body: JSON.stringify({ guardianPin: $('unlockPinInput').value || undefined })
      });
      renderState(data.state);
      $('unlockPinInput').value = '';
      showToast(data.message);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('cancelUnlockBtn').addEventListener('click', async () => {
    try {
      const data = await api('/api/unlock/cancel', { method: 'POST', body: '{}' });
      renderState(data.state);
      showToast(data.message);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('toggleProtectionBtn').addEventListener('click', async () => {
    if (!currentState) return;
    try {
      const nextActive = !currentState.protectionActive;
      const data = await api('/api/profile', {
        method: 'POST',
        body: JSON.stringify({
          protectionActive: nextActive,
          guardianPin: $('unlockPinInput').value || undefined
        })
      });
      renderState(data.state);
      showToast(nextActive ? 'Proteção reativada!' : 'Proteção pausada.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Diário
  $('journalIntensity').addEventListener('input', (e) => {
    $('intensityVal').textContent = e.target.value;
  });

  $('journalForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/journal', {
        method: 'POST',
        body: JSON.stringify({
          emotion: $('journalEmotion').value,
          trigger: $('journalTrigger').value,
          intensity: Number($('journalIntensity').value),
          resisted: $('journalResisted').checked,
          notes: $('journalNotes').value
        })
      });
      renderState(data.state);
      $('journalNotes').value = '';
      showToast('Salvo no diário!');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Sincronização & DNS Mobile (Android/iPhone)
  if ($('copyMobileDohBtn')) {
    $('copyMobileDohBtn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('mobileDohUrlInput').value);
        showToast('Link DNS Seguro copiado!');
      } catch (_err) {
        $('mobileDohUrlInput').select();
        showToast('Copie o link selecionado.');
      }
    });
  }

  $('copyProfileIdBtn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('currentProfileIdInput').value);
      showToast('Código copiado!');
    } catch (_err) {
      $('currentProfileIdInput').select();
      showToast('Copie o código selecionado.');
    }
  });

  $('switchProfileIdBtn').addEventListener('click', async () => {
    const newId = $('switchProfileIdInput').value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (newId.length < 6) {
      showToast('Código inválido.', true);
      return;
    }
    localStorage.setItem('escudo_profile_id', newId);
    $('switchProfileIdInput').value = '';
    try {
      const fresh = await api('/api/state');
      renderState(fresh);
      showToast('Perfil conectado!');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  try {
    const state = await api('/api/state');
    renderState(state);

    // Se aberto pelo Sentinela Visual apos bloquear um cassino (?sos=1), abre imediatamente a pausa de respiracao
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('sos') === '1') {
      const reasonParam = urlParams.get('reason');
      if (reasonParam) {
        showToast('Escudo Visual interveio: ' + reasonParam);
      }
      openPanicModal(true);
      window.history.replaceState({}, document.title, '/');
    }
  } catch (err) {
    showToast('Erro ao carregar: ' + err.message, true);
  }

  setInterval(updateLiveCounter, 1000);

  // Sinalizacao leve de presenca online para o painel ADM (/admin)
  function sendPresenceHeartbeat() {
    if (document.visibilityState === 'hidden') return;
    const ua = navigator.userAgent || '';
    const plat = nativeBridge
      ? 'android'
      : /android/i.test(ua)
        ? 'android'
        : /iphone|ipad/i.test(ua)
          ? 'ios'
          : /windows/i.test(ua)
            ? 'windows'
            : 'web';
    const payload = {
      platform: plat,
      armed: Boolean(currentState && currentState.protectionActive),
      licenseCode: (currentState && currentState.licenseCode) || localStorage.getItem('escudo_license_code') || ''
    };
    api('/api/heartbeat', { method: 'POST', body: JSON.stringify(payload) }).catch(() => {});
  }
  sendPresenceHeartbeat();
  setInterval(sendPresenceHeartbeat, 60000);

  if ('serviceWorker' in navigator && !nativeBridge) {
    const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (isLocal) {
      // Remove Service Workers antigos em localhost para nunca travar o Edge/Chrome em tela branca
      navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((r) => r.unregister().catch(() => {}));
      }).catch(() => {});
    } else {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }
}

document.addEventListener('DOMContentLoaded', init);
