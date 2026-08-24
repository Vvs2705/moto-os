import { useCallback, useEffect, useState } from "react";
import { getLocalDashboard, type LocalDashboard, type LocalDbExecutor } from "../../../../packages/database-local/src";
import { IconAlert, IconCheck, IconClock, IconPlus, IconTrend } from "../icons";
import { EmptyState, ErrorLine, StatusBadge, errorMessage, money, type PageContext } from "../ui";

const greeting = (h: number) => (h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite");

export function DashboardPage({
  db, ctx, version, userName, portalUrl, onNavigate,
}: {
  db: LocalDbExecutor;
  ctx: PageContext;
  /** Muda a cada gravação em qualquer tela — é o que mantém o painel vivo. */
  version: number;
  userName: string;
  portalUrl: string;
  onNavigate: (page: "inventory" | "orders" | "quotes") => void;
}) {
  const [data, setData] = useState<LocalDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(() => {
    getLocalDashboard(db, ctx.organizationId).then(setData).catch((e: unknown) => setError(errorMessage(e)));
  }, [db, ctx.organizationId]);

  // relê sempre que algo muda em qualquer parte do sistema
  useEffect(() => { refresh(); }, [refresh, version]);

  async function copyPortal() {
    try {
      await navigator.clipboard.writeText(portalUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (!data) return <EmptyState title="Carregando o painel…" />;

  const maxWeek = Math.max(1, ...data.week.map((d) => d.cents));
  const now = new Date();

  return (
    <>
      <header className="page-head">
        <div>
          <h2>{greeting(now.getHours())}, {userName.split(" ")[0]}</h2>
          <p className="page-sub">
            {now.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" })}
            {" · "}{data.workOrders.inShop} moto(s) na bancada
          </p>
        </div>
        <div className="btn-row">
          <button className="btn btn-ghost" onClick={() => void copyPortal()} title={portalUrl}>
            {copied ? <IconCheck size={15} /> : <IconClock size={15} />} {copied ? "Link copiado" : "Copiar link do portal"}
          </button>
          <button className="btn btn-primary" onClick={() => onNavigate("orders")}><IconPlus size={15} /> Abrir OS</button>
        </div>
      </header>

      <ErrorLine>{error}</ErrorLine>

      <div className="grid grid-auto stagger mb">
        <div className="card card-pad kpi">
          <span className="kpi-label">Faturado hoje</span>
          <span className="kpi-value is-ok num">{money(data.today.receivedCents)}</span>
          <span className="kpi-foot">{data.today.paymentsCount} recebimento(s) · {data.today.salesCount} venda(s) de balcão</span>
        </div>
        <div className="card card-pad kpi">
          <span className="kpi-label">Na bancada</span>
          <span className="kpi-value is-accent num">{data.workOrders.inShop}</span>
          <span className="kpi-foot">{data.workOrders.waitingParts} aguardando peça · {data.workOrders.open} em aberto</span>
        </div>
        <div className="card card-pad kpi">
          <span className="kpi-label">A receber</span>
          <span className="kpi-value num">{money(data.finance.openReceivableCents)}</span>
          <span className="kpi-foot">{data.finance.openReceivableCount} conta(s) em aberto</span>
        </div>
        <div className="card card-pad kpi">
          <span className="kpi-label">Caixa</span>
          <span className={`kpi-value num ${data.cash.open ? "" : "mute-2"}`}>{data.cash.open ? money(data.cash.expectedCents) : "fechado"}</span>
          <span className="kpi-foot">{data.cash.open && data.cash.openedAt ? `aberto às ${new Date(data.cash.openedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "abra o caixa para registrar vendas"}</span>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", alignItems: "start" }}>
        <div className="card">
          <div className="card-head">
            <h3>Precisa de você</h3>
            <span className={`badge ${data.alerts.length > 0 ? "badge-pending" : "badge-ok"}`}>{data.alerts.length}</span>
          </div>
          <div className="card-pad col" style={{ gap: 8 }}>
            {data.alerts.length === 0 ? (
              <EmptyState title="Nada pendente" hint="Sem falta de peça, atraso ou orçamento parado." />
            ) : data.alerts.map((alert, i) => (
              <button
                key={i}
                className={`panel ${alert.severity === "danger" ? "panel-danger" : alert.severity === "warn" ? "panel-warn" : ""} row`}
                style={{ textAlign: "left", cursor: "pointer", font: "inherit", width: "100%", gap: 10, alignItems: "flex-start" }}
                onClick={() => onNavigate(alert.target)}
              >
                <IconAlert size={15} />
                <span style={{ flex: 1, fontSize: 13 }}>{alert.message}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head"><h3>Recebimentos da semana</h3><IconTrend size={16} /></div>
          <div className="card-pad">
            <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 84 }}>
              {data.week.map((d, i) => (
                <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }} title={money(d.cents)}>
                  <div
                    className="bar-fill"
                    style={{ width: "100%", height: `${Math.max(3, (d.cents / maxWeek) * 68)}px`, borderRadius: "3px 3px 0 0", opacity: i === data.week.length - 1 ? 1 : 0.72 }}
                  />
                  <span className="mute-2" style={{ fontSize: 10 }}>{d.day}</span>
                </div>
              ))}
            </div>
            <div className="row mt" style={{ justifyContent: "space-between", borderTop: "1px solid var(--border-soft)", paddingTop: 12 }}>
              <div><div className="kpi-label">Semana</div><strong className="num" style={{ fontSize: 15 }}>{money(data.week.reduce((s, d) => s + d.cents, 0))}</strong></div>
              <div><div className="kpi-label">Melhor dia</div><strong className="num" style={{ fontSize: 15 }}>{money(maxWeek)}</strong></div>
            </div>
          </div>
        </div>
      </div>

      <div className="card mt">
        <div className="card-head">
          <h3>Prontas e em conferência</h3>
          <span className="badge badge-mute">{data.ready.length}</span>
        </div>
        {data.ready.length === 0 ? (
          <EmptyState title="Nenhuma moto aguardando retirada" hint="As OS concluídas aparecem aqui para avisar o cliente." />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>OS</th><th>Cliente</th><th>Moto</th><th>Status</th><th className="t-right">Total</th><th /></tr></thead>
              <tbody>
                {data.ready.map((o) => (
                  <tr key={o.id}>
                    <td className="t-strong num">{o.number}</td>
                    <td>{o.customerName}</td>
                    <td className="muted">{o.vehicle}</td>
                    <td><StatusBadge status={o.status} /></td>
                    <td className="t-right num t-strong">{money(o.totalCents)}</td>
                    <td><div className="cell-actions"><button className="btn btn-quiet btn-sm" onClick={() => onNavigate("orders")}>Abrir OS</button></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
