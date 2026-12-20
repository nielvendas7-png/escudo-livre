/* ==========================================================================
   A cartada Final das BETS — Cartada Final
   CONFIGURAÇÃO RÁPIDA:
   1) Cole seu link oficial de pagamento da Cakto abaixo em CAKTO_CHECKOUT_URL.
   2) Opcional: cole o link embed do seu vídeo (YouTube/Vimeo/Panda/VTurb) em VSL_EMBED_URL.
   ========================================================================== */
(function () {
  'use strict';

  // >>> COLE AQUI O SEU LINK DE CHECKOUT DA CAKTO <<<
  const CAKTO_CHECKOUT_URL = '';
  const WHATSAPP_FALLBACK_URL =
    'https://wa.me/5537991377565?text=Ol%C3%A1%20A%20cartada%20Final%20das%20BETS%2C%20quero%20garantir%20meu%20acesso%20ao%20Escudo%20Livre%20pela%20Cakto.';

  // >>> OPCIONAL: COLE AQUI A URL DE EMBED DO SEU VÍDEO VSL (YouTube/Vimeo/Panda) <<<
  // Se deixar vazio, o player toca automaticamente o vídeo VSL oficial em MP4 gerado para o Cartada Final!
  const VSL_EMBED_URL = '';
  const LOCAL_VSL_MP4 = window.ESCUDO_VSL_MP4 || '/cartada-final-vsl.mp4';
  const LOCAL_VSL_POSTER = window.ESCUDO_VSL_POSTER || '/vsl-capa.jpg';

  // 1. Conecta todos os botões de compra diretamente ao link da Cakto (ou WhatsApp enquanto não colar)
  document.querySelectorAll('[data-cakto-cta]').forEach(function (link) {
    if (CAKTO_CHECKOUT_URL && CAKTO_CHECKOUT_URL.startsWith('http')) {
      link.setAttribute('href', CAKTO_CHECKOUT_URL);
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener');
    } else {
      link.setAttribute('href', WHATSAPP_FALLBACK_URL);
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener');
    }
  });

  // 2. Scroll Reveal suave
  const revealNodes = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window && revealNodes.length) {
    const observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1, rootMargin: '0px 0px -24px 0px' }
    );
    revealNodes.forEach(function (el) {
      observer.observe(el);
    });
  } else {
    revealNodes.forEach(function (el) {
      el.classList.add('is-visible');
    });
  }

  // 3. Player VSL do Hero (se VSL_EMBED_URL estiver preenchido, carrega o iframe; senão abre modal explicativo)
  const heroVsl = document.getElementById('heroVsl');
  const modal = document.getElementById('vslModal');
  const modalClose = document.getElementById('vslModalClose');
  const modalTitle = document.getElementById('vslModalTitle');

  function openDemoModal(customTitle) {
    if (!modal) return;
    if (modalTitle && customTitle) modalTitle.textContent = customTitle;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeDemoModal() {
    if (!modal) return;
    modal.hidden = true;
    document.body.style.overflow = '';
  }

  if (heroVsl) {
    function startHeroVideo() {
      if (heroVsl.dataset.playing === '1') return;
      heroVsl.dataset.playing = '1';
      heroVsl.style.padding = '0';
      if (VSL_EMBED_URL && VSL_EMBED_URL.startsWith('http')) {
        heroVsl.innerHTML =
          '<iframe src="' +
          VSL_EMBED_URL +
          '" title="Apresentação Cartada Final" style="position:absolute;inset:0;width:100%;height:100%;border:0;" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>';
        return;
      }
      heroVsl.innerHTML =
        '<video controls autoplay playsinline poster="' + LOCAL_VSL_POSTER + '" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#0b0f10;">' +
        '<source src="' + LOCAL_VSL_MP4 + '" type="video/mp4">' +
        '</video>';
    }
    heroVsl.addEventListener('click', startHeroVideo);
    heroVsl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        startHeroVideo();
      }
    });
  }

  document.querySelectorAll('[data-demo-title]').forEach(function (card) {
    card.addEventListener('click', function () {
      openDemoModal(card.getAttribute('data-demo-title'));
    });
  });

  if (modalClose) {
    modalClose.addEventListener('click', closeDemoModal);
  }
  if (modal) {
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeDemoModal();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modal.hidden) closeDemoModal();
    });
  }

  // 4. FAQ Accordion (CSS Grid — nunca corta ao redimensionar)
  document.querySelectorAll('.faq-trigger').forEach(function (trigger) {
    trigger.addEventListener('click', function () {
      const item = trigger.closest('.faq-item');
      if (!item) return;

      const isOpen = item.classList.contains('is-open');

      document.querySelectorAll('.faq-item.is-open').forEach(function (openItem) {
        if (openItem !== item) {
          openItem.classList.remove('is-open');
          const btn = openItem.querySelector('.faq-trigger');
          if (btn) btn.setAttribute('aria-expanded', 'false');
        }
      });

      if (isOpen) {
        item.classList.remove('is-open');
        trigger.setAttribute('aria-expanded', 'false');
      } else {
        item.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
      }
    });
  });
})();
