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
  // conta de OS cancelada (desde o PR #38) e vencida: sem rótulo, a tela mostrava "CANCELED" em inglês
  CANCELED: "Cancelada",
  OVERDUE: "Vencida",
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

// Ações da trilha de auditoria (AuditLog.action) em português. Código novo sem rótulo cai no fallback legível.
export const auditActionLabels: Record<string, string> = {
  "auth.login": "Entrou no sistema",
  "auth.login.failed": "Tentativa de entrada com senha errada",
  "auth.device.login": "Entrou pelo app da oficina",
  "auth.2fa.enabled": "Ativou a verificação em duas etapas",
  "auth.2fa.disabled": "Desativou a verificação em duas etapas",
  "auth.2fa.failed": "Código de verificação errado",
  "auth.recovery_code.used": "Usou código de recuperação",
  "auth.password.changed": "Trocou a senha",
  "auth.email.reenvio": "Pediu novo e-mail de confirmação",
  "auth.email.verificado": "Confirmou o e-mail",
  "email.falha": "Falha ao enviar e-mail",
  "billing.checkout": "Iniciou pagamento da assinatura",
  "billing.purge": "Dados apagados após fim da assinatura",
  "billing.payment.valor_divergente": "Pagamento com valor fora dos planos (assinatura não alterada)",
  "auth.login.blocked": "Entrada bloqueada por tentativas erradas",
  "customer.anonymized": "Cliente anonimizado a pedido (LGPD)",
  "organization.signup": "Oficina cadastrada",
  "organization.update": "Dados da empresa alterados",
  "organization.portal.update": "Perfil público alterado",
  "user.membership.upsert": "Usuário da equipe incluído ou alterado",
  "device.revoke": "Acesso de computador revogado",
  "customer.create": "Cliente cadastrado",
  "vehicle.create": "Moto cadastrada",
  "product.create": "Produto cadastrado",
  "stock.movement": "Movimento de estoque",
  "stock.consume": "Peça usada na OS",
  "quote.create": "Orçamento criado",
  "quote.approve": "Orçamento aprovado",
  "work_order.transition": "Status da OS alterado",
  "checklist.create": "Checklist de entrada registrado",
  "media.upload": "Foto anexada à OS",
  "finance.account.create": "Conta lançada no financeiro",
  "finance.account.paid": "Conta baixada",
  "cash.open": "Caixa aberto",
  "cash.movement": "Lançamento no caixa",
  "cash.close": "Caixa fechado",
  "portal.consulta": "Consulta no portal do cliente",
};
// Ações gravadas pelo sync (desktop e web) chegam como "sync.<Evento>": o rótulo é o do evento.
export const auditActionLabel = (action: string): string =>
  auditActionLabels[action] ?? (action.startsWith("sync.") ? syncEventTypeLabels[action.slice(5)] : undefined) ?? action.replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase());

// Entidades (AuditLog.entity e entity_type do sync), compartilhado com a tela de Sincronização do desktop.
export const entityLabels: Record<string, string> = {
  Organization: "Oficina", User: "Usuário", Device: "Computador", Customer: "Cliente", Vehicle: "Moto",
  Product: "Produto", StockMovement: "Movimento de estoque", StockReservation: "Reserva de estoque",
  Quote: "Orçamento", WorkOrder: "OS", ChecklistEntry: "Checklist", Media: "Foto/arquivo",
  PartSale: "Venda de peças", FinancialAccount: "Conta", Payment: "Pagamento",
  CashSession: "Caixa", CashMovement: "Lançamento de caixa",
};
export const entityLabel = (entity: string): string => entityLabels[entity] ?? entity;

// Eventos do sync (packages/sync syncEventTypes) para a fila e os conflitos na tela de Sincronização.
export const syncEventTypeLabels: Record<string, string> = {
  CustomerCreated: "Cliente cadastrado", CustomerUpdated: "Cliente alterado", CustomerAnonymized: "Cliente anonimizado (LGPD)",
  VehicleCreated: "Moto cadastrada", VehicleUpdated: "Moto alterada",
  ProductCreated: "Produto cadastrado", ProductUpdated: "Produto alterado",
  ChecklistCompleted: "Checklist registrado",
  QuoteCreated: "Orçamento criado", QuoteVersionCreated: "Nova versão do orçamento",
  QuoteApproved: "Orçamento aprovado", QuoteRejected: "Orçamento recusado",
  WorkOrderCreated: "OS aberta", WorkOrderStatusChanged: "Status da OS alterado",
  WorkOrderReopened: "OS reaberta", WorkOrderNotesUpdated: "Observação da OS alterada",
  StockReserved: "Peça reservada", StockMovementCreated: "Movimento de estoque", PartSaleCreated: "Venda de peças",
  FinancialAccountCreated: "Conta lançada", PaymentReceived: "Pagamento registrado", PaymentReversed: "Pagamento estornado",
  CashOpened: "Caixa aberto", CashMovementCreated: "Lançamento de caixa", CashClosed: "Caixa fechado",
  AuditEventCreated: "Registro de auditoria", FileQueued: "Arquivo enviado",
};
export const syncEventTypeLabel = (type: string): string => syncEventTypeLabels[type] ?? type;

// Categoria das fotos da OS (Media.category).
export const mediaCategoryLabels: Record<string, string> = {
  ENTRADA: "Entrada", AVARIA: "Avaria", DIAGNOSTICO: "Diagnóstico", PECA: "Peça",
  EXECUCAO: "Execução", ENTREGA: "Entrega", GARANTIA: "Garantia",
};
export const mediaCategoryLabel = (category: string): string => mediaCategoryLabels[category] ?? category;

// Tipos de movimento de estoque (StockMovement.type).
export const stockMovementTypeLabels: Record<string, string> = {
  PURCHASE: "Compra", WORK_ORDER_CONSUMPTION: "Uso na OS", POS_SALE: "Venda no balcão", RETURN: "Devolução",
  WARRANTY: "Garantia", ADJUSTMENT: "Ajuste", LOSS: "Perda", TRANSFER: "Transferência", INVENTORY: "Inventário",
};
export const stockMovementTypeLabel = (type: string): string => stockMovementTypeLabels[type] ?? type;
