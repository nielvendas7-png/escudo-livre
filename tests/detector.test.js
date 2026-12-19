'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const detector = require('../shared/detector.js');
const builtin = require('../shared/blocklist.json');

test('bloqueia dominios da lista conhecida', () => {
  const res = detector.analyzeTarget({
    url: 'https://www.betano.bet.br/casino',
    blocklist: builtin.domains,
    allowlist: builtin.allowlistDomains
  });
  assert.equal(res.blocked, true);
  assert.equal(res.score, 100);
});

test('detecta cassinos clandestinos NOVOS fora da lista (clones Tigrinho/slots)', () => {
  const clandestineUrls = [
    'https://novotigrinho777.vip',
    'https://pg777.top',
    'https://fortunetiger-pix.xyz/jogar',
    'https://super-roleta888.cc',
    'https://cassino-clandestino-novo.bet'
  ];

  for (const url of clandestineUrls) {
    const res = detector.analyzeTarget({
      url,
      blocklist: builtin.domains,
      allowlist: builtin.allowlistDomains
    });
    assert.equal(res.blocked, true, `Esperava bloquear ${url}, recebeu score ${res.score}`);
    assert.ok(res.score >= 50);
  }
});

test('detecta site clandestino com dominio generico pelo conteudo da pagina', () => {
  const res = detector.analyzeTarget({
    url: 'https://plataforma-nova-exemplo.com',
    title: 'Plataforma Nova Pagando - Fortune Tiger',
    pageText: 'Cadastre-se agora, deposite via PIX e receba rodadas gratis na PG Soft e Aviator!',
    blocklist: builtin.domains,
    allowlist: builtin.allowlistDomains
  });
  assert.equal(res.blocked, true);
  assert.ok(res.score >= 50);
});

test('nao gera falso positivo em sites seguros, bancos, governo e apoio', () => {
  const safeUrls = [
    'https://www.cvv.org.br/',
    'https://jogadoresanonimos.com.br/',
    'https://www.gov.br/saude',
    'https://nubank.com.br/',
    'https://g1.globo.com/economia/noticia/reportagem-sobre-vicio-em-apostas.ghtml',
    'https://www.receitas-da-vo.com.br/bolo-de-cenoura'
  ];

  for (const url of safeUrls) {
    const res = detector.analyzeTarget({
      url,
      blocklist: builtin.domains,
      allowlist: builtin.allowlistDomains
    });
    assert.equal(res.blocked, false, `Nao deveria bloquear ${url} (score=${res.score})`);
  }
});

test('nao bloqueia materia educativa sobre vicio em jogos mesmo citando termos', () => {
  const res = detector.analyzeTarget({
    url: 'https://blog-saude-exemplo.org/como-superar-vicio',
    title: 'Como superar o vicio em apostas e ludopatia',
    pageText: 'Reportagem de saude sobre ludopatia. Se voce precisa de ajuda, procure os Jogadores Anonimos ou o CVV 188.',
    blocklist: builtin.domains,
    allowlist: builtin.allowlistDomains
  });
  assert.equal(res.blocked, false);
});

test('bloqueia buscas de cassino no Google/Bing/DuckDuckGo e libera buscas de ajuda', () => {
  const blockedSearches = [
    'https://www.google.com/search?q=link+jogo+do+tigrinho',
    'https://www.google.com.br/search?q=plataforma+nova+pagando+pix',
    'https://www.bing.com/search?q=cassino+online+bonus',
    'https://duckduckgo.com/?q=betano+entrar'
  ];

  for (const url of blockedSearches) {
    const res = detector.analyzeTarget({
      url,
      blocklist: builtin.domains,
      allowlist: builtin.allowlistDomains
    });
    assert.equal(res.blocked, true, `Esperava bloquear busca: ${url}`);
    assert.equal(res.matchedRule, 'search-query');
  }

  const allowedSearches = [
    'https://www.google.com/search?q=como+parar+de+jogar+tigrinho',
    'https://www.google.com.br/search?q=ajuda+vicio+em+apostas+cvv',
    'https://www.google.com/search?q=receita+bolo+de+cenoura'
  ];

  for (const url of allowedSearches) {
    const res = detector.analyzeTarget({
      url,
      blocklist: builtin.domains,
      allowlist: builtin.allowlistDomains
    });
    assert.equal(res.blocked, false, `Nao deveria bloquear busca segura: ${url}`);
  }
});

test('bloqueia dominios espelho com leetspeak e afiliados (ex: rab0na-2417.com) sem falsos positivos', () => {
  const mirrorUrls = [
    'https://rab0na-2417.com/br/games/popular?mid=50453_1047989&fluid=5fc5a5b2-b159-4627-b4a2-36d9b08520e0&var1=17u59njahvy',
    'rab0na-2417.com', // apenas hostname (nivel DNS!)
    'https://play-20bet.com/br?btag=663781_8d1586d6582b4caa80e244e677dd2033&subid=17u59njahvy',
    'play-20bet.com', // apenas hostname (nivel DNS!)
    'https://gxmble777.io/sports/prediction-markets',
    'gxmble777.io', // apenas hostname (nivel DNS!)
    'https://slotcatalog.com/pt/slots/Fire-Rooster',
    'slotcatalog.com',
    'demoslot.com',
    'go-bet.net',
    'fastbet99.com',
    'b3t4no-9921.com',
    'm3lb3t-8810.net',
    'w4zamba-3041.com',
    'nov0cass-4821.com'
  ];

  for (const url of mirrorUrls) {
    const res = detector.analyzeTarget({
      url,
      blocklist: builtin.domains,
      allowlist: builtin.allowlistDomains
    });
    assert.equal(res.blocked, true, `Esperava bloquear espelho: ${url} (score=${res.score})`);
  }

  // Sites legitimos com numeros ou "bet" no meio da palavra nao devem ser bloqueados
  for (const safe of [
    'https://www.w3schools.com/js/',
    'https://www.r7.com/',
    'https://www.office.com/',
    'https://diabetes.org.br/',
    'https://www.alphabet.com/',
    'https://www.bethesda.net/'
  ]) {
    const res = detector.analyzeTarget({
      url: safe,
      blocklist: builtin.domains,
      allowlist: builtin.allowlistDomains
    });
    assert.equal(res.blocked, false, `Falso positivo em ${safe} (score=${res.score})`);
  }
});
