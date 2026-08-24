import { useCallback, useEffect, useState } from "react";
import { getLocalReport, type LocalDbExecutor, type LocalReport } from "../../../../packages/database-local/src";
import { statusLabel } from "../../../../packages/domain/src";
import { IconChart, IconTrend } from "../icons";
import { EmptyState, ErrorLine, PageHead, errorMessage, money, qty, type PageContext } from "../ui";

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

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

  const preset = (days: number) => {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - days);
    setFrom(isoDay(start));
    setTo(isoDay(end));
  };

  const statuses = Object.entries(report?.workOrders.byStatus ?? {}).sort((a, b) => b[1] - a[1]);
  const maxStatus = Math.max(1, ...statuses.map(([, n]) => n));
  const net = (report?.cash.inCents ?? 0) - (report?.cash.outCents ?? 0);

  return (
    <>
      <PageHead
        title="Relatórios"
        subtitle="Calculados direto do banco local — funcionam sem internet"
        actions={
          <>
            <button className="btn btn-quiet btn-sm" onClick={() => preset(7)}>7 dias</button>
            <button className="btn btn-quiet btn-sm" onClick={() => preset(30)}>30 dias</button>
            <input className="input input-w-md" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input className="input input-w-md" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            <button className="btn btn-primary" onClick={() => void refresh()}><IconChart size={15} /> Atualizar</button>
          </>
        }
      />

      <ErrorLine>{error}</ErrorLine>

      {report && (
        <>
          <div className="grid grid-auto stagger mb">
            <div className="card card-pad kpi">
              <span className="kpi-label">Recebido no período</span>
              <span className="kpi-value is-ok num">{money(report.finance.receivedCents)}</span>
              <span className="kpi-foot">{report.finance.reversedCents > 0 ? `${money(report.finance.reversedCents)} estornado` : "sem estornos"}</span>
            </div>
            <div className="card card-pad kpi">
              <span className="kpi-label">A receber em aberto</span>
              <span className="kpi-value is-accent num">{money(report.finance.openReceivableCents)}</span>
              <span className="kpi-foot">saldo total, independente do período</span>
            </div>
            <div className="card card-pad kpi">
              <span className="kpi-label">Resultado de caixa</span>
              <span className={`kpi-value num ${net >= 0 ? "is-ok" : "is-danger"}`}>{money(net)}</span>
              <span className="kpi-foot">{report.cash.sessions} sessão(ões) · entradas {money(report.cash.inCents)}</span>
            </div>
            <div className="card card-pad kpi">
              <span className="kpi-label">Ordens no período</span>
              <span className="kpi-value">{report.workOrders.total}</span>
              <span className="kpi-foot">{report.customersCreated} cliente(s) novo(s)</span>
            </div>
          </div>

          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", alignItems: "start" }}>
            <div className="card">
              <div className="card-head"><h3>Ordens por status</h3><IconTrend size={16} /></div>
              <div className="card-pad col" style={{ gap: 12 }}>
                {statuses.length === 0 ? <EmptyState title="Nenhuma OS no período" /> : statuses.map(([status, n]) => (
                  <div key={status} className="col" style={{ gap: 5 }}>
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <span style={{ fontSize: 12.5 }}>{statusLabel(status)}</span>
                      <strong className="num">{n}</strong>
                    </div>
                    <div className="bar-track"><div className="bar-fill" style={{ width: `${(n / maxStatus) * 100}%` }} /></div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <div className="card-head">
                <h3>Estoque abaixo do mínimo</h3>
                <span className={`badge ${report.lowStock.length > 0 ? "badge-error" : "badge-ok"}`}>{report.lowStock.length}</span>
              </div>
              {report.lowStock.length === 0 ? <EmptyState title="Estoque saudável" hint="Nenhum item abaixo do mínimo configurado." /> : (
                <div className="table-wrap">
                  <table className="tbl">
                    <thead><tr><th>SKU</th><th>Produto</th><th className="t-right">Saldo</th><th className="t-right">Mínimo</th></tr></thead>
                    <tbody>
                      {report.lowStock.map((p) => (
                        <tr key={p.id}>
                          <td><span className="badge badge-mute">{p.sku}</span></td>
                          <td className="t-strong">{p.name}</td>
                          <td className="t-right num" style={{ color: "var(--danger)" }}>{qty(p.stock)}</td>
                          <td className="t-right num muted">{qty(p.minStock)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
