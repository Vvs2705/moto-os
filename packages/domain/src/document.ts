import { isValidCnpj, normalizarDocumento } from "./cupom";
import { isValidCpf } from "./portal";

/**
 * Documento do cliente: vazio é permitido; preenchido tem de ser CPF (11 dígitos) ou CNPJ (14 posições,
 * numérico ou alfanumérico) válido. Teste de uso de 2026-11-22: "123.456.789-00" era aceito.
 * Para comparar duplicidade use `normalizarDocumento` (o texto gravado pode ter máscara ou não).
 */
export function documentError(value: string | null | undefined): string | null {
  const doc = normalizarDocumento(value ?? "");
  if (!doc) return null;
  if (doc.length === 11) return isValidCpf(doc) ? null : "CPF inválido: confira os números.";
  if (doc.length === 14) return isValidCnpj(doc) ? null : "CNPJ inválido: confira os números.";
  return "Documento deve ser um CPF (11 dígitos) ou CNPJ (14 posições).";
}

/** Placa só com letras e números, maiúscula: "abc-1d23" -> "ABC1D23". Comparação de duplicidade usa esta forma. */
export const normalizePlate = (plate: string | null | undefined) => (plate ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();

/** Placa antiga (ABC1234) ou Mercosul (ABC1D23). Vazia é permitida (moto sem placa). */
export function plateError(plate: string | null | undefined): string | null {
  const p = normalizePlate(plate);
  if (!p) return null;
  return /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(p) ? null : "Placa inválida: use o formato ABC1234 ou ABC1D23.";
}
