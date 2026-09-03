// Recados da oficina para o cliente via WhatsApp, pelo link "click to chat" (wa.me).
// ponytail: sem API. O sistema monta a mensagem e abre o WhatsApp da própria oficina com o texto
// pronto; quem aperta "enviar" é o mecânico. Custo zero, sem risco de bloqueio, funciona offline
// (abre o WhatsApp Desktop/Web da máquina). Envio automático via Cloud API oficial da Meta fica
// como fase futura — ver docs/saas-multitenant-roadmap.md ("WhatsApp").

/** Normaliza telefone brasileiro para o formato do wa.me (só dígitos, com DDI 55). Null se inválido. */
export function whatsappNumber(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10 || digits.length === 11) return `55${digits}`; // DDD + número
  if (digits.length === 12 || digits.length === 13) return digits.startsWith("55") ? digits : null;
  return null;
}

/** Link wa.me com a mensagem pré-preenchida. Null se o telefone não serve. */
export function whatsappLink(phone: string | null | undefined, message: string): string | null {
  const number = whatsappNumber(phone);
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

/** Link wa.me só com o texto: o WhatsApp abre e a pessoa ESCOLHE o contato (cliente sem número cadastrado). */
export function whatsappShareLink(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export type WhatsappMessageVars = {
  customerName: string;
  shopName: string;
  orderNumber: string;
  vehicle?: string | null; // "Honda CG 160 · ABC1D23"
  portalUrl?: string | null; // link público para acompanhar a OS
};

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "cliente";
const vehicleLine = (v: WhatsappMessageVars) => (v.vehicle ? ` (${v.vehicle})` : "");
const portalLine = (v: WhatsappMessageVars) => (v.portalUrl ? `\n\nAcompanhe pelo portal: ${v.portalUrl}` : "");

/** Recados prontos por situação da OS. Só as situações em que faz sentido avisar o cliente. */
export const whatsappTemplates: Record<string, (v: WhatsappMessageVars) => string> = {
  WAITING_APPROVAL: (v) =>
    `Olá, ${firstName(v.customerName)}! Aqui é da ${v.shopName}. O orçamento da sua moto${vehicleLine(v)} está pronto (OS ${v.orderNumber}). ` +
    `Pode nos confirmar se aprova para seguirmos com o serviço?${portalLine(v)}`,
  WAITING_PARTS: (v) =>
    `Olá, ${firstName(v.customerName)}! Aqui é da ${v.shopName}. A OS ${v.orderNumber} da sua moto${vehicleLine(v)} está aguardando a chegada de peças. ` +
    `Avisamos assim que retomarmos.${portalLine(v)}`,
  READY: (v) =>
    `Olá, ${firstName(v.customerName)}! Aqui é da ${v.shopName}. Sua moto${vehicleLine(v)} está pronta! ` +
    `Pode vir retirar quando quiser (OS ${v.orderNumber}).${portalLine(v)}`,
  DELIVERED: (v) =>
    `Olá, ${firstName(v.customerName)}! Aqui é da ${v.shopName}. Obrigado pela confiança! ` +
    `Qualquer coisa com o serviço da OS ${v.orderNumber}, é só chamar por aqui.`,
};

/** Recado para a situação atual da OS, ou null se não há recado padrão para ela. */
export function whatsappMessageFor(status: string, vars: WhatsappMessageVars): string | null {
  const tpl = whatsappTemplates[status];
  return tpl ? tpl(vars) : null;
}
