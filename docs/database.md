# Banco de dados

## Local (SQLite, desktop)

- Arquivo: `%APPDATA%/br.com.caiomotos.desktop/oficina.db` (WAL). Migrações versionadas em `packages/database-local/src/migrations.ts`, aplicadas no boot via `schema_migrations`.
- Toda entidade de negócio carrega `organization_id`; toda query filtra por ele.
- Entidades mutáveis: `version` (otimista), `sync_status`, `synced_at`, `device_id`, `created_by_device_id`, `deleted_at` (soft delete), `created_at`, `updated_at`.
- Eventos imutáveis (ledger): `stock_movements`, `payments`, `cash_movements`, `work_order_status_history`, `checklist_entries`, `audit_logs` — sem update/delete; correções por evento compensatório.
- Dinheiro em INTEGER centavos (`*_cents`); quantidades em INTEGER milésimos (`*_thousandths`). Sem REAL.
- Saldo de estoque NUNCA é editado: `SUM(stock_movements) - reservas ativas` (`packages/domain`).
- Infra local: `app_settings` (device_id, auth não sensível, sync_cursor), `sync_outbox`, `sync_inbox`, `sync_conflicts`, `schema_migrations`, `devices`.
- IDs sincronizáveis são UUID gerados no cliente; numeração humana é por dispositivo (`OS-2026-XXXX-000001`) para não colidir offline.

## Nuvem (PostgreSQL, Prisma)

Schema em `prisma/schema.prisma`; migrações em `prisma/migrations/` (`prisma migrate deploy`). Além do modelo do MVP web: `Device`, `SyncEvent` (log de eventos, `sequence` = cursor do pull, `idempotencyKey` único) e `Payment` (imutável, estorno via `reversesPaymentId`).
