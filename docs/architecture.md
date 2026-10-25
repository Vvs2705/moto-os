# Arquitetura

## Visão geral

```text
App da oficina (Windows)                         Nuvem
Tauri 2 + React + SQLite      ── push/pull ──►   Next.js 15 (telas web, portal, API /api/v1/*)
packages/database-local          HTTPS           Prisma + PostgreSQL
packages/domain, sync, device                     packages/domain (mesmas regras)
```

- **Desktop é a fonte de trabalho.** Cada ação grava no SQLite local e entra na outbox; a internet só é
  necessária no primeiro login e para sincronizar ([offline-first.md](offline-first.md), [sync.md](sync.md)).
- **Nuvem é o ponto de encontro.** Recebe os eventos de cada computador (`/api/v1/sync/push`, idempotente),
  devolve os dos outros por cursor (`/api/v1/sync/pull`) e serve a versão web, o portal do cliente, o
  cadastro self-serve, a assinatura e o webhook do Mercado Pago.
- **Domínio compartilhado.** Regras de OS, estoque, portal, planos, permissões e os rótulos em pt-BR
  ficam em `packages/domain` e valem igual no servidor e no desktop. É de propósito: não separar em dois
  projetos.

## Princípios

- Multi-tenant lógico: toda entidade de negócio tem `organizationId`, sempre derivado da sessão ou do
  token do dispositivo, nunca do cliente.
- Estoque, pagamentos, caixa e auditoria são eventos imutáveis; correção é evento compensatório.
- Concorrência por versão otimista; divergência vira `sync_conflicts` no desktop, nunca sobrescrita cega
  ([conflicts.md](conflicts.md)).
- Server Actions e handlers de sync validam permissão ([permissions.md](permissions.md)) e estado antes
  de gravar; auditoria escrita no servidor.
- Integrações externas por chamada HTTP direta, sem SDK: Mercado Pago (`lib/mercadopago.ts`), Resend
  (`lib/email.ts`), armazenamento de arquivos (`lib/media-storage.ts`, `lib/org-logo.ts`).

## Infraestrutura

| Camada | Hoje (produção) | Destino (em preparação) |
|---|---|---|
| Servidor Next.js | Vercel, região `gru1` | Google Cloud Run, `southamerica-east1` (`Dockerfile`) |
| Banco | Neon Postgres (`sa-east-1`) | Supabase Postgres (`sa-east-1`) |
| Fotos das OS e logos | Vercel Blob privado | Supabase Storage, bucket privado |
| Rotina diária (`/api/cron/retencao`) | Cron da Vercel (`vercel.json`) | Cloud Scheduler |
| Migrações | `prisma migrate deploy` no build de produção (`vercel-build`) | Cloud Run Job com a mesma imagem |
| Instalador desktop | `public/Moto-OS-setup.exe`, servido pela Vercel | mesmo arquivo, novo build apontando para o domínio próprio |

Motivo da troca: o plano Hobby da Vercel proíbe uso comercial e o Neon gratuito não comporta o pull a cada
30 s de mais de uma oficina. O guia da nova stack fica em [DEPLOY.md](DEPLOY.md). Até o corte, a produção segue
na coluna "Hoje".

## Desenvolvimento local

Postgres via `docker-compose.yml` (só para dev; o cliente nunca usa Docker). O servidor roda com
`npm run dev` e o desktop com `npm run tauri dev` em `apps/desktop/`. Ver o [README](../README.md).
