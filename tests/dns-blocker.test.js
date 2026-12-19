'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');

const { createDnsBlocker, extractDnsDomain } = require('../pc-agent/dns-blocker.js');

function buildDnsQueryPacket(domain, txId = 0x1234) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(txId, 0);
  header.writeUInt16BE(0x0100, 2); // Standard query, RD=1
  header.writeUInt16BE(1, 4);      // QDCOUNT = 1

  const parts = domain.split('.');
  const labelBuffers = [];
  for (const part of parts) {
    const b = Buffer.from(part, 'ascii');
    labelBuffers.push(Buffer.from([b.length]), b);
  }
  labelBuffers.push(Buffer.from([0])); // fim do nome

  const tail = Buffer.alloc(4);
  tail.writeUInt16BE(1, 0); // QTYPE = A
  tail.writeUInt16BE(1, 2); // QCLASS = IN

  return Buffer.concat([header, ...labelBuffers, tail]);
}

function sendUdpQuery(port, packet) {
  return new Promise((resolve, reject) => {
    const client = dgram.createSocket('udp4');
    const timer = setTimeout(() => {
      client.close();
      reject(new Error('Timeout esperando resposta DNS'));
    }, 3000);

    client.on('message', (msg) => {
      clearTimeout(timer);
      client.close();
      resolve(msg);
    });
    client.on('error', (err) => {
      clearTimeout(timer);
      client.close();
      reject(err);
    });
    client.send(packet, port, '127.0.0.1');
  });
}

test('Filtro DNS bloqueia br.melbet.com e clones novos com NXDOMAIN e libera google.com', async () => {
  const forwardedDomains = [];
  const blocker = createDnsBlocker({
    host: '127.0.0.1',
    port: 0, // porta livre aleatoria para teste
    serverUrl: 'http://127.0.0.1:1', // offline propositalmente (testa modo autonomo)
    forwarder: async (query, domain) => {
      forwardedDomains.push(domain);
      const resp = Buffer.from(query);
      resp[2] = 0x81;
      resp[3] = 0x80; // NOERROR (RCODE=0)
      return resp;
    }
  });

  const addr = await blocker.start();
  try {
    // 0. Verifica se a mega-lista (700.000+ dominios) esta carregada em Set O(1)
    assert.ok(blocker.getBlockedCount() > 100000, `Esperava mega-lista carregada, recebeu ${blocker.getBlockedCount()}`);

    // 1. Subdominio real do print do usuario: br.melbet.com
    const qMelbet = buildDnsQueryPacket('br.melbet.com', 0xaaaa);
    assert.equal(extractDnsDomain(qMelbet), 'br.melbet.com');
    const rMelbet = await sendUdpQuery(addr.port, qMelbet);
    assert.equal(rMelbet.readUInt16BE(0), 0xaaaa);
    assert.equal(rMelbet[3] & 0x0f, 3, 'Esperava NXDOMAIN (RCODE=3) para br.melbet.com');

    // 2. Cassino clandestino novo fora da lista + espelho camuflado (rab0na-2417.com)
    const qClone = buildDnsQueryPacket('novotigrinho777.vip', 0xbbbb);
    const rClone = await sendUdpQuery(addr.port, qClone);
    assert.equal(rClone[3] & 0x0f, 3, 'Esperava NXDOMAIN (RCODE=3) para novotigrinho777.vip');

    const qRabona = buildDnsQueryPacket('rab0na-2417.com', 0xdddd);
    const rRabona = await sendUdpQuery(addr.port, qRabona);
    assert.equal(rRabona[3] & 0x0f, 3, 'Esperava NXDOMAIN (RCODE=3) para rab0na-2417.com');

    const qPlay20 = buildDnsQueryPacket('play-20bet.com', 0xeeee);
    const rPlay20 = await sendUdpQuery(addr.port, qPlay20);
    assert.equal(rPlay20[3] & 0x0f, 3, 'Esperava NXDOMAIN (RCODE=3) para play-20bet.com');

    const qGxmble = buildDnsQueryPacket('gxmble777.io', 0x1111);
    const rGxmble = await sendUdpQuery(addr.port, qGxmble);
    assert.equal(rGxmble[3] & 0x0f, 3, 'Esperava NXDOMAIN (RCODE=3) para gxmble777.io');

    // 3. Site seguro deve ser encaminhado com NOERROR
    const qGoogle = buildDnsQueryPacket('google.com', 0xcccc);
    const rGoogle = await sendUdpQuery(addr.port, qGoogle);
    assert.equal(rGoogle[3] & 0x0f, 0, 'Esperava NOERROR (RCODE=0) para google.com');
    assert.deepEqual(forwardedDomains, ['google.com']);
  } finally {
    await blocker.stop();
  }
});
