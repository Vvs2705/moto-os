import { useCallback, useEffect, useState } from "react";
import { getLocalReport, type LocalDbExecutor, type LocalReport } from "../../../../packages/database-local/src";
import { errorMessage, money, qty, styles, type PageContext } from "../ui";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export function ReportsPage({ db, ctx }: { db: LocalDbExecutor; ctx: PageContext }) {
  const today = new Date();
  const [from, setFrom] = useState(isoDay(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [to, setTo] = useState(isoDay(today));
  const [report, setReport] = useState<LocalReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setReport(await getLocalReport(db, ctx.organizationId, { from, to }));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [db, ctx.organizationId, from, to]);
  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <>
      <h2>Relatórios (locais)</h2>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 16 }}>
        <label>De <input style={styles.input} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>Até <input style={styles.input} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button style={styles.button} onClick={() => void refresh()}>Atualizar</button>
      </div>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      {report && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
          <section style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 16 }}>
            <h3>Ordens de serviço ({report.workOrders.total})</h3>
            <ul>{Object.entries(report.workOrders.byStatus).map(([status, n]) => <li key={status}>{status}: <strong>{n}</strong></li>)}</ul>
            <p>Clientes novos no período: <strong>{report.customersCreated}</strong></p>
          </section>
          <section style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 16 }}>
            <h3>Financeiro</h3>
            <p>Recebido no período: <strong>{money(report.finance.receivedCents)}</strong></p>
            <p>Estornado no período: {money(report.finance.reversedCents)}</p>
            <p>A receber em aberto (total): <strong>{money(report.finance.openReceivableCents)}</strong></p>
            <p>A pagar em aberto (total): {money(report.finance.openPayableCents)}</p>
          </section>
          <section style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 16 }}>
            <h3>Caixa</h3>
            <p>Sessões abertas no período: <strong>{report.cash.sessions}</strong></p>
            <p>Entradas: <strong>{money(report.cash.inCents)}</strong></p>
            <p>Saídas: {money(report.cash.outCents)}</p>
          </section>
          <section style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 16 }}>
            <h3>Estoque abaixo do mínimo ({report.lowStock.length})</h3>
            {report.lowStock.length === 0 ? <p>Nenhum.</p> : (
              <table style={styles.table}>
                <thead><tr><th align="left">SKU</th><th align="left">Produto</th><th align="right">Saldo</th><th align="right">Mínimo</th></tr></thead>
                <tbody>
                  {report.lowStock.map((p) => (
                    <tr key={p.id} style={styles.row}><td>{p.sku}</td><td>{p.name}</td><td align="right" style={{ color: "crimson" }}>{qty(p.stock)}</td><td align="right">{qty(p.minStock)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </>
  );
}
