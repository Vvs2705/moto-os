# Ata do Conselho — PR #39: editar e excluir cadastros, CPF/placa válidos e sem repetir

- **Data:** 2026-11-22
- **Modo:** B
- **Projeto / repositório:** Vvs2705/moto-os · **PR:** #39 (empilhado no #38, reapontado para `main` depois do merge do #38)
- **Pedido literal:** teste real de uso da oficina de teste; o dono respondeu "ok" para o merge dos PRs de correção.
- **Estado:** APROVADA

## 1. Triagem
SEGUIR: editar cliente/moto/peça pelos eventos otimistas que o PC já usa, excluir cliente por anonimização (LGPD),
desativar peça, validação e duplicidade de CPF/CNPJ e placa, endereço do cliente que não era gravado. Sem migração.

## 2–4. Pareceres (independentes)
- Técnico: patches batem com os schemas `.strict()` do servidor e com os mapeadores do PC; versão base = `syncVersion`;
  excluir exige `privacy` na action e no handler; buscas filtradas por organização; vitest 374 e tsc raiz/desktop ok; CI verde.
- Produto: tira o bloqueio de não conseguir corrigir cadastro; moto sem excluir e duplicados antigos são aceitáveis.
- Produtor: escopo bate (8 arquivos), CI verde no re-run (a falha anterior foi rede ao baixar fonte do Google).
- Não bloqueantes (PR de acompanhamento): cliente anonimizado continua editável; edição valida documento/placa mesmo sem
  mudança (duplicado antigo trava a edição); placa antiga com hífen escapa da checagem; `conflictMessage` nunca dispara
  (o `webEventError` troca a mensagem) e tem erro de gênero ("Esse moto"); validação só na web; peça desativada sem reativar;
  `?editar=` só acha registro entre os 200 carregados; textos "produto/peça" misturados.

## 6. Votos (Modo B — revisão do PR)
Commit revisado: e0f1ca5468ac46ce07aaf6b6a375796baf9879b3

| Diretor | Voto | Motivo / evidência |
|---|---|---|
| diretor-tecnico | APROVA | contrato de sync respeitado e isolado por organização; testes, tsc e CI verdes |
| diretor-produto | APROVA | corrigir e excluir cadastro na própria tela; mensagens dizem quem já tem o documento |
| produtor | APROVA | escopo dos 8 arquivos bate com a descrição; CI verde |

**Veredito final:** APROVADO
