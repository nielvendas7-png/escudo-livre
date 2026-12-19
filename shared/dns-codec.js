'use strict';

/**
 * Escudo Livre - Codec DNS Wire-Format (RFC 1035 / RFC 8484) e Gerador de Perfil iOS (.mobileconfig)
 * Zero dependencias externas. Compartilhado entre:
 *  - app/server.js (DNS-over-HTTPS /dns-query para iPhone + Android + navegadores)
 *  - pc-agent/dns-blocker.js (DNS UDP porta 53 para Windows)
 */
const crypto = require('crypto');

function extractDnsQuestion(buf) {
  if (!Buffer.isBuffer(buf) || buf.length <= 12) return null;
  const labels = [];
  let offset = 12;
  let guard = 0;

  while (offset < buf.length && guard < 128) {
    guard++;
    const len = buf[offset];
    if (len === 0) {
      offset += 1;
      break;
    }
    // Ponteiro de compressao nao esperado na secao de pergunta
    if ((len & 0xc0) === 0xc0) return null;
    offset += 1;
    if (offset + len > buf.length) return null;
    labels.push(buf.subarray(offset, offset + len).toString('ascii'));
    offset += len;
  }

  if (labels.length === 0) return null;

  let qtype = 1; // A
  let questionEnd = offset;
  if (offset + 4 <= buf.length) {
    qtype = buf.readUInt16BE(offset);
    questionEnd = offset + 4;
  }

  return {
    domain: labels.join('.').toLowerCase(),
    qtype,
    questionEnd
  };
}

function extractDnsDomain(buf) {
  const q = extractDnsQuestion(buf);
  return q ? q.domain : null;
}

/**
 * Constroi resposta NXDOMAIN limpa (RFC 1035 / RFC 8484), removendo registros EDNS0/OPT
 * extras da secao Additional para total compatibilidade com Apple iOS mDNSResponder.
 */
function buildNxDomainResponse(query) {
  if (!Buffer.isBuffer(query) || query.length < 12) {
    return Buffer.isBuffer(query) ? Buffer.from(query) : Buffer.alloc(0);
  }

  const parsed = extractDnsQuestion(query);
  const sliceEnd = parsed && parsed.questionEnd >= 12 ? parsed.questionEnd : query.length;
  const resp = Buffer.from(query.subarray(0, sliceEnd));

  // QR=1 (resposta), OPCODE=0, AA=0, TC=0, RD=mantido | RA=1, Z=0, RCODE=3 (NXDOMAIN)
  resp[2] = (query[2] & 0x01) | 0x80;
  resp[3] = 0x83;

  resp.writeUInt16BE(parsed ? 1 : query.readUInt16BE(4), 4); // QDCOUNT
  resp.writeUInt16BE(0, 6); // ANCOUNT
  resp.writeUInt16BE(0, 8); // NSCOUNT
  resp.writeUInt16BE(0, 10); // ARCOUNT (sem OPT extra)
  return resp;
}

function deterministicUuid(seed) {
  const hex = crypto.createHash('sha256').update(String(seed)).digest('hex').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`.toUpperCase();
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Gera perfil nativo da Apple (.mobileconfig) para iPhone / iPad (iOS 14+).
 * Ativa DNS-over-HTTPS apontando para /dns-query/<profileId> em Wi-Fi e 4G/5G,
 * bloqueando todos os cassinos (inclusive Safari/Chrome/Aba Privada) e disparando
 * alertas automaticos no WhatsApp do Guardiao.
 */
function buildIosMobileConfig({ host, profileId }) {
  const cleanHost = String(host || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const safeProfile = String(profileId || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'default';
  const dohUrl = `https://${cleanHost}/dns-query/${safeProfile}`;
  const dnsUuid = deterministicUuid(`escudo-dns:${cleanHost}:${safeProfile}`);
  const rootUuid = deterministicUuid(`escudo-root:${cleanHost}:${safeProfile}`);

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>DNSSettings</key>
      <dict>
        <key>DNSProtocol</key>
        <string>HTTPS</string>
        <key>ServerURL</key>
        <string>${escapeXml(dohUrl)}</string>
      </dict>
      <key>OnDemandRules</key>
      <array>
        <dict>
          <key>Action</key>
          <string>Connect</string>
        </dict>
      </array>
      <key>PayloadDescription</key>
      <string>Bloqueia cassinos online e clones clandestinos (736k+ dominios + motor inteligente) e avisa o Guardiao no WhatsApp.</string>
      <key>PayloadDisplayName</key>
      <string>Cartada Final — DNS Anti-Cassino</string>
      <key>PayloadIdentifier</key>
      <string>br.org.escudolivre.dns.${escapeXml(safeProfile)}</string>
      <key>PayloadType</key>
      <string>com.apple.dnsSettings.managed</string>
      <key>PayloadUUID</key>
      <string>${dnsUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Ativa a protecao permanente do Cartada Final no iPhone (Safari, Chrome, Aba Privada, Wi-Fi e 4G/5G) com alerta automatico ao Guardiao.</string>
  <key>PayloadDisplayName</key>
  <string>Cartada Final — Protecao Anti-Cassino</string>
  <key>PayloadIdentifier</key>
  <string>br.org.escudolivre.profile.${escapeXml(safeProfile)}</string>
  <key>PayloadOrganization</key>
  <string>Cartada Final</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${rootUuid}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;
}

module.exports = {
  extractDnsQuestion,
  extractDnsDomain,
  buildNxDomainResponse,
  buildIosMobileConfig
};
