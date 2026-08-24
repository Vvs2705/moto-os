import type { LocalDbExecutor } from "./bootstrap";

export type ReportPeriod = { from: string; to: string }; // ISO dates (YYYY-MM-DD), inclusive

export type LocalReport = {
  period: ReportPeriod;
  workOrders: { total: number; byStatus: Record<string, number> };
  finance: { receivedCents: number; reversedCents: number; openReceivableCents: number; openPayableCents: number };
  cash: { sessions: number; inCents: number; outCents: number };
  lowStock: Array<{ id: string; sku: string; name: string; stock: number; minStock: number }>;
  customersCreated: number;
};

// Basic offline reports straight from SQLite; balances always derive from the ledgers, never stored totals.
export async function getLocalReport(db: LocalDbExecutor, organizationId: string, period: ReportPeriod): Promise<LocalReport> {
  const from = `${period.from}T00:00:00.000Z`;
  const to = `${period.to}T23:59:59.999Z`;
  const range = [organizationId, from, to] as const;

  const statusRows = await db.select<{ status: string; n: number }>(
    "SELECT status, COUNT(*) AS n FROM work_orders WHERE organization_id = ? AND entry_at BETWEEN ? AND ? AND deleted_at IS NULL GROUP BY status",
    [...range],
  );
  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const row of statusRows) {
    byStatus[row.status] = row.n;
    total += row.n;
  }

  const [payments] = await db.select<{ received: number | null; reversed: number | null }>(
    `SELECT SUM(CASE WHEN amount_cents > 0 THEN amount_cents ELSE 0 END) AS received,
            SUM(CASE WHEN amount_cents < 0 THEN -amount_cents ELSE 0 END) AS reversed
     FROM payments WHERE organization_id = ? AND created_at BETWEEN ? AND ?`,
    [...range],
  );
  const [openAccounts] = await db.select<{ receivable: number | null; payable: number | null }>(
    `SELECT SUM(CASE WHEN type = 'RECEIVABLE' THEN amount_cents ELSE 0 END) AS receivable,
            SUM(CASE WHEN type = 'PAYABLE' THEN amount_cents ELSE 0 END) AS payable
     FROM financial_accounts WHERE organization_id = ? AND status = 'OPEN' AND deleted_at IS NULL`,
    [organizationId],
  );

  const [cash] = await db.select<{ sessions: number }>(
    "SELECT COUNT(*) AS sessions FROM cash_sessions WHERE organization_id = ? AND opened_at BETWEEN ? AND ? AND deleted_at IS NULL",
    [...range],
  );
  const [cashFlow] = await db.select<{ inflow: number | null; outflow: number | null }>(
    `SELECT SUM(CASE WHEN m.amount_cents > 0 THEN m.amount_cents ELSE 0 END) AS inflow,
            SUM(CASE WHEN m.amount_cents < 0 THEN -m.amount_cents ELSE 0 END) AS outflow
     FROM cash_movements m WHERE m.organization_id = ? AND m.created_at BETWEEN ? AND ?`,
    [...range],
  );

  const lowStock = await db.select<{ id: string; sku: string; name: string; stock: number; minStock: number }>(
    `SELECT p.id, p.sku, p.name, COALESCE(s.total, 0) AS stock, p.min_stock_thousandths AS minStock
     FROM products p
     LEFT JOIN (SELECT product_id, SUM(quantity_thousandths) AS total FROM stock_movements WHERE organization_id = ? GROUP BY product_id) s ON s.product_id = p.id
     WHERE p.organization_id = ? AND p.deleted_at IS NULL AND p.active = 1 AND COALESCE(s.total, 0) < p.min_stock_thousandths
     ORDER BY p.name`,
    [organizationId, organizationId],
  );

  const [customers] = await db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM customers WHERE organization_id = ? AND created_at BETWEEN ? AND ? AND deleted_at IS NULL",
    [...range],
  );

  return {
    period,
    workOrders: { total, byStatus },
    finance: {
      receivedCents: payments?.received ?? 0,
      reversedCents: payments?.reversed ?? 0,
      openReceivableCents: openAccounts?.receivable ?? 0,
      openPayableCents: openAccounts?.payable ?? 0,
    },
    cash: { sessions: cash?.sessions ?? 0, inCents: cashFlow?.inflow ?? 0, outCents: cashFlow?.outflow ?? 0 },
    lowStock,
    customersCreated: customers?.n ?? 0,
  };
}
