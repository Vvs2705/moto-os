export const styles = {
  input: { padding: 6, border: "1px solid #cbd5e1", borderRadius: 4 } as const,
  button: { padding: "6px 12px", borderRadius: 4, border: "1px solid #0f172a", background: "#0f172a", color: "white", cursor: "pointer" } as const,
  secondary: { padding: "6px 12px", borderRadius: 4, border: "1px solid #94a3b8", background: "white", cursor: "pointer" } as const,
  table: { borderCollapse: "collapse", width: "100%" } as const,
  row: { borderTop: "1px solid #e2e8f0" } as const,
};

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

export type PageContext = {
  organizationId: string;
  userId: string;
  deviceId: string;
};
