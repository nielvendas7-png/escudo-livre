'use strict';

/**
 * Escudo Livre - Conector WhatsApp Proprio via QR Code (@whiskeysockets/baileys)
 * - Escaneie 1 unico QR Code (igual WhatsApp Web) na tela Protecao.
 * - Sessao salva em app/data/wa-auth (reconecta sozinho mesmo apos reiniciar o PC).
 * - Resolve automaticamente o 9o digito brasileiro via onWhatsApp() antes de enviar.
 */
const fs = require('fs');
const path = require('path');

function buildBrazilPhoneCandidates(rawPhone) {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length < 10) return [];
  if (digits.length <= 11) digits = '55' + digits;

  const list = [digits];
  // Brasil (55 + DDD 2 digitos + 9 digitos = 13 digitos -> tenta tambem sem o 9)
  if (digits.startsWith('55') && digits.length === 13 && digits[4] === '9') {
    list.push(digits.slice(0, 4) + digits.slice(5));
  } else if (digits.startsWith('55') && digits.length === 12) {
    // Tenta tambem adicionando o 9
    list.push(digits.slice(0, 4) + '9' + digits.slice(4));
  }
  return Array.from(new Set(list));
}

function createWhatsAppBridge(options = {}) {
  const authDir = options.authDir || path.join(__dirname, 'data', 'wa-auth');
  let sock = null;
  let status = 'disconnected'; // 'disconnected' | 'connecting' | 'qr' | 'connected'
  let qrDataUrl = null;
  let connectedPhone = null;
  let lastError = null;
  let reconnectTimer = null;
  let isStarting = false;
  let baileysAvailable = true;

  function hasSavedSession() {
    return fs.existsSync(path.join(authDir, 'creds.json'));
  }

  async function start() {
    if (isStarting || status === 'connected') return getStatus();
    isStarting = true;
    lastError = null;
    status = 'connecting';
    qrDataUrl = null;

    try {
      const baileys = await import('@whiskeysockets/baileys');
      const QRCode = require('qrcode');
      const pino = require('pino');

      const makeWASocket = baileys.default || baileys.makeWASocket;
      const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = baileys;

      fs.mkdirSync(authDir, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(authDir);

      let version;
      try {
        const verInfo = await fetchLatestBaileysVersion();
        version = verInfo.version;
      } catch (_err) {}

      const logger = pino({ level: 'silent' });
      const socketOpts = {
        auth: state,
        logger,
        printQRInTerminal: false,
        browser: ['Escudo Livre', 'Chrome', '1.0.0'],
        syncFullHistory: false,
        markOnlineOnConnect: false
      };
      if (version) socketOpts.version = version;

      sock = makeWASocket(socketOpts);

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            qrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 2 });
            status = 'qr';
            lastError = null;
          } catch (err) {
            lastError = 'Erro ao gerar imagem do QR Code: ' + err.message;
          }
        }

        if (connection === 'open') {
          status = 'connected';
          qrDataUrl = null;
          lastError = null;
          isStarting = false;
          const meId = sock?.user?.id || '';
          connectedPhone = meId.split(':')[0].split('@')[0] || 'Conectado';
          console.log(`[Escudo WhatsApp] Conectado com sucesso (${connectedPhone}).`);
        }

        if (connection === 'close') {
          isStarting = false;
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const loggedOut = statusCode === DisconnectReason.loggedOut;

          if (loggedOut) {
            status = 'disconnected';
            connectedPhone = null;
            qrDataUrl = null;
            lastError = 'Sessão desconectada no celular. Gere um novo QR Code para reconectar.';
            try {
              fs.rmSync(authDir, { recursive: true, force: true });
            } catch (_err) {}
          } else {
            status = 'connecting';
            clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(() => {
              start().catch(() => {});
            }, 4000);
            if (reconnectTimer.unref) reconnectTimer.unref();
          }
        }
      });

      isStarting = false;
      return getStatus();
    } catch (err) {
      isStarting = false;
      status = 'disconnected';
      if (err.code === 'ERR_MODULE_NOT_FOUND' || err.code === 'MODULE_NOT_FOUND') {
        baileysAvailable = false;
        lastError = 'Módulo WhatsApp não instalado (rode npm install).';
      } else {
        lastError = err.message || 'Falha ao iniciar WhatsApp.';
      }
      return getStatus();
    }
  }

  async function disconnect() {
    clearTimeout(reconnectTimer);
    try {
      if (sock) {
        await sock.logout().catch(() => {});
        sock.end(undefined);
      }
    } catch (_err) {}
    sock = null;
    status = 'disconnected';
    qrDataUrl = null;
    connectedPhone = null;
    lastError = null;
    try {
      fs.rmSync(authDir, { recursive: true, force: true });
    } catch (_err) {}
    return getStatus();
  }

  async function sendMessage(rawPhone, text) {
    if (status !== 'connected' || !sock) {
      return { ok: false, error: 'WhatsApp do Escudo Livre não está conectado. Escaneie o QR Code na aba Proteção.' };
    }

    const candidates = buildBrazilPhoneCandidates(rawPhone);
    if (candidates.length === 0) {
      return { ok: false, error: 'Número de WhatsApp inválido (informe com DDD).' };
    }

    try {
      let targetJid = `${candidates[0]}@s.whatsapp.net`;
      for (const cand of candidates) {
        try {
          const check = await sock.onWhatsApp(cand);
          if (Array.isArray(check) && check[0]?.exists && check[0]?.jid) {
            targetJid = check[0].jid;
            break;
          }
        } catch (_err) {}
      }

      await sock.sendMessage(targetJid, { text });
      return { ok: true, jid: targetJid };
    } catch (err) {
      return { ok: false, error: err.message || 'Falha ao enviar mensagem pelo WhatsApp.' };
    }
  }

  function getStatus() {
    return {
      available: baileysAvailable,
      status,
      connected: status === 'connected',
      qrDataUrl,
      connectedPhone,
      hasSavedSession: hasSavedSession(),
      lastError
    };
  }

  return {
    start,
    disconnect,
    sendMessage,
    getStatus,
    hasSavedSession
  };
}

module.exports = {
  createWhatsAppBridge,
  buildBrazilPhoneCandidates
};
