// Rótulos em português dos enums do sistema — fonte única para NUNCA mostrar o valor cru
// (IN_PROGRESS, WAITING_PARTS, DRAFT…) ao usuário. Toda tela que exibe um enum passa por aqui.

export const workOrderStatusLabels: Record<string, string> = {
  OPEN: "Aberta",
  DIAGNOSIS: "Diagnóstico",
  QUOTE: "Orçamento",
  WAITING_APPROVAL: "Aguardando aprovação",
  WAITING_PARTS: "Aguardando peça",
  APPROVED: "Aprovada",
  IN_PROGRESS: "Em serviço",
  PAUSED: "Pausada",
  QUALITY_CHECK: "Conferência",
  COMPLETED: "Concluída",
  READY: "Pronta",
  DELIVERED: "Entregue",
  CANCELED: "Cancelada",
};

export const quoteStatusLabels: Record<string, string> = {
  DRAFT: "Rascunho",
  SENT: "Enviado",
  APPROVED: "Aprovado",
  REJECTED: "Recusado",
  EXPIRED: "Expirado",
};

export const paymentStatusLabels: Record<string, string> = {
  PAID: "Pago",
  PENDING: "Pendente",
  PARTIAL: "Parcial",
  OPEN: "Em aberto",
};

export const paymentMethodLabels: Record<string, string> = {
  PIX: "PIX",
  DINHEIRO: "Dinheiro",
  CARTAO_DEBITO: "Cartão de débito",
  CARTAO_CREDITO: "Cartão de crédito",
  FIADO: "Fiado",
};

export const itemTypeLabels: Record<string, string> = {
  SERVICE: "Serviço",
  PART: "Peça",
  SUPPLY: "Insumo",
};

// Rótulo de status para exibição. `kind: "quote"` desambigua o gênero (orçamento Aprovado x OS Aprovada);
// sem kind, resolve como status de OS, caindo para orçamento/pagamento e, por fim, o valor cru.
export function statusLabel(status: string, kind?: "quote"): string {
  if (kind === "quote" && quoteStatusLabels[status]) return quoteStatusLabels[status];
  return workOrderStatusLabels[status] ?? quoteStatusLabels[status] ?? paymentStatusLabels[status] ?? status;
}

export const paymentMethodLabel = (method: string): string => paymentMethodLabels[method] ?? method;
export const itemTypeLabel = (type: string): string => itemTypeLabels[type] ?? type;
