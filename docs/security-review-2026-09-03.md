# Revisão de segurança — 2026-09-03 — main (produção https://moto-os.vercel.app)

Pente fino pedido pelo dono antes da fase de assinatura. Quatro revisores em paralelo (auth/sessão/2FA/cadastro; API de sincronização e mídia; superfície pública e uploads; configuração, segredos, dependências e desktop), seguidos de testes ativos **não destrutivos** contra a produção, que é nossa. Nada foi corrigido automaticamente: este documento é a lista para aprovação e o registro do que foi verificado.

## Resumo

Postura geral boa para um produto novo: nenhum segredo no Git (histórico completo verificado), API responde 401 sem token, portal público devolve dados mascarados com resposta única para qualquer erro, uploads com allowlist e blob privado, desktop com token no Credential Manager e PBKDF2 de 600 mil iterações, tenant e autoria sempre tirados do token.

Os problemas graves se concentram em três pontos:
1. O login da API usada pelo app desktop **ignora a verificação em duas etapas**, e o token que ele emite **serve como cookie do site**.
2. O **pull de sincronização entrega tudo** (CPF, telefone, endereço, caixa e financeiro) a qualquer dispositivo da oficina, sem olhar o papel; e um tipo MIME livre no evento de arquivo permite **XSS armazenado** na origem de produção.
3. O **rate limit vive na memória de cada instância** da Vercel e não segura rajadas paralelas (provado: 15 logins paralelos, nenhum bloqueio; 30 consultas no portal, 20 passaram), o que enfraquece login, 2FA e a consulta pública.

## Achados (ordenados por severidade)

### [CRÍTICO] Login da API do desktop ignora o 2FA e emite token de 30 dias só com e-mail e senha
- Arquivo: `app/api/v1/auth/login/route.ts:22-42`
- Descrição: valida a senha com bcrypt, nunca lê `twoFactorEnabled`, cria o dispositivo do chamador e devolve token válido por 30 dias. Com ele, `/api/v1/sync/pull` entrega todos os dados da oficina e `/push` grava. Quem tiver a senha (vazamento, phishing) passa por cima do 2FA que o dono ativou.
- Correção: após o bcrypt, se `twoFactorEnabled`, exigir `totp` no corpo e validar com `verifyTotp` + `totpLastStep`; sem código, 401 com `code: "2fa_required"`. O desktop ganha o campo de código na tela de login.

### [ALTO] Token de dispositivo é aceito como cookie de sessão do site
- Arquivo: `lib/session.ts:43-51`, `lib/api-auth.ts:11-17`
- Descrição: os dois JWT usam o mesmo segredo e `getSession` só exige `userId` e `organizationId`. Um token de dispositivo no cookie `caio_session` abre a interface web por 30 dias, contornando 2FA e o limite de 12 h.
- Correção: `audience` distinta (`web` e `device`) na emissão e na verificação; `getSession` rejeita payload com `deviceId`.

### [ALTO] Pull entrega CPF, telefone, endereço e financeiro a qualquer dispositivo, sem filtro por papel
- Arquivo: `app/api/v1/sync/pull/route.ts:28-40`
- Descrição: o RBAC existe só no push. O pull devolve o payload íntegro de todo evento da organização (`CustomerCreated` com documento, telefone, e-mail, endereço; `PaymentReceived`; `CashOpened/Closed`; `FinancialAccountCreated`; custos de produto). Um mecânico, ou o SQLite do PC dele, tem a base completa de clientes e o caixa. LGPD art. 6º III (minimização).
- Correção: filtrar `eventType` no pull pelo mesmo mapa de permissões do push contra o papel do token; para papel sem `customers`, omitir documento, e-mail e endereço nos eventos de cliente. Documentar que o cliente local só recebe o que o papel vê.

### [ALTO] XSS armazenado na origem de produção via `FileQueued` + `GET /api/v1/media/:id`
- Arquivo: `lib/sync/apply-event.ts:320,327`, `app/api/v1/media/[id]/route.ts:23-28`, `app/api/v1/sync/files/route.ts:24-25`
- Descrição: `mimeType` do evento é texto livre e o upload valida só o tipo declarado, sem magic bytes. Cadeia: sobe HTML rotulado `image/png`; enfileira um segundo registro com `mimeType: text/html` e `localPath` apontando para o primeiro; a rota de mídia serve o HTML `inline` na origem `moto-os.vercel.app`. O dono logado que abrir o link executa script com as Server Actions da sessão (escalada MECHANIC → OWNER).
- Correção: `mimeType` como enum da allowlist; a rota de mídia responde 404 enquanto a URL for `device://` e deriva o nome só de `id + extensão do MIME`; checagem de magic bytes (JPEG, PNG, WEBP, PDF) no upload.

### [ALTO] Contador de tentativas do 2FA fica no cookie do próprio atacante
- Arquivo: `lib/session.ts:27-31`, `app/actions.ts:56-60`
- Descrição: `attempts` está dentro do JWT pendente `caio_2fa`; reenviando sempre o cookie inicial, o limite de 5 nunca é atingido. Força bruta do código de 6 dígitos fica viável.
- Correção: contador e bloqueio no servidor (`User.twoFactorFailedCount`, `twoFactorLockedUntil`; 5 falhas bloqueiam 15 min).

### [ALTO] Rate limit contornável e não compartilhado entre instâncias
- Arquivo: `middleware.ts:12-13, 66-67, 80`
- Descrição: (a) Server Actions são roteadas pelo cabeçalho `Next-Action`, não pela URL: um `POST /` com esse cabeçalho executa `loginAction` fora do matcher. (b) O `Map` é por instância; rajadas paralelas caem em instâncias diferentes. **Provado em produção**: 15 logins paralelos com e-mail inexistente, 15 respostas 401 e nenhum 429; 30 consultas paralelas no portal, 20 passaram e 10 receberam 429.
- Correção: bloqueio por conta no Postgres (`failedLoginCount`, `lockedUntil`) dentro de `loginAction`, `verifyTwoFactorAction` e do login da API, independente de IP; no portal, segunda chave de limite por `sha256(cpf)` dentro do handler. O limite por IP do middleware fica como primeira barreira.

### [MÉDIO] Papel congelado no JWT por 12 h
- Arquivo: `lib/session.ts:53-62`. Correção: `requireSession` devolve `membership.role`, como a API já faz.

### [MÉDIO] Troca de senha e logout não invalidam outras sessões; dispositivo nunca é revogado
- Arquivo: `app/settings/seguranca/actions.ts:67`, `lib/session.ts:18`, `Device.revokedAt` sem escrita. Correção: `User.sessionVersion` nos dois JWT, incrementado ao trocar senha ou desligar 2FA e comparado na verificação; ação "revogar dispositivo" nas configurações. Ponto positivo já existente: desativar o usuário ou removê-lo da oficina já invalida o token do dispositivo na prática.

### [MÉDIO] Rota de mídia aceita sessão sem checar usuário ativo ou associação
- Arquivo: `app/api/v1/media/[id]/route.ts:17-18`. Correção: mesma checagem de associação de `requireSession` (variante sem redirecionamento).

### [MÉDIO] RBAC só nas mutações; páginas de leitura ignoram o papel
- Arquivo: `app/finance/page.tsx`, `app/cash/page.tsx`, `app/audit/page.tsx`, `app/reports/page.tsx`, `app/settings/users/page.tsx`, `components/AppShell.tsx`. Correção: `assertPermission` nas páginas e filtro do menu por permissão.

### [MÉDIO] Cadastro sem confirmação de e-mail; dono pode anexar e-mail alheio à sua oficina
- Arquivo: `app/cadastro/actions.ts:41-56`, `app/actions.ts:22-23, 227-229`
- Descrição: qualquer pessoa cadastra o e-mail de terceiro (nega o cadastro ao dono real e, quando existir "esqueci a senha", permite assumir a organização). `createOrganizationUser` anexa um e-mail já existente de outra oficina sem consentimento e o login usa `memberships[0]` sem ordenação.
- Correção: `emailVerifiedAt` com link assinado por e-mail (fase de e-mails); recusar e-mail existente fora da organização; ordenação estável ou seleção de organização no login.

### [MÉDIO] Sem auditoria de login; `AuditLog.ip` nunca preenchido; termos aceitos sem documento
- Arquivo: `lib/audit.ts`, `app/actions.ts:19-32`, `app/cadastro/page.tsx:31-33`. Correção: registrar `auth.login`, `auth.login.failed`, `auth.2fa.failed` com IP; publicar `/termos` e `/privacidade` e vincular ao aceite (fase de e-mails e assinatura).

### [MÉDIO] Número de OS sequencial + rate limit por instância permite força bruta no portal com CPF conhecido
- Arquivo: `app/actions.ts:103-105`, `app/api/portal/consulta/route.ts:52-68`. Correção: limite por CPF (hash) no handler; auditoria `portal.consulta` só no sucesso e sem CPF.

### [MÉDIO] `WorkOrderCreated.quoteId` não passa por `assertOwned`
- Arquivo: `lib/sync/apply-event.ts:93-97`. Descrição: única referência de entrada sem checagem de posse; com o id de um orçamento de outra oficina, cria-se uma OS apontando para ele e, por `WorkOrder.quoteId` ser único, a aprovação legítima da outra oficina passa a falhar. Correção: `assertOwned` no `quoteId`.

### [MÉDIO] Mecânico manipula estoque sem OS via `WORK_ORDER_CONSUMPTION`
- Arquivo: `lib/sync/apply-event.ts:229-234,372`. Correção: para esse tipo, exigir `workOrderId` e quantidade negativa; OS em status de execução.

### [MÉDIO] Valores monetários vêm do cliente e não são recalculados
- Arquivo: `lib/sync/apply-event.ts:132,148,168,185,191-193,218`. Descrição: totais e descontos aceitam negativos; o recebível de `QuoteApproved` e de `PartSaleCreated` usa o valor enviado pelo dispositivo, não a soma dos itens. Um atendente sem `finance` gera a receber de R$ 0 para uma OS de R$ 2.000. Correção: `nonnegative()` em totais e descontos; recebível calculado do orçamento ou da soma dos itens no servidor.

### [MÉDIO] Mensagens de erro do Prisma vazam caminho de arquivo e host do banco
- Arquivo: `lib/api-auth.ts:51-55`, `app/api/v1/sync/push/route.ts:63,73,75`, `lib/db.ts:3`. Correção: `errorFormat: "minimal"`; só repassar erros de validação e de domínio; erros do Prisma viram "Erro ao aplicar evento." com o detalhe em log do servidor.

### [MÉDIO] `SyncEvent.payload` é uma segunda cópia permanente de dados pessoais, sem retenção nem exclusão
- Arquivo: `prisma/schema.prisma:545-565`, `lib/sync/apply-event.ts:37`. Descrição: CPF, telefone, e-mail e endereço ficam no log de sincronização para sempre; não há rotina de exclusão nem anonimização de cliente. Um pedido de eliminação (LGPD art. 18 VI) não tem como ser atendido. Correção: cron que apaga `SyncEvent` com mais de 90 dias (o pull só serve o delta) e ação "anonimizar cliente" que zera os campos pessoais no `Customer` e nos payloads remanescentes. Entra junto com a regra de retenção de 90 dias da assinatura.

### [MÉDIO] Erro transitório do banco vira rejeição definitiva do evento (perda de dado)
- Arquivo: `app/api/v1/sync/push/route.ts:72-75`. Descrição: timeout, deadlock ou queda de conexão gravam `REJECTED` e a retentativa cai no atalho de idempotência com o erro salvo para sempre. Correção: só persistir `REJECTED` para erro de validação ou de domínio; erro do Prisma responde sem gravar, como já se faz para tipo desconhecido.

### [MÉDIO] Instalador sem assinatura, sem hash publicado e versionado no Git
- Arquivo: `public/Moto-OS-setup.exe`, `app/login/page.tsx:21`, `package.json` (`desktop:publish`). Descrição: um commit malicioso na `main` troca o binário e a página ensina a ignorar o SmartScreen. Correção: `desktop:publish` gera `Moto-OS-setup.exe.sha256` e a página exibe o hash; proteção de branch na `main`; assinatura de código conforme `docs/distribuicao-assinatura-e-autoupdate.md`. Hash do instalador atual (prefixo): `56fbfc01b9aa51ce`.

### [MÉDIO] `vercel-build` roda `prisma migrate deploy` em qualquer ambiente
- Arquivo: `package.json:8`. Descrição: hoje as variáveis de banco existem só em Production, então um Preview nem conecta; a guarda impede que isso mude por acidente. Correção: migrar só quando `VERCEL_ENV=production`.

### [MÉDIO] CSP do desktop libera qualquer `*.vercel.app` e loopback em produção
- Arquivo: `apps/desktop/src-tauri/tauri.conf.json:17`. Correção: `connect-src` restrito a `https://moto-os.vercel.app` (mais `ipc:` e `http://ipc.localhost`); hosts de desenvolvimento só no build de desenvolvimento.

### [BAIXO] Corrida em "um caixa aberto por organização" e em pagamentos duplicados
- Arquivo: `lib/sync/apply-event.ts:299-302,264-273`. Correção: índice único parcial de caixa aberto (verificar se a migração `cash_single_open` já cobre) e `SELECT ... FOR UPDATE` na conta antes de gravar pagamento.

### [BAIXO] `createdAt` do dispositivo governa auditoria e a regra de caixa fechado
- Arquivo: `lib/sync/apply-event.ts:308,395`. Correção: `AuditLog.createdAt` na hora do servidor; movimento retroativo só dentro da janela do caixa, com nota.

### [BAIXO] `resultVersion` e `mechanicUserId` vêm do payload
- Arquivo: `lib/sync/apply-event.ts:43-48,282,290`. Correção: versão incrementada no servidor; `mechanicUserId` do token.

### [BAIXO] Cabeçalhos ausentes e `X-Powered-By`
- Arquivo: `next.config.ts:9-13`. Correção: `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Permissions-Policy`, `poweredByHeader: false`.

### [BAIXO] `/_next/image` ativo sem uso, único caminho até o `sharp` vulnerável
- Correção: `images: { unoptimized: true }` (o app não usa `next/image`).

### [BAIXO] Enumeração de e-mail por tempo de resposta
- Arquivo: `app/actions.ts:23`, `app/api/v1/auth/login/route.ts:24`. Correção: comparar sempre contra um hash fictício quando o e-mail não existe.

### [BAIXO] Política de senha divergente ao criar usuário da equipe
- Arquivo: `app/actions.ts:226`. Correção: usar `passwordRejectionReason` do domínio.

### [BAIXO] Desligar 2FA sem anti-replay e sem consumir código de recuperação
- Arquivo: `app/settings/seguranca/actions.ts:52`. Correção: reutilizar a lógica de `verifyTwoFactorAction`.

### [BAIXO] `totpSecret` em claro no banco
- Correção: cifrar com AES-256-GCM e chave em variável de ambiente.

### [BAIXO] Texto livre refletido via `?error=` em `/cadastro` e `/settings/seguranca`
- **Provado em produção** (banner com texto arbitrário; sem XSS, risco de phishing). Correção: mapa código → mensagem como no login.

### [BAIXO] Links do perfil público sem validação de protocolo no servidor
- Arquivo: `app/settings/portal/actions.ts:50-52`. Correção: exigir `https://`.

### [BAIXO] Login da API: `memberships[0]` sem ordenação e mensagem que confirma dispositivo de outra oficina
- Arquivo: `app/api/v1/auth/login/route.ts:22-32`. Correção: ordenação estável; mensagem 403 genérica.

### [BAIXO] Limite de upload declarado (25 MB) acima do que a Vercel aceita (4,5 MB)
- Arquivo: `app/api/v1/sync/files/route.ts:5`. Não é falha de segurança: fotos grandes nunca sobem e ficam em erro no desktop. Correção: limite de 4 MB e redimensionar no desktop antes de enfileirar.

### [BAIXO] `.gitignore` cobre só `.env`
- Correção: `.env*` com exceção de `.env.example`.

### [BAIXO] Janela de login offline em SQLite sem cifra
- Aceito e documentado: exige a sessão Windows da oficina e a senha; recomendar BitLocker.

## Scanners e testes ativos
- Segredos: `git ls-files` e busca no histórico por padrões de token (Neon, Blob, AWS, Mercado Pago) → nada. `.env.example` só com placeholders.
- `npm audit --omit=dev` raiz: 6 altos, todos transitivos (`deepmerge-ts` via CLI do Prisma, `postcss` via Next, `sharp` via Next); só o `sharp` tem caminho teórico, fechado pelo item `/_next/image`. Desktop: 0. `cargo audit`: não instalado.
- Produção: HSTS preload, nosniff e Referrer-Policy presentes; CSP, frame-ancestors e Permissions-Policy ausentes; `/api/v1/*` 401 sem token e com token inválido; portal 404 uniforme e 429 após ~8 requisições sequenciais; traversal na rota de logo 404; `/.env`, `/.git/config`, `/admin` 404; `/uploads/` é só redirecionamento para 404.
- Não testado em produção por não existir conta ainda: bypass do 2FA na API e token de dispositivo como cookie (confirmados por leitura do código); enumeração por tempo.

## Pontos fortes confirmados
Cookie de sessão HttpOnly, Secure e SameSite=Lax com validade alinhada ao JWT; segredo de sessão obrigatório e valores públicos recusados; associação e usuário ativo revalidados a cada requisição web e de API; cookie 2FA separado, com propósito, caminho e 5 minutos; TOTP em tempo constante com anti-replay; códigos de recuperação com hash e uso único; cadastro atômico com honeypot e mensagem genérica; `organizationId`, `userId` e `deviceId` sempre do token; `assertOwned` em todas as referências (exceto `quoteId`); idempotência por chave única; guard otimista por versão; estoque com `FOR UPDATE`; RBAC do push fechado por padrão com teste que obriga todo tipo a ter handler; portal com resposta mínima e mascarada, CPF nunca em URL ou log; logo SVG servida com CSP `sandbox`; fotos privadas com verificação de tenant e `no-store`; sem `dangerouslySetInnerHTML` com dado de usuário; sem `console.*` em código de servidor; CORS restrito às origens Tauri; desktop com token e hash no Credential Manager, PBKDF2 600k, `https` obrigatório em host remoto, SQL com parâmetros, capacidades mínimas.

## Não é problema (descartado com justificativa)
- `x-forwarded-for` forjado: a Vercel sobrescreve o cabeçalho na borda e o código usa o último salto.
- Clickjacking das telas autenticadas: cookie `SameSite=Lax` e `*.vercel.app` na Public Suffix List; fica como higiene.
- Consulta do portal sem slug alcança outra oficina: o CPF é o vínculo, só devolve OS do próprio cliente.
- MIME do upload vindo do cliente na logo e na foto web: allowlist + `nosniff` + CSP `sandbox` no SVG (o caso da API de sync é diferente e está nos achados).
- Mass assignment: schemas descartam chaves extras e o `data` do Prisma é montado campo a campo.
- Ids de mídia previsíveis: UUID v4 ou cuid.
- SQLite sem cifra, comandos Tauri expostos ao webview, Credential Manager legível na mesma sessão Windows: modelo de ameaça da oficina aceita; sem sink de HTML dinâmico no app.
- Credenciais `localhost` em `.env.example`, `docker-compose` e `Dockerfile`: dev/build local.

## Plano de correção proposto (em lotes, cada lote com testes)
1. **Lote 1, auth e API (crítico e altos)**: 2FA no login da API + campo no desktop; audience nos JWT; contador 2FA no servidor; bloqueio por conta no login; `mimeType` enum + magic bytes + rota de mídia; pull filtrado por papel; `quoteId` com `assertOwned`; erros do Prisma minimizados; rejeição só para erro de validação/domínio.
2. **Lote 2, higiene (médios e baixos sem risco)**: papel da associação; `sessionVersion` e revogar dispositivo; mídia com associação; RBAC nas páginas e no menu; validações monetárias e de consumo; cabeçalhos; `unoptimized`; hash fictício; política de senha unificada; anti-replay ao desligar 2FA; mapa de erros; `https` nos links; `.gitignore`; guarda de migração por ambiente; CSP do desktop; hash do instalador na página.
3. **Lote 3, junto da assinatura e dos e-mails**: confirmação de e-mail; `/termos` e `/privacidade`; auditoria de login com IP; retenção de `SyncEvent` e anonimização de cliente; cifra do `totpSecret`.
