# Arquitetura do MVP

## Princípios
- Aplicação Next.js full-stack para reduzir complexidade operacional no piloto.
- PostgreSQL + Prisma.
- Multi-tenant lógico obrigatório em toda entidade de negócio.
- `organizationId` sempre obtido da sessão, nunca confiado a partir do cliente.
- Ledger imutável para estoque.
- Server Actions validam autorização antes de mutação.
- Auditoria no servidor.
- Máquina de estados para OS.

## Fronteiras futuras
`FiscalProvider`, `MessagingProvider`, `PaymentProvider`, `EmailProvider`, `VehicleLookupProvider` e `StorageProvider` devem entrar como interfaces desacopladas conforme o roadmap.
