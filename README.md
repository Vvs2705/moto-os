# Moto-OS

Sistema de gestão para oficina de motos, vendido por assinatura. A oficina trabalha no **app instalado
no Windows**, que funciona sem internet e sincroniza com a nuvem quando a conexão volta. A **versão web**
serve o cadastro da oficina, a assinatura, o portal do cliente e a API de sincronização.

## O que o sistema faz

- Clientes e motos, com portal público da oficina (o cliente consulta a OS com CPF + número da OS).
- Orçamentos versionados com aprovação; a aprovação gera a OS e reserva as peças.
- Ordem de serviço com máquina de estados, checklist de entrada, fotos e natureza da peça (CDC).
- Estoque por ledger de movimentos (o saldo nunca é editado à mão) e venda de balcão.
- Financeiro (contas a receber e a pagar, pagamentos, estornos) e caixa (abrir, movimentar, fechar).
- Relatórios, auditoria das operações sensíveis e perfis de acesso (dono, gerente, atendente, mecânico,
  estoque, financeiro, contador).
- Recados ao cliente pelo WhatsApp (link `wa.me` com o texto pronto).
- Cadastro self-serve da oficina, teste de 14 dias, assinatura pelo Mercado Pago, 2FA (TOTP),
  recuperação de senha por e-mail e anonimização LGPD.
- Suporte aos clientes: `suporte@vstack-solutions.com.br`, definido em `packages/domain/src/support.ts`
  (menu, login, telas de erro, termos, privacidade, responder-para dos e-mails e app desktop).

## Arquitetura em uma frase

Monorepo de **um produto só**: o domínio e a sincronização em `packages/` são usados tanto pelo servidor
web quanto pelo app desktop. Detalhes em [`docs/architecture.md`](docs/architecture.md).

| Pasta | O que é |
|---|---|
| `app/`, `lib/`, `components/`, `middleware.ts` | Servidor web (Next.js 15): telas, portal, API `/api/v1/*` de sync, webhook, cron |
| `prisma/` | Schema e migrações do Postgres da nuvem |
| `apps/desktop/` | App da oficina (Tauri 2 + React + SQLite), offline-first |
| `packages/` | Código compartilhado: `domain` (regras e rótulos em pt-BR), `database-local` (SQLite), `sync`, `device` |
| `tests/e2e/` | Testes de ponta a ponta (precisam de Postgres e do servidor rodando) |
| `scripts/` | `seed-oficina.ts`: cria a conta real de uma oficina em produção |
| `docs/` | Documentação técnica · `marketing/`: identidade visual |

## Onde roda

**Hoje (produção):** servidor na Vercel (região `gru1`), banco Postgres no Neon, fotos e logos no Vercel
Blob privado, rotina diária de retenção pelo cron da Vercel (`vercel.json`). O app desktop é baixado pela
página de login (`public/Moto-OS-setup.exe`) e aponta para `https://moto-os.vercel.app`.

**Destino (em preparação):** Google Cloud Run em São Paulo + Supabase em São Paulo (banco e fotos), com
domínio próprio na Cloudflare. A troca exige um instalador novo do desktop, porque a URL do servidor fica
gravada no app. O passo a passo da nova stack fica em [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Rodar localmente

Requisitos: Node.js 24 e Docker (só para o Postgres de desenvolvimento).

```bash
cp .env.example .env        # preencha SESSION_SECRET (o comando para gerar está no arquivo)
docker compose up -d        # Postgres 16 na porta 5432
npm install
npm run db:deploy           # aplica as migrações
npm run db:seed             # dados de demonstração (recusa rodar em produção)
npm run dev                 # http://localhost:3000
```

Usuário de demonstração: `admin@caiomotos.local` / `Admin123!` (só existe no banco de dev).

App desktop: `cd apps/desktop && npm install && npm run tauri dev` (exige Rust, Build Tools C++ e
WebView2). Build do instalador e publicação: [`docs/desktop.md`](docs/desktop.md).

## Testes

```bash
npx vitest --run                                  # unitários (raiz e packages/)
npx tsc --noEmit && (cd apps/desktop && npx tsc --noEmit)
npm run build                                     # precisa de SESSION_SECRET no ambiente
npm run test:e2e                                  # precisa de Postgres migrado + `npm run dev`
```

O CI (`.github/workflows/ci.yml`) roda vitest, tsc (raiz e desktop) e os dois builds em todo PR.

## Regras que não se quebram

1. Saldo de estoque só pelo ledger `StockMovement`; correção é sempre um movimento compensatório.
2. `organizationId` vem da sessão no servidor, nunca do formulário ou do corpo da requisição.
3. Dinheiro em `Decimal` no Postgres e em centavos inteiros no SQLite.
4. Transições de OS e permissões validadas no servidor; a tela só esconde o que o servidor já bloqueia.
5. Todo texto visível em português do Brasil, usando os rótulos de `packages/domain`.

## Documentação

- [`docs/architecture.md`](docs/architecture.md): visão geral e princípios.
- [`docs/DEPLOY.md`](docs/DEPLOY.md): implantação na nova stack (Cloud Run + Supabase).
- [`docs/offline-first.md`](docs/offline-first.md), [`docs/sync.md`](docs/sync.md),
  [`docs/conflicts.md`](docs/conflicts.md): como o desktop trabalha sem internet e sincroniza.
- [`docs/database.md`](docs/database.md): SQLite local e Postgres da nuvem.
- [`docs/desktop.md`](docs/desktop.md): build, publicação e dados locais do app da oficina.
- [`docs/cobranca.md`](docs/cobranca.md): assinatura, Mercado Pago, retenção LGPD, e-mails e WhatsApp.
- [`docs/security.md`](docs/security.md), [`docs/permissions.md`](docs/permissions.md),
  [`docs/workflows.md`](docs/workflows.md): segurança, perfis e fluxo da oficina.
- [`docs/INSTRUCOES_PROJETO_CLAUDE.md`](docs/INSTRUCOES_PROJETO_CLAUDE.md) e `CLAUDE.md`: regras de
  trabalho e de merge para os agentes.
