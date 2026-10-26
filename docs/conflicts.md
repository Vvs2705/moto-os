# Conflitos

Nunca aplicamos last-write-wins cegamente em entidade crítica.

## No servidor (push)

O handler valida o estado atual antes de aplicar; divergência ⇒ evento `REJECTED` com a razão (ex.: `Conflito: OS está em X, evento esperava Y`, `conta está PAID`, `caixa já fechado`). O evento fica em `ERROR` na outbox do dispositivo, visível na tela de diagnóstico.

## No cliente (pull)

`applyRemoteChanges` verifica o estado local:

- criações são `INSERT OR IGNORE` (idempotentes);
- transição de OS cujo `from` não bate com o status local, aprovação de orçamento já aprovado, pagamento de conta não-OPEN ⇒ registra em `sync_conflicts` (payload remoto + estado local + motivo) SEM sobrescrever.

- observação do mecânico na OS: o evento leva o texto de onde a edição partiu (`previous`). Servidor e PCs só gravam se a observação atual ainda for essa (ou já for o texto novo); uma troca de status no meio não impede. Texto alterado nos dois lados ⇒ `REJECTED` no servidor e `sync_conflicts` no PC.

Conflitos aparecem na tela "Sincronização" com resolução explícita (ex.: "Manter local"). Eventos imutáveis (estoque, pagamentos, caixa, auditoria) nunca conflitam por edição — correção é sempre um evento compensatório (`compensates_movement_id`, `reverses_payment_id`, `corrects_movement_id`).
