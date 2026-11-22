# Ata do Conselho — PR #40: pontos da revisão dos PRs #38 e #39

- **Data:** 2026-11-22
- **Modo:** B
- **Projeto / repositório:** Vvs2705/moto-os · **PR:** #40
- **Pedido literal:** "tudo autorizado" (dono, para o merge do #40 e a limpeza dos cadastros de teste).
- **Estado:** APROVADA

## 1. Triagem
SEGUIR: acompanhamento dos achados não bloqueantes das atas do #38 e do #39, mais o "CANCELED" em inglês visto em produção.
Sem migração e sem evento novo. O merge faz deploy da web no Cloud Run.

## 2–4. Pareceres (independentes)
- Técnico: estorno de OS cancelada fica CANCELED igual no servidor, no PC e no apply-remote, filtrado por organização;
  recusa de `CustomerUpdated` de anonimizado não trava a fila do PC (vai para ERROR como qualquer rejeição) e impede o dado
  pessoal de voltar à nuvem; vitest 378 e tsc raiz/desktop ok; teste descartável de 7 casos (servidor e duas bancadas) passou.
- Produto: os 7 pontos resolvem fricção real do balcão; textos claros.
- Produtor: 9 arquivos, todos na descrição; CI verde; rollback por revert.
- Não bloqueantes (FILA): PC ainda deixa editar cliente anonimizado (evento fica em erro); placa pode voltar pela edição da
  moto de cliente anonimizado e o anonimizado aparece nas listas de Motos/Financeiro/Orçamentos; aviso de exclusão não cita
  endereço, chassi e renavam; faltam testes do `PaymentReversed` no servidor e no apply-remote; anonimizado marcado pelo nome;
  checagem de placa carrega todas as placas; pendências antigas (peça repetida no aviso de estoque, reativar peça, `?editar=`
  limitado a 200, "produto/peça").

## 6. Votos (Modo B — revisão do PR)
Commit revisado: 9c9f2b0622195134713aa38691e299984b443f25

| Diretor | Voto | Motivo / evidência |
|---|---|---|
| diretor-tecnico | APROVA | estorno consistente nos 3 caminhos; recusa do anonimizado segura para a fila; testes e tsc verdes |
| diretor-produto | APROVA | rótulos em português, edição sem trava de cadastro antigo, LGPD mais firme |
| produtor | APROVA | escopo de 9 arquivos bate com a descrição; CI verde |

**Veredito final:** APROVADO
