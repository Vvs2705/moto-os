# Ata do Conselho — PR #38: 6 bugs do teste de uso em produção

- **Data:** 2026-11-22
- **Modo:** B
- **Projeto / repositório:** Vvs2705/moto-os · **PR:** #38
- **Pedido literal:** teste real de uso da oficina de teste; o dono respondeu "ok" para o merge dos PRs de correção.
- **Estado:** APROVADA

## 1. Triagem
SEGUIR: correção de 6 bugs vistos em produção (caixa, OS cancelada, checklist, aviso de estoque, dinheiro no caixa,
Pátio/Painel). Sem migração e sem evento novo de sync. O merge faz deploy da web no Cloud Run.

## 2–4. Pareceres (independentes)
- Técnico: efeito do cancelamento igual no servidor (`lib/sync/apply-event.ts`), no PC (`work-orders.ts`) e no apply-remote,
  filtrado por organização e só em conta OPEN; vitest e tsc ok no head isolado; teste descartável do cancelamento vindo de outro
  PC passou; CI com Postgres real verde (77/77).
- Produto: corrige furos que fazem o dono perder dinheiro; aprovar orçamento sem estoque com aviso é o certo para oficina.
- Produtor: escopo bate com a descrição, sem arquivo fora do escopo; CI verde.
- Não bloqueantes (vão para PR de acompanhamento): mecânico (só `orders`) cancelando OS também cancela o recebível; estorno de
  conta de OS cancelada reabre como OPEN; sinal do caixa ainda livre no PC e no handler do servidor; rótulo "+ entrada / - saída"
  do caixa; OS canceladas antes do deploy seguem com recebível/reserva; aviso de estoque soma a mais com a mesma peça em duas linhas.

## 6. Votos (Modo B — revisão do PR)
Commit revisado: d56c717a6dd6f1bf6b5e7b9ba9d876816d16b460

| Diretor | Voto | Motivo / evidência |
|---|---|---|
| diretor-tecnico | APROVA | cancelamento consistente nos 3 caminhos e isolado por organização; testes, tsc e CI verdes |
| diretor-produto | APROVA | caixa, cobrança e reserva deixam de enganar o dono; textos claros |
| produtor | APROVA | escopo dos 6 bugs, cada um com teste; CI verde no head |

**Veredito final:** APROVADO
