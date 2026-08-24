import type { LocalDbExecutor } from "./bootstrap";

/**
 * Consulta única do Painel. Tudo aqui é lido do banco local no momento da chamada —
 * não há número guardado nem cache: quando qualquer tela grava algo, o Painel relê e reflete.
 */
export type DashboardAlert = {
  kind: "LOW_STOCK" | "LATE_WORK_ORDER" | "QUOTE_WAITING" | "STOCK_BLOCKING";
  severity: "danger" | "warn" | "info";
  message: string;
  /** Para onde a tela deve navegar ao clicar. */
  target: "inventory" | "orders" | "quotes";
};

export type LocalDashboard = {
  today: { receivedCents: number; salesCount: number; paymentsCount: number };
  workOrders: { open: number; inShop: number; waitingParts: number; readyToday: number };
  finance: { openReceivableCents: number; openReceivableCount: number };
  cash: { open: boolean; expectedCents: number; openedAt: string | null };
  week: Array<{ day: string; cents: number }>;
  alerts: DashboardAlert[];
  ready: Array<{ id: string; number: string; customerName: string; vehicle: string; status: string; totalCents: number }>;
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).toISOString();

export async function getLocalDashboard(db: LocalDbExecutor, organizationId: string, now = new Date()): Promise<LocalDashboard> {
  const from = startOfDay(now);
  const to = endOfDay(now);

  const [received] = await db.select<{ total: number | null; n: number }>(
    "SELECT SUM(amount_cents) AS total, COUNT(*) AS n FROM payments WHERE organization_id = ? AND amount_cents > 0 AND created_at BETWEEN ? AND ?",
    [organizationId, from, to],
  );
  const [sales] = await db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM part_sales WHERE organization_id = ? AND deleted_at IS NULL AND created_at BETWEEN ? AND ?",
    [organizationId, from, to],
  );

  const statusRows = await db.select<{ status: string; n: number }>(
    "SELECT status, COUNT(*) AS n FROM work_orders WHERE organization_id = ? AND deleted_at IS NULL GROUP BY status",
    [organizationId],
  );
  const byStatus = Object.fromEntries(statusRows.map((r) => [r.status, r.n]));
  const count = (...statuses: string[]) => statuses.reduce((sum, s) => sum + (byStatus[s] ?? 0), 0);

  const [openAccounts] = await db.select<{ total: number | null; n: number }>(
    "SELECT SUM(amount_cents) AS total, COUNT(*) AS n FROM financial_accounts WHERE organization_id = ? AND type = 'RECEIVABLE' AND status = 'OPEN' AND deleted_at IS NULL",
    [organizationId],
  );

  const [session] = await db.select<{ id: string; opening_amount_cents: number; opened_at: string }>(
    "SELECT id, opening_amount_cents, opened_at FROM cash_sessions WHERE organization_id = ? AND closed_at IS NULL AND deleted_at IS NULL",
    [organizationId],
  );
  let expectedCents = 0;
  if (session) {
    const [sum] = await db.select<{ total: number | null }>(
      "SELECT SUM(amount_cents) AS total FROM cash_movements WHERE organization_id = ? AND cash_session_id = ?",
      [organizationId, session.id],
    );
    expectedCents = session.opening_amount_cents + (sum?.total ?? 0);
  }

  // últimos 7 dias de recebimento, para a barra do painel
  const week: Array<{ day: string; cents: number }> = [];
  for (let i = 6; i >= 0; i -= 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const [row] = await db.select<{ total: number | null }>(
      "SELECT SUM(amount_cents) AS total FROM payments WHERE organization_id = ? AND amount_cents > 0 AND created_at BETWEEN ? AND ?",
      [organizationId, startOfDay(day), endOfDay(day)],
    );
    week.push({ day: day.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", ""), cents: row?.total ?? 0 });
  }

  const alerts: DashboardAlert[] = [];

  // 1) peça abaixo do mínimo — e se alguma OS aberta depende dela, sobe para "danger"
  const lowStock = await db.select<{ id: string; name: string; stock: number; min: number }>(
    `SELECT p.id, p.name, COALESCE(s.total, 0) AS stock, p.min_stock_thousandths AS min
     FROM products p
     LEFT JOIN (SELECT product_id, SUM(quantity_thousandths) AS total FROM stock_movements WHERE organization_id = ? GROUP BY product_id) s ON s.product_id = p.id
     WHERE p.organization_id = ? AND p.deleted_at IS NULL AND p.active = 1 AND COALESCE(s.total, 0) < p.min_stock_thousandths
     ORDER BY (p.min_stock_thousandths - COALESCE(s.total, 0)) DESC LIMIT 4`,
    [organizationId, organizationId],
  );
  for (const product of lowStock) {
    const [blocking] = await db.select<{ n: number; needed: number | null }>(
      // o que ainda falta é derivado do ledger (planejado menos o que já saiu naquela OS), não de contador na linha
      `SELECT COUNT(*) AS n, SUM(needed) AS needed FROM (
         SELECT SUM(i.quantity_thousandths) + COALESCE((SELECT SUM(m.quantity_thousandths) FROM stock_movements m
                  WHERE m.organization_id = i.organization_id AND m.work_order_id = i.work_order_id AND m.product_id = i.product_id), 0) AS needed
         FROM work_order_items i JOIN work_orders w ON w.id = i.work_order_id
         WHERE i.organization_id = ? AND i.product_id = ? AND i.type = 'PART' AND i.deleted_at IS NULL
           AND w.status NOT IN ('DELIVERED','CANCELED') AND w.deleted_at IS NULL
         GROUP BY i.work_order_id
       ) WHERE needed > 0`,
      [organizationId, product.id],
    );
    const needed = blocking?.needed ?? 0;
    const blocks = (blocking?.n ?? 0) > 0 && needed > product.stock;
    alerts.push({
      kind: blocks ? "STOCK_BLOCKING" : "LOW_STOCK",
      severity: blocks ? "danger" : "warn",
      message: blocks
        ? `${product.name} abaixo do mínimo — saldo ${product.stock / 1000}. ${blocking!.n} OS em aberto precisam de ${needed / 1000}.`
        : `${product.name} abaixo do mínimo — saldo ${product.stock / 1000}, mínimo ${product.min / 1000}.`,
      target: "inventory",
    });
  }

  // 2) OS prometida e ainda não entregue
  const late = await db.select<{ number: string; expected_at: string }>(
    `SELECT number, expected_at FROM work_orders
     WHERE organization_id = ? AND deleted_at IS NULL AND expected_at IS NOT NULL AND expected_at < ?
       AND status NOT IN ('DELIVERED','CANCELED') ORDER BY expected_at LIMIT 3`,
    [organizationId, now.toISOString()],
  );
  for (const row of late) {
    alerts.push({ kind: "LATE_WORK_ORDER", severity: "warn", message: `${row.number} passou do prazo prometido e ainda não foi entregue.`, target: "orders" });
  }

  // 3) orçamento parado há mais de 3 dias
  const threeDaysAgo = new Date(now.getTime() - 3 * 86_400_000).toISOString();
  const [stale] = await db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM quotes WHERE organization_id = ? AND deleted_at IS NULL AND status IN ('DRAFT','SENT') AND created_at < ?",
    [organizationId, threeDaysAgo],
  );
  if ((stale?.n ?? 0) > 0) {
    alerts.push({ kind: "QUOTE_WAITING", severity: "info", message: `${stale.n} orçamento(s) aguardando aprovação há mais de 3 dias.`, target: "quotes" });
  }

  const ready = await db.select<{ id: string; number: string; status: string; total_cents: number; customerName: string; brand: string; model: string; plate: string | null }>(
    `SELECT w.id, w.number, w.status, w.total_cents, c.name AS customerName, v.brand, v.model, v.plate
     FROM work_orders w JOIN customers c ON c.id = w.customer_id JOIN vehicles v ON v.id = w.vehicle_id
     WHERE w.organization_id = ? AND w.deleted_at IS NULL AND w.status IN ('READY','COMPLETED','QUALITY_CHECK')
     ORDER BY w.entry_at LIMIT 6`,
    [organizationId],
  );

  return {
    today: { receivedCents: received?.total ?? 0, salesCount: sales?.n ?? 0, paymentsCount: received?.n ?? 0 },
    workOrders: {
      open: Object.entries(byStatus).filter(([s]) => !["DELIVERED", "CANCELED"].includes(s)).reduce((sum, [, n]) => sum + n, 0),
      inShop: count("IN_PROGRESS", "QUALITY_CHECK", "PAUSED"),
      waitingParts: count("WAITING_PARTS"),
      readyToday: count("READY"),
    },
    finance: { openReceivableCents: openAccounts?.total ?? 0, openReceivableCount: openAccounts?.n ?? 0 },
    cash: { open: Boolean(session), expectedCents, openedAt: session?.opened_at ?? null },
    week,
    alerts,
    ready: ready.map((r) => ({ id: r.id, number: r.number, customerName: r.customerName, vehicle: `${r.brand} ${r.model}${r.plate ? ` · ${r.plate}` : ""}`, status: r.status, totalCents: r.total_cents })),
  };
}
