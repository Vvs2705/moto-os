/**
 * Lê número digitado no formato brasileiro. Vírgula é sempre decimal; ponto é milhar quando agrupa de 3 em 3
 * ("1.500" = 1500, "12.500" = 12500) ou quando há vírgula ("1.234,56"). Fora disso o ponto vale como decimal
 * ("1.5" = 1,5), para quem digita no teclado numérico. Devolve NaN se não for número: quem chama decide o erro.
 */
export function parseBRNumber(raw: string | null | undefined): number {
  let s = String(raw ?? "").trim().replace(/^R\$\s*/i, "").replace(/\s/g, "");
  if (!s) return NaN;
  if (s.includes(",")) {
    if (s.indexOf(",") !== s.lastIndexOf(",")) return NaN;
    const [int, dec] = s.split(",");
    if (int.includes(".") && !/^[-+]?\d{1,3}(\.\d{3})+$/.test(int)) return NaN;
    s = `${int.replace(/\./g, "")}.${dec}`;
  } else if (/^[-+]?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, "");
  }
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}
