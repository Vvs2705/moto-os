import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  createLocalFinancialAccount, listLocalFinancialAccounts, listLocalPayments, receiveLocalPayment, reverseLocalPayment,
  type LocalDbExecutor, type LocalFinancialAccountRow, type LocalPaymentRow,
} from "../../../../packages/database-local/src";
import { expenseCategories, financialCategoryLabel, paymentMethodLabel } from "../../../../packages/domain/src";
import { IconCheck, IconPlus, IconRotate, IconWrench } from "../icons";
import { EmptyState, ErrorLine, PageHead, StatusBadge, SyncBadge, cleanText, errorMessage, money, moneyMask, parseCents, type PageContext } from "../ui";

const methods = ["PIX", "DINHEIRO", "CARTAO_DEBITO", "CARTAO_CREDITO"] as const;

// Custo das peças que saíram do estoque (consumo em OS + venda de balcão), a preço de custo.
type CogsRow = { cost_cents: number };

export function FinancePage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [accounts, setAccounts] = useState<LocalFinancialAccountRow[]>([]);
  const [payments, setPayments] = useState<Map<string, LocalPaymentRow[]>>(new Map());
  const [partsCost, setPartsCost] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "RECEIVABLE" | "PAYABLE">("all");
  // Lançamento avulso: entrada (a receber) ou saída (a pagar, com categoria).
  const [form, setForm] = useState({ type: "PAYABLE", category: "PECA", description: "", amount: "", dueDate: "" });
  const [method, setMethod] = useState<string>("PIX");
  // Mão de obra / comissão do mecânico — vira uma saída categorizada como COMISSAO.
  // ponytail: comissão MANUAL de propósito. A oficina do Caio tem só ele como mecânico + assistentes,
  // então o operador digita o nome e o valor. Upgrade p/ empresas maiores (roadmap em memoria.md):
  // cadastro de mecânicos + comissão automática por % da mão de obra da OS, com relatório por pessoa.
  const [labor, setLabor] = useState({ mechanic: "", amount: "", dueDate: "" });

  const refresh = useCallback(async () => {
    const rows = await listLocalFinancialAccounts(db, ctx.organizationId);
    setAccounts(rows);
    const map = new Map<string, LocalPaymentRow[]>();
    for (const account of rows) map.set(account.id, await listLocalPayments(db, ctx.organizationId, account.id));
    setPayments(map);
    const [cogs] = await db.select<CogsRow>(
      `SELECT COALESCE(SUM(CAST(ABS(quantity_thousandths) AS REAL) / 1000 * unit_cost_cents), 0) AS cost_cents
       FROM stock_movements WHERE organization_id = ? AND type IN ('WORK_ORDER_CONSUMPTION', 'POS_SALE')
         AND compensates_movement_id IS NULL
         AND id NOT IN (SELECT compensates_movement_id FROM stock_movements WHERE organization_id = ? AND compensates_movement_id IS NOT NULL)`,
      [ctx.organizationId, ctx.organizationId],
    );
    setPartsCost(Math.round(cogs?.cost_cents ?? 0));
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  const act = (fn: () => Promise<unknown>) => fn().then(() => { setError(null); return refresh(); }).then(onChanged).catch((e: unknown) => setError(errorMessage(e)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const isExpense = form.type === "PAYABLE";
    await act(() => createLocalFinancialAccount(db, {
      organizationId: ctx.organizationId, type: form.type as "RECEIVABLE" | "PAYABLE",
      description: form.description.trim(), amountCents: parseCents(form.amount), dueDate: form.dueDate, userId: ctx.userId,
      category: isExpense ? form.category : "SERVICO",
    }, { deviceId: ctx.deviceId }));
    setForm({ ...form, description: "", amount: "", dueDate: "" });
  }

  async function submitLabor(event: FormEvent) {
    event.preventDefault();
    const mechanic = labor.mechanic.trim();
    await act(() => createLocalFinancialAccount(db, {
      organizationId: ctx.organizationId, type: "PAYABLE",
      description: mechanic ? `Comissão / mão de obra — ${mechanic}` : "Comissão / mão de obra",
      amountCents: parseCents(labor.amount), dueDate: labor.dueDate || new Date().toISOString().slice(0, 10),
      userId: ctx.userId, category: "COMISSAO",
    }, { deviceId: ctx.deviceId }));
    setLabor({ mechanic: "", amount: "", dueDate: "" });
  }

  const sum = (rows: LocalFinancialAccountRow[]) => rows.reduce((s, a) => s + a.amount_cents, 0);
  const openReceivable = sum(accounts.filter((a) => a.type === "RECEIVABLE" && a.status === "OPEN"));
  const openPayable = sum(accounts.filter((a) => a.type === "PAYABLE" && a.status === "OPEN"));
  const inflow = sum(accounts.filter((a) => a.type === "RECEIVABLE" && a.status === "PAID"));
  const outflow = sum(accounts.filter((a) => a.type === "PAYABLE" && a.status === "PAID"));
  const result = inflow - outflow;
  const shown = accounts.filter((a) => filter === "all" || a.type === filter);

  return (
    <>
      <PageHead title="Financeiro" subtitle="Controle de entrada e saída — pagamento é evento imutável, corrige-se por estorno" />

      <div className="grid grid-auto stagger mb">
        <div className="card card-pad kpi"><span className="kpi-label">Entradas (recebidas)</span><span className="kpi-value is-ok num">{money(inflow)}</span><span className="kpi-foot">contas a receber pagas</span></div>
        <div className="card card-pad kpi"><span className="kpi-label">Saídas (pagas)</span><span className="kpi-value is-danger num">{money(outflow)}</span><span className="kpi-foot">despesas liquidadas</span></div>
        <div className="card card-pad kpi"><span className="kpi-label">Resultado</span><span className={`kpi-value num ${result >= 0 ? "is-ok" : "is-danger"}`}>{money(result)}</span><span className="kpi-foot">entradas − saídas</span></div>
        <div className="card card-pad kpi"><span className="kpi-label">Custo de peças</span><span className="kpi-value num">{money(partsCost)}</span><span className="kpi-foot">saídas do estoque a custo</span></div>
      </div>
      <div className="grid grid-auto stagger mb">
        <div className="card card-pad kpi"><span className="kpi-label">A receber em aberto</span><span className="kpi-value is-accent num">{money(openReceivable)}</span><span className="kpi-foot">{accounts.filter((a) => a.type === "RECEIVABLE" && a.status === "OPEN").length} conta(s)</span></div>
        <div className="card card-pad kpi"><span className="kpi-label">A pagar em aberto</span><span className="kpi-value num">{money(openPayable)}</span><span className="kpi-foot">{accounts.filter((a) => a.type === "PAYABLE" && a.status === "OPEN").length} conta(s)</span></div>
      </div>

      <div className="grid mb" style={{ gridTemplateColumns: "1.4fr 1fr" }}>
        <form className="card card-pad col" onSubmit={submit}>
          <h4>Novo lançamento</h4>
          <div className="form-bar">
            <select className="select input-w-sm" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="PAYABLE">Saída (a pagar)</option>
              <option value="RECEIVABLE">Entrada (a receber)</option>
            </select>
            {form.type === "PAYABLE" && (
              <select className="select input-w-md" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {expenseCategories.map((c) => <option key={c} value={c}>{financialCategoryLabel(c)}</option>)}
              </select>
            )}
            <input className="input input-grow" placeholder="Descrição" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="form-bar">
            <input className="input input-w-md" placeholder="Valor (R$)" inputMode="decimal" required value={form.amount} onChange={(e) => setForm({ ...form, amount: moneyMask(e.target.value) })} />
            <input className="input input-w-md" type="date" required value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            <button className="btn btn-primary" type="submit"><IconPlus size={15} /> Lançar</button>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <span className="mute-2" style={{ fontSize: 11.5 }}>Receber conta em aberto com</span>
            <select className="select input-w-md" value={method} onChange={(e) => setMethod(e.target.value)}>
              {methods.map((m) => <option key={m} value={m}>{paymentMethodLabel(m)}</option>)}
            </select>
          </div>
        </form>

        <form className="card card-pad col panel-accent" onSubmit={submitLabor}>
          <h4><IconWrench size={14} /> Mão de obra / comissão do mecânico</h4>
          <p className="mute-2" style={{ fontSize: 11.5 }}>Registra a comissão como saída do financeiro (categoria Comissão do mecânico).</p>
          <input className="input" placeholder="Mecânico" value={labor.mechanic} onChange={(e) => setLabor({ ...labor, mechanic: cleanText(e.target.value) })} />
          <div className="form-bar">
            <input className="input input-w-md" placeholder="Valor (R$)" inputMode="decimal" required value={labor.amount} onChange={(e) => setLabor({ ...labor, amount: moneyMask(e.target.value) })} />
            <input className="input input-w-md" type="date" value={labor.dueDate} onChange={(e) => setLabor({ ...labor, dueDate: e.target.value })} />
            <button className="btn btn-ghost" type="submit"><IconPlus size={14} /> Lançar</button>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Lançamentos</h3>
          <div className="row" style={{ gap: 6 }}>
            <button className={`btn btn-sm ${filter === "all" ? "btn-primary" : "btn-ghost"}`} onClick={() => setFilter("all")}>Tudo</button>
            <button className={`btn btn-sm ${filter === "RECEIVABLE" ? "btn-primary" : "btn-ghost"}`} onClick={() => setFilter("RECEIVABLE")}>Entradas</button>
            <button className={`btn btn-sm ${filter === "PAYABLE" ? "btn-primary" : "btn-ghost"}`} onClick={() => setFilter("PAYABLE")}>Saídas</button>
          </div>
        </div>
        <ErrorLine>{error}</ErrorLine>
        {shown.length === 0 ? (
          <EmptyState title="Nenhum lançamento" hint="Aprovar um orçamento gera a conta a receber; lance despesas e comissões acima." />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Descrição</th><th>Tipo</th><th>Categoria</th><th className="t-right">Valor</th><th>Vencimento</th><th>Status</th><th>Sinc.</th><th /></tr></thead>
              <tbody>
                {shown.map((a) => {
                  const list = payments.get(a.id) ?? [];
                  const active = list.filter((p) => !p.reverses_payment_id && !list.some((r) => r.reverses_payment_id === p.id));
                  return (
                    <tr key={a.id}>
                      <td className="t-strong">{a.description}</td>
                      <td><span className={`badge ${a.type === "RECEIVABLE" ? "badge-ok" : "badge-pending"}`}>{a.type === "RECEIVABLE" ? "Entrada" : "Saída"}</span></td>
                      <td className="muted">{financialCategoryLabel(a.category)}</td>
                      <td className="t-right num t-strong" style={{ color: a.type === "RECEIVABLE" ? "var(--ok)" : "var(--danger)" }}>{a.type === "RECEIVABLE" ? "" : "− "}{money(a.amount_cents)}</td>
                      <td className="num muted">{a.due_date.slice(0, 10).split("-").reverse().join("/")}</td>
                      <td><StatusBadge status={a.status} /></td>
                      <td><SyncBadge status={a.sync_status} /></td>
                      <td>
                        <div className="cell-actions">
                          {a.status === "OPEN" && (
                            <button className="btn btn-primary btn-sm" onClick={() => void act(() => receiveLocalPayment(db, { organizationId: ctx.organizationId, accountId: a.id, amountCents: a.amount_cents, method, userId: ctx.userId }, { deviceId: ctx.deviceId }))}>
                              <IconCheck size={13} /> {a.type === "RECEIVABLE" ? "Receber" : "Pagar"}
                            </button>
                          )}
                          {a.status === "PAID" && active[0] && (
                            <button className="btn btn-quiet btn-sm" onClick={() => void act(() => reverseLocalPayment(db, { organizationId: ctx.organizationId, paymentId: active[0].id, userId: ctx.userId }, { deviceId: ctx.deviceId }))}>
                              <IconRotate size={13} /> Estornar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
