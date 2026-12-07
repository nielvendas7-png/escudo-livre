'use strict';

let currentState = null;
let panicTimerId = null;
let breathTimerId = null;
let waPollTimerId = null;

const STRONG_REFLECTIONS = [
  {
    tag: 'PENSE NOS SEUS FILHOS E NA SUA FAMÍLIA',
    text: 'Antes de colocar mais um real nesse site, olhe mentalmente para o rosto de quem depende de você. Nenhum jogo vale a lágrima da sua família nem o futuro dos seus filhos.'
  },
  {
    tag: 'NÃO DESTRUA ANOS DE TRABALHO EM MINUTOS',
    text: 'Quanto suor custou sua casa, seu carro e tudo o que você construiu? O cassino online foi feito para arrancar em uma noite o que você levou anos trabalhando duro para conquistar.'
  },
  {
    tag: 'A ARMADILHA DE "RECUPERAR O QUE PERDEU"',
    text: 'Essa voz dizendo "só mais uma vez para recuperar" é exatamente a mentira que dobra a sua dívida. Ninguém recupera dinheiro dando mais dinheiro para a máquina que tomou tudo.'
  },
  {
    tag: 'O DINHEIRO SUADO NÃO É BRINQUEDO',
    text: 'Cada real na sua conta representa horas da sua vida longe da sua família, cansaço e esforço. Não entregue o seu salário para o dono de um cassino clandestino.'
  },
  {
    tag: 'LEMBRE-SE DO VAZIO DA ÚLTIMA VEZ',
    text: 'Lembre-se exatamente do nó na garganta, da angústia e da vergonha que você sentiu da última vez depois de zerar a banca. Você não precisa passar por aquele inferno de novo hoje.'
  },
  {
    tag: 'SUA CASA E SEUS BENS VALEM MAIS QUE UMA ILUSÃO',
    text: 'Pessoas perdem casa, carro, casamento e dignidade acreditando na "próxima jogada". Você ainda tem tempo de proteger tudo o que conquistou — basta fechar esta tela agora.'
  },
  {
    tag: 'O ALGORITMO É FEITO PARA VOCÊ PERDER',
    text: 'Essas plataformas são programadas matematicamente para te dar pequenas vitórias no começo e depois sugar até o último centavo. A única jogada em que você vence é NÃO JOGAR.'
  },
  {
    tag: 'QUEM TE AMA PRECISA DE VOCÊ INTEIRO',
    text: 'Sua esposa, seu marido, seus pais e seus filhos não precisam de um "prêmio milagroso" — eles precisam de você presente, em paz, dormindo tranquilo e sem mentir sobre dívidas.'
  },
  {
    tag: 'NÃO TROQUE A MESA DA SUA CASA POR UMA TELA',
    text: 'O dinheiro que vai para o PIX de uma casa de apostas é o dinheiro que falta no mercado, nas contas, no passeio em família e na tranquilidade do fim do mês.'
  },
  {
    tag: 'VOCÊ NÃO É ESCRAVO DESSE VÍCIO',
    text: 'A compulsão quer decidir por você agora. Respire fundo: esse impulso dura poucos minutos, mas o arrependimento de perder o seu patrimônio dura meses ou anos.'
  },
  {
    tag: 'PROTEJA O SEU NOME E A SUA DIGNIDADE',
    text: 'Dívida de aposta tira o sono, destrói a confiança de quem te ama e rouba sua paz. Hoje você pode escolher ser forte e manter a cabeça erguida.'
  },
  {
    tag: 'IMAGINE VOCÊ AMANHÃ DE MANHÃ',
    text: 'Amanhã ao acordar, você prefere sentir orgulho por ter resistido hoje com seu dinheiro intacto, ou acordar destruído pensando em como pagar o estrago de mais uma recaída?'
  },
  {
    tag: 'A CASA NUNCA PERDE — QUEM PAGA A CONTA É VOCÊ',
    text: 'Enquanto influenciadores e donos de plataformas ficam milionários exibindo luxo, quem financia isso são famílias endividadas. Pare de sustentar o lucro deles com o seu suor.'
  },
  {
    tag: 'SEUS BENS FORAM CONQUISTADOS COM HONRA',
    text: 'Não arrisque vender carro, estourar cartão ou pegar empréstimo por causa de um vício. Se você parar agora, o prejuízo para aqui. Se continuar, o fundo do poço fica mais fundo.'
  },
  {
    tag: 'SEUS FILHOS ESTÃO OBSERVANDO O SEU EXEMPLO',
    text: 'Mostre para quem você ama — e para você mesmo — que você é maior do que essa doença. Pedir ajuda é coragem; insistir no jogo é continuar se machucando.'
  },
  {
    tag: 'FECHAR ESTA TELA AGORA É A SUA MAIOR VITÓRIA',
    text: 'Cada vez que você diz NÃO no pico da fissura, o vício perde força e você recupera um pedaço da sua vida, da sua família e da sua liberdade.'
  }
];

function pickStrongReflection() {
  return STRONG_REFLECTIONS[Math.floor(Math.random() * STRONG_REFLECTIONS.length)];
}

function $(id) {
  return document.getElementById(id);
}

function getOrCreateProfileId() {
  // No PC local (localhost), usa SEMPRE 'default' para sincronizar com Ativar-Blindagem-Completa.bat, DNS e Sentinela Visual.
  // Na nuvem (link publico), cada pessoa recebe seu proprio codigo privado isolado.
  const isLocalPc = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (isLocalPc) {
    return 'default';
  }
  let id = localStorage.getItem('escudo_profile_id');
  if (!id || id.length < 6) {
    const rand = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
    id = 'escudo-' + rand;
    localStorage.setItem('escudo_profile_id', id);
  }
  return id;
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

async function api(path, options = {}) {
  const profileId = getOrCreateProfileId();
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Escudo-Profile': profileId,
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Não foi possível concluir a ação.');
  }
  return data;
}

function buildWhatsappHelpUrl(phone, guardianName) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  const fullPhone = digits.length <= 11 ? '55' + digits : digits;
  const text = encodeURIComponent(
    `Oi ${guardianName || ''}, estou com vontade forte de apostar agora e acionei o Escudo Livre. Pode falar comigo um minuto?`.trim()
  );
  return `https://wa.me/${fullPhone}?text=${text}`;
}

function buildMailtoHelpUrl(email, guardianName) {
  const clean = String(email || '').trim();
  if (!clean || !clean.includes('@')) return '';
  const subject = encodeURIComponent('Escudo Livre — Preciso de apoio agora');
  const body = encodeURIComponent(
    `Oi ${guardianName || ''},\n\nEstou passando por uma vontade forte de apostar agora e acionei o SOS do Escudo Livre. Se puder, me manda uma mensagem.\n\nObrigado.`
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
  const diffSec = Math.max(0, Math.floor((Date.now() - start) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;

  $('tDays').textContent = String(days);
  $('tHours').textContent = String(hours).padStart(2, '0');
  $('tMins').textContent = String(mins).padStart(2, '0');
  $('tSecs').textContent = String(secs).padStart(2, '0');

  const exactDays = diffSec / 86400;
  const saved = exactDays * (Number(currentState.dailySpendBRL) || 0);
  $('statSaved').textContent = formatBRL(saved);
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

  // Exibe o assistente de configuração única na primeira visita
  if (state.setupCompleted === false && $('onboardingModal')) {
    $('obReason').value = state.personalReason || '';
    $('obDailySpend').value = state.dailySpendBRL ?? 50;
    $('onboardingModal').classList.remove('hidden');
  } else if ($('onboardingModal')) {
    $('onboardingModal').classList.add('hidden');
  }

  // Badges topo
  const activeProfileId = state.profileId || getProfileId();
  if ($('downloadIosProfileBtn')) {
    $('downloadIosProfileBtn').href = `/api/ios-profile.mobileconfig?profile=${encodeURIComponent(activeProfileId)}`;
  }
  if ($('mobileDohUrlInput')) {
    $('mobileDohUrlInput').value = `${window.location.origin}/dns-query/${encodeURIComponent(activeProfileId)}`;
  }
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
  $('statDomains').textContent = Number(state.stats.totalProtectedDomains || 0).toLocaleString('pt-BR');

  // Meta
  $('inputReason').value = state.personalReason || '';
  $('inputDailySpend').value = state.dailySpendBRL ?? 50;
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
    waPrev.textContent = `"Escudo Livre — Aviso de Apoio: ${who} tentou acessar ou pesquisar um site de apostas agora. O acesso foi bloqueado automaticamente. Se puder, ligue ou mande uma mensagem com carinho."`;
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

async function init() {
  populateHourSelects();
  getOrCreateProfileId();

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
            dailySpendBRL: Number($('obDailySpend').value || 50),
            shieldMode: 'guardian',
            guardianName: $('obGuardianName').value,
            guardianPhone: $('obGuardianPhone').value,
            guardianPin: pin
          })
        });
        renderState(data.state);
        showToast(data.message);
      } catch (err) {
        showToast(err.message, true);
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
        personalReason: $('inputReason').value,
        dailySpendBRL: Number($('inputDailySpend').value)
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
    try {
      const payload = {
        shieldMode: $('shieldModeSelect').value,
        cooldownHours: Number($('cooldownHoursSelect').value),
        userName: $('userNameInput') ? $('userNameInput').value : undefined,
        guardianRelation: $('guardianRelationSelect') ? $('guardianRelationSelect').value : undefined,
        guardianName: $('guardianNameInput').value,
        guardianPhone: $('guardianPhoneInput').value,
        guardianEmail: $('guardianEmailInput').value,
        guardianNotifyOnPanic: $('notifyPanicCheck').checked,
        guardianNotifyOnUnlock: $('notifyUnlockCheck').checked,
        guardianNotifyOnAttempt: $('notifyAttemptCheck').checked,
        newGuardianPin: $('newGuardianPinInput').value || undefined,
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
      $('currentGuardianPinInput').value = '';
      showToast('Proteção atualizada!');
    } catch (err) {
      showToast(err.message, true);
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
        waPollTimerId = setInterval(async () => {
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
  if ('serviceWorker' in navigator) {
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
