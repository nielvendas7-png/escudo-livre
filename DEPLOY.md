# Como Colocar o Escudo Livre Online no Render.com (Grátis) + Domínio GoDaddy

Este guia mostra passo a passo como colocar o **Escudo Livre** na internet com **HTTPS gratuito**, conectar seu **domínio da GoDaddy**, e testar no **PC e no celular (Android/iPhone)**.

---

## Passo 1 — Subir o projeto para o GitHub (sem precisar instalar Git)

1. Crie uma conta gratuita (ou faça login) em https://github.com.
2. Clique em **+** (canto superior direito) → **New repository**.
   - Nome sugerido: `escudo-livre`
   - Pode deixar **Private (Privado)** ou **Public (Público)** — o Render aceita os dois.
   - Clique em **Create repository**.
3. Na tela do repositório vazio, clique em **"uploading an existing file"**.
4. **IMPORTANTE:** arraste os arquivos da pasta `escudo-livre` **EXCETO** as pastas `node_modules` e `app/data` (elas são recriadas automaticamente no servidor e não devem ir para o GitHub).
   - *Dica:* Se você rodar `Preparar-Upload-GitHub.bat` (na pasta `escudo-livre`), ele cria uma pasta limpa `escudo-livre-github` na sua pasta Downloads só com os arquivos certos (60 arquivos) para você arrastar de uma vez só!
5. Clique no botão verde **Commit changes**.

---

## Passo 2 — Publicar no Render.com (Plano Gratuito)

1. Acesse https://render.com e clique em **Get Started** → entre com sua conta do **GitHub**.
2. No painel do Render, clique em **New +** → **Blueprint**.
3. Selecione o repositório `escudo-livre` e clique em **Connect**.
4. O Render vai ler automaticamente o arquivo `render.yaml` com tudo já configurado:
   - **Runtime:** Node 22
   - **Build Command:** `npm ci --omit=dev && (node scripts/update-blocklists.js || true) && (node scripts/sync-shared.js || true)`
   - **Start Command:** `node app/server.js`
   - **Health Check:** `/api/health`
   - **Plan:** `Free` (R$ 0)
5. Dê um nome ao Blueprint (ex.: `escudo-livre`) e clique em **Apply**.
6. Aguarde ~2 a 3 minutos (na primeira vez ele instala as dependências do WhatsApp e baixa a lista de 736 mil cassinos).
7. Quando aparecer **Live** em verde, seu site já estará no ar em um link como:
   `https://escudo-livre-xxxx.onrender.com`

> **Teste rápido:** abra `https://SEU-SITE.onrender.com/api/health` — deve responder `{"ok":true, ...}`.

---

## Passo 3 — Ligar o seu Domínio da GoDaddy (com HTTPS gratuito)

### 3.1 No painel do Render
1. Entre no serviço **escudo-livre** → menu esquerdo **Settings** → role até **Custom Domains**.
2. Clique em **Add Custom Domain**.
3. Digite o seu domínio (ex.: `seudominio.com.br` ou `app.seudominio.com.br`) e clique em **Save**.
4. O Render vai mostrar exatamente os registros DNS que você precisa criar na GoDaddy:
   - Para **domínio raiz** (`seudominio.com.br`): um registro tipo **`A`** apontando para o IP do Render (geralmente `216.24.57.1`).
   - Para **subdomínio** (`www.seudominio.com.br` ou `app.seudominio.com.br`): um registro tipo **`CNAME`** apontando para `escudo-livre-xxxx.onrender.com`.

### 3.2 No painel da GoDaddy
1. Acesse https://dcc.godaddy.com → clique no seu domínio → aba **DNS** (**Registros DNS**).
2. Se já existir algum registro `A` antigo com nome `@` (estacionamento da GoDaddy), clique em **Editar** (ou apague):
   - **Tipo:** `A`
   - **Nome:** `@`
   - **Valor:** `216.24.57.1` *(ou o IP exato que o Render mostrar na tela)*
   - **TTL:** Padrão (600s ou 1 hora)
3. Para o `www` (ou subdomínio `app`):
   - **Tipo:** `CNAME`
   - **Nome:** `www` *(ou `app`)*
   - **Valor:** `escudo-livre-xxxx.onrender.com` *(o endereço exato do seu serviço no Render, sem `https://`)*
4. Salve as alterações.

### 3.3 Verificar e ativar o cadeado HTTPS
1. Volte ao Render em **Settings → Custom Domains** e clique em **Verify**.
2. A propagação da GoDaddy costuma levar de **5 a 30 minutos**.
3. Assim que ficar **Verified**, o Render emite automaticamente o certificado **SSL/HTTPS gratuito** — seu site abrirá em `https://seudominio.com.br`!

---

## Passo 4 — Testar no Celular (Android e iPhone)

1. Abra `https://seudominio.com.br` (ou o link `.onrender.com`) no navegador do celular.
2. **Instalar como App (PWA):**
   - **Android (Chrome):** menu `⋮` → **Adicionar à tela inicial** / **Instalar aplicativo**.
   - **iPhone (Safari):** botão **Compartilhar** → **Adicionar à Tela de Início**.
3. **Bloqueio real de cassinos no celular:**
   - **Rápido (2 min):** configure o DNS Privado (NextDNS) na aba **Instalar** do app.
   - **Completo (Android nativo):** compile o projeto `mobile-android/` para gerar o `.apk` com VPN local, anti-desinstalação e aviso automático no WhatsApp.

---

## Quando quiser rodar 24h sem hibernar e sem perder WhatsApp QR Code

No plano **Free** do Render, o servidor hiberna após 15 min sem visitas e reseta arquivos locais ao reiniciar.
Quando quiser colocar em **produção 24/7**:
1. No Render, troque o plano de **Free** para **Starter** (US$ 7/mês).
2. Em **Disks**, crie um disco de 1 GB montado em `/var/data`.
3. Em **Environment**, adicione a variável:
   - `DATA_DIR` = `/var/data`
4. Pronto! O banco de perfis (`db.json`) e a sessão do **WhatsApp QR Code** (`wa-auth`) passam a ficar salvos permanentemente.

---

## Modo Comercial (Vender por R$ 10,99 com Mercado Pago / Kiwify)

O sistema já inclui 3 rotas prontas para venda comercial:
- **Página de Vendas:** `/loja` *(ou `/` automático quando `COMMERCIAL_MODE=true`)*
- **Portal de Download e Ativação:** `/baixar`
- **Painel de Vendas e Chaves Manuais:** `/admin`

### Variáveis de Ambiente no Render (*Environment*)
1. `COMMERCIAL_MODE` = `true` *(faz o seu domínio abrir direto na página de vendas; o app continua acessível em `/app`)*
2. `PRODUCT_PRICE_BRL` = `10.99`
3. `MERCADOPAGO_ACCESS_TOKEN` = seu *Access Token* de produção do Mercado Pago (`https://www.mercadopago.com.br/developers/panel/app`)
4. `ADMIN_SECRET` = senha forte para acessar `/admin` e gerar/revogar chaves
5. `PC_DOWNLOAD_URL` e `ANDROID_DOWNLOAD_URL` = links públicos dos instaladores `.exe` e `.apk` (ex.: GitHub Releases)
6. *(Opcional — Kiwify)* `KIWIFY_WEBHOOK_TOKEN` = token configurado no Webhook da Kiwify apontando para `https://seudominio.com.br/api/webhook/kiwify`

> **Importante:** para vendas reais, recomenda-se usar um plano com disco persistente (`DATA_DIR=/var/data`), para que as licenças geradas e o QR Code do WhatsApp nunca sejam apagados em reinicializações.

---

## Alternativa: Publicar com Docker (Railway, Koyeb ou VPS)

```bash
docker build -t escudo-livre .
docker run -d -p 3845:3845 -e DATA_DIR=/app/app/data -v escudo_data:/app/app/data escudo-livre
```
