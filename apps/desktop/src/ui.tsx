import type { ReactNode } from "react";
import { documentLabel, isValidCpf, partNatureLabels, partNatures, requiresPartAuthorization, statusLabel, type PartNature } from "../../../packages/domain/src";
import { IconAlert, IconInbox } from "./icons";

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const qty = (thousandths: number) => (thousandths / 1000).toLocaleString("pt-BR");

// "12,34" -> 1234 cents; rejects NaN
export function parseCents(text: string): number {
  const value = Number(text.replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(value)) throw new Error(`Valor inválido: ${text}`);
  return Math.round(value * 100);
}

export function parseThousandths(text: string): number {
  const value = Number(text.replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) throw new Error(`Quantidade inválida: ${text}`);
  return Math.round(value * 1000);
}

export const centsToInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

// Campo de dinheiro que se auto-ajusta pelos decimais: o operador digita os números e a vírgula
// caminha da direita (1 -> 0,01; 12345 -> 123,45; 100000 -> 1.000,00). parseCents lê o resultado.
export const moneyMask = (text: string) => {
  const digits = text.replace(/\D/g, "").slice(0, 11);
  if (!digits) return "";
  return (parseInt(digits, 10) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

// --- Disciplina de preenchimento (evita símbolo especial que quebra QA) ---
// Campo de valor inteiro (KM, ano digitado): só dígitos.
export const onlyDigits = (text: string, maxLen = 9) => text.replace(/\D/g, "").slice(0, maxLen);
// Valor decimal em reais/quantidade: dígitos + a PRIMEIRA vírgula (o parse* cuida do resto).
export const decimalInput = (text: string) => {
  const cleaned = text.replace(/[^\d,]/g, "");
  const i = cleaned.indexOf(",");
  return i === -1 ? cleaned : cleaned.slice(0, i + 1) + cleaned.slice(i + 1).replace(/,/g, "");
};
// Placa BR (ABC1D23): só letra/dígito, maiúsculo, no máximo 7.
export const plateInput = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 7);
// Texto livre limpo: letras (com acento), dígitos, espaço, ponto e hífen — remove @#$%<>{} etc.
export const cleanText = (text: string) => text.replace(/[^\p{L}\p{N} .,'\-]/gu, "");
// CPF/CNPJ: o operador digita só números e a pontuação aparece sozinha (123.456.789-01 ou 12.345.678/0001-90).
export const documentMask = (text: string) => {
  const d = text.replace(/\D/g, "").slice(0, 14);
  if (d.length === 11 || d.length === 14) return documentLabel(d);
  return d;
};
// CNPJ pelos dígitos verificadores (o CPF usa isValidCpf do domínio, o mesmo do portal).
export function isValidCnpj(value: string): boolean {
  const d = value.replace(/\D/g, "");
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const digit = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i += 1) sum += Number(d[i]) * ((len - i - 1) % 8 + 2);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(d[12]) && digit(13) === Number(d[13]);
}
// Documento do cliente para gravar: só dígitos (o portal compara só dígitos), vazio vira null.
export function parseDocument(text: string): string | null {
  const d = text.replace(/\D/g, "");
  if (!d) return null;
  if (d.length === 11 ? isValidCpf(d) : d.length === 14 && isValidCnpj(d)) return d;
  throw new Error(d.length === 14 ? "CNPJ inválido. Confira os números." : "CPF inválido. Confira os 11 números.");
}
// E-mail: só confere o formato básico (algo@algo.algo); vazio vira null.
export function parseEmail(text: string): string | null {
  const e = text.trim().toLowerCase();
  if (!e) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error("E-mail inválido.");
  return e;
}
// Anos para o seletor de modelo: do próximo ano até 1970 (motos mais antigas são raras no balcão).
export const modelYears = (): number[] => {
  const top = new Date().getFullYear() + 1;
  return Array.from({ length: top - 1969 }, (_, i) => top - i);
};

export type PageContext = { organizationId: string; userId: string; deviceId: string };

/** Selo do estado de sincronização de uma linha. */
export function SyncBadge({ status }: { status: string }) {
  const cls = status === "SYNCED" ? "badge-ok" : status === "ERROR" ? "badge-error" : "badge-pending";
  const label = status === "SYNCED" ? "sincronizado" : status === "ERROR" ? "erro" : "pendente";
  return <span className={`badge ${cls}`} title={`Sincronização: ${label}`}>{label}</span>;
}

export function StatusBadge({ status, kind }: { status: string; kind?: "quote" }) {
  const map: Record<string, string> = {
    OPEN: "badge-info", DIAGNOSIS: "badge-info", QUOTE: "badge-info", WAITING_APPROVAL: "badge-pending",
    WAITING_PARTS: "badge-pending", APPROVED: "badge-accent", IN_PROGRESS: "badge-accent", PAUSED: "badge-pending",
    QUALITY_CHECK: "badge-info", COMPLETED: "badge-ok", READY: "badge-ok", DELIVERED: "badge-mute", CANCELED: "badge-error",
    DRAFT: "badge-mute", SENT: "badge-info", REJECTED: "badge-error", EXPIRED: "badge-mute",
    PAID: "badge-ok",
  };
  return <span className={`badge ${map[status] ?? "badge-mute"}`}>{statusLabel(status, kind)}</span>;
}

/** Selo da natureza da peça (CDC art. 21/70). Não-original ganha destaque próprio — nunca o fallback mudo. */
export function PartNatureBadge({ nature }: { nature: PartNature }) {
  return (
    <span className={`badge ${requiresPartAuthorization(nature) ? "badge-pending" : "badge-mute"}`} title="Natureza da peça (CDC art. 21/70)">
      {partNatureLabels[nature]}
    </span>
  );
}

/** Seletor de natureza padronizado, reusando `.select`. */
export function NatureSelect({ value, onChange, className }: { value: PartNature; onChange: (nature: PartNature) => void; className?: string }) {
  return (
    <select className={`select ${className ?? ""}`} value={value} onChange={(e) => onChange(e.target.value as PartNature)} aria-label="Natureza da peça" title="Natureza da peça (CDC art. 21/70)">
      {partNatures.map((n) => <option key={n} value={n}>{partNatureLabels[n]}</option>)}
    </select>
  );
}

export function ErrorLine({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p className="err anim-in"><IconAlert size={15} /> {children}</p>;
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="empty anim-in">
      <div className="empty-icon"><IconInbox size={30} /></div>
      <div style={{ fontWeight: 600, color: "var(--text-dim)" }}>{title}</div>
      {hint && <div style={{ fontSize: 12.5, marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

export function PageHead({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h2>{title}</h2>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="btn-row">{actions}</div>}
    </header>
  );
}
