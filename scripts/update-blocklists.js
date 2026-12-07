'use strict';

/**
 * Escudo Livre - Atualizador de Mega-Lista de Cassinos e Casas de Apostas
 * Baixa, combina, higieniza e filtra contra falsos positivos as maiores listas
 * abertas de bloqueio de jogos de azar + lista curada brasileira.
 *
 * Saida: shared/blocklist-mega.txt (1 dominio por linha, pronto para busca O(1) em Set)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BUILTIN_PATH = path.join(ROOT, 'shared', 'blocklist.json');
const MEGA_OUT_PATH = path.join(ROOT, 'shared', 'blocklist-mega.txt');
const META_OUT_PATH = path.join(ROOT, 'shared', 'blocklist-mega.meta.json');

const SOURCES = [
  {
    name: 'HaGeZi Gambling (Wildcard OnlyDomains)',
    url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/gambling-onlydomains.txt',
    format: 'plain'
  },
  {
    name: 'StevenBlack Gambling-Only (Hosts)',
    url: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/gambling-only/hosts',
    format: 'hosts'
  },
  {
    name: 'Block List Project Gambling',
    url: 'https://blocklistproject.github.io/Lists/gambling.txt',
    format: 'hosts'
  }
];

const DOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

function isSafeAllowed(domain, allowSet) {
  if (allowSet.has(domain)) return true;
  const parts = domain.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const parent = parts.slice(i).join('.');
    if (allowSet.has(parent)) return true;
  }
  return false;
}

function parseLines(text, format) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    // Remove comentario inline
    const hashIdx = line.indexOf('#');
    if (hashIdx !== -1) line = line.slice(0, hashIdx).trim();
    if (!line) continue;

    let domain = '';
    if (format === 'hosts') {
      const cols = line.split(/\s+/);
      if (cols.length >= 2 && (cols[0] === '0.0.0.0' || cols[0] === '127.0.0.1')) {
        domain = cols[1];
      } else if (cols.length === 1) {
        domain = cols[0];
      }
    } else {
      domain = line.split(/\s+/)[0];
    }

    domain = domain.toLowerCase().replace(/^\*\./, '').replace(/^www\./, '').replace(/\.$/, '');
    if (!domain || domain === 'localhost' || domain === '0.0.0.0' || domain === 'broadcasthost') continue;
    if (DOMAIN_REGEX.test(domain)) {
      out.push(domain);
    }
  }
  return out;
}

async function run() {
  const builtin = JSON.parse(fs.readFileSync(BUILTIN_PATH, 'utf8'));
  const allowSet = new Set((builtin.allowlistDomains || []).map((d) => String(d).toLowerCase().replace(/^www\./, '')));

  const domainSet = new Set();
  for (const d of builtin.domains || []) {
    const clean = String(d).trim().toLowerCase().replace(/^www\./, '');
    if (DOMAIN_REGEX.test(clean) && !isSafeAllowed(clean, allowSet)) {
      domainSet.add(clean);
    }
  }

  const sourceStats = [];
  for (const src of SOURCES) {
    process.stdout.write(`[Escudo Livre] Baixando ${src.name}... `);
    try {
      const res = await fetch(src.url, {
        headers: { 'User-Agent': 'EscudoLivre-BlocklistUpdater/1.0' },
        signal: AbortSignal.timeout(30000)
      });
      if (!res.ok) {
        console.log(`FALHOU (HTTP ${res.status})`);
        sourceStats.push({ name: src.name, ok: false, status: res.status, added: 0 });
        continue;
      }
      const text = await res.text();
      const parsed = parseLines(text, src.format);
      let added = 0;
      for (const dom of parsed) {
        if (!isSafeAllowed(dom, allowSet) && !domainSet.has(dom)) {
          domainSet.add(dom);
          added++;
        }
      }
      console.log(`OK (${parsed.length} lidos, +${added} novos)`);
      sourceStats.push({ name: src.name, ok: true, parsed: parsed.length, added });
    } catch (err) {
      console.log(`ERRO (${err.message})`);
      sourceStats.push({ name: src.name, ok: false, error: err.message, added: 0 });
    }
  }

  const sorted = Array.from(domainSet).sort();
  fs.writeFileSync(MEGA_OUT_PATH, sorted.join('\n') + '\n', 'utf8');

  const meta = {
    updatedAt: new Date().toISOString(),
    totalDomains: sorted.length,
    sources: sourceStats
  };
  fs.writeFileSync(META_OUT_PATH, JSON.stringify(meta, null, 2), 'utf8');

  console.log('');
  console.log(`[Escudo Livre] MEGA-LISTA SALVA: ${sorted.length.toLocaleString('pt-BR')} dominios unicos de apostas/cassinos!`);
  console.log(`Arquivo: ${MEGA_OUT_PATH}`);
}

run().catch((err) => {
  console.error('[Escudo Livre] Erro fatal:', err);
  process.exit(1);
});
