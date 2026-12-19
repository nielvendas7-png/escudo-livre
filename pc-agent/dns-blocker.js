'use strict';

/**
 * Escudo Livre - Filtro DNS Local para Windows (UDP porta 53, zero dependencias externas)
 * Intercepta consultas DNS de TODOS os navegadores, TODOS os perfis do Chrome/Edge/Firefox,
 * janelas anonimas e aplicativos do PC.
 *
 * - Bloqueia qualquer subdominio (ex: br.melbet.com, m.betano.com)
 * - Bloqueia cassinos clandestinos NOVOS fora da lista via motor heuristico (shared/detector.js)
 * - Encaminha consultas seguras para DNS upstream (1.1.1.1 / 8.8.8.8) em milissegundos
 */
const dgram = require('dgram');
const fs = require('fs');
const path = require('path');

const DETECTOR_PATH = path.resolve(__dirname, '..', 'shared', 'detector.js');
let detector = require(DETECTOR_PATH);
const blocklistLoader = require('../shared/blocklist-loader.js');
const { extractDnsDomain, buildNxDomainResponse } = require('../shared/dns-codec.js');

function reloadDetectorSafe() {
  try {
    delete require.cache[require.resolve(DETECTOR_PATH)];
    detector = require(DETECTOR_PATH);
  } catch (_err) {}
}

function forwardDnsUdp(query, upstreamHost, upstreamPort = 53, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const client = dgram.createSocket('udp4');
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { client.close(); } catch (_err) {}
        reject(new Error('DNS upstream timeout'));
      }
    }, timeoutMs);

    client.on('message', (msg) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        try { client.close(); } catch (_err) {}
        resolve(msg);
      }
    });

    client.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        try { client.close(); } catch (_err) {}
        reject(err);
      }
    });

    client.send(query, upstreamPort, upstreamHost, (err) => {
      if (err && !settled) {
        settled = true;
        clearTimeout(timer);
        try { client.close(); } catch (_e2) {}
        reject(err);
      }
    });
  });
}

function createDnsBlocker(options = {}) {
  const listenHost = options.host || '127.0.0.1';
  const listenPort = options.port !== undefined ? options.port : 53;
  const serverUrl = (options.serverUrl || 'http://localhost:3845').replace(/\/$/, '');
  const upstreams = options.upstreams || ['1.1.1.1', '8.8.8.8'];
  const upstreamPort = options.upstreamPort || 53;
  const customForwarder = options.forwarder || null;

  // Carrega a lista principal imediatamente (0ms) e a mega-lista (736k+) sem clonar o Set na RAM
  const blockedSet = blocklistLoader.getMegaBlocklistSet();
  const allowlistSet = blocklistLoader.getAllowlistSet();
  let effectiveThreshold = 50;
  let protectionActive = true;
  const lastLogByDomain = new Map();

  async function syncFromServer() {
    try {
      const res = await fetch(`${serverUrl}/api/blocklist`, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.domains) && data.domains.length > 0) {
        for (const d of data.domains) {
          const clean = String(d).trim().toLowerCase().replace(/^www\./, '');
          if (clean) blockedSet.add(clean);
        }
      }
      if (Array.isArray(data.allowlistDomains) && data.allowlistDomains.length > 0) {
        for (const a of data.allowlistDomains) {
          const clean = String(a).trim().toLowerCase().replace(/^www\./, '');
          if (clean) allowlistSet.add(clean);
        }
      }
      if (typeof data.effectiveThreshold === 'number') {
        effectiveThreshold = data.effectiveThreshold;
      }
      if (typeof data.protectionActive === 'boolean') {
        protectionActive = data.protectionActive;
      }
    } catch (_err) {
      // Servidor web offline: segue operando 100% com motor + mega-lista embutida
    }
  }

  function reportBlockedAttempt(domain, score) {
    const now = Date.now();
    const prev = lastLogByDomain.get(domain) || 0;
    if (now - prev < 15000) return;
    lastLogByDomain.set(domain, now);

    fetch(`${serverUrl}/api/blocked-attempt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain, score, source: 'dns-windows' }),
      signal: AbortSignal.timeout(2000)
    }).catch(() => {});
  }

  const socket = dgram.createSocket('udp4');
  let syncInterval = null;
  let detectorWatcher = null;

  socket.on('message', async (msg, rinfo) => {
    const domain = extractDnsDomain(msg);
    if (domain && protectionActive) {
      const analysis = detector.analyzeTarget({
        url: domain,
        blocklist: blockedSet,
        allowlist: allowlistSet,
        threshold: effectiveThreshold,
        checkSearchQueries: false
      });

      if (analysis.blocked) {
        const nx = buildNxDomainResponse(msg);
        socket.send(nx, rinfo.port, rinfo.address);
        reportBlockedAttempt(analysis.domain, analysis.score);
        if (options.verbose) {
          console.log(`[Escudo DNS] BLOQUEADO: ${domain} (score=${analysis.score})`);
        }
        return;
      }
    }

    // Dominio seguro -> encaminha ao DNS upstream
    try {
      let responseBuf = null;
      if (customForwarder) {
        responseBuf = await customForwarder(msg, domain);
      } else {
        for (const up of upstreams) {
          try {
            responseBuf = await forwardDnsUdp(msg, up, upstreamPort, 2000);
            if (responseBuf) break;
          } catch (_err) {}
        }
      }
      if (responseBuf) {
        socket.send(responseBuf, rinfo.port, rinfo.address);
      }
    } catch (_err) {}
  });

  return {
    socket,
    getBlockedCount() {
      return blockedSet.size;
    },
    start() {
      return new Promise((resolve, reject) => {
        socket.once('error', reject);
        socket.bind(listenPort, listenHost, () => {
          socket.removeListener('error', reject);
          syncFromServer();
          syncInterval = setInterval(syncFromServer, 15000);
          syncInterval.unref();
          try {
            detectorWatcher = fs.watch(DETECTOR_PATH, () => reloadDetectorSafe());
            detectorWatcher.unref();
          } catch (_err) {}
          resolve(socket.address());
        });
      });
    },
    stop() {
      if (syncInterval) clearInterval(syncInterval);
      if (detectorWatcher) {
        try { detectorWatcher.close(); } catch (_err) {}
      }
      return new Promise((resolve) => {
        try {
          socket.close(() => resolve());
        } catch (_err) {
          resolve();
        }
      });
    },
    syncFromServer
  };
}

if (require.main === module) {
  const blocker = createDnsBlocker({
    host: process.env.ESCUDO_DNS_HOST || '127.0.0.1',
    port: Number(process.env.ESCUDO_DNS_PORT) || 53,
    serverUrl: process.env.ESCUDO_SERVER_URL || 'http://localhost:3845',
    verbose: true
  });

  blocker.start()
    .then((addr) => {
      console.log(`[Escudo DNS] Filtro DNS Local ativo em ${addr.address}:${addr.port} (${blocker.getBlockedCount().toLocaleString('pt-BR')} dominios carregados)`);
    })
    .catch((err) => {
      console.error('[Escudo DNS] Falha ao iniciar na porta 53 (execute como Administrador):', err.message);
      process.exit(1);
    });
}

module.exports = {
  createDnsBlocker,
  extractDnsDomain,
  buildNxDomainResponse
};
