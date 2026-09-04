# Entrega ao cliente, hospedagem do servidor e caminho do mobile

Documento de prontidão para colocar o Moto-OS (piloto: oficina do Caio) em produção: (1) o instalável que roda na máquina
do cliente, (2) hospedar o servidor + banco online, (3) o caminho para a versão mobile do mecânico.

---

## 1. Instalável para a máquina do cliente

### O que JÁ está pronto
- App **offline-first de verdade**: banco SQLite e a fonte Inter vêm **embutidos** no `.exe`. Depois do
  primeiro login a oficina trabalha sem internet; o servidor só é necessário no 1º acesso e para sincronizar.
- Instalador **NSIS por usuário** (`installMode: currentUser`) — não pede admin.
- Um único arquivo `Moto-OS_0.1.0_x64-setup.exe` (gerado por `tauri build`).

### O que PRECISA ser feito antes de entregar (2 ajustes)

**a) Embutir a URL do servidor no build (BLOQUEADOR).**
Hoje o app usa `import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000"` (`apps/desktop/src/local-db.ts`).
Se buildar sem essa variável, o app do cliente aponta para `localhost:3000` — que não existe na máquina dele.
Ao gerar o instalador de entrega, buildar assim (com o domínio real do servidor hospedado):
```bash
cd apps/desktop
VITE_API_BASE_URL=https://moto-os.vercel.app npx tauri build
```
O `.exe` sai em `apps/desktop/src-tauri/target/release/bundle/nsis/`.
> A CSP do app libera só `https://moto-os.vercel.app` (`app.security.csp` em `tauri.conf.json`; `localhost`
> fica no `devCsp`, usado apenas por `tauri dev`). Se um dia o servidor sair da Vercel para um domínio
> próprio, ajustar o `connect-src` da CSP antes do build.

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
1. Hospedar o servidor + banco (seção 2) e obter a URL, ex. `https://moto-os.vercel.app`.
2. `VITE_API_BASE_URL=https://moto-os.vercel.app npx tauri build`.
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

### Caminho ESCOLHIDO (2026-09-01): Vercel + Neon + Vercel Blob, identidade moto-os
Decisão do dono: sem comprar domínio por enquanto — usa o domínio grátis da Vercel. Tudo se
identifica como **moto-os** (GitHub `Vvs2705/moto-os`, projeto Vercel `moto-os`, projeto Neon `moto-os`).

- **App (Next.js)** → **Vercel**, projeto `moto-os`, importando o repo `Vvs2705/moto-os`. URL de produção (já criado via conector, id `prj_JadrqdUGzPuEjlFamAWZjVuGvAJx`):
  `https://moto-os.vercel.app` (alias curto = domínio de produção público; o alias `moto-os-v-stack-solution.vercel.app` fica atrás da autenticação da Vercel — não usar no instalador. A CSP do desktop aponta só para esse alias). Funções da Vercel fixadas em `gru1` (São Paulo) via `vercel.json`, mesma região do Neon (`aws-sa-east-1`): consulta ao banco não cruza continente.
  O deploy usa o script `vercel-build` (`prisma generate`, depois `prisma migrate deploy` **só quando
  `VERCEL_ENV=production`**, depois `next build`), então **as migrações rodam sozinhas a cada deploy de
  produção** e um Preview nunca toca o banco. O `SESSION_SECRET` real precisa estar nas env vars da
  Vercel já no build (o `next build` valida ele em modo produção).
- **Postgres** → **Neon**, projeto `moto-os`. Duas URLs nas env vars da Vercel: `DATABASE_URL` = URL com
  **pooler** (runtime serverless) e `DIRECT_URL` = URL **direta** (migrações; `prisma/schema.prisma` já
  usa `directUrl`).
- **Fotos e logos** → **Vercel Blob** (a Vercel não tem disco persistente; em disco elas sumiam a cada
  deploy). `lib/media-storage.ts` grava fotos com `access: "private"` (LGPD — só saem pela rota
  autenticada) e `lib/org-logo.ts` grava a logo com `access: "public"`. Basta criar um **Blob store**
  no projeto `moto-os` da Vercel e colocar `BLOB_READ_WRITE_TOKEN` nas env vars. Sem o token, tudo cai
  para disco local (dev/testes continuam funcionando sem Vercel).

Env vars a definir no projeto Vercel `moto-os`: `DATABASE_URL`, `DIRECT_URL`, `SESSION_SECRET`,
`BLOB_READ_WRITE_TOKEN`, `NODE_ENV=production`.
Gerar o `SESSION_SECRET`: `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`.

### Conta real da oficina (não usar o seed de demo)
`scripts/seed-oficina.ts` cria a organização + dono OWNER no banco de produção, com guardas (campos
obrigatórios, senha ≥ 8, slug válido, idempotente por e-mail). Apontar para a URL **direta** do Neon:
```bash
DATABASE_URL="<url-direta-neon>" DIRECT_URL="<url-direta-neon>" OFICINA_NOME="Caio Motos" OFICINA_SLUG="caio-motos" DONO_NOME="Caio" DONO_EMAIL="caio@..." DONO_SENHA="<forte>" npx tsx scripts/seed-oficina.ts
```

### Instalador apontando para a nuvem
Com a URL da Vercel em mãos, gerar o instalador de entrega (a CSP do app libera `https://moto-os.vercel.app`):
```bash
cd apps/desktop && VITE_API_BASE_URL=https://moto-os.vercel.app npx tauri build
```
O `.exe` sai como `Moto-OS_<versão>_x64-setup.exe` em `apps/desktop/src-tauri/target/release/bundle/nsis/`.

### Alternativa (não escolhida agora): Fly.io + volume
`Dockerfile`, `fly.toml` (app `moto-os`) e `.dockerignore` continuam no repo caso queira migrar para um
servidor sempre-ligado com disco persistente. Não são usados pela Vercel.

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

## Download do instalador pela página de login

O instalador fica em `public/Moto-OS-setup.exe` e é servido como arquivo estático pela Vercel:
`https://moto-os.vercel.app/Moto-OS-setup.exe` (link fixo, sem versão no nome). A página de login mostra
o botão "Baixar instalador · versão X" lendo a versão de `apps/desktop/src-tauri/tauri.conf.json`.

Ao lado do `.exe` fica `public/Moto-OS-setup.exe.sha256` (SHA-256 em hexadecimal, gerado pelo mesmo
`npm run desktop:publish`): é a impressão digital do instalador, para conferir que o arquivo baixado é o
publicado. No Windows: `certutil -hashfile Moto-OS-setup.exe SHA256` e comparar com o conteúdo do `.sha256`.

Para publicar uma versão nova do app da oficina:
```bash
cd apps/desktop && VITE_API_BASE_URL=https://moto-os.vercel.app npx tauri build && cd ../.. && npm run desktop:publish
git add public/Moto-OS-setup.exe public/Moto-OS-setup.exe.sha256 && git commit -m "desktop: instalador X.Y.Z" && git push
```
Ponytail: o `.exe` (3,6 MB) vai no Git; cada versão nova soma isso ao histórico. Quando incomodar,
mover para o Vercel Blob (store público) ou GitHub Release e apontar o link.
