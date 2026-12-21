/* ==========================================================================
   A cartada Final das BETS — Cartada Final
   CONFIGURAÇÃO RÁPIDA:
   1) Cole seu link oficial de pagamento da Cakto abaixo em CAKTO_CHECKOUT_URL.
   2) Opcional: cole o link embed do seu vídeo (YouTube/Vimeo/Panda/VTurb) em VSL_EMBED_URL.
   ========================================================================== */
(function () {
  'use strict';

  // >>> LINK OFICIAL DE CHECKOUT DA CAKTO <<<
  const CAKTO_CHECKOUT_URL = 'https://pay.cakto.com.br/3e6itjr_1511249';
  const WHATSAPP_FALLBACK_URL =
    'https://wa.me/5537991377565?text=Ol%C3%A1%20A%20cartada%20Final%20das%20BETS%2C%20quero%20garantir%20meu%20acesso%20ao%20Cartada%20Final%20pela%20Cakto.';

  // >>> OPCIONAL: COLE AQUI A URL DE EMBED DO SEU VÍDEO VSL (YouTube/Vimeo/Panda) <<<
  // Se deixar vazio, o player toca automaticamente o vídeo VSL oficial em MP4 gerado para o Cartada Final!
  const VSL_EMBED_URL = '';
  const LOCAL_VSL_MP4 = window.ESCUDO_VSL_MP4 || '/cartada-final-vsl.mp4';
  const LOCAL_VSL_POSTER = window.ESCUDO_VSL_POSTER || '/vsl-capa.jpg';

  // 1. Conecta todos os botões de compra diretamente ao link da Cakto (repassando UTMs do Meta Ads ou sck=pagina-de-vendas)
  function buildCheckoutUrl() {
    if (!CAKTO_CHECKOUT_URL || !CAKTO_CHECKOUT_URL.startsWith('http')) {
      return WHATSAPP_FALLBACK_URL;
    }
    const qs = window.location.search ? window.location.search.replace(/^\?/, '') : '';
    const sep = CAKTO_CHECKOUT_URL.indexOf('?') === -1 ? '?' : '&';
    return qs ? (CAKTO_CHECKOUT_URL + sep + qs + '&sck=pagina-de-vendas') : (CAKTO_CHECKOUT_URL + sep + 'sck=pagina-de-vendas');
  }
  const finalCheckoutUrl = buildCheckoutUrl();
  document.querySelectorAll('[data-cakto-cta]').forEach(function (link) {
    link.setAttribute('href', finalCheckoutUrl);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener');
    link.addEventListener('click', function () {
      if (typeof window.fbq === 'function') {
        window.fbq('track', 'InitiateCheckout', {
          content_name: 'Cartada Final',
          value: 69.90,
          currency: 'BRL'
        });
      }
    });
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
      if (typeof window.fbq === 'function') {
        window.fbq('trackCustom', 'PlayVSL', { content_name: 'Cartada Final VSL' });
      }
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

  document.addEventListener('click', function (e) {
    const card = e.target && e.target.closest ? e.target.closest('[data-demo-title]') : null;
    if (card) {
      openDemoModal(card.getAttribute('data-demo-title'));
    }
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

  // 4. Carrossel giratório automático das Camadas 1 a 6 (velocidade confortável de leitura: 5,5s por camada)
  const proofCarousel = document.getElementById('proofCarousel');
  const proofTrack = document.getElementById('proofTrack');
  const proofDots = document.getElementById('proofDots');
  const proofPrev = document.getElementById('proofPrev');
  const proofNext = document.getElementById('proofNext');

  if (proofCarousel && proofTrack) {
    const originals = Array.from(proofTrack.children);
    const total = originals.length;
    const CLONE_COUNT = 3; // Clones suficientes para loop contínuo perfeito em 3 colunas no PC e 1 no Mobile
    const READ_INTERVAL_MS = 5500; // 5,5 segundos por camada: ritmo calmo e totalmente legível

    // Garante que todos os cards do carrossel fiquem visíveis imediatamente sem depender de scroll reveal
    originals.forEach(function (card) {
      card.classList.add('is-visible');
    });

    // Clona últimos cards no início (na ordem correta 4,5,6) e primeiros no final (1,2,3) para giro contínuo sem salto
    const preFrag = document.createDocumentFragment();
    for (let i = total - CLONE_COUNT; i < total; i++) {
      const clonePre = originals[i].cloneNode(true);
      clonePre.setAttribute('aria-hidden', 'true');
      preFrag.appendChild(clonePre);
    }
    proofTrack.insertBefore(preFrag, proofTrack.firstChild);

    const postFrag = document.createDocumentFragment();
    for (let i = 0; i < CLONE_COUNT; i++) {
      const clonePost = originals[i].cloneNode(true);
      clonePost.setAttribute('aria-hidden', 'true');
      postFrag.appendChild(clonePost);
    }
    proofTrack.appendChild(postFrag);

    let index = CLONE_COUNT; // Começa exatamente na Camada 01
    let timer = null;
    let unlockTimer = null;
    let isPaused = false;
    let isTransitioning = false;

    // Cria os 6 indicadores clicáveis
    const dotButtons = [];
    if (proofDots) {
      for (let i = 0; i < total; i++) {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'proof-carousel__dot' + (i === 0 ? ' is-active' : '');
        dot.setAttribute('aria-label', 'Ir para Camada ' + (i + 1));
        dot.addEventListener('click', function () {
          goTo(CLONE_COUNT + i);
          restartAuto();
        });
        proofDots.appendChild(dot);
        dotButtons.push(dot);
      }
    }

    function getStepPx() {
      const firstCard = proofTrack.children[0];
      if (!firstCard) return 0;
      const gap = parseFloat(window.getComputedStyle(proofTrack).gap) || 0;
      return firstCard.getBoundingClientRect().width + gap;
    }

    function updateDots() {
      const realIdx = ((index - CLONE_COUNT) % total + total) % total;
      dotButtons.forEach(function (btn, idx) {
        btn.classList.toggle('is-active', idx === realIdx);
      });
    }

    function applyTransform(instant) {
      const step = getStepPx();
      if (instant) {
        proofTrack.classList.add('is-instant');
      } else {
        proofTrack.classList.remove('is-instant');
      }
      proofTrack.style.transform = 'translate3d(' + (-index * step) + 'px, 0, 0)';
      if (instant) {
        void proofTrack.offsetWidth;
        proofTrack.classList.remove('is-instant');
      }
      updateDots();
    }

    function finishTransition() {
      if (unlockTimer) {
        window.clearTimeout(unlockTimer);
        unlockTimer = null;
      }
      isTransitioning = false;
      if (index >= total + CLONE_COUNT) {
        index = CLONE_COUNT;
        applyTransform(true);
      } else if (index < CLONE_COUNT) {
        index = total + CLONE_COUNT - 1;
        applyTransform(true);
      }
    }

    function goTo(nextIdx) {
      if (isTransitioning) return;
      isTransitioning = true;
      index = nextIdx;
      applyTransform(false);
      if (unlockTimer) window.clearTimeout(unlockTimer);
      unlockTimer = window.setTimeout(finishTransition, 950);
    }

    proofTrack.addEventListener('transitionend', function (e) {
      if (e.target === proofTrack) finishTransition();
    });

    function startAuto() {
      stopAuto();
      if (isPaused) return;
      timer = window.setInterval(function () {
        if (!document.hidden && !isPaused) {
          goTo(index + 1);
        }
      }, READ_INTERVAL_MS);
    }

    function stopAuto() {
      if (timer) {
        window.clearInterval(timer);
        timer = null;
      }
    }

    function restartAuto() {
      if (!isPaused) startAuto();
    }

    if (proofPrev) {
      proofPrev.addEventListener('click', function () {
        goTo(index - 1);
        restartAuto();
      });
    }
    if (proofNext) {
      proofNext.addEventListener('click', function () {
        goTo(index + 1);
        restartAuto();
      });
    }

    // Pausa automaticamente para leitura ao passar o mouse ou tocar
    proofCarousel.addEventListener('mouseenter', function () {
      isPaused = true;
      stopAuto();
    });
    proofCarousel.addEventListener('mouseleave', function () {
      isPaused = false;
      startAuto();
    });

    // Suporte a swipe (arrastar com o dedo no celular)
    let touchStartX = 0;
    proofCarousel.addEventListener('touchstart', function (e) {
      isPaused = true;
      stopAuto();
      if (e.touches && e.touches.length) touchStartX = e.touches[0].clientX;
    }, { passive: true });
    proofCarousel.addEventListener('touchend', function (e) {
      if (e.changedTouches && e.changedTouches.length) {
        const dx = e.changedTouches[0].clientX - touchStartX;
        if (dx > 45) goTo(index - 1);
        else if (dx < -45) goTo(index + 1);
      }
      isPaused = false;
      startAuto();
    }, { passive: true });

    window.addEventListener('resize', function () {
      applyTransform(true);
    });

    applyTransform(true);
    startAuto();
  }

  // 5. FAQ Accordion (CSS Grid — nunca corta ao redimensionar)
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
