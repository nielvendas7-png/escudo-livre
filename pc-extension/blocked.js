'use strict';

const REFLECTION_PROMPTS = [
  'PENSE NOS SEUS FILHOS E NA SUA FAMÍLIA: Antes de colocar mais um real nesse site, olhe mentalmente para quem depende de você. Nenhum jogo vale a lágrima da sua família.',
  'NÃO DESTRUA ANOS DE TRABALHO EM MINUTOS: Quanto suor custou sua casa, seu carro e seus bens? O cassino foi feito para arrancar em uma noite o que você levou anos para construir.',
  'A ARMADILHA DE "RECUPERAR": Essa voz dizendo "só mais uma vez para recuperar" é a mentira que dobra a sua dívida. Ninguém recupera dinheiro alimentando a máquina que roubou tudo.',
  'O DINHEIRO SUADO NÃO É BRINQUEDO: Cada real na sua conta custou horas da sua vida e do seu esforço. Não entregue o seu salário para o dono de um cassino clandestino.',
  'LEMBRE-SE DO VAZIO DA ÚLTIMA VEZ: Lembre do nó na garganta, da angústia e da vergonha depois de zerar a banca. Você não precisa passar por aquele inferno de novo hoje.',
  'SUA CASA E SEUS BENS VALEM MAIS QUE UMA ILUSÃO: Pessoas perdem casa, carro, casamento e dignidade acreditando na "próxima jogada". Proteja o que você conquistou fechando esta tela agora.',
  'O ALGORITMO É FEITO PARA VOCÊ PERDER: Essas plataformas dão pequenas vitórias só para sugar até o último centavo depois. A única jogada em que você vence é NÃO JOGAR.',
  'QUEM TE AMA PRECISA DE VOCÊ INTEIRO: Sua esposa, seu marido, seus pais e seus filhos precisam de você presente, dormindo tranquilo e sem mentir sobre dívidas.',
  'NÃO TROQUE A MESA DA SUA CASA POR UMA TELA: O dinheiro que vai no PIX para apostas é o dinheiro que falta no mercado, nas contas e na paz do fim do mês.',
  'IMAGINE VOCÊ AMANHÃ DE MANHÃ: Prefere acordar com orgulho por ter resistido hoje com seu dinheiro intacto, ou acordar destruído pensando em como pagar o estrago?',
  'A CASA NUNCA PERDE — QUEM PAGA A CONTA É VOCÊ: Pare de financiar o luxo de donos de cassinos e influenciadores com o suor do seu trabalho e o futuro da sua família.',
  'SEUS BENS FORAM CONQUISTADOS COM HONRA: Não arrisque vender carro, estourar cartão ou fazer empréstimo por causa do vício. Se você parar agora, o prejuízo termina aqui.'
];

(async function () {
  const params = new URLSearchParams(window.location.search);
  const domain = params.get('domain') || 'este acesso';
  const reason = params.get('reason') || 'Cassino online ou busca de aposta detectada.';
  const score = params.get('score') || '100';

  document.getElementById('blockedDomain').textContent = domain;
  document.getElementById('blockReason').textContent = `${reason} (Risco: ${score}/100)`;
  document.getElementById('reflectionPrompt').textContent =
    REFLECTION_PROMPTS[Math.floor(Math.random() * REFLECTION_PROMPTS.length)];

  try {
    const stored = await chrome.storage.local.get({
      personalReason: 'Pense na sua família, nos seus filhos e em tudo o que você lutou para conquistar.',
      serverUrl: 'http://localhost:3845',
      guardianName: '',
      guardianPhone: ''
    });
    document.getElementById('personalReason').textContent = `"${stored.personalReason}"`;
    document.getElementById('openDashboardBtn').href = stored.serverUrl || 'http://localhost:3845';

    const digits = String(stored.guardianPhone || '').replace(/\D/g, '');
    if (digits.length >= 10 || stored.guardianName) {
      const notice = document.getElementById('guardianAutoNotice');
      if (notice) {
        notice.textContent = `✓ ${stored.guardianName || 'Seu Guardião'} foi avisado automaticamente no WhatsApp sobre este bloqueio.`;
        notice.classList.remove('hidden');
      }
    }
  } catch (_err) {}

  // Respiracao 4-4-4-4 com retencao obrigatoria de 30s
  const phases = [
    { label: 'Inspire', cls: 'expand' },
    { label: 'Segure', cls: 'expand' },
    { label: 'Expire', cls: 'contract' },
    { label: 'Segure', cls: 'contract' }
  ];
  let idx = 0;
  let sec = 4;
  let total = 60;
  let holdLock = 30;

  const circle = document.getElementById('breathCircle');
  const phaseEl = document.getElementById('breathPhase');
  const countEl = document.getElementById('breathCount');
  const cdEl = document.getElementById('countdown');
  const closeBtn = document.getElementById('closeTabBtn');

  function updateHoldBtn() {
    if (holdLock > 0) {
      closeBtn.disabled = true;
      closeBtn.style.opacity = '0.6';
      closeBtn.textContent = `Respire por mais ${holdLock}s antes de fechar...`;
    } else {
      closeBtn.disabled = false;
      closeBtn.style.opacity = '1';
      closeBtn.textContent = 'Escolho minha paz — Fechar tela';
    }
  }
  updateHoldBtn();

  function updateBreath() {
    phaseEl.textContent = phases[idx].label;
    countEl.textContent = String(sec);
    circle.classList.remove('expand', 'contract');
    circle.classList.add(phases[idx].cls);
  }
  updateBreath();

  setInterval(() => {
    sec -= 1;
    if (sec <= 0) {
      idx = (idx + 1) % phases.length;
      sec = 4;
    }
    updateBreath();

    if (holdLock > 0) {
      holdLock -= 1;
      updateHoldBtn();
    }

    if (total > 0) {
      total -= 1;
      cdEl.textContent = total > 0 ? `${total}s` : 'Concluído — você venceu essa onda!';
    }
  }, 1000);

  closeBtn.addEventListener('click', () => {
    if (holdLock > 0) return;
    window.close();
  });
})();
