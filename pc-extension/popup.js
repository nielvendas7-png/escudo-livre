'use strict';

let currentConfig = null;
let extensionId = '';

function setMsg(text) {
  document.getElementById('msg').textContent = text;
}

async function refresh() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  if (!res || !res.ok) return;
  currentConfig = res.config;
  extensionId = res.extensionId || '';

  const badge = document.getElementById('statusBadge');
  badge.textContent = currentConfig.protectionActive ? 'Ativo' : 'Pausado';
  badge.classList.toggle('off', !currentConfig.protectionActive);

  const incBadge = document.getElementById('incognitoBadge');
  incBadge.textContent = res.incognitoAllowed ? 'Protegida' : 'Desativada';
  incBadge.classList.toggle('off', !res.incognitoAllowed);
  document.getElementById('incognitoWarning').classList.toggle('hidden', Boolean(res.incognitoAllowed));

  const tamperBadge = document.getElementById('tamperBadge');
  tamperBadge.textContent = currentConfig.antiTamperEnabled ? 'Blindado' : 'Desligado';
  tamperBadge.classList.toggle('off', !currentConfig.antiTamperEnabled);
  document.getElementById('enableTamperBtn').style.display = currentConfig.antiTamperEnabled ? 'none' : 'block';

  const nightBadge = document.getElementById('nightBadge');
  nightBadge.textContent = res.highRiskNow ? 'Ativo Agora' : 'Agendado';
  nightBadge.classList.toggle('night', Boolean(res.highRiskNow));

  document.getElementById('domainsCount').textContent = String(res.totalDomains || 0);
  document.getElementById('blockedCount').textContent = String(currentConfig.blockedCount || 0);
  document.getElementById('serverUrlInput').value = currentConfig.serverUrl || 'http://localhost:3845';
  document.getElementById('profileIdInput').value = currentConfig.profileId || 'default';

  const toggleBtn = document.getElementById('toggleBtn');
  if (!currentConfig.protectionActive) {
    toggleBtn.textContent = 'Reativar proteção agora';
  } else if (currentConfig.pendingDisableAt && currentConfig.pendingDisableAt > Date.now()) {
    toggleBtn.textContent = 'Cancelar pausa (Manter ativo)';
    setMsg(`Esfriamento até ${new Date(currentConfig.pendingDisableAt).toLocaleString('pt-BR')}`);
  } else {
    toggleBtn.textContent = `Solicitar pausa (Trava ${currentConfig.cooldownHours || 24}h)`;
  }
}

document.getElementById('openIncognitoSettingBtn').addEventListener('click', () => {
  chrome.tabs.create({ url: `chrome://extensions/?id=${extensionId}` });
});

document.getElementById('enableTamperBtn').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'ENABLE_ANTI_TAMPER' });
  setMsg('Trava anti-remoção ativada! A aba de extensões será bloqueada no impulso.');
  refresh();
});

document.getElementById('reportCurrentBtn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    setMsg('Abra um site http/https para bloquear.');
    return;
  }
  const res = await chrome.runtime.sendMessage({
    type: 'REPORT_DOMAIN',
    url: tab.url,
    tabId: tab.id
  });
  if (res && res.ok) {
    setMsg(`"${res.domain}" bloqueado imediatamente!`);
    refresh();
  } else {
    setMsg(res?.error || 'Não foi possível bloquear.');
  }
});

document.getElementById('openPanelBtn').addEventListener('click', () => {
  const url = (currentConfig && currentConfig.serverUrl) || 'http://localhost:3845';
  chrome.tabs.create({ url });
});

document.getElementById('saveServerBtn').addEventListener('click', async () => {
  const serverUrl = document.getElementById('serverUrlInput').value;
  const profileId = document.getElementById('profileIdInput').value;
  const res = await chrome.runtime.sendMessage({
    type: 'SAVE_SYNC_SETTINGS',
    serverUrl,
    profileId
  });
  if (res && res.ok) {
    setMsg(res.synced ? 'Sincronizado!' : 'Salvo! (Servidor offline no momento)');
    refresh();
  } else {
    setMsg(res?.error || 'Erro ao salvar.');
  }
});

document.getElementById('toggleBtn').addEventListener('click', async () => {
  if (!currentConfig) return;
  if (!currentConfig.protectionActive || (currentConfig.pendingDisableAt && currentConfig.pendingDisableAt > Date.now())) {
    await chrome.runtime.sendMessage({ type: 'ENABLE_PROTECTION' });
    setMsg('Proteção mantida ativa!');
    refresh();
    return;
  }
  const res = await chrome.runtime.sendMessage({ type: 'REQUEST_DISABLE' });
  if (res && res.disabled) {
    setMsg('Proteção pausada após o tempo de espera.');
  } else if (res && res.pendingDisableAt) {
    setMsg(`Trava iniciada! Liberação em ${new Date(res.pendingDisableAt).toLocaleString('pt-BR')}.`);
  }
  refresh();
});

refresh();
