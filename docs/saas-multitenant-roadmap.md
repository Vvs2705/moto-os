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
