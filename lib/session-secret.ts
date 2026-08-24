/**
 * Guarda única do segredo que assina TODAS as sessões (cookie web e token de dispositivo).
 * Vivia duplicada em lib/session.ts e lib/api-auth.ts.
 *
 * ACHADO ALTO da auditoria de 2026-08-23: com fallback silencioso, subir sem a variável
 * assinaria os JWT com um segredo público do repositório — qualquer um forjaria um token
 * de dispositivo de qualquer organização.
 *
 * ACHADO ALTO da auditoria de 2026-08-24: a guarda só media TAMANHO. O placeholder versionado
 * no .env.example tinha 55 caracteres e passava — um `cp .env.example .env` em produção
 * entregava a chave de assinatura pronta a quem lesse o repositório. Tamanho não é entropia:
 * valor conhecido é rejeitado explicitamente, em qualquer ambiente.
 */

const KNOWN_PUBLIC_SECRETS = new Set([
  "troque-por-uma-chave-aleatoria-com-32-ou-mais-caracteres",
  "dev-only-secret-change-me-please-32chars",
]);

const HOWTO = 'Gere um novo com `node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64\'))"`.';

export function loadSessionSecret(value = process.env.SESSION_SECRET, nodeEnv = process.env.NODE_ENV) {
  if (value && KNOWN_PUBLIC_SECRETS.has(value)) {
    throw new Error(`SESSION_SECRET é um valor público do repositório — qualquer um forjaria sessões. ${HOWTO}`);
  }
  if (nodeEnv === "production") {
    if (!value || value.length < 32) {
      throw new Error(`SESSION_SECRET ausente ou com menos de 32 caracteres — obrigatório em produção. ${HOWTO}`);
    }
    return value;
  }
  // ponytail: fora de produção, sem variável, cai num segredo fixo de desenvolvimento — o mesmo
  // que é recusado se vier do ambiente. Se um dia dev e produção compartilharem banco, some com o fallback.
  return value || "dev-only-secret-change-me-please-32chars";
}
