# Entrega ao cliente, hospedagem do servidor e caminho do mobile

Documento de prontidão para colocar o Caio Motos em produção: (1) o instalável que roda na máquina
do cliente, (2) hospedar o servidor + banco online, (3) o caminho para a versão mobile do mecânico.

---

## 1. Instalável para a máquina do cliente

### O que JÁ está pronto
- App **offline-first de verdade**: banco SQLite e a fonte Inter vêm **embutidos** no `.exe`. Depois do
  primeiro login a oficina trabalha sem internet; o servidor só é necessário no 1º acesso e para sincronizar.
- Instalador **NSIS por usuário** (`installMode: currentUser`) — não pede admin.
- Um único arquivo `CaioMotos_0.1.0_x64-setup.exe` (gerado por `tauri build`).

### O que PRECISA ser feito antes de entregar (2 ajustes)

**a) Embutir a URL do servidor no build (BLOQUEADOR).**
Hoje o app usa `import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000"` (`apps/desktop/src/local-db.ts`).
Se buildar sem essa variável, o app do cliente aponta para `localhost:3000` — que não existe na máquina dele.
Ao gerar o instalador de entrega, buildar assim (com o domínio real do servidor hospedado):
```bash
cd apps/desktop
VITE_API_BASE_URL=https://app.caiomotos.com.br npx tauri build
```
O `.exe` sai em `apps/desktop/src-tauri/target/release/bundle/nsis/`.
> A CSP do app já libera `https://caiomotos.com.br` e `https://*.caiomotos.com.br`
> (`tauri.conf.json`). Se o servidor ficar em OUTRO domínio, ajustar o `connect-src` da CSP antes do build.

**b) WebView2 (decisão simples).**
O instalador usa o modo padrão do Tauri: se a máquina não tiver o WebView2, ele **baixa na hora da
instalação**. Windows 10/11 recentes já vêm com WebView2, e como o 1º login exige internet de qualquer
forma, na prática funciona. Se quiser um instalador que instala **100% sem internet** (ex.: entregar num
pen drive), dá para embutir o runtime — fica ~130 MB maior. Configuração em `tauri.conf.json`:
`bundle.windows.webviewInstallMode: { "type": "offlineInstaller" }`.

### Opcional (roadmap, não bloqueia a entrega)
- **Assinatura de código** — sem ela o SmartScreen mostra "Editor desconhecido" na primeira execução
  (o usuário clica em "Executar assim mesmo"). Detalhes e custos em `docs/distribuicao-assinatura-e-autoupdate.md`.
- **Auto-update** — para o Caio receber correções sem reinstalar. Mesmo documento.

### Roteiro de entrega (resumo)
1. Hospedar o servidor + banco (seção 2) e obter a URL, ex. `https://app.caiomotos.com.br`.
2. `VITE_API_BASE_URL=https://app.caiomotos.com.br npx tauri build`.
3. Enviar o `.exe`. Cliente instala (duplo clique), abre, faz o **1º login online** (com internet).
4. A partir daí funciona offline; sincroniza sempre que houver internet.
5. Credenciais iniciais são de demonstração — **criar as reais e trocar as senhas** antes de entregar
   (o seed com `admin@caiomotos.local`/`Admin123!` só roda em dev; em produção ele se recusa a rodar).

---

## 2. Hospedar o servidor e o banco online

O "servidor" é o próprio app Next.js deste repositório: ele expõe a API de sync (`/api/v1/sync/push`
e `/pull`), o login, o portal do cliente e as telas web. O banco é Postgres. É ele que "salva o que
está acontecendo" e distribui para os dispositivos.

### O que precisa existir em produção
- **Postgres gerenciado** (com backup automático).
- **O app Next.js** rodando e acessível numa URL https.
- **Armazenamento das fotos** — hoje as imagens são gravadas em disco local do servidor
  (`.data/uploads`, via `lib/media-storage.ts`). Em host serverless/efêmero isso **se perde no
  redeploy**. Em produção precisa de UM dos dois: um host com **disco persistente** (volume), ou
  migrar a mídia para **object storage** (S3 / Cloudflare R2 / Supabase Storage). É o único ajuste de
  código necessário para produção além de configuração.
- **Variáveis de ambiente**: `DATABASE_URL` (Postgres), `SESSION_SECRET` (chave aleatória forte — o app
  se recusa a subir em produção sem ela ou com o placeholder), `NODE_ENV=production`, e `MEDIA_DIR`
  (se usar disco persistente).

### Recomendação (mais simples e confiável para uma oficina)
**App em Fly.io + Postgres gerenciado.** Motivos: o Fly roda o processo Next.js sempre ligado (Prisma
funciona sem os malabarismos de pooling do serverless), e oferece **volume persistente** — resolve a
mídia sem reescrever nada (basta `MEDIA_DIR` apontar para o volume). Combina com o portfólio V-STACK
que já vive no Fly.io.
- Postgres: **Fly Postgres** (mesma plataforma) ou **Neon/Supabase** (backup e pooling melhores).
- Falta criar: um `Dockerfile` + `fly.toml`, e ligar `output: "standalone"` no `next.config.ts` para
  a imagem ficar enxuta. Rodar as migrações com `prisma migrate deploy` no deploy.

**Alternativa serverless: Vercel + Neon (ou Supabase).** Encaixa naturalmente com Next.js, mas exige:
(a) `DATABASE_URL` apontando para o **endpoint pooled** do Neon/Supabase + `DIRECT_URL` para as
migrações; (b) a mídia **obrigatoriamente** em object storage (Vercel não tem disco persistente). Mais
peças para configurar, porém escala sozinho.

> Para o volume de uma oficina, **Fly.io + volume persistente** é o caminho de menor atrito e menos
> reescrita. Vercel vira interessante se/quando isso virar SaaS multi-oficina.

### Antes do primeiro deploy
- Aplicar todas as migrações Prisma no banco de produção (`prisma migrate deploy`), incluindo as
  recentes: natureza da peça, categoria financeira e caixa único.
- Definir `SESSION_SECRET` forte e criar o usuário real (não usar o seed de demo).

### Passo a passo Fly.io (arquivos já criados neste repo)

Já estão prontos na raiz: **`Dockerfile`**, **`fly.toml`** (com volume persistente `/data` para as
fotos) e **`.dockerignore`** (não empacota `apps/desktop` nem o `.env` local). O servidor compila em
produção — confirmado com `npm run build`.

```bash
# 1. instalar o CLI e logar
#    (Windows) iwr https://fly.io/install.ps1 -useb | iex
fly auth login

# 2. criar o app (ajuste o nome em fly.toml antes, se quiser outro)
fly apps create caio-motos

# 3. banco Postgres gerenciado (Fly) — ou usar Neon/Supabase e pular este passo
fly postgres create --name caio-motos-db --region gru
fly postgres attach caio-motos-db --app caio-motos   # injeta DATABASE_URL como secret

# 4. secret da sessão (chave forte; o app se recusa a subir sem ela em produção)
fly secrets set --app caio-motos SESSION_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64'))")

# 5. volume das fotos (mesma região do app)
fly volumes create caio_data --app caio-motos --region gru --size 1

# 6. subir (o release_command roda `prisma migrate deploy` automaticamente antes de trocar a versão)
fly deploy --app caio-motos

# 7. criar o usuário real de produção (o seed de demo NÃO roda em produção). Rodar uma vez o cadastro
#    do dono pela tela, ou um script de seed próprio apontando o DATABASE_URL de produção.
```

Depois disso o servidor fica em `https://caio-motos.fly.dev` (ou no domínio próprio que você apontar).
Essa URL é a que entra no build do instalador desktop (`VITE_API_BASE_URL`) — seção 1.
> Se usar o domínio `caiomotos.com.br`, a CSP do desktop já o libera; com o `*.fly.dev` de teste,
> ajustar o `connect-src` no `tauri.conf.json` antes de gerar o instalador de teste.

---

## 3. Versão mobile do mecânico (celular sincronizando com o computador)

### Notícia boa: a arquitetura JÁ foi construída para isso
O sistema é offline-first multi-dispositivo desde a base. O celular do mecânico seria simplesmente
**mais um dispositivo** (com seu próprio `device_id` e seu próprio banco local) conversando com o
**mesmo servidor** pelos **mesmos endpoints** de sync. O fluxo que o dono descreveu — "o que acontece
no celular atualiza no computador" — é exatamente o `push` (o celular manda o que fez) → servidor →
`pull` (o computador puxa) que já está implementado e testado com cenário de dois dispositivos.

Peças que já existem e o mobile reaproveita sem reescrever:
- `packages/domain` — todas as regras (OS, estoque, orçamento, natureza da peça, financeiro) num só
  lugar, compartilhável entre desktop, web e mobile.
- API de sync (`push`/`pull`), outbox transacional, log de eventos, resolução de conflito por versão.
- As correções de concorrência da auditoria (`SELECT FOR UPDATE` no estoque, índice único de caixa)
  foram feitas **justamente** para o momento em que 2+ dispositivos sincronizam ao mesmo tempo — ou
  seja, já preparam o terreno do celular do mecânico ao lado do computador da recepção.

### O que falta para o mobile (trabalho novo, mas focado)
- Escolher a stack: **React Native/Expo** (app nativo, melhor para câmera/foto na bancada) ou
  **Capacitor** (empacota um front web como app). Expo tende a ser o melhor para o caso "mecânico tira
  foto da peça e anexa na OS".
- Um armazenamento local no celular equivalente ao SQLite do desktop (SQLite via Expo, por exemplo) e
  o mesmo cliente de outbox/sync apontando para o servidor.
- Uma UI enxuta focada no que o mecânico faz na bancada: ver a OS, mudar status, consumir peça,
  anexar foto, escrever observação. Não precisa replicar o app inteiro.
- Login por dispositivo já existe no back — o celular passa pelo mesmo fluxo de `auth/login` + `device`.

Ordem sugerida: **primeiro** entregar o desktop + servidor ao Caio (seções 1 e 2), **depois** abrir o
mobile como fase própria, reusando `packages/domain` e a API de sync que já estão prontos.

---

## Resumo do que trava a entrega HOJE

| Item | Status | Ação |
|---|---|---|
| App roda offline em outra máquina | ✅ pronto | — |
| URL do servidor embutida no instalador | 🔴 falta | buildar com `VITE_API_BASE_URL` |
| Servidor + Postgres hospedados | 🔴 falta | escolher host (recomendo Fly.io) e subir |
| Fotos em produção | 🔴 ajuste | disco persistente (Fly volume) ou object storage |
| WebView2 no instalador | ⚠️ ok pelo padrão | opcional: embutir p/ instalar sem internet |
| Assinatura de código | ⚠️ opcional | evita alerta do SmartScreen (roadmap) |
| Mobile do mecânico | ✅ arquitetura pronta | fase própria após a entrega do desktop |

O núcleo difícil (sync offline-first multi-dispositivo) está feito e testado. O que falta é
empacotamento e hospedagem — configuração, não reescrita.
