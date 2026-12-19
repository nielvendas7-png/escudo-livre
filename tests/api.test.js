'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const http = require('node:http');
const { createServer, isInHighRiskWindow } = require('../app/server.js');

async function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'escudo-livre-test-'));
  const dataPath = path.join(tmpDir, 'state.json');
  const server = createServer({ dataPath });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

test('API completa: estado, denuncia, exportacao, trava de cooldown e modo guardiao', async () => {
  const srv = await startTestServer();
  try {
    // 1. Health & state
    const health = await fetch(`${srv.baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const initialState = await fetch(`${srv.baseUrl}/api/state`).then((r) => r.json());
    assert.equal(initialState.protectionActive, true);
    assert.equal(initialState.shieldMode, 'cooldown');

    // 2. Nao permite desativar protecao imediatamente no modo cooldown
    const disableRes = await fetch(`${srv.baseUrl}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ protectionActive: false })
    });
    assert.equal(disableRes.status, 403);

    // 3. Denunciar novo cassino clandestino e verificar na lista + exportacao
    const repRes = await fetch(`${srv.baseUrl}/api/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://clandestino-teste999.vip/bonus', category: 'Clone Tigrinho' })
    });
    assert.equal(repRes.status, 201);

    const hostsText = await fetch(`${srv.baseUrl}/api/blocklist/export?format=hosts`).then((r) => r.text());
    assert.ok(hostsText.includes('0.0.0.0 clandestino-teste999.vip'));

    const adguardText = await fetch(`${srv.baseUrl}/api/blocklist/export?format=adguard`).then((r) => r.text());
    assert.ok(adguardText.includes('||clandestino-teste999.vip^'));

    // 4. Nao permite denunciar dominio da lista segura (ex: cvv.org.br)
    const badRep = await fetch(`${srv.baseUrl}/api/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://cvv.org.br' })
    });
    assert.equal(badRep.status, 400);

    // 5. Ativar Modo Guardiao com PIN seguro
    const guardSetup = await fetch(`${srv.baseUrl}/api/guardian/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shieldMode: 'guardian',
        guardianName: 'Maria',
        guardianPhone: '11988887777',
        newGuardianPin: '2580'
      })
    });
    assert.equal(guardSetup.status, 200);

    // 6. PIN errado bloqueia desbloqueio
    const wrongPin = await fetch(`${srv.baseUrl}/api/unlock/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guardianPin: '0000' })
    });
    assert.equal(wrongPin.status, 403);

    // 7. PIN correto libera janela temporaria
    const rightPin = await fetch(`${srv.baseUrl}/api/unlock/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guardianPin: '2580' })
    });
    assert.equal(rightPin.status, 200);

    // 8. Cancelar desbloqueio mantem protecao firme
    const cancelRes = await fetch(`${srv.baseUrl}/api/unlock/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(cancelRes.status, 200);

    // 9. Registrar entrada no diario de gatilhos
    const journalRes = await fetch(`${srv.baseUrl}/api/journal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        emotion: 'Ansiedade',
        trigger: 'Anuncio no Instagram',
        intensity: 4,
        resisted: true,
        notes: 'Usei a respiracao guiada.'
      })
    });
    assert.equal(journalRes.status, 201);
    const journalData = await journalRes.json();
    assert.equal(journalData.state.stats.resistedCravingsCount, 1);
  } finally {
    await srv.close();
  }
});

test('isolamento multiusuario, modo madrugada e envio real de alerta via webhook', async () => {
  const srv = await startTestServer();
  const receivedWebhooks = [];
  const webhookServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      receivedWebhooks.push(JSON.parse(body));
      res.writeHead(200);
      res.end('ok');
    });
  });
  await new Promise((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
  const webhookUrl = `http://127.0.0.1:${webhookServer.address().port}/hook`;

  try {
    // 1. Perfis separados mantem dados pessoais isolados
    await fetch(`${srv.baseUrl}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-maria' },
      body: JSON.stringify({ personalReason: 'Motivo privado da Maria' })
    });
    const joaoState = await fetch(`${srv.baseUrl}/api/state`, {
      headers: { 'X-Escudo-Profile': 'perfil-joao' }
    }).then((r) => r.json());
    assert.notEqual(joaoState.personalReason, 'Motivo privado da Maria');

    // 2. Denuncia feita por Maria protege tambem Joao (lista comunitaria compartilhada)
    await fetch(`${srv.baseUrl}/api/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-maria' },
      body: JSON.stringify({ url: 'https://clone-comunitario777.vip' })
    });
    const joaoBlocklist = await fetch(`${srv.baseUrl}/api/blocklist`, {
      headers: { 'X-Escudo-Profile': 'perfil-joao' }
    }).then((r) => r.json());
    assert.ok(joaoBlocklist.domains.includes('clone-comunitario777.vip'));

    // 3. Logica de janela de alto risco (22h as 06h e fins de semana)
    assert.equal(isInHighRiskWindow({ enabled: true, startHour: 22, endHour: 6 }, new Date(2026, 11, 7, 23, 30)), true);
    assert.equal(isInHighRiskWindow({ enabled: true, startHour: 22, endHour: 6 }, new Date(2026, 11, 7, 3, 15)), true);
    assert.equal(isInHighRiskWindow({ enabled: true, startHour: 22, endHour: 6 }, new Date(2026, 11, 7, 14, 0)), false);
    assert.equal(
      isInHighRiskWindow({ enabled: true, startHour: 22, endHour: 6, weekendsAllDay: true }, new Date(2026, 11, 6, 14, 0)),
      true
    );

    // 4. Atualizar horario via API
    const schedRes = await fetch(`${srv.baseUrl}/api/schedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-maria' },
      body: JSON.stringify({ enabled: true, startHour: 21, endHour: 7, weekendsAllDay: true })
    });
    assert.equal(schedRes.status, 200);
    const schedData = await schedRes.json();
    assert.equal(schedData.state.highRiskSchedule.startHour, 21);
    assert.equal(schedData.state.highRiskSchedule.weekendsAllDay, true);

    // 5. Configurar Webhook do Guardiao e disparar alerta no Botao de Panico
    await fetch(`${srv.baseUrl}/api/guardian/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-maria' },
      body: JSON.stringify({
        guardianName: 'Carlos',
        guardianWebhookUrl: webhookUrl,
        guardianNotifyOnPanic: true
      })
    });

    const panicRes = await fetch(`${srv.baseUrl}/api/panic-alert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-maria' },
      body: '{}'
    });
    assert.equal(panicRes.status, 200);
    assert.equal(receivedWebhooks.length, 1);
    assert.equal(receivedWebhooks[0].event, 'panic');
    assert.ok(receivedWebhooks[0].content.includes('Botão SOS'));

    // 6. Onboarding unico ativa tudo em 1 chamada e trava imediatamente
    const obBefore = await fetch(`${srv.baseUrl}/api/state`, {
      headers: { 'X-Escudo-Profile': 'perfil-novo' }
    }).then((r) => r.json());
    assert.equal(obBefore.setupCompleted, false);

    const obDone = await fetch(`${srv.baseUrl}/api/onboarding/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-novo' },
      body: JSON.stringify({
        personalReason: 'Pelo futuro dos meus filhos',
        dailySpendBRL: 80,
        shieldMode: 'guardian',
        guardianName: 'Ana',
        guardianPhone: '11977776666',
        guardianPin: '4321'
      })
    });
    assert.equal(obDone.status, 200);
    const obJson = await obDone.json();
    assert.equal(obJson.state.setupCompleted, true);
    assert.equal(obJson.state.shieldMode, 'guardian');
    assert.equal(obJson.state.highRiskSchedule.enabled, true);

    // Apos onboarding, o proprio usuario nao pode pausar sem PIN do guardiao
    const blockDisable = await fetch(`${srv.baseUrl}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-novo' },
      body: JSON.stringify({ protectionActive: false })
    });
    assert.equal(blockDisable.status, 403);

    // Tentativa de resetar ou sobrescrever o PIN via onboarding novamente e bloqueada (HTTP 403)
    const blockPinReset = await fetch(`${srv.baseUrl}/api/onboarding/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-novo' },
      body: JSON.stringify({ shieldMode: 'guardian', guardianPin: '9999' })
    });
    assert.equal(blockPinReset.status, 403);

    // 7. Sentinela Visual (/api/analyze-screen) detecta interface de cassino pelo OCR mesmo em dominio desconhecido
    const visualBlock = await fetch(`${srv.baseUrl}/api/analyze-screen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-novo' },
      body: JSON.stringify({
        processName: 'chrome',
        windowTitle: 'Jogos Populares',
        browserUrl: 'https://fruta-aleatoria-2026.example',
        ocrText: 'CASSINO AO VIVO FAST GAMES Cupom de apostas 100% Bonus de primeiro deposito Fortune Tiger'
      })
    }).then((r) => r.json());
    assert.equal(visualBlock.blocked, true);
    assert.ok(visualBlock.score >= 80);

    // Janela segura (ex: editor de codigo ou tela do proprio Escudo Livre) nunca e bloqueada
    const visualSafe = await fetch(`${srv.baseUrl}/api/analyze-screen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-novo' },
      body: JSON.stringify({
        processName: 'chrome',
        windowTitle: 'Escudo Livre',
        browserUrl: 'http://localhost:3845',
        ocrText: 'Escudo Livre pausa de 60 segundos'
      })
    }).then((r) => r.json());
    assert.equal(visualSafe.blocked, false);

    // 8. Disparo automatico de WhatsApp (CallMeBot mock) ao tentar acessar site de apostas + anti-spam 5 min
    const receivedWhatsapps = [];
    const mockWaServer = http.createServer((req, res) => {
      receivedWhatsapps.push(req.url);
      res.writeHead(200);
      res.end('Message queued');
    });
    await new Promise((resolve) => mockWaServer.listen(0, '127.0.0.1', resolve));
    const prevCallMeBot = process.env.CALLMEBOT_BASE_URL;
    process.env.CALLMEBOT_BASE_URL = `http://127.0.0.1:${mockWaServer.address().port}/whatsapp.php`;

    try {
      await fetch(`${srv.baseUrl}/api/guardian/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-wa' },
        body: JSON.stringify({
          userName: 'Carlos',
          guardianRelation: 'marido',
          guardianName: 'Maria',
          guardianPhone: '11988887777',
          guardianWhatsappApiKey: '654321',
          guardianNotifyOnAttempt: true
        })
      });

      // Primeira tentativa de recaida dispara WhatsApp automatico para a esposa
      await fetch(`${srv.baseUrl}/api/blocked-attempt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-wa' },
        body: JSON.stringify({ domain: 'br.melbet.com', source: 'dns-windows', score: 100 })
      });
      assert.equal(receivedWhatsapps.length, 1);
      const decodedUrl = decodeURIComponent(receivedWhatsapps[0]);
      assert.ok(decodedUrl.includes('phone=5511988887777'));
      assert.ok(decodedUrl.includes('Carlos (seu marido)'));
      assert.ok(decodedUrl.includes('br.melbet.com'));

      // Segunda tentativa imediata (1s depois) e segurada pelo anti-spam de 5 minutos
      await fetch(`${srv.baseUrl}/api/blocked-attempt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-wa' },
        body: JSON.stringify({ domain: 'rab0na-2417.com', source: 'dns-windows', score: 100 })
      });
      assert.equal(receivedWhatsapps.length, 1);
    } finally {
      if (prevCallMeBot === undefined) delete process.env.CALLMEBOT_BASE_URL;
      else process.env.CALLMEBOT_BASE_URL = prevCallMeBot;
      await new Promise((resolve) => mockWaServer.close(resolve));
    }
  } finally {
    await new Promise((resolve) => webhookServer.close(resolve));
    await srv.close();
  }
});

function buildTestDnsQuery(domain, withEdnsOpt = false) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x4242, 0); // ID
  header.writeUInt16BE(0x0100, 2); // RD=1
  header.writeUInt16BE(1, 4);      // QDCOUNT=1
  header.writeUInt16BE(withEdnsOpt ? 1 : 0, 10); // ARCOUNT

  const parts = domain.split('.');
  const qnameChunks = [];
  for (const part of parts) {
    const b = Buffer.from(part, 'ascii');
    qnameChunks.push(Buffer.from([b.length]), b);
  }
  qnameChunks.push(Buffer.from([0]));
  const tail = Buffer.from([0x00, 0x01, 0x00, 0x01]); // QTYPE=A, QCLASS=IN

  if (!withEdnsOpt) {
    return Buffer.concat([header, ...qnameChunks, tail]);
  }
  // EDNS0 OPT record (como o Apple iOS mDNSResponder envia)
  const opt = Buffer.from([0x00, 0x00, 0x29, 0x04, 0xd0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  return Buffer.concat([header, ...qnameChunks, tail, opt]);
}

test('DoH (/dns-query) + Perfil iOS (.mobileconfig): bloqueia cassinos no iPhone/Android e dispara alerta', async () => {
  const receivedAlerts = [];
  const webhookServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      receivedAlerts.push(JSON.parse(body));
      res.writeHead(200);
      res.end('ok');
    });
  });
  await new Promise((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
  const webhookUrl = `http://127.0.0.1:${webhookServer.address().port}/hook`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'escudo-doh-'));
  const dataPath = path.join(tmpDir, 'db.json');
  const forwardedDomains = [];

  const server = createServer({
    dataPath,
    autoStartWhatsapp: false,
    dohForwarder: async (queryBuf) => {
      forwardedDomains.push(queryBuf);
      const resp = Buffer.from(queryBuf);
      resp[2] = 0x81;
      resp[3] = 0x80; // NOERROR
      return resp;
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Configura Guardiao no perfil do celular
    await fetch(`${baseUrl}/api/guardian/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'escudo-ios123' },
      body: JSON.stringify({
        userName: 'Daniel',
        guardianName: 'Familia',
        guardianWebhookUrl: webhookUrl,
        guardianNotifyOnAttempt: true
      })
    });

    // 2. Baixa perfil .mobileconfig da Apple para o iPhone
    const profRes = await fetch(`${baseUrl}/api/ios-profile.mobileconfig?profile=escudo-ios123`, {
      headers: { 'X-Forwarded-Host': 'escudolivre.com.br' }
    });
    assert.equal(profRes.status, 200);
    assert.ok(profRes.headers.get('content-type').includes('application/x-apple-aspen-config'));
    const xml = await profRes.text();
    assert.ok(xml.includes('com.apple.dnsSettings.managed'));
    assert.ok(xml.includes('https://escudolivre.com.br/dns-query/escudo-ios123'));

    // 3. Consulta DoH POST para cassino (com registro EDNS0 OPT igual iOS) -> retorna NXDOMAIN limpo + dispara alerta
    const casinoQuery = buildTestDnsQuery('br.melbet.com', true);
    const blockRes = await fetch(`${baseUrl}/dns-query/escudo-ios123`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/dns-message' },
      body: casinoQuery
    });
    assert.equal(blockRes.status, 200);
    assert.equal(blockRes.headers.get('content-type'), 'application/dns-message');
    const blockBuf = Buffer.from(await blockRes.arrayBuffer());
    assert.equal(blockBuf.readUInt16BE(0), 0x4242); // mesmo ID
    assert.equal(blockBuf[3] & 0x0f, 3); // RCODE = 3 (NXDOMAIN)
    assert.equal(blockBuf.readUInt16BE(10), 0); // ARCOUNT = 0 (OPT limpo para iOS)
    assert.equal(forwardedDomains.length, 0);

    // Aguarda disparo assincrono do alerta ao Guardiao
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(receivedAlerts.length, 1);
    assert.ok(receivedAlerts[0].content.includes('br.melbet.com'));

    // 4. Consulta DoH GET (?dns=base64url) para slotcatalog.com -> tambem retorna NXDOMAIN
    const getQueryB64 = buildTestDnsQuery('slotcatalog.com', false).toString('base64url');
    const getBlockRes = await fetch(`${baseUrl}/dns-query/escudo-ios123?dns=${getQueryB64}`);
    assert.equal(getBlockRes.status, 200);
    const getBlockBuf = Buffer.from(await getBlockRes.arrayBuffer());
    assert.equal(getBlockBuf[3] & 0x0f, 3); // NXDOMAIN

    // 5. Consulta DoH POST para site seguro (google.com) -> encaminha normalmente (NOERROR)
    const safeQuery = buildTestDnsQuery('google.com', false);
    const safeRes = await fetch(`${baseUrl}/dns-query/escudo-ios123`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/dns-message' },
      body: safeQuery
    });
    assert.equal(safeRes.status, 200);
    const safeBuf = Buffer.from(await safeRes.arrayBuffer());
    assert.equal(safeBuf[3] & 0x0f, 0); // NOERROR
    assert.equal(forwardedDomains.length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => webhookServer.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Sistema comercial: loja, Mercado Pago checkout/webhook, Kiwify, limite de 2 aparelhos e painel admin', async () => {
  const prevMpToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
  const prevAdminSecret = process.env.ADMIN_SECRET;
  const prevKiwifyToken = process.env.KIWIFY_WEBHOOK_TOKEN;
  process.env.MERCADOPAGO_ACCESS_TOKEN = 'TEST_MP_TOKEN';
  process.env.ADMIN_SECRET = 'segredo-loja-2026';
  process.env.KIWIFY_WEBHOOK_TOKEN = 'kiwify-tok-123';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'escudo-store-'));
  const dataPath = path.join(tmpDir, 'db.json');

  let lastExternalRef = '';
  const server = createServer({
    dataPath,
    autoStartWhatsapp: false,
    mpFetch: async (url, init) => {
      if (String(url).includes('/checkout/preferences')) {
        const payload = JSON.parse(init.body);
        lastExternalRef = payload.external_reference;
        assert.equal(payload.items[0].unit_price, 69.90);
        return new Response(
          JSON.stringify({ id: 'pref-123', init_point: 'https://mercadopago.test/pay/pref-123' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(url).includes('/v1/payments/987654')) {
        return new Response(
          JSON.stringify({
            id: 987654,
            status: 'approved',
            external_reference: lastExternalRef,
            transaction_amount: 69.90,
            payer: { email: 'cliente@teste.com', first_name: 'Carlos' }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Paginas HTML comerciais respondem 200
    for (const p of ['/loja', '/baixar', '/admin']) {
      const pageRes = await fetch(`${baseUrl}${p}`);
      assert.equal(pageRes.status, 200);
      const html = await pageRes.text();
      assert.ok(html.includes('Cartada Final'));
    }

    // 2. Config da loja retorna R$ 69,90
    const cfg = await fetch(`${baseUrl}/api/store/config`).then((r) => r.json());
    assert.equal(cfg.priceBRL, 69.90);
    assert.equal(cfg.mercadopagoConfigured, true);

    // 3. Checkout Mercado Pago -> cria pedido e retorna link
    const checkout = await fetch(`${baseUrl}/api/checkout/mercadopago`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ buyerName: 'Carlos Silva', buyerEmail: 'cliente@teste.com' })
    }).then((r) => r.json());
    assert.equal(checkout.ok, true);
    assert.ok(checkout.orderId.startsWith('ord-'));
    assert.equal(checkout.checkoutUrl, 'https://mercadopago.test/pay/pref-123');

    // 4. Webhook Mercado Pago aprova pagamento e gera licenca idempotente
    const whRes = await fetch(`${baseUrl}/api/webhook/mercadopago`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { id: '987654' } })
    }).then((r) => r.json());
    assert.equal(whRes.ok, true);
    assert.ok(whRes.licenseCode.startsWith('ESCUDO-'));

    // 5. Status do pedido retorna chave + links de download
    const orderStatus = await fetch(`${baseUrl}/api/order/status?order=${encodeURIComponent(checkout.orderId)}`).then((r) => r.json());
    assert.equal(orderStatus.paid, true);
    assert.equal(orderStatus.licenseCode, whRes.licenseCode);
    assert.ok(orderStatus.downloads.pc.includes('/api/download/EscudoLivre-Instalador-PC.exe?key='));
    assert.ok(orderStatus.downloads.android.includes('/api/download/EscudoLivre-Android.apk?key='));
    assert.ok(orderStatus.downloads.ios.includes('/api/ios-profile.mobileconfig'));
    assert.ok(orderStatus.downloads.ios.includes(`profile=lic-${whRes.licenseCode.toLowerCase()}`));
    assert.ok(orderStatus.downloads.appSetupUrl.includes(`/app?profile=lic-${whRes.licenseCode.toLowerCase()}`));

    // 6. Webhook Kiwify com token valido gera chave
    const kiwifyRes = await fetch(`${baseUrl}/api/webhook/kiwify?signature=kiwify-tok-123`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: 'kw-555',
        order_status: 'paid',
        Customer: { full_name: 'Maria', email: 'maria@teste.com' }
      })
    }).then((r) => r.json());
    assert.equal(kiwifyRes.ok, true);
    assert.ok(kiwifyRes.licenseCode.startsWith('ESCUDO-'));

    // 7. Ativacao com limite de 2 aparelhos (1 PC + 1 Celular)
    const code = whRes.licenseCode;
    const act1 = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, deviceId: 'pc-1', platform: 'windows' })
    });
    assert.equal(act1.status, 200);

    // Mesmo device 1 re-ativando continua ok
    const act1Repeat = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, deviceId: 'pc-1', platform: 'windows' })
    });
    assert.equal(act1Repeat.status, 200);

    // Device 2 (Android) -> ok
    const act2 = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, deviceId: 'mob-2', platform: 'android' })
    });
    assert.equal(act2.status, 200);

    // Device 3 excede o limite de 2 aparelhos -> HTTP 403
    const act3 = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, deviceId: 'tab-3', platform: 'ios' })
    });
    assert.equal(act3.status, 403);

    // 8. Admin protegido por ADMIN_SECRET + criacao manual + revogacao
    const unauthAdmin = await fetch(`${baseUrl}/api/admin/summary`);
    assert.equal(unauthAdmin.status, 401);

    const createdManual = await fetch(`${baseUrl}/api/admin/licenses/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'segredo-loja-2026' },
      body: JSON.stringify({ buyerName: 'Pedro PIX', amountBRL: 69.90, maxDevices: 2 })
    });
    assert.equal(createdManual.status, 201);
    const manualJson = await createdManual.json();
    const manualCode = manualJson.license.code;
    assert.ok(manualCode.startsWith('ESCUDO-'));

    const revokeRes = await fetch(`${baseUrl}/api/admin/licenses/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'segredo-loja-2026' },
      body: JSON.stringify({ code: manualCode, status: 'revoked' })
    });
    assert.equal(revokeRes.status, 200);

    // Chave revogada nao pode mais ativar
    const actRevoked = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: manualCode, deviceId: 'pc-x', platform: 'windows' })
    });
    assert.equal(actRevoked.status, 403);

    // 9. Rota /api/* inexistente sempre retorna JSON 404 (nunca index.html 200)
    const missingApi = await fetch(`${baseUrl}/api/rota-inexistente`);
    assert.equal(missingApi.status, 404);
    assert.ok((missingApi.headers.get('content-type') || '').includes('application/json'));
  } finally {
    if (prevMpToken === undefined) delete process.env.MERCADOPAGO_ACCESS_TOKEN;
    else process.env.MERCADOPAGO_ACCESS_TOKEN = prevMpToken;
    if (prevAdminSecret === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = prevAdminSecret;
    if (prevKiwifyToken === undefined) delete process.env.KIWIFY_WEBHOOK_TOKEN;
    else process.env.KIWIFY_WEBHOOK_TOKEN = prevKiwifyToken;
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Sentinela Visual (/api/blocked-attempt autoBlock): aprende dominio disfarcado e bloqueia na blocklist sem bloquear google.com', async () => {
  const srv = await startTestServer();
  try {
    const res = await fetch(`${srv.baseUrl}/api/blocked-attempt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-visual' },
      body: JSON.stringify({
        domain: 'site-disfarcado-teste.cfd',
        domains: ['m.site-disfarcado-teste.cfd', 'google.com'],
        source: 'android-visual-sentinel',
        autoBlock: true,
        score: 90
      })
    });
    assert.equal(res.status, 201);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.ok(Array.isArray(json.learnedDomains));
    assert.ok(json.learnedDomains.includes('site-disfarcado-teste.cfd'));
    assert.ok(json.learnedDomains.includes('m.site-disfarcado-teste.cfd'));
    assert.ok(!json.learnedDomains.includes('google.com'));

    const listRes = await fetch(`${srv.baseUrl}/api/blocklist`, {
      headers: { 'X-Escudo-Profile': 'perfil-visual' }
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.ok(listJson.domains.includes('site-disfarcado-teste.cfd'));
    assert.ok(listJson.domains.includes('m.site-disfarcado-teste.cfd'));
    assert.ok(!listJson.domains.includes('google.com'));
  } finally {
    await srv.close();
  }
});

test('Bloqueio comercial por chave Cakto + Webhook Reembolso + Pausa ADM + Sync remoto PC', async () => {
  const prevAdminSecret = process.env.ADMIN_SECRET;
  const prevCaktoSecret = process.env.CAKTO_WEBHOOK_SECRET;
  process.env.ADMIN_SECRET = 'segredo-cakto-2026';
  process.env.CAKTO_WEBHOOK_SECRET = 'cakto-wh-sec-2026';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'escudo-cakto-'));
  const renderDataPath = path.join(tmpDir, 'render-db.json');
  const pcDataPath = path.join(tmpDir, 'pc-db.json');

  // Servidor central (simulando Render)
  const renderServer = createServer({ dataPath: renderDataPath, autoStartWhatsapp: false });
  await new Promise((resolve) => renderServer.listen(0, '127.0.0.1', resolve));
  const renderUrl = `http://127.0.0.1:${renderServer.address().port}`;

  // Servidor local do PC do cliente sincronizado com o Render
  const pcServer = createServer({
    dataPath: pcDataPath,
    autoStartWhatsapp: false,
    remoteLicenseServer: renderUrl
  });
  await new Promise((resolve) => pcServer.listen(0, '127.0.0.1', resolve));
  const pcUrl = `http://127.0.0.1:${pcServer.address().port}`;

  const androidDev = 'and-cliente-cakto-001';
  const pcDev = 'pc-cliente-cakto-002';

  try {
    // 1. Sem chave ativa, exige ativacao (sem teste gratis de 7 dias dentro do software)
    const rUnact = await fetch(`${renderUrl}/api/trial/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: androidDev, platform: 'android' })
    }).then((r) => r.json());
    assert.equal(rUnact.allowed, false);
    assert.equal(rUnact.status, 'activation_required');
    assert.equal(rUnact.developer, 'A cartada Final das BETS');
    assert.ok(rUnact.whatsappUrl.includes('wa.me/5537991377565'));

    // 2. Webhook Cakto (purchase_approved) cria a chave automaticamente
    const caktoBuy = await fetch(`${renderUrl}/api/webhook/cakto?secret=cakto-wh-sec-2026`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'purchase_approved',
        data: {
          id: 'ck-9001',
          status: 'paid',
          amount: 69.90,
          customer: { name: 'Lucas Cakto', email: 'lucas@teste.com' }
        }
      })
    }).then((r) => r.json());
    assert.equal(caktoBuy.ok, true);
    assert.equal(caktoBuy.action, 'created');
    const code = caktoBuy.licenseCode;
    assert.ok(code.startsWith('ESCUDO-'));

    // 3. Cliente ativa no Android e no PC local (PC valida contra o servidor central)
    const actAndroid = await fetch(`${renderUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, deviceId: androidDev, platform: 'android' })
    }).then((r) => r.json());
    assert.equal(actAndroid.valid, true);
    assert.equal(actAndroid.trial.allowed, true);
    assert.equal(actAndroid.trial.status, 'licensed');

    const actPc = await fetch(`${pcUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, deviceId: pcDev, platform: 'windows' })
    }).then((r) => r.json());
    assert.equal(actPc.valid, true);
    assert.equal(actPc.trial.allowed, true);

    // 4. Cliente pede reembolso na Cakto -> webhook pausa a chave automaticamente!
    const caktoRefund = await fetch(`${renderUrl}/api/webhook/cakto?secret=cakto-wh-sec-2026`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'refund',
        data: {
          id: 'ck-9001',
          status: 'refunded',
          customer: { email: 'lucas@teste.com' }
        }
      })
    }).then((r) => r.json());
    assert.equal(caktoRefund.ok, true);
    assert.equal(caktoRefund.action, 'revoked');
    assert.ok(caktoRefund.revokedCodes.includes(code));

    // 5. Android e PC local sao bloqueados imediatamente na proxima verificacao!
    const androidCheckAfterRefund = await fetch(`${renderUrl}/api/trial/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: androidDev, platform: 'android', licenseCode: code })
    }).then((r) => r.json());
    assert.equal(androidCheckAfterRefund.allowed, false);
    assert.equal(androidCheckAfterRefund.status, 'revoked');
    assert.equal(androidCheckAfterRefund.revoked, true);

    const pcCheckAfterRefund = await fetch(`${pcUrl}/api/trial/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: pcDev, platform: 'windows', licenseCode: code, forceRemoteCheck: true })
    }).then((r) => r.json());
    assert.equal(pcCheckAfterRefund.allowed, false);
    assert.equal(pcCheckAfterRefund.status, 'revoked');
    assert.equal(pcCheckAfterRefund.revoked, true);

    // 6. Painel ADM exibe a chave em revokedLicenses e permite Reativar -> libera Android e PC novamente!
    const admSummary = await fetch(`${renderUrl}/api/admin/summary`, {
      headers: { 'X-Admin-Secret': 'segredo-cakto-2026' }
    }).then((r) => r.json());
    assert.equal(admSummary.stats.revokedLicenses, 1);
    assert.equal(admSummary.stats.activeLicenses, 0);

    const reactRes = await fetch(`${renderUrl}/api/admin/licenses/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'segredo-cakto-2026' },
      body: JSON.stringify({ code, status: 'active' })
    });
    assert.equal(reactRes.status, 200);

    const pcCheckAfterReact = await fetch(`${pcUrl}/api/trial/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: pcDev, platform: 'windows', licenseCode: code, forceRemoteCheck: true })
    }).then((r) => r.json());
    assert.equal(pcCheckAfterReact.allowed, true);
    assert.equal(pcCheckAfterReact.status, 'licensed');
  } finally {
    if (prevAdminSecret === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = prevAdminSecret;
    if (prevCaktoSecret === undefined) delete process.env.CAKTO_WEBHOOK_SECRET;
    else process.env.CAKTO_WEBHOOK_SECRET = prevCaktoSecret;
    await new Promise((resolve) => pcServer.close(resolve));
    await new Promise((resolve) => renderServer.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Alerta urgente de sabotagem (/api/tamper-alert): registra tentativa, notifica Guardiao e aplica anti-spam 60s', async () => {
  const receivedAlerts = [];
  const webhookServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      receivedAlerts.push(JSON.parse(body));
      res.writeHead(200);
      res.end('ok');
    });
  });
  await new Promise((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
  const webhookUrl = `http://127.0.0.1:${webhookServer.address().port}/hook`;

  const srv = await startTestServer();
  try {
    await fetch(`${srv.baseUrl}/api/guardian/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-tamper' },
      body: JSON.stringify({
        userName: 'Daniel',
        guardianName: 'Familia',
        guardianWebhookUrl: webhookUrl,
        guardianNotifyOnAttempt: true
      })
    });

    const r1 = await fetch(`${srv.baseUrl}/api/tamper-alert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-tamper' },
      body: JSON.stringify({
        platform: 'android',
        source: 'android-anti-uninstall',
        reason: 'Tentativa de abrir tela de desinstalacao'
      })
    });
    assert.equal(r1.status, 201);
    const j1 = await r1.json();
    assert.equal(j1.ok, true);
    assert.equal(j1.alerted, true);
    assert.equal(receivedAlerts.length, 1);
    assert.ok(receivedAlerts[0].content.includes('tentou desinstalar'));

    // Segunda tentativa imediata respeita anti-spam de 60s
    const r2 = await fetch(`${srv.baseUrl}/api/tamper-alert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-tamper' },
      body: JSON.stringify({ platform: 'android', source: 'android-anti-uninstall', reason: 'Repetido' })
    });
    const j2 = await r2.json();
    assert.equal(j2.alerted, false);
    assert.equal(receivedAlerts.length, 1);
  } finally {
    await new Promise((resolve) => webhookServer.close(resolve));
    await srv.close();
  }
});

test('Heartbeat e watchdog de dispositivo offline (/api/heartbeat): alerta Guardiao se parar de responder e limpa ao reconectar', async () => {
  const receivedAlerts = [];
  const webhookServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      receivedAlerts.push(JSON.parse(body));
      res.writeHead(200);
      res.end('ok');
    });
  });
  await new Promise((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
  const webhookUrl = `http://127.0.0.1:${webhookServer.address().port}/hook`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'escudo-livre-hb-'));
  const dataPath = path.join(tmpDir, 'state.json');
  const server = createServer({
    dataPath,
    skipWindowsSync: true,
    heartbeatOfflineThresholdMs: 80,
    heartbeatCheckIntervalMs: 30
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const hdrs = { 'Content-Type': 'application/json', 'X-Escudo-Profile': 'perfil-hb' };

  try {
    await fetch(`${baseUrl}/api/onboarding/complete`, {
      method: 'POST',
      headers: hdrs,
      body: JSON.stringify({
        userName: 'Daniel',
        guardianName: 'Familia',
        guardianPhone: '37991377565',
        guardianPin: '2580'
      })
    });
    await fetch(`${baseUrl}/api/guardian/setup`, {
      method: 'POST',
      headers: hdrs,
      body: JSON.stringify({
        shieldMode: 'guardian',
        guardianWebhookUrl: webhookUrl,
        guardianNotifyOnAttempt: true
      })
    });

    const hb1 = await fetch(`${baseUrl}/api/heartbeat`, {
      method: 'POST',
      headers: hdrs,
      body: JSON.stringify({
        platform: 'android',
        armed: true,
        vpnRunning: true,
        visualSentinelActive: true,
        version: '1.6.2'
      })
    });
    assert.equal(hb1.status, 200);
    const hb1Json = await hb1.json();
    assert.equal(hb1Json.ok, true);
    assert.equal(hb1Json.device.offlineAlertSent, false);

    const st1 = await fetch(`${baseUrl}/api/state`, { headers: { 'X-Escudo-Profile': 'perfil-hb' } }).then((r) => r.json());
    assert.equal(st1.deviceHeartbeats.android.armed, true);
    assert.equal(st1.deviceHeartbeats.android.version, '1.6.2');

    // Aguarda passar o limite (80ms) e disparar a verificacao periodica (30ms)
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(receivedAlerts.length, 1);
    assert.ok(receivedAlerts[0].content.includes('parou de enviar sinal de vida'));
    assert.ok(receivedAlerts[0].content.includes('desinstalado'));

    // Nao deve duplicar alerta enquanto continua offline
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(receivedAlerts.length, 1);

    // Novo heartbeat reseta offlineAlertSent
    const hb2 = await fetch(`${baseUrl}/api/heartbeat`, {
      method: 'POST',
      headers: hdrs,
      body: JSON.stringify({ platform: 'android', armed: true, vpnRunning: true, version: '1.6.2' })
    });
    const hb2Json = await hb2.json();
    assert.equal(hb2Json.device.offlineAlertSent, false);
  } finally {
    await new Promise((resolve) => webhookServer.close(resolve));
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Manifesto de atualizacao (/api/version): retorna versoes PC/Android e links oficiais de atualizacao', async () => {
  const srv = await startTestServer();
  try {
    const verRes = await fetch(`${srv.baseUrl}/api/version`);
    assert.equal(verRes.status, 200);
    const ver = await verRes.json();
    assert.equal(ver.ok, true);
    assert.equal(ver.latestVersion, '1.8.5');
    assert.equal(ver.androidVersionCode, 19);
    assert.equal(ver.pcVersion, '1.8.5');
    assert.ok(ver.androidApkUrl.includes('/releases/latest/download/EscudoLivre-Android.apk'));
    assert.ok(ver.pcInstallerUrl.includes('/releases/latest/download/EscudoLivre-Instalador-PC.exe'));
    assert.ok(ver.pcUpdaterUrl.includes('/releases/latest/download/EscudoLivre-Atualizador-PC.exe'));

    const st = await fetch(`${srv.baseUrl}/api/state`).then((r) => r.json());
    assert.equal(st.appVersion, '1.8.5');

    // Guias oficiais .txt das 3 plataformas respondem 200 text/plain
    for (const [slug, expectedWord] of [['geral', 'CARTADA FINAL'], ['pc', 'Windows'], ['android', 'Android'], ['iphone', 'SAFARI'], ['atualizar', 'ATUALIZAR']]) {
      const gRes = await fetch(`${srv.baseUrl}/api/guia/${slug}`);
      assert.equal(gRes.status, 200);
      assert.ok((gRes.headers.get('content-type') || '').includes('text/plain'));
      const txt = await gRes.text();
      assert.ok(txt.includes(expectedWord));
    }
  } finally {
    await srv.close();
  }
});
