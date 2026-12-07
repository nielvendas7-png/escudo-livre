# Escudo Livre — Proteção contra Cassinos Online Clandestinos e Apoio em Recaídas

O **Escudo Livre** é uma plataforma gratuita e de código aberto criada para ajudar pessoas que enfrentam compulsão por apostas e cassinos online (incluindo plataformas clandestinas como clones de *Tigrinho*, slots `.vip` e links divulgados em redes sociais).

---

## O que vem pronto neste projeto

| Módulo | Pasta | O que faz |
| :--- | :--- | :--- |
| **Motor Anti-Clandestinos** | `shared/` | Detecta tanto domínios conhecidos quanto **cassinos novos/clones** via heurística de URL, padrões numéricos (`777/888`), TLDs (`.bet`, `.vip`, `.casino`) e análise de conteúdo da página, com lista segura anti-falsos positivos. |
| **App Web + PWA (PC & Celular)** | `app/` | Painel completo sem dependências externas (Node.js puro): contador de dias limpos e economia em R$, **Botão de Pânico** com respiração guiada 4-4-4-4, **Trava de Esfriamento (12h–72h)**, **Modo Guardião com PIN seguro**, diário de gatilhos, detector de links e denúncia comunitária. |
| **Extensão de Navegador (PC)** | `pc-extension/` | Extensão Manifest V3 pronta para **Chrome, Edge, Brave e Opera**. Bloqueia cassinos em tempo real e substitui a página por uma **Tela de Intervenção acolhedora**. |
| **Bloqueador Windows (Sistema)** | `pc-agent/` | Script PowerShell que aplica a lista de bloqueio no arquivo `hosts` e DNS do Windows, protegendo **todos os navegadores** simultaneamente. |
| **App Android Nativo (Kotlin)** | `mobile-android/` | Projeto Android Studio pronto para compilar `.apk` com **`VpnService` local** (filtra DNS no próprio celular sem precisar de root) e **Trava Anti-Desinstalação (`DeviceAdminReceiver`)**. |

---

## Como usar agora mesmo

### 1. Rodar o Painel Web / PWA no PC
- Dê um duplo clique em **`Iniciar-Escudo-Livre.bat`** (ou execute `npm start` no terminal).
- O app abrirá em **`http://localhost:3845`**.
- **Sem precisar rodar `npm install`!** (usa apenas módulos nativos do Node.js).

### 2. Instalar a Extensão no Chrome / Edge / Brave (PC)
1. Abra `chrome://extensions` (ou `edge://extensions`).
2. Ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e selecione a pasta `pc-extension`.
4. Dica: clique em **Detalhes** da extensão e ative **Permitir em navegação anônima**.

### 3. Proteger todos os navegadores do Windows
Abra o PowerShell como **Administrador** dentro da pasta do projeto e execute:
```powershell
.\pc-agent\escudo-windows.ps1 -Acao instalar
```
Para verificar o status:
```powershell
.\pc-agent\escudo-windows.ps1 -Acao status
```

### 4. Usar no Celular (Android & iPhone)
- **Imediato (hoje mesmo, em 2 minutos):**
  1. Hospede a pasta `app/` (ou acesse pela rede Wi-Fi local) e toque em **Adicionar à tela inicial** para instalar o PWA do Escudo Livre (Botão de Pânico, Diário e Progresso sempre na mão).
  2. Exporte nossa lista em **Detector & Denúncia → Baixar AdGuard/NextDNS** e ative o **DNS Privado** no Android/iOS (bloqueia qualquer navegador e app no celular).
- **App Android Nativo (APK):**
  1. Abra a pasta `mobile-android` no **Android Studio**.
  2. Clique em **Build → Build APK(s)** para gerar o instalador `.apk` com VPN local anti-cassinos e trava anti-desinstalação.

---

## Como rodar os testes automatizados

```powershell
npm test
```

## Apoio gratuito no Brasil
- **CVV (Centro de Valorização da Vida):** Ligue **188** (24h, gratuito e sigiloso)
- **Jogadores Anônimos Brasil:** https://jogadoresanonimos.com.br
- **SUS / CAPS (Saúde Mental):** Disque **136**
