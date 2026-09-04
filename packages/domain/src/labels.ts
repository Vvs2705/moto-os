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

export const cashMovementLabels: Record<string, string> = {
  SALE: "Venda",
  RECEIPT: "Recebimento",
  WITHDRAWAL: "Sangria",
  SUPPLY: "Suprimento",
  EXPENSE: "Despesa",
  CORRECTION: "Correção",
};
export const cashMovementLabel = (type: string): string => cashMovementLabels[type] ?? type;

// Categorias do controle financeiro — o que dá profundidade ao "entrada e saída".
// Entradas nascem de serviço/venda; saídas o operador classifica (inclui mão de obra e comissão).
export const expenseCategories = ["PECA", "MAO_DE_OBRA", "COMISSAO", "ALUGUEL", "CONTA", "IMPOSTO", "OUTROS"] as const;
export type ExpenseCategory = (typeof expenseCategories)[number];

export const financialCategoryLabels: Record<string, string> = {
  SERVICO: "Serviço",
  VENDA: "Venda de balcão",
  PECA: "Peça / material",
  MAO_DE_OBRA: "Mão de obra",
  COMISSAO: "Comissão do mecânico",
  ALUGUEL: "Aluguel",
  CONTA: "Conta (água/luz/internet)",
  IMPOSTO: "Imposto / taxa",
  OUTROS: "Outros",
};
export const financialCategoryLabel = (category: string | null | undefined): string =>
  category ? financialCategoryLabels[category] ?? category : "—";

// Papéis (rbac.ts) em português: nunca mostrar OWNER/MANAGER cru na tela.
export const roleLabels: Record<string, string> = {
  OWNER: "Proprietário", MANAGER: "Gerente", ATTENDANT: "Atendente", MECHANIC: "Mecânico",
  STOCK: "Estoquista", FINANCE: "Financeiro", ACCOUNTANT: "Contador",
};
export const roleLabel = (role: string): string => roleLabels[role] ?? role;

/** CPF/CNPJ com pontuação para leitura na tela. Devolve o original se não tiver o tamanho esperado. */
export function documentLabel(doc: string | null | undefined): string {
  const d = (doc ?? "").replace(/\D/g, "");
  if (d.length === 11) return `${d.slice(0,3)}.${d.slice(3,6)}.${d.slice(6,9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0,2)}.${d.slice(2,5)}.${d.slice(5,8)}/${d.slice(8,12)}-${d.slice(12)}`;
  return doc ?? "";
}
