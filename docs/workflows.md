# Fluxo principal
Cliente → Moto → Orçamento → Aprovação → Reserva → OS → Consumo de peças → Conferência → Pronta → Entregue.

## Integridade
- Estoque: saldo é soma de movimentos.
- Aprovação: grava `approvedVersion`.
- Reserva: criada na aprovação.
- Consumo: movimento negativo e liberação da reserva correspondente.
- OS: transições inválidas são rejeitadas no servidor.
- Caixa fechado: sessão recebe `closedAt`; novos movimentos exigem sessão aberta.
