import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { db } from "@/lib/db";
import { requirePage } from "@/lib/session";

// Estados detalhados que o pátio exibe (a query continua filtrando exatamente os mesmos 11).
const cols = ["OPEN", "DIAGNOSIS", "QUOTE", "WAITING_APPROVAL", "WAITING_PARTS", "APPROVED", "IN_PROGRESS", "PAUSED", "QUALITY_CHECK", "COMPLETED", "READY"] as const;
type Status = (typeof cols)[number];
const labels: Record<Status, string> = { OPEN: "Recepção", DIAGNOSIS: "Diagnóstico", QUOTE: "Orçamento", WAITING_APPROVAL: "Aguardando aprovação", WAITING_PARTS: "Aguardando peças", APPROVED: "Aprovado", IN_PROGRESS: "Em serviço", PAUSED: "Pausado", QUALITY_CHECK: "Conferência", COMPLETED: "Concluído", READY: "Pronto" };

// 11 estados agrupados em 5 etapas legíveis; o chip do cartão mantém o estado detalhado.
const stages: { key: string; title: string; tone: string; statuses: readonly Status[] }[] = [
  // OS aprovada ainda não começou: fica na Entrada (antes aparecia em "Em serviço" sem ninguém mexendo nela)
  { key: "entrada", title: "Entrada", tone: "tone-info", statuses: ["OPEN", "DIAGNOSIS", "APPROVED"] },
  { key: "orcamento", title: "Orçamento", tone: "tone-warn", statuses: ["QUOTE", "WAITING_APPROVAL"] },
  { key: "parado", title: "Parado", tone: "tone-danger", statuses: ["WAITING_PARTS", "PAUSED"] },
  { key: "servico", title: "Em serviço", tone: "tone-accent", statuses: ["IN_PROGRESS", "QUALITY_CHECK"] },
  { key: "pronto", title: "Pronto", tone: "tone-ok", statuses: ["COMPLETED", "READY"] },
];
// cor do chip por estado detalhado
const statusTone: Record<Status, string> = {
  OPEN: "tone-info", DIAGNOSIS: "tone-info", QUOTE: "tone-warn", WAITING_APPROVAL: "tone-warn", WAITING_PARTS: "tone-danger", PAUSED: "tone-danger",
  APPROVED: "tone-info", IN_PROGRESS: "tone-accent", QUALITY_CHECK: "tone-accent", COMPLETED: "tone-ok", READY: "tone-ok",
};

export default async function Yard() {
  const s = await requirePage("/yard");
  const rows = await db.workOrder.findMany({ where: { organizationId: s.organizationId, status: { in: [...cols] } }, include: { customer: true, vehicle: true }, orderBy: { updatedAt: "asc" } });
  return (
    <AppShell title="Pátio">
      <div className="yard">
        {stages.map((stage) => {
          const items = rows.filter((x) => (stage.statuses as readonly string[]).includes(x.status));
          return (
            <section className={`yard-col ${stage.tone}`} key={stage.key} aria-labelledby={`col-${stage.key}`}>
              <div className="yard-col-h">
                <span className="dot" aria-hidden="true" />
                <h2 id={`col-${stage.key}`}>{stage.title}</h2>
                <span className="n" aria-label={`${items.length} ${items.length === 1 ? "moto" : "motos"}`}>{items.length}</span>
              </div>
              {items.length === 0 ? (
                <p className="yard-empty">Nenhuma moto aqui.</p>
              ) : (
                <ul className="yard-list">
                  {items.map((o, i) => {
                    const st = o.status as Status;
                    return (
                      <li key={o.id}>
                        <Link href={`/orders/${o.id}`} className={`yard-card ${statusTone[st]}`} style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
                          {o.vehicle.plate ? <span className="plate" aria-label={`Placa ${o.vehicle.plate}`}><span className="band" aria-hidden="true">BRASIL</span><span className="num">{o.vehicle.plate}</span></span> : null}
                          <span className="model">{o.vehicle.model}</span>
                          <span className="who">{o.customer.name}</span>
                          <span className="os">OS {o.number}</span>
                          <span className={`chip ${statusTone[st]}`}>{labels[st]}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </AppShell>
  );
}
