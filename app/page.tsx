import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { db } from "@/lib/db";
import { can, requireSession } from "@/lib/session";
import { money } from "@/lib/format";

const plural = (n: number, um: string, varios: string) => (n === 1 ? um : varios);

export default async function Dashboard() {
  const s = await requireSession();
  const org = s.organizationId;
  const finance = can(s.role, "finance");
  // valores a receber/pagar só para quem tem "finance": nem consulta para os outros papéis
  const [openOrders, readyOrders, quotes, recv, pay, customers] = await Promise.all([
    db.workOrder.count({ where: { organizationId: org, status: { notIn: ["DELIVERED", "CANCELED"] } } }),
    // mesma regra da coluna "Pronto" do Pátio: concluída ou pronta, ainda não entregue
    db.workOrder.count({ where: { organizationId: org, status: { in: ["COMPLETED", "READY"] } } }),
    db.quote.count({ where: { organizationId: org, status: { in: ["DRAFT", "SENT"] } } }),
    finance ? db.financialAccount.aggregate({ where: { organizationId: org, type: "RECEIVABLE", status: "OPEN" }, _sum: { amount: true } }) : null,
    finance ? db.financialAccount.aggregate({ where: { organizationId: org, type: "PAYABLE", status: "OPEN" }, _sum: { amount: true } }) : null,
    db.customer.count({ where: { organizationId: org, deletedAt: null } }),
  ]);
  const canYard = can(s.role, "orders");
  const canQuotes = can(s.role, "quotes");
  return (
    <AppShell title="Painel">
      <section aria-label="O que fazer agora">
        <div className="now">
          <div className={`now-card tone-ok${readyOrders === 0 ? " is-clear" : ""}`}>
            <span className="now-num">{readyOrders}</span>
            <div className="now-body">
              <h2>Motos prontas para retirada</h2>
              <p>{readyOrders === 0 ? "Nenhuma moto esperando o cliente." : `${plural(readyOrders, "Cliente esperando", "Clientes esperando")}: avise e entregue.`}</p>
            </div>
            {canYard && readyOrders > 0 && <div className="now-go"><Link className="btn" href="/yard">Ver no pátio</Link></div>}
          </div>
          <div className={`now-card tone-warn${quotes === 0 ? " is-clear" : ""}`}>
            <span className="now-num">{quotes}</span>
            <div className="now-body">
              <h2>Orçamentos pendentes</h2>
              <p>{quotes === 0 ? "Nenhum orçamento esperando resposta." : `${plural(quotes, "Orçamento", "Orçamentos")} em rascunho ou aguardando o cliente.`}</p>
            </div>
            {canQuotes && quotes > 0 && <div className="now-go"><Link className="btn" href="/quotes">Revisar orçamentos</Link></div>}
          </div>
        </div>
      </section>

      <p className="lbl section-lbl">Números da oficina</p>
      <div className="grid">
        {[["OS em andamento", openOrders], ["Clientes cadastrados", customers]].map(([l, v]) => (
          <div className="card metric span6" key={String(l)}><span className="muted">{l}</span><b>{String(v)}</b></div>
        ))}
      </div>

      {recv && pay && (
        <>
          <p className="lbl section-lbl">Contas em aberto</p>
          <div className="grid">
            <div className="card span6 metric"><span className="muted">A receber</span><b>{money(recv._sum.amount ?? 0)}</b></div>
            <div className="card span6 metric"><span className="muted">A pagar</span><b>{money(pay._sum.amount ?? 0)}</b></div>
          </div>
        </>
      )}

      {customers === 0 && (
        <div className="card span12" style={{ marginTop: 16 }}>
          <h2>Primeiros passos</h2>
          <p className="muted" style={{ margin: 0 }}>Cadastre o cliente e a moto, monte o orçamento, aprove para gerar a Ordem de Serviço, acompanhe no Pátio e avise o cliente pelo WhatsApp quando a moto ficar pronta.</p>
        </div>
      )}
    </AppShell>
  );
}
