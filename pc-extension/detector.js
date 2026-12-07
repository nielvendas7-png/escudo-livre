/**
 * Escudo Livre - Motor Inteligente de Deteccao de Cassinos Online e Clandestinos
 * Funciona tanto em Node.js (servidor/testes) quanto em Navegador/Extensao (UMD).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.EscudoDetector = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GAMBLING_TLDS = [
    '.bet',
    '.bet.br',
    '.casino',
    '.poker',
    '.bingo',
    '.lotto',
    '.juegos',
    '.win',
    '.vip',
    '.club',
    '.top',
    '.xyz',
    '.cc',
    '.game',
    '.games'
  ];

  // TLDs exclusivos de jogos de azar: bloqueio imediato com peso maximo
  const STRICT_GAMBLING_TLDS = ['.bet', '.bet.br', '.casino', '.poker', '.bingo', '.lotto'];

  // Tokens de alto risco em dominios (muito usados por plataformas clandestinas no Brasil)
  const HIGH_RISK_DOMAIN_TOKENS = [
    'tigrinho',
    'fortunetiger',
    'fortune-tiger',
    'fortuneox',
    'fortunerabbit',
    'fortunemouse',
    'fortunedragon',
    'pgsoft',
    'pgslot',
    'pgslots',
    'cassino',
    'casino',
    'slots',
    'slot777',
    'roleta',
    'aviator',
    'spaceman',
    'brazino',
    'bet777',
    '777bet',
    'bet888',
    '888bet',
    'pixbet',
    'apostas',
    'aposta',
    'esportebet',
    'tigrebet',
    'jogodotigre',
    'jogo-do-tigre',
    'cassinopix',
    'slotsvip',
    'betvip',
    'win777',
    'br777',
    'brabet',
    'jonbet',
    'estrelabet',
    'vaidebet',
    'pagbet',
    'superbet',
    'novibet',
    'betnacional',
    'betano',
    'bet365',
    'sportingbet',
    '1win',
    '1xbet',
    'pin-up',
    'mostbet',
    'melbet',
    'blazebet',
    'aaajogo',
    'kkjogo',
    'qqjogo',
    'p9bet',
    'afun',
    // Marcas offshore conhecidas por usar dominios espelho rotativos (ex: rab0na-2417.com)
    'rabona',
    'wazamba',
    'nomini',
    'malinacasino',
    'sportaza',
    'amunra',
    'myempire',
    'quickwin',
    'greatwin',
    'betinia',
    'fezbet',
    'powbet',
    'librabet',
    'alfcasino',
    'cadoola',
    'campobet',
    'casinia',
    'burancasino',
    'yoyocasino',
    'zulabet',
    'lightcasino',
    'frumzi',
    'slotspalace',
    'dollycasino',
    'neon54',
    'ohmyspins',
    'sgcasino',
    'posido',
    'excitewin',
    'casinoly',
    'betriot',
    'divaspin',
    'legiano',
    'spinanga',
    'gransino',
    'mrpacho',
    'vegasino',
    'paripesa',
    'megapari',
    'linebet',
    'helabet',
    'betwinner',
    'ivibet',
    'hellspin',
    'nationalcasino',
    'bizzocasino',
    'needforspin',
    'rollingslots',
    'icecasino',
    'vulkanvegas',
    'ggbet',
    'verdecasino',
    'hitnspin',
    'bdmbet',
    'ninecasino',
    'jokabet',
    'trustdice',
    'cloudbet',
    'bitsler',
    'bitstarz',
    '7bitcasino',
    'mbitcasino',
    'fairspin',
    'metaspins',
    'roobet',
    'rollbit',
    'duelbits',
    'gamdom',
    'bcgame',
    'chillbet',
    'playpix',
    'realsbet',
    'betfiery',
    'esportesdasorte',
    '20bet',
    '22bet',
    '1xslots',
    'dafabet',
    'pinnacle',
    'betfair',
    'betway',
    'betsson',
    'leovegas',
    'pokerstars',
    'ggpoker',
    'bodog',
    'bwin',
    'rivalo',
    'galerabet',
    '7games',
    'bet7k',
    // Cripto-cassinos e marcas .io/.gg/.com (incluindo camuflagem com x: gxmble)
    'gxmble',
    'gamble',
    'gambling',
    'sportsbook',
    'bookmaker',
    'wager',
    'rainbet',
    'jackbit',
    'donbet',
    'mystake',
    'freshbet',
    'rolletto',
    'velobet',
    'cosmobet',
    'megadice',
    'tgcasino',
    'luckyblock',
    'wsmcasino',
    'coinpoker',
    'betpanda',
    'cryptorino',
    'instantcasino',
    'goldenpanda',
    'sambaslots',
    'fastslots',
    'discasino',
    'jokersino',
    'metawin',
    'csgoroll',
    'csgoempire',
    'wildio',
    'vave',
    // Portais de demo slots e afiliados de cassinos (grandes gatilhos de recaida)
    'slotcatalog',
    'slotstemple',
    'slotjava',
    'demoslot',
    'vegasslotsonline',
    'freeslots',
    'askgamblers',
    'casinoguru',
    'bonusfinder',
    'sitesdeapostas',
    'apostaslegais',
    'cassinosonline'
  ];

  // Palavras comuns em PT/EN que contem "bet" mas NAO sao apostas (evita falsos positivos)
  const SAFE_BET_WORDS = /(alphabet|alfabet|diabet|bethesd|elizabet|tibet|better|between|betray|bethel|sorbet|sherbet|gabinet|kabinet|barbet|corbet|beterrab|betoneir|betum|beta([^a-z]|$))/i;
  const SAFE_SLOT_WORDS = /(sloth|timeslot|slotcar|slotted)/i;

  // Tokens medios no dominio (precisam combinar com outro sinal, TLD suspeito ou numeros 777/888/365)
  const MEDIUM_RISK_DOMAIN_TOKENS = [
    'bet',
    'tigre',
    'tiger',
    'fortune',
    'slot',
    'jackpot',
    'spin',
    'spins',
    'crash',
    'mines',
    'plinko',
    'double',
    'banca',
    'palpite',
    'palpites',
    'odd',
    'odds',
    'jogo',
    'jogos',
    'win',
    'lucky',
    'sorte',
    'ouro',
    'realbet',
    'pix',
    'saque'
  ];

  // Sinais fortes no conteudo da pagina (HTML / texto visivel / titulo)
  const PAGE_CONTENT_PATTERNS = [
    { pattern: /fortune\s*tiger|jogo\s*do\s*tigr(inho|e)|fortune\s*(ox|rabbit|mouse|dragon)/i, weight: 40, label: 'Referência a jogos de slots clandestinos (Tigrinho/Fortune)' },
    { pattern: /pg\s*soft|pragmatic\s*play|spribe|evolution\s*gaming|hacksaw\s*gaming/i, weight: 35, label: 'Provedor típico de jogos de cassino detectado' },
    { pattern: /aviator|spaceman|gates\s*of\s*olympus|sweet\s*bonanza|sugar\s*rush|big\s*bass/i, weight: 32, label: 'Título de jogo crash/slot detectado' },
    { pattern: /cassino\s*(online|ao\s*vivo)|casa\s*de\s*apostas|apostas\s*esportivas/i, weight: 35, label: 'Termos explícitos de cassino ou casa de apostas' },
    { pattern: /(b[oô]nus\s*de\s*boas[- ]vindas|rodadas?\s*gr[aá]tis|giros?\s*gr[aá]tis|free\s*spins)/i, weight: 28, label: 'Promoção típica de captação de apostas (bônus/rodadas grátis)' },
    { pattern: /(depositar?\s*(via\s*)?pix|dep[oó]sito\s*m[ií]nimo|saque\s*(r[aá]pido|instant[aâ]neo)\s*(via\s*)?pix)/i, weight: 24, label: 'Fluxo de depósito/saque PIX típico de plataforma de aposta' },
    { pattern: /(plataforma\s*(nova\s*)?pagando|bug\s*do\s*tigrinho|hor[aá]rios?\s*pagantes|banca\s*baixa|alavancagem\s*de\s*banca)/i, weight: 40, label: 'Linguagem típica de cassino clandestino / golpe de apostas' },
    { pattern: /(roleta\s*ao\s*vivo|blackjack|baccarat|ca[cç]a[- ]n[ií]quel|jackpot\s*progressivo)/i, weight: 30, label: 'Jogos de azar de cassino detectados na página' },
    { pattern: /(jogue\s*agora|aposte\s*agora|cadastre[- ]se\s*e\s*ganhe|ganhe\s*no\s*cadastro)/i, weight: 18, label: 'Chamada de ação agressiva de apostas' },
    { pattern: /(baixe\s*nosso\s*app.*super\s*pr[eê]mios|mostrando\s+\d+\s+de\s+\d+\s+jogos)/i, weight: 48, label: 'Layout padrão de plataforma clandestina de slots (WG/PG)' },
    { pattern: /(promo[cç][aã]o[\s\S]{0,60}convidar[\s\S]{0,60}saque|dep[oó]sito[\s\S]{0,120}saque[\s\S]{0,120}jogos)/i, weight: 45, label: 'Barra de navegação típica de cassino clandestino (Promoção/Convidar/Saque)' }
  ];

  // Contexto de ajuda/educacao/noticia reduz falsos positivos na analise de conteudo
  const SAFE_CONTEXT_PATTERNS = [
    /jogadores\s*an[oô]nimos/i,
    /como\s*(parar|vencer|superar|sair|largar)\s*(de\s*jogar|de\s*apostar|o\s*v[ií]cio|das\s*apostas|do\s*tigrinho)/i,
    /v[ií]cio\s*em\s*(jogos|apostas)|ludopatia|transtorno\s*do\s*jogo|ajuda\s*(v[ií]cio|apostas|jogos)|tratamento\s*(v[ií]cio|ludopatia|apostas)/i,
    /bloquear\s*(cassino|apostas|tigrinho|bets)|bloqueador\s*de\s*(apostas|cassino)/i,
    /centro\s*de\s*valoriza[cç][aã]o\s*da\s*vida|cvv\s*188/i,
    /escudo\s*livre/i,
    /reportagem|mat[eé]ria|jornalismo|minist[eé]rio\s*da\s*fazenda|pol[ií]cia\s*civil/i
  ];

  // Buscadores monitorados para interceptar pesquisas de cassinos antes dos resultados
  const SEARCH_ENGINE_RULES = [
    { hostPattern: /(^|\.)google\.[a-z.]+$/i, pathPattern: /^\/search/i, param: 'q' },
    { hostPattern: /(^|\.)bing\.com$/i, pathPattern: /^\/search/i, param: 'q' },
    { hostPattern: /(^|\.)duckduckgo\.com$/i, pathPattern: /^\//i, param: 'q' },
    { hostPattern: /(^|\.)search\.yahoo\.com$/i, pathPattern: /^\/search/i, param: 'p' },
    { hostPattern: /(^|\.)search\.brave\.com$/i, pathPattern: /^\/search/i, param: 'q' }
  ];

  const SEARCH_GAMBLING_PATTERNS = [
    { pattern: /(jogo\s*do\s*tigr(inho|e)|tigrinho|fortune\s*(tiger|ox|rabbit|mouse|dragon))/i, weight: 75, label: 'Busca por jogo de slot clandestino (Tigrinho/Fortune)' },
    { pattern: /(cassino\s*(online|pix|clandestino|ao\s*vivo|novo|pagando)|casino\s*online)/i, weight: 75, label: 'Busca direta por cassino online' },
    { pattern: /(plataforma\s*(nova\s*)?(pagando|de\s*aposta|de\s*jogos|do\s*tigrinho|bugada|chinesa)|link\s*(do\s*)?tigrinho)/i, weight: 80, label: 'Busca por plataforma clandestina de apostas' },
    { pattern: /(casa\s*de\s*apostas|site\s*de\s*apostas|apostar\s*(online|via\s*pix|agora)|b[oô]nus\s*(sem\s*dep[oó]sito|cassino|aposta))/i, weight: 70, label: 'Busca por casa de apostas ou bônus para apostar' },
    { pattern: /\b(betano|bet365|blaze|pixbet|betnacional|superbet|estrelabet|sportingbet|1win|1xbet|brabet|brazino777|vaidebet|jonbet|pg\s*soft|aviator|spaceman)\b/i, weight: 70, label: 'Busca por plataforma ou jogo de apostas conhecido' },
    { pattern: /(roleta\s*(online|pix|ao\s*vivo)|ca[cç]a[- ]n[ií]quel|slots?\s*(online|pix|pagando)|sinais?\s*(do\s*)?(tigrinho|aviator|mines))/i, weight: 70, label: 'Busca por jogos de azar ou sinais de apostas' }
  ];

  function extractSearchQuery(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return null;
    let raw = urlStr.trim();
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = 'https://' + raw;
    try {
      const u = new URL(raw);
      const host = u.hostname.toLowerCase();
      for (const rule of SEARCH_ENGINE_RULES) {
        if (rule.hostPattern.test(host) && rule.pathPattern.test(u.pathname)) {
          const q = (u.searchParams.get(rule.param) || '').trim();
          if (q) return { engine: host, query: q };
        }
      }
    } catch (_err) {}
    return null;
  }

  function analyzeSearchQuery(urlStr, threshold) {
    const found = extractSearchQuery(urlStr);
    if (!found) return null;

    const q = found.query;
    // Se a busca for claramente sobre ajuda, tratamento, bloqueio ou notícia, nunca bloqueia!
    for (const safePat of SAFE_CONTEXT_PATTERNS) {
      if (safePat.test(q)) {
        return {
          blocked: false,
          score: 0,
          riskLevel: 'safe',
          domain: found.engine,
          searchQuery: q,
          reasons: ['Busca relacionada a ajuda, recuperação ou informação segura'],
          matchedRule: 'search-safe',
          isAllowlisted: true
        };
      }
    }

    let score = 0;
    const reasons = [];
    for (const rule of SEARCH_GAMBLING_PATTERNS) {
      if (rule.pattern.test(q)) {
        score += rule.weight;
        reasons.push(`${rule.label} ("${q.slice(0, 60)}")`);
      }
    }

    if (score === 0) return null;

    const lim = typeof threshold === 'number' ? threshold : 50;
    score = Math.min(100, score);
    return {
      blocked: score >= lim,
      score,
      riskLevel: score >= 80 ? 'critical' : score >= lim ? 'high' : 'medium',
      domain: found.engine,
      searchQuery: q,
      reasons,
      matchedRule: 'search-query',
      isAllowlisted: false
    };
  }

  function deLeetVariants(str) {
    const base = String(str || '').toLowerCase();
    const mapI = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a' };
    const mapL = { '0': 'o', '1': 'l', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a' };
    const v1 = base.replace(/[0134578@]/g, (c) => mapI[c] || c);
    const v2 = base.replace(/[0134578@]/g, (c) => mapL[c] || c);
    return Array.from(new Set([base, v1, v2]));
  }

  function normalizeDomain(input) {
    if (!input || typeof input !== 'string') return '';
    let value = input.trim().toLowerCase();
    if (!value) return '';

    // Se vier sem protocolo, adiciona http:// para o parser URL funcionar
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
      value = 'http://' + value;
    }

    try {
      const parsed = new URL(value);
      return parsed.hostname.replace(/^www\./, '').replace(/\.$/, '');
    } catch (_err) {
      return input
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .split(/[/?#]/)[0]
        .replace(/:\d+$/, '')
        .replace(/\.$/, '');
    }
  }

  function extractUrlParts(input) {
    if (!input || typeof input !== 'string') {
      return { host: '', pathname: '', search: '', full: '' };
    }
    let raw = input.trim();
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
      raw = 'http://' + raw;
    }
    try {
      const u = new URL(raw);
      const host = u.hostname.replace(/^www\./, '').toLowerCase();
      return {
        host,
        pathname: (u.pathname || '').toLowerCase(),
        search: (u.search || '').toLowerCase(),
        full: (host + u.pathname + u.search).toLowerCase()
      };
    } catch (_err) {
      const host = normalizeDomain(input);
      return { host, pathname: '', search: '', full: input.toLowerCase() };
    }
  }

  function matchesDomainList(host, list) {
    if (!host || !list) return null;

    // Busca O(1) quando recebe um Set (suporta 700.000+ dominios em microsegundos)
    if (list instanceof Set) {
      if (list.has(host)) return host;
      let idx = host.indexOf('.');
      while (idx !== -1) {
        const parent = host.slice(idx + 1);
        if (list.has(parent)) return parent;
        idx = host.indexOf('.', idx + 1);
      }
      return null;
    }

    if (!Array.isArray(list)) return null;
    for (let i = 0; i < list.length; i++) {
      const entry = String(list[i] || '').trim().toLowerCase().replace(/^www\./, '');
      if (!entry) continue;
      if (host === entry || host.endsWith('.' + entry)) {
        return entry;
      }
    }
    return null;
  }

  /**
   * Analisa URL + dominio + (opcionalmente) titulo e texto da pagina.
   * Retorna { blocked, score, riskLevel, domain, reasons, matchedRule, isAllowlisted }
   */
  function analyzeTarget(input) {
    const opts = typeof input === 'string' ? { url: input } : (input || {});
    const urlStr = opts.url || opts.domain || '';
    const title = String(opts.title || '');
    const pageText = String(opts.pageText || '');
    const customBlocklist = (opts.blocklist instanceof Set || Array.isArray(opts.blocklist)) ? opts.blocklist : [];
    const customAllowlist = (opts.allowlist instanceof Set || Array.isArray(opts.allowlist)) ? opts.allowlist : [];
    const threshold = typeof opts.threshold === 'number' ? opts.threshold : 50;

    const parts = extractUrlParts(urlStr);
    const host = parts.host;
    const reasons = [];

    if (!host) {
      return {
        blocked: false,
        score: 0,
        riskLevel: 'safe',
        domain: '',
        reasons: ['URL inválida ou vazia'],
        matchedRule: null,
        isAllowlisted: false
      };
    }

    // 0. Antes da allowlist de buscadores, verificar se e uma busca por cassino no Google/Bing/etc.
    if (opts.checkSearchQueries !== false) {
      const searchResult = analyzeSearchQuery(urlStr, threshold);
      if (searchResult) {
        return searchResult;
      }
    }

    // 1. Checar allowlist (nunca bloquear sites de apoio, bancos, governo ou localhost)
    const allowMatch = matchesDomainList(host, customAllowlist);
    if (allowMatch) {
      return {
        blocked: false,
        score: 0,
        riskLevel: 'safe',
        domain: host,
        reasons: ['Domínio protegido na lista segura (' + allowMatch + ')'],
        matchedRule: 'allowlist:' + allowMatch,
        isAllowlisted: true
      };
    }

    // 2. Checar lista de bloqueio conhecida + comunitaria
    const blockMatch = matchesDomainList(host, customBlocklist);
    if (blockMatch) {
      return {
        blocked: true,
        score: 100,
        riskLevel: 'critical',
        domain: host,
        reasons: ['Domínio identificado na lista de cassinos/apostas (' + blockMatch + ')'],
        matchedRule: 'blocklist:' + blockMatch,
        isAllowlisted: false
      };
    }

    let score = 0;

    // 3. TLD exclusivo de apostas/cassino (.bet, .bet.br, .casino, .poker, etc.)
    for (const tld of STRICT_GAMBLING_TLDS) {
      if (host.endsWith(tld)) {
        score += 85;
        reasons.push('Extensão de domínio exclusiva de apostas/cassino (' + tld + ')');
        break;
      }
    }

    // TLD alternativo frequentemente usado por sites clandestinos (.vip, .win, .top, .cc, .xyz)
    const hasSuspiciousTld = GAMBLING_TLDS.some((tld) => !STRICT_GAMBLING_TLDS.includes(tld) && host.endsWith(tld));
    if (hasSuspiciousTld) {
      score += 18;
      reasons.push('Extensão frequentemente usada por domínios clandestinos/espelhos');
    }

    // 4. Tokens de alto risco no dominio (inclusive com camuflagem leetspeak: rab0na, b3tano, t1grinho)
    const hostLabelsRaw = host.split('.').slice(0, -1).join('-');
    const hostVariants = deLeetVariants(host);
    const compactVariants = hostVariants.map((v) => v.replace(/[^a-z0-9]/g, ''));
    let matchedHighRisk = false;
    for (const token of HIGH_RISK_DOMAIN_TOKENS) {
      const cleanToken = token.replace(/[^a-z0-9]/g, '');
      const hitNormal = host.includes(token) || host.replace(/[^a-z0-9]/g, '').includes(cleanToken);
      const hitDeLeet = !hitNormal && (
        hostVariants.some((v) => v.includes(token)) ||
        compactVariants.some((v) => v.includes(cleanToken))
      );
      if (hitNormal || hitDeLeet) {
        score += 75;
        reasons.push(
          hitDeLeet
            ? 'Nome de cassino/aposta camuflado com números ("' + token + '")'
            : 'Nome de domínio associado a cassino/aposta ("' + token + '")'
        );
        matchedHighRisk = true;
        break;
      }
    }

    // 4b. Regra estrutural universal para dominios com "bet" isolado, com numero ou prefixo de aposta
    // Pega play-20bet.com, 22bet-br.com, go-bet.net, superbet-vip.com, fastbet.io, bet-br.com
    const sld = host.split('.')[0] || '';
    const sldWithoutSafeBet = sld.replace(SAFE_BET_WORDS, '');
    const hasExplicitBetBrand =
      /(^|[-0-9])bet([-0-9]|$)/i.test(sldWithoutSafeBet) ||
      /(play|go|win|top|vip|br|bra|pix|fast|super|mega|max|pro|star|gold|ouro|real|cash|club|king|royal|lucky|sport|esporte|fut|gol|goal|game|jogo|slot|spin|live|online|casa|site|app|hub|zone|arena|prime|plus|boom|fire|flash|turbo|power|hot|big|rich|money|bonus|free|easy|best|new|nova|novo|mr|luva|tigre|tiger|leao|lion|bull|wolf|fox|dragon|panda)bet/i.test(sldWithoutSafeBet) ||
      /bet(play|go|win|top|vip|br|bra|pix|fast|super|mega|max|pro|star|gold|ouro|real|cash|club|king|royal|lucky|sport|esporte|fut|gol|goal|game|jogo|slot|spin|live|online|casa|site|app|hub|zone|arena|prime|plus|boom|fire|flash|turbo|power|hot|big|rich|money|bonus|free|easy|best|new|nova|novo|nacional|ano|365|777|888|999|7k|way|fair|sson|inia|riot|winner)/i.test(sldWithoutSafeBet);

    if (!matchedHighRisk && hasExplicitBetBrand) {
      score += 75;
      reasons.push('Domínio identificado pelo padrão estrutural de casa de apostas ("' + sld + '")');
      matchedHighRisk = true;
    }

    // Regra estrutural universal para dominios com "slot" (ex: slotcatalog.com, demoslot.com, freeslot.net)
    const sldWithoutSafeSlot = sld.replace(SAFE_SLOT_WORDS, '');
    if (!matchedHighRisk && /slot/i.test(sldWithoutSafeSlot)) {
      score += 75;
      reasons.push('Domínio identificado como site de slots / caça-níquel ("' + sld + '")');
      matchedHighRisk = true;
    }

    // 4c. Padrao de dominio espelho rotativo (ex: rab0na-2417.com, marca-8821.net) + leetspeak interno
    const hasMirrorNumberSuffix = /^[a-z0-9]{3,16}-\d{2,5}$/i.test(sld);
    const hasInternalLeet = /[a-z][013457][a-z]/i.test(sld);
    if (hasMirrorNumberSuffix) {
      score += 26;
      reasons.push('Estrutura de domínio espelho rotativo com código numérico ("' + sld + '")');
    }
    if (hasInternalLeet && (hasMirrorNumberSuffix || hasSuspiciousTld || matchedHighRisk)) {
      score += 32;
      reasons.push('Ofuscação típica de cassino clandestino (números no lugar de letras no domínio)');
    }

    // 5. Combinacoes heuristicas tipicas de clones clandestinos (ex: br777vip.com, tigre888.top, win365pix.cc)
    const hostLabels = deLeetVariants(hostLabelsRaw).join(' ');
    let mediumHits = [];
    for (const token of MEDIUM_RISK_DOMAIN_TOKENS) {
      const regex = new RegExp('(^|[^a-z])' + token + '([^a-z]|$)', 'i');
      if (regex.test(hostLabels) || hostLabels.includes(token)) {
        mediumHits.push(token);
      }
    }
    mediumHits = Array.from(new Set(mediumHits));

    const hasCasinoNumbers = /(777|888|999|365|555|666|77|88)/.test(hostLabels);
    const hasStrongSlotNumber = /(^|[^0-9])(777|888)($|[^0-9])/.test(sld) && !/boeing|airbus|flight/i.test(sld);
    if (hasStrongSlotNumber) {
      score += 55;
      reasons.push('Numeração clássica de caça-níquel/cassino no domínio (777/888)');
    }
    if (mediumHits.length >= 2) {
      score += 45;
      reasons.push('Combinação de termos de aposta no domínio (' + mediumHits.slice(0, 3).join(', ') + ')');
    } else if (mediumHits.length === 1) {
      score += 22;
      reasons.push('Termo suspeito no domínio ("' + mediumHits[0] + '")');
    }

    if (hasCasinoNumbers && (mediumHits.length >= 1 || hasSuspiciousTld)) {
      score += 30;
      reasons.push('Padrão numérico típico de cassino clandestino (777/888/365)');
    }

    // Padrao de clone curto com letras+numeros e TLD suspeito (ex: pg777.vip, br999.top, kk88.cc)
    if (/^[a-z]{1,4}\d{2,4}$/i.test(host.split('.')[0]) && hasSuspiciousTld) {
      score += 42;
      reasons.push('Estrutura curta alfanumérica típica de espelho clandestino');
    }

    // 6. Caminho da URL e parametros de rede de afiliados de cassinos (ex: /br/games/popular?mid=...&fluid=...)
    const urlPathSignals = /(\/cassino|\/casino|\/slots|\/fortune-tiger|\/tigrinho|\/aviator|\/apostas|\/crash|\/roleta|\/games\/(popular|slots|live|top|new|instant)|\/live-casino|\/sportsbook|\/sports\/prediction-markets|\/live-betting|pgsoft|pragmatic)/i;
    if (urlPathSignals.test(parts.pathname + parts.search)) {
      score += 32;
      reasons.push('Caminho da URL aponta para área de cassino, slots ou jogos de aposta');
    }

    const affiliateQueryHits = [
      /[?&]mid=\d+_\d+/i,
      /[?&]fluid=[a-f0-9-]{16,}/i,
      /[?&](btag|stag|affid|clickid|var1)=/i
    ].filter((re) => re.test(parts.search)).length;

    if (affiliateQueryHits >= 2) {
      score += 28;
      reasons.push('Parâmetros típicos de link de afiliado de cassino offshore (mid/fluid/btag)');
    }

    // 7. Analise de conteudo da pagina (quando disponivel — na extensao ou scanner)
    const combinedText = (title + '\n' + pageText).slice(0, 20000);
    if (combinedText.trim().length > 0) {
      let contentScore = 0;
      const contentReasons = [];

      for (const rule of PAGE_CONTENT_PATTERNS) {
        if (rule.pattern.test(combinedText)) {
          contentScore += rule.weight;
          contentReasons.push(rule.label);
        }
      }

      // Reduzir pontuacao se a pagina parecer claramente informativa/ajuda contra vicio
      let safeHits = 0;
      for (const safePat of SAFE_CONTEXT_PATTERNS) {
        if (safePat.test(combinedText)) safeHits++;
      }

      if (safeHits >= 2 && score < 50) {
        contentScore = Math.max(0, contentScore - 45);
      } else if (safeHits === 1 && score < 30) {
        contentScore = Math.max(0, contentScore - 20);
      }

      if (contentScore > 0) {
        score += contentScore;
        reasons.push(...contentReasons.slice(0, 3));
      }
    }

    score = Math.min(100, Math.max(0, score));
    const blocked = score >= threshold;
    let riskLevel = 'safe';
    if (score >= 80) riskLevel = 'critical';
    else if (score >= threshold) riskLevel = 'high';
    else if (score >= 25) riskLevel = 'medium';

    return {
      blocked,
      score,
      riskLevel,
      domain: host,
      reasons: reasons.length > 0 ? reasons : ['Nenhum indício de cassino ou aposta detectado'],
      matchedRule: blocked ? 'heuristic' : null,
      isAllowlisted: false
    };
  }

  return {
    normalizeDomain,
    extractUrlParts,
    matchesDomainList,
    extractSearchQuery,
    analyzeSearchQuery,
    analyzeTarget,
    STRICT_GAMBLING_TLDS,
    GAMBLING_TLDS
  };
});
