# Roadmap — virar SaaS multi-tenant (produto para vender a várias oficinas)

O sistema deixa de ser "o app do Caio" e vira **produto**: cada oficina cadastra a própria empresa,
paga a assinatura, e "Caio Motos" passa a ser só um **dado** (nome da organização), nunca código.
O diferencial que nenhum concorrente entrega — e que este projeto mantém obrigatoriamente — é o
**modo offline** (a oficina não para se a internet cair). Toda a camada SaaS (cadastro, cobrança,
2FA, Google) vive na **nuvem/versão online**; o desktop continua com login offline próprio.

## Ponto de partida real

- ✅ **A fundação multi-tenant JÁ existe** no Caio: `Organization` + `OrganizationUser` (papéis), tudo
  isolado por `organizationId`, sync por organização. Não é do zero.
- ⚠️ **Reúso é de DESIGN, não de código.** SessãoInk e FiscWise são FastAPI (Python) + Postgres; o Caio
  é Next.js/TypeScript + Prisma + Tauri. Aproveitamos as **decisões já validadas** (fluxo de onboarding,
  esquema de planos, integração de gateway BR, fluxo de 2FA, verificação de webhook idempotente) e
  reimplementamos no stack do Caio. Ainda é um baita acelerador — o difícil (o que decidir e como
  modelar) já está resolvido nos dois projetos.
- O que NÃO muda: o desktop offline-first e o sync. O offline é o produto; a nuvem ganha o SaaS.

## Fases (ordem sugerida)

### Fase A — White-label / rebrand (esforço baixo)
Tirar "Caio Motos" hardcoded da UI e passar a ler `Organization.name`/logo por tenant (o banco já tem
o nome). O desktop mostra o nome da oficina logada; o portal e o comprovante idem. Escolher o nome do
PRODUTO (pesquisa já feita — Motriz/Marcha/etc.) e aplicar na marca da plataforma (não na oficina).

### Fase B — Onboarding self-serve na web (esforço baixo-médio)
Página pública de cadastro que cria, atômico: organização (com CNPJ/CPF) + usuário OWNER + assinatura
em **trial**, e já loga. Referência pronta: SessãoInk `auth/router.py:174` e FiscWise `onboarding.py:28`
(slug único, honeypot, rate-limit, anti-enumeração). Depois do cadastro, o dono baixa o desktop e faz
o 1º login online com essas credenciais.

### Fase C — Área de perfil / conta da empresa (esforço baixo)
Tela web onde o dono edita os dados da empresa (nome, CNPJ, telefone, endereço, logo) e a própria
senha. Referência: SessãoInk `estudio/router.py` (edição + upload de logo/foto) e FiscWise `auth.py`
(`PATCH /me`, `PATCH /tenant`). Incluir os direitos LGPD (exportar/excluir dados) que os dois já têm.

### Fase D — Autenticação da versão online (esforço médio)
Só no online — o login offline do desktop (PBKDF2 no Credential Manager) fica como está.
- **2FA**: TOTP (app autenticador) + OTP por e-mail, com rate-limit. Os DOIS projetos têm; SessãoInk
  `core/mfa.py` é o módulo mais limpo (anti-replay via Redis).
- **Login com Google (OAuth)**: só o **FiscWise** tem (`auth.py:372`) — verifica o ID token do Google e,
  se for usuário novo, cria org + owner. Precisa de `GOOGLE_CLIENT_ID`.

### Fase E — Assinatura / cobrança (esforço médio)
- **Gateway recomendado: Mercado Pago** (do SessãoInk, `core/pagamentos.py`) — melhor para o público BR
  de oficina: Pix + cartão parcelado + assinatura recorrente mensal, webhook com HMAC + anti-replay +
  inbox idempotente + cobrança registrada localmente (sem guardar dados de cartão — PCI-safe).
  Alternativa: **Asaas** (do FiscWise, boleto/Pix) se preferir.
- **Planos + limites (entitlements)**: modelo `Plano`/`Assinatura` com limites em JSON e feature flags;
  ciclo trial→ativa→inadimplente→suspensa. Referência nos dois projetos.
- Guard-rail de go-live (`PAGAMENTOS_GO_LIVE`) para não cobrar antes da hora.

## Cobrança (Mercado Pago) — implementado 2026-09-04

Código: `lib/mercadopago.ts` (cliente fetch, sem SDK), `lib/billing.ts` (estado + máquina de estados),
`app/api/billing/webhook/route.ts`, `app/settings/assinatura/` (tela + Server Actions),
`app/api/cron/retencao/route.ts` (anonimização/retenção). Planos e regras em `packages/domain/src/plans.ts`.

### Variáveis de ambiente (Vercel → Settings → Environment Variables; nunca no repositório)
| Nome | Para quê |
|---|---|
| `MERCADO_PAGO_ACCESS_TOKEN` | credencial de produção (ou de teste, no sandbox) da aplicação no painel do MP. Ausente → tela mostra "Pagamento em configuração" e o webhook responde 503. |
| `MERCADO_PAGO_WEBHOOK_SECRET` | "Assinatura secreta" gerada em *Suas integrações → Webhooks*. Ausente → **todo webhook é recusado (401)**; não existe modo permissivo. |
| `APP_URL` | `https://moto-os.vercel.app` — monta `notification_url` e `back_urls`. |
| `CRON_SECRET` | qualquer string longa e aleatória. A Vercel injeta `Authorization: Bearer <CRON_SECRET>` ao chamar o cron; sem a variável a rota `/api/cron/retencao` responde 401 e **nada roda**. |

### Webhook a cadastrar no painel do MP
- URL: `https://moto-os.vercel.app/api/billing/webhook`
- Eventos: **Pagamentos** (`payment`) e **Planos e assinaturas** (`subscription_preapproval`).
- Verificação: HMAC-SHA256 de `id:{data.id};request-id:{x-request-id};ts:{ts};` com o segredo, comparação em
  tempo constante, janela anti-replay de 5 min. O corpo do webhook **não é confiado**: a rota consulta
  `GET /v1/payments/{id}` ou `GET /preapproval/{id}` e usa o que o MP devolve.
- Idempotência: `BillingEvent.externalId` = `payment:{id}:{status}` / `preapproval:{id}:{status}` (Pix chega
  como `pending` e depois `approved`; os dois entram, o mesmo par nunca é reaplicado).
- Plano/ciclo vêm do **valor pago** (`planoDoValor`): R$ 95/149/299 = mensal, R$ 950/1.490/2.990 = anual.

### Máquina de estados (`lib/billing.ts` → `mudanca`)
```
TRIALING ──payment approved──► ACTIVE (currentPeriodEnd = max(atual, pago + 1 mês | 12 meses))
ACTIVE   ──payment approved──► ACTIVE (renova; nunca encurta período já pago)
ACTIVE   ──payment rejected──► PAST_DUE (currentPeriodEnd mantido; tolerância = graceDays após ele)
ACTIVE   ──charged_back/refunded──► PAST_DUE (currentPeriodEnd = agora; tolerância começa já)
*        ──preapproval cancelled / botão Cancelar──► CANCELED (canceledAt = agora, purgeAfter = +90 dias)
CANCELED ──payment approved──► ACTIVE (reassinou: canceledAt/purgeAfter zerados)
TRIALING ──payment rejected──► (nada muda: as regras do teste continuam valendo)
```
O estado **efetivo** (ativa / pendente / somente leitura) é sempre `subscriptionState()` calculado na hora a
partir de `trialEndsAt`/`currentPeriodEnd`; o `subscriptionStatus` do banco é o último evento conhecido.
Escrita bloqueada por `assertWritable(organizationId)` (lança erro em português) — chamar nas Server
Actions de escrita e no push do sync. Leitura nunca bloqueia.

### Retenção (cron diário 04:00 UTC, `vercel.json`)
- Organização `CANCELED` com `purgeAfter` vencido: `Customer` → "Cliente removido" sem documento/telefone/
  WhatsApp/e-mail/endereço/nascimento; `User` que só pertence a essa org → "Usuário removido",
  e-mail `removido+<id>@moto-os.invalid`, senha inválida, inativo, 2FA zerado. OS, estoque e financeiro
  **ficam** (histórico contábil). `purgeAfter` → null e `audit("billing.purge")`.
- `SyncEvent` com `receivedAt` > 90 dias é apagado (o pull só serve delta).

### Testar em sandbox
1. No painel do MP crie uma **aplicação** e use as credenciais de **teste** (`TEST-...`) em `MERCADO_PAGO_ACCESS_TOKEN`.
2. Crie **usuários de teste** (vendedor e comprador). Faça login no Moto-OS com um dono cujo e-mail seja o
   do comprador de teste — o e-mail do usuário logado é o `payer_email`.
3. Rode localmente e exponha com um túnel (ex.: `cloudflared tunnel --url http://localhost:3000`); coloque a
   URL do túnel em `APP_URL` e cadastre `<túnel>/api/billing/webhook` no painel; copie a assinatura secreta.
4. Em *Configurações → Assinatura* clique "Assinar anual" e pague com Pix de teste; o webhook chega
   `pending` → `approved` e a tela mostra "Ativa" com a data do fim do período.
5. "Assinar mensal (cartão)" abre o preapproval; use o cartão de teste do MP. Cancele pela tela e confira
   `BillingEvent` + `AuditLog` (`billing.preapproval`).
6. Simular webhook à mão: `ts=$(date +%s)`, `v1=$(printf 'id:%s;request-id:%s;ts:%s;' "$ID" req-1 "$ts" | openssl dgst -sha256 -hmac "$SECRET" -hex | cut -d' ' -f2)` e
   `curl -X POST "$APP_URL/api/billing/webhook?data.id=$ID&type=payment" -H "x-signature: ts=$ts,v1=$v1" -H "x-request-id: req-1"`.

## Tabela de reúso (de onde vem cada peça)

| Peça | Melhor referência | Esforço no Caio |
|---|---|---|
| Multi-tenant (org + users + papéis) | **Já existe no Caio** | — |
| Onboarding self-serve (cria empresa+owner+trial) | SessãoInk / FiscWise | baixo-médio |
| Perfil/conta da empresa + logo | SessãoInk `estudio/router.py` | baixo |
| 2FA (TOTP + e-mail) | SessãoInk `core/mfa.py` | médio |
| Login Google | **FiscWise** `auth.py:372` | médio |
| Cobrança (Mercado Pago: Pix+cartão+recorrente) | **SessãoInk** `core/pagamentos.py` | médio |
| Planos + entitlements/limites | Ambos | baixo |
| LGPD (export/exclusão) | Ambos | baixo |
| Isolamento forte (RLS no Postgres) | FiscWise (migrations RLS) | alto (opcional) |
| CI/CD (pytest/lint/gitleaks/Semgrep) | SessãoInk `.github/workflows` | baixo |

> Infra/keys: os dois já usam Fly.io + Vercel + Neon/Supabase, com os segredos em Fly secrets/Vercel env
> (nomes de variáveis mapeados; nenhum valor foi lido). O Caio reaproveita a mesma infra/contas.

## Decisões pendentes (destravam o começo)

1. **Nome do produto** — escolher entre Motriz / Marcha / Cavalete / Giro / Manete e verificar
   domínio (registro.br) + marca (INPI).
2. **Gateway de cobrança** — Mercado Pago (recomendado p/ oficina BR) vs Asaas.
3. **Ordem de execução** — sugerido A→B→C→D→E, mas dá para priorizar (ex.: rebrand + onboarding primeiro
   para já vender, cobrança logo em seguida).

O núcleo difícil e único (offline-first multi-dispositivo) está pronto. As peças de SaaS acima são
padrões já resolvidos no seu portfólio — aqui é reimplementar no stack do Caio, não inventar.

## WhatsApp: recados ao cliente e bot de status (decisão 2026-09-03)

Pedido do dono: avisar "moto pronta, pode retirar" e recados personalizados; e um bot em que o
cliente manda o CPF e recebe o status da última OS aberta. Sem campanhas, sem disparo em massa.

### As três opções, sem enfeite

| Opção | Custo | Risco | Precisa de | Serve para |
|---|---|---|---|---|
| **1. Click-to-chat (`wa.me`)** — o sistema monta o recado e abre o WhatsApp da oficina com o texto pronto; o mecânico aperta enviar | zero | zero (é o WhatsApp normal) | nada | avisos manuais no momento certo (pronta, orçamento, peça) |
| **2. WhatsApp Cloud API (oficial, Meta)** | conversa iniciada pelo CLIENTE: gratuita dentro da janela de 24 h (1.000 conversas de atendimento/mês grátis). Mensagem iniciada pela OFICINA (template "utility"): paga, centavos por mensagem no Brasil | baixo (é o canal oficial) | conta Meta Business verificada; número dedicado (não pode estar no app comum ao mesmo tempo); webhook HTTPS (a Vercel serve); templates aprovados pela Meta | o bot "CPF → status" (100 % gratuito, pois quem inicia é o cliente) e avisos automáticos pagos |
| **3. Não oficiais (Baileys, Evolution API, whatsapp-web.js)** | zero | **alto**: viola os termos do WhatsApp, número pode ser banido sem aviso; o cliente da oficina perderia o número comercial | um processo sempre ligado com sessão do WhatsApp Web (não roda na Vercel; teria de rodar no PC da oficina ou num VPS) | nada em produto vendido a terceiros |

### O que foi feito agora (opção 1) — `packages/domain/src/whatsapp.ts`
- Recados prontos por situação da OS: **orçamento pronto** (aguardando aprovação), **aguardando peça**,
  **moto pronta / pode retirar**, **agradecimento na entrega**. Primeiro nome do cliente, nome da
  oficina, moto/placa, número da OS e link do portal.
- Botão **"Avisar no WhatsApp"** na OS do desktop (abre pelo plugin oficial `opener`) e na OS do web.
  Usa o WhatsApp do cliente (ou telefone) com DDD; normaliza para o formato `wa.me` com DDI 55.
- Sem WhatsApp cadastrado, a tela avisa em vez de esconder o botão.
- Recado personalizado: o texto abre editável no WhatsApp — a oficina ajusta antes de enviar.
- Fora por enquanto: modelos de recado editáveis por oficina (ponytail: só quando a segunda
  oficina pedir; hoje o texto é editável na hora do envio).

### Bot "CPF → status" (opção 2, fase própria)
1. Oficina cadastra o número na Cloud API; o `phone_number_id` fica em `Organization` (mapeia
   número → oficina; multi-tenant).
2. `POST /api/whatsapp/webhook` recebe a mensagem, extrai 11 dígitos (CPF), acha o cliente da
   oficina, pega a **última OS não finalizada** e responde: situação em português (`statusLabel`),
   previsão se houver, e o link do portal da oficina. Sem CPF válido: explica como usar.
3. **LGPD**: só responde se o número do remetente é o `whatsapp` cadastrado no cliente daquele CPF.
   Caso contrário responde "não encontrei esse cadastro para este número; fale com a oficina",
   sem confirmar nem negar a existência do CPF.
4. Pré-requisito do lado do dono: conta Meta Business verificada + número dedicado. Sem isso não
   há o que programar; o webhook fica pronto em 1 sessão quando o número existir.

## E-mails transacionais (decisão 2026-09-04)

- **Provedor:** Resend, na mesma conta já usada pelo SessãoInk. Chamada direta à API HTTP
  (`POST https://api.resend.com/emails`) em `lib/email.ts`; sem SDK, sem dependência nova.
- **Domínio remetente:** `RESEND_FROM` (ex.: `Moto-OS <nao-responda@vstack-solutions.com.br>`). O domínio
  precisa estar **verificado no Resend** (registros DKIM/SPF em `vstack-solutions.com.br`) antes do primeiro
  envio em produção; sem isso a API devolve 403 e o cadastro segue (falha vai só para a auditoria).
- **Variáveis:** `RESEND_API_KEY` (vazia = não envia; em dev o conteúdo/link sai no console, nunca em
  produção), `RESEND_FROM`, `APP_URL` (origem dos links dos e-mails). Só nomes no repositório; valores na Vercel.
- **Fluxo de confirmação de e-mail:** o cadastro gera 32 bytes aleatórios (base64url), guarda **só o sha256**
  em `User.emailVerifyTokenHash` com `emailVerifyExpiresAt = agora + 48 h` e manda o token em claro no link
  `${APP_URL}/verificar-email?token=...`. `GET /verificar-email` compara o hash, exige prazo válido, grava
  `emailVerifiedAt`, apaga o token (uso único), audita `auth.email.verificado` e redireciona para
  `/login?ok=email`. Token inválido/expirado → `/cadastro?error=token`. Reenvio pela action
  `reenviarConfirmacao` (1 a cada 10 min, medido pelo `expiresAt` do token vigente). Enquanto o e-mail não é
  confirmado o sistema **continua usável** (o teste não trava); a restrição de recursos públicos (portal/sync)
  para conta não confirmada é decisão pendente.
- **E-mail de políticas (`emailBoasVindasEPoliticas`):** enviado no cadastro junto com a confirmação. Registra,
  para o contratante e para nós, **a versão dos termos** (`SUBSCRIPTION_RULES.termsVersion`, também gravada em
  `Organization.termsVersion`), **a data/hora do aceite** (`termsAcceptedAt` + `termsAcceptedByUserId`) e
  **a data do envio** (`policiesEmailSentAt`, só preenchida se o Resend aceitou). Conteúdo: teste de 14 dias
  sem cartão com tudo do Oficina, tabela de preços (`PLANS`/`formatBRL`), tolerância de 7 dias → somente
  leitura sem apagar nada, 30 dias offline, retenção de 90 dias exportável, preço travado 12 meses, links
  para `/termos` e `/privacidade`.
- **E-mails do teste vencido (decisão 2026-10-25, `lib/lembretes.ts`):** o cron diário manda um por janela,
  contando do fim do teste: dia −2 aviso (`emailAvisoVencimento`), dia +3 cupom de volta (oferta), dia +83 e
  dia +89 aviso de anonimização. `OrganizationEmail` (único por oficina+tipo) evita repetição; só vai para dono
  ativo com e-mail confirmado; aviso de exclusão só para quem o cron vai mesmo anonimizar; teto de 80 por
  execução (limite do Resend grátis). Oferta tem link de descadastro assinado (`/descadastrar`,
  `Organization.marketingOptOutAt`) e cabeçalho `List-Unsubscribe`.
- **Cupom de volta (`VOLTA30`, `packages/domain/src/cupom.ts`):** 30% só na primeira mensalidade, uma vez por
  CPF/CNPJ, para teste vencido há 3 dias ou mais sem pagamento aprovado. O documento nunca é gravado: só o
  HMAC-SHA256 com `COUPON_HMAC_KEY` em `CouponRedemption` (sem FK; sobrevive à anonimização; guarda de 5 anos).
  O webhook aceita o valor com desconto só se a oficina tem reserva, volta a assinatura ao preço cheio
  (`PUT /preapproval`) e marca o cupom como usado. Sem a chave o cupom fica desligado.
- **Falhas nunca derrubam o fluxo:** `enviarEmail` não lança; devolve `{ enviado:false, motivo }` e o chamador
  audita `email.falha` com `{ tipo, motivo }` (sem PII além do `userId`).
