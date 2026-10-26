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

| Camada | Produção |
|---|---|
| Servidor Next.js | Google Cloud Run, `southamerica-east1` (`Dockerfile`), https://moto-os-mmi7aeuqoa-rj.a.run.app |
| Banco | Supabase Postgres (`sa-east-1`), papel restrito `moto_os_app` |
| Fotos das OS e logos | Supabase Storage, bucket privado |
| Rotina diária (`/api/cron/retencao`) | Cloud Scheduler |
| Migrações | Cloud Run Job `moto-os-migrate` com a mesma imagem, a cada deploy |
| Segredos | Google Secret Manager (`southamerica-east1`) |
| Instalador desktop | `public/Moto-OS-setup.exe`, servido pelo próprio servidor |

Motivo da escolha: o plano Hobby da Vercel proíbe uso comercial e o Neon gratuito não comporta o pull a cada
30 s de mais de uma oficina. Guia de operação em [DEPLOY.md](DEPLOY.md).

## Desenvolvimento local

Postgres via `docker-compose.yml` (só para dev; o cliente nunca usa Docker). O servidor roda com
`npm run dev` e o desktop com `npm run tauri dev` em `apps/desktop/`. Ver o [README](../README.md).
