import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { getLocalDashboard, type LocalDashboard, type LocalDbExecutor } from "../../../../packages/database-local/src";
import { IconAlert, IconCheck, IconClock, IconPlus, IconTrend } from "../icons";
import { EmptyState, ErrorLine, StatusBadge, errorMessage, money, type PageContext } from "../ui";

const greeting = (h: number) => (h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite");

// Hierarquia por pergunta: "o que eu faço agora?" (alertas + motos prontas) vem antes dos números,
// e os números antes do gráfico da semana.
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
  const weekTotal = data.week.reduce((sum, d) => sum + d.cents, 0);
  const now = new Date();
  const hasAlerts = data.alerts.length > 0;

  return (
    <>
      <header className="page-head">
        <div>
          <h2>{greeting(now.getHours())}, {userName.split(" ")[0]}</h2>
          <p className="page-sub">
            <span style={{ textTransform: "capitalize" }}>{now.toLocaleDateString("pt-BR", { weekday: "long" })}</span>
            {", "}{now.toLocaleDateString("pt-BR", { day: "2-digit", month: "long" })}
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

      {/* 1. O que fazer agora */}
      <div className="dash-focus mb">
        <section className={`card focus-card ${hasAlerts ? "is-attention" : ""}`} aria-labelledby="dash-alerts">
          <div className="card-head">
            <h3 id="dash-alerts">Precisa de você</h3>
            <span className={`badge ${hasAlerts ? "badge-pending" : "badge-ok"}`}>{data.alerts.length}</span>
          </div>
          {hasAlerts ? (
            <div className="focus-list">
              {data.alerts.map((alert, i) => (
                <button
                  key={i}
                  className={`alert-row ${alert.severity === "danger" ? "is-danger" : alert.severity === "warn" ? "is-warn" : ""}`}
                  onClick={() => onNavigate(alert.target)}
                >
                  <IconAlert size={16} />
                  <span className="alert-text">{alert.message}</span>
                  <span className="alert-go" aria-hidden="true">Ver</span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState title="Nada pendente" hint="Sem falta de peça, atraso ou orçamento parado." />
          )}
        </section>

        <section className="card focus-card" aria-labelledby="dash-ready">
          <div className="card-head">
            <h3 id="dash-ready">Prontas para retirada</h3>
            <span className={`badge ${data.ready.length > 0 ? "badge-ok" : "badge-mute"}`}>{data.ready.length}</span>
          </div>
          {data.ready.length === 0 ? (
            <EmptyState title="Nenhuma moto aguardando retirada" hint="As OS concluídas aparecem aqui para avisar o cliente." />
          ) : (
            <div className="focus-list">
              {data.ready.map((o) => (
                <button key={o.id} className="ready-row" onClick={() => onNavigate("orders")} title="Abrir a ordem de serviço">
                  <span className="ready-os">OS {o.number}</span>
                  <span className="ready-who"><strong>{o.customerName}</strong><span className="muted">{o.vehicle}</span></span>
                  <span className="ready-end">
                    <span className="num t-strong">{money(o.totalCents)}</span>
                    <StatusBadge status={o.status} />
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* 2. Números do dia */}
      <div className="grid grid-kpi stagger mb">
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

      {/* 3. Semana */}
      <section className="card" aria-labelledby="dash-week">
        <div className="card-head">
          <h3 id="dash-week">Recebimentos da semana</h3>
          <div className="week-sum">
            <span><span className="kpi-label">Semana</span> <strong className="num">{money(weekTotal)}</strong></span>
            <span><span className="kpi-label">Melhor dia</span> <strong className="num">{money(data.week.some((d) => d.cents > 0) ? maxWeek : 0)}</strong></span>
            <IconTrend size={16} />
          </div>
        </div>
        <div className="card-pad">
          <div className="week-chart">
            {data.week.map((d, i) => (
              <div key={i} className="week-col" title={money(d.cents)}>
                <span className="week-val num">{d.cents > 0 ? money(d.cents) : ""}</span>
                <div
                  className={`week-bar ${i === data.week.length - 1 ? "is-today" : ""}`}
                  style={{ height: `${Math.max(3, (d.cents / maxWeek) * 96)}px`, "--i": i } as CSSProperties}
                />
                <span className="week-day">{d.day}</span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
