'use strict';

/**
 * Carregador de alto desempenho da Mega-Lista (700.000+ dominios) em Set O(1).
 * Usado pelo Filtro DNS do Windows (dns-blocker.js) e pelo servidor web (app/server.js).
 */
const fs = require('fs');
const path = require('path');

const BUILTIN_PATH = path.join(__dirname, 'blocklist.json');
const MEGA_PATH = path.join(__dirname, 'blocklist-mega.txt');

let cachedMegaSet = null;
let cachedAllowSet = null;
let cachedBuiltin = null;

function getBuiltinData() {
  if (!cachedBuiltin) {
    cachedBuiltin = JSON.parse(fs.readFileSync(BUILTIN_PATH, 'utf8'));
  }
  return cachedBuiltin;
}

function getAllowlistSet() {
  if (!cachedAllowSet) {
    const builtin = getBuiltinData();
    cachedAllowSet = new Set(
      (builtin.allowlistDomains || []).map((d) => String(d).trim().toLowerCase().replace(/^www\./, ''))
    );
  }
  return cachedAllowSet;
}

function getMegaBlocklistSet() {
  if (cachedMegaSet) return cachedMegaSet;
  const set = new Set();
  const builtin = getBuiltinData();

  for (const d of builtin.domains || []) {
    const clean = String(d).trim().toLowerCase().replace(/^www\./, '');
    if (clean) set.add(clean);
  }

  if (fs.existsSync(MEGA_PATH)) {
    const raw = fs.readFileSync(MEGA_PATH, 'utf8');
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const d = lines[i].trim();
      if (d) set.add(d);
    }
  }

  cachedMegaSet = set;
  return set;
}

function getCoreDomains() {
  const builtin = getBuiltinData();
  return [...(builtin.domains || [])];
}

module.exports = {
  getBuiltinData,
  getAllowlistSet,
  getMegaBlocklistSet,
  getCoreDomains
};
