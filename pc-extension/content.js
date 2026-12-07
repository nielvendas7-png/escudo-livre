'use strict';

/**
 * Escudo Livre - Scanner + Travamento Imediato de Página (document_start)
 * Assim que um cassino ou busca de apostas é detectado, apaga o conteúdo do site
 * e trava qualquer interação antes mesmo da aba ser fechada.
 */
(function () {
  if (window.top !== window.self) return;
  let alreadyFrozen = false;

  function freezePageImmediately(reasonText) {
    if (alreadyFrozen) return;
    alreadyFrozen = true;

    try {
      window.stop();
    } catch (_err) {}

    // Remove qualquer dialogo beforeunload que o cassino tente usar para impedir o fechamento
    try {
      window.onbeforeunload = null;
    } catch (_err) {}

    const safeReason = String(reasonText || 'Acesso bloqueado pelo Escudo Livre.')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    try {
      document.documentElement.innerHTML = `
        <head>
          <meta charset="UTF-8">
          <title>Escudo Livre — Bloqueado</title>
          <style>
            html, body {
              margin: 0; padding: 0; width: 100%; height: 100%;
              overflow: hidden !important;
              font-family: 'Segoe UI', system-ui, sans-serif;
              background: #eef2ef; color: #132420;
              display: flex; align-items: center; justify-content: center;
            }
            .box {
              max-width: 440px; padding: 28px; border-radius: 22px;
              background: #fff; text-align: center;
              box-shadow: 0 20px 50px rgba(15, 35, 30, 0.16);
            }
            h1 { margin: 0 0 8px; font-size: 1.5rem; color: #146c5e; }
            p { margin: 0; color: #4e635d; font-size: 0.95rem; }
          </style>
        </head>
        <body>
          <div class="box">
            <h1>Site bloqueado</h1>
            <p>${safeReason}</p>
          </div>
        </body>
      `;
    } catch (_err) {}
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'FREEZE_PAGE') {
      freezePageImmediately(msg.reason);
    }
  });

  function sendScan(includeBody) {
    if (alreadyFrozen) return;
    const title = document.title || '';
    const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
    let pageText = '';

    if (includeBody && document.body) {
      const bodyText = (document.body.innerText || '').slice(0, 6000);
      const iframeSrcs = Array.from(document.querySelectorAll('iframe[src], script[src]'))
        .map((el) => el.getAttribute('src') || '')
        .filter((src) => /pgsoft|pragmatic|spribe|evolution|casino|slot|fortune|aviator/i.test(src))
        .slice(0, 10)
        .join(' ');
      pageText = `${bodyText}\n${iframeSrcs}`;
    }

    try {
      chrome.runtime.sendMessage(
        {
          type: 'SCAN_PAGE',
          url: window.location.href,
          title: `${title} ${metaDesc}`,
          pageText
        },
        (resp) => {
          if (chrome.runtime.lastError) return;
          if (resp && resp.blocked) {
            freezePageImmediately(resp.reason);
          }
        }
      );
    } catch (_err) {}
  }

  // 1. Checagem imediata pela URL em document_start (0ms)
  sendScan(false);

  // 2. Checagem completa com texto/DOM assim que o DOM estiver pronto e 2s depois (SPAs)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      sendScan(true);
      setTimeout(() => sendScan(true), 2000);
    });
  } else {
    sendScan(true);
    setTimeout(() => sendScan(true), 2000);
  }
})();
