# Assinatura, retenção LGPD, e-mails e WhatsApp

O código é a fonte da verdade; este documento diz onde cada regra mora.

## Planos e regras

`packages/domain/src/plans.ts` (`PLANS`, `SUBSCRIPTION_RULES`): teste de 14 dias sem cartão com tudo do
plano Oficina; vencida → 7 dias de tolerância → **somente leitura** (nunca apaga); o desktop segue 30 dias
sem confirmar a assinatura com o servidor; após cancelar, dados guardados por 90 dias e depois
anonimizados; preço travado por 12 meses; versão dos termos aceita no cadastro.

O estado efetivo (ativa, pendente, somente leitura) é calculado na hora por `subscriptionState()`.
A escrita é bloqueada por `assertWritable(organizationId)` nas Server Actions e no push do sync; leitura
nunca bloqueia.

## Mercado Pago

- Código: `lib/mercadopago.ts` (cliente HTTP, sem SDK), `lib/billing.ts` (máquina de estados em
  `mudanca`), `app/api/billing/webhook/route.ts`, tela em `app/settings/assinatura/`.
- Webhook: eventos `payment` e `subscription_preapproval`. Valida o HMAC do `x-signature` com janela
  anti-replay de 5 min, **não confia no corpo** (consulta o recurso na API do MP) e é idempotente por
  `BillingEvent.externalId`. Pagamento com valor fora da tabela de preços é auditado e não muda a
  assinatura.
- Sem `MERCADO_PAGO_ACCESS_TOKEN` os botões de assinar respondem "Pagamento em configuração" e o webhook
  responde 503; sem `MERCADO_PAGO_WEBHOOK_SECRET` todo webhook é recusado (401).
- A configuração real no painel do MP (credenciais, URL do webhook, preços) depende do dono.

## Retenção diária (LGPD)

`GET /api/cron/retencao`, protegido por `CRON_SECRET` (`Authorization: Bearer`). Hoje agendado pelo cron
da Vercel às 04:00 UTC (`vercel.json`). Para cada oficina cancelada com `purgeAfter` vencido: apaga as
fotos, anonimiza clientes e usuários (`lib/lgpd.ts`) e mantém OS, estoque e financeiro como histórico
contábil. Também vira para `CANCELED` os cancelamentos cujo período pago acabou e limpa a tabela de rate
limit. O log de `SyncEvent` só é podado de oficina encerrada, porque um computador novo se reconstrói por
ele.

## E-mails transacionais

`lib/email.ts`, chamada direta à API do Resend. Variáveis: `RESEND_API_KEY` (vazia = não envia; em dev o
conteúdo sai no console), `RESEND_FROM` (domínio verificado no Resend) e `APP_URL` (origem dos links).
E-mails: confirmação de cadastro (token de uso único, só o sha256 fica no banco, validade de 48 h), boas-
vindas com a versão dos termos aceita e o template de aviso de vencimento. Falha de envio nunca derruba o
fluxo: vai para a auditoria como `email.falha`.

## WhatsApp

`packages/domain/src/whatsapp.ts`: recados prontos por situação da OS (orçamento pronto, aguardando peça,
moto pronta, agradecimento) abertos no WhatsApp da própria oficina por link `wa.me`; quem envia é a
pessoa. Custo zero e sem risco de bloqueio do número. Envio automático e bot "CPF → status" exigiriam a
Cloud API oficial da Meta (conta Business verificada e número dedicado); não implementado.

## Variáveis de ambiente

Lista completa e comentada em `.env.example`. Valores só no provedor de hospedagem, nunca no repositório.
