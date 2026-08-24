import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  createLocalFinancialAccount, listLocalFinancialAccounts, listLocalPayments, receiveLocalPayment, reverseLocalPayment,
  type LocalDbExecutor, type LocalFinancialAccountRow, type LocalPaymentRow,
} from "../../../../packages/database-local/src";
import { IconCheck, IconPlus, IconRotate } from "../icons";
import { paymentMethodLabel } from "../../../../packages/domain/src";
import { EmptyState, ErrorLine, PageHead, StatusBadge, SyncBadge, errorMessage, money, parseCents, type PageContext } from "../ui";

const methods = ["PIX", "DINHEIRO", "CARTAO_DEBITO", "CARTAO_CREDITO"] as const;

export function FinancePage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [accounts, setAccounts] = useState<LocalFinancialAccountRow[]>([]);
  const [payments, setPayments] = useState<Map<string, LocalPaymentRow[]>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ type: "RECEIVABLE", description: "", amount: "", dueDate: "" });
  const [method, setMethod] = useState<string>("PIX");

  const refresh = useCallback(async () => {
    const rows = await listLocalFinancialAccounts(db, ctx.organizationId);
    setAccounts(rows);
    const map = new Map<string, LocalPaymentRow[]>();
    for (const account of rows) map.set(account.id, await listLocalPayments(db, ctx.organizationId, account.id));
    setPayments(map);
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  const act = (fn: () => Promise<unknown>) => fn().then(() => { setError(null); return refresh(); }).then(onChanged).catch((e: unknown) => setError(errorMessage(e)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    await act(() => createLocalFinancialAccount(db, { organizationId: ctx.organizationId, type: form.type as "RECEIVABLE" | "PAYABLE", description: form.description.trim(), amountCents: parseCents(form.amount), dueDate: form.dueDate, userId: ctx.userId }, { deviceId: ctx.deviceId }));
    setForm({ type: form.type, description: "", amount: "", dueDate: "" });
  }

  const openReceivable = accounts.filter((a) => a.type === "RECEIVABLE" && a.status === "OPEN").reduce((s, a) => s + a.amount_cents, 0);
  const openPayable = accounts.filter((a) => a.type === "PAYABLE" && a.status === "OPEN").reduce((s, a) => s + a.amount_cents, 0);
  const paid = accounts.filter((a) => a.status === "PAID").reduce((s, a) => s + a.amount_cents, 0);

  return (
    <>
      <PageHead title="Financeiro" subtitle="Pagamento é evento imutável — correção só por estorno, nunca exclusão" />

      <div className="grid grid-auto stagger mb">
        <div className="card card-pad kpi"><span className="kpi-label">A receber em aberto</span><span className="kpi-value is-accent num">{money(openReceivable)}</span><span className="kpi-foot">{accounts.filter((a) => a.type === "RECEIVABLE" && a.status === "OPEN").length} conta(s)</span></div>
        <div className="card card-pad kpi"><span className="kpi-label">A pagar em aberto</span><span className="kpi-value num">{money(openPayable)}</span><span className="kpi-foot">{accounts.filter((a) => a.type === "PAYABLE" && a.status === "OPEN").length} conta(s)</span></div>
        <div className="card card-pad kpi"><span className="kpi-label">Já liquidado</span><span className="kpi-value is-ok num">{money(paid)}</span><span className="kpi-foot">contas marcadas como pagas</span></div>
      </div>

      <form className="card card-pad form-bar mb" onSubmit={submit}>
        <select className="select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
          <option value="RECEIVABLE">A receber</option><option value="PAYABLE">A pagar</option>
        </select>
        <input className="input input-grow" placeholder="Descrição" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <input className="input input-w-md" placeholder="Valor (R$)" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        <input className="input input-w-md" type="date" required value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
        <button className="btn btn-primary" type="submit"><IconPlus size={15} /> Criar conta</button>
        <span className="spacer" />
        <span className="mute-2" style={{ fontSize: 11.5 }}>Receber com</span>
        <select className="select input-w-md" value={method} onChange={(e) => setMethod(e.target.value)}>
          {methods.map((m) => <option key={m} value={m}>{paymentMethodLabel(m)}</option>)}
        </select>
      </form>

      <div className="card">
        <div className="card-head"><h3>Contas</h3><span className="badge badge-mute">{accounts.length}</span></div>
        <ErrorLine>{error}</ErrorLine>
        {accounts.length === 0 ? (
          <EmptyState title="Nenhuma conta lançada" hint="Aprovar um orçamento também gera a conta a receber automaticamente." />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Descrição</th><th>Tipo</th><th className="t-right">Valor</th><th>Vencimento</th><th>Status</th><th>Sinc.</th><th /></tr></thead>
              <tbody>
                {accounts.map((a) => {
                  const list = payments.get(a.id) ?? [];
                  const active = list.filter((p) => !p.reverses_payment_id && !list.some((r) => r.reverses_payment_id === p.id));
                  return (
                    <tr key={a.id}>
                      <td className="t-strong">{a.description}</td>
                      <td><span className={`badge ${a.type === "RECEIVABLE" ? "badge-info" : "badge-mute"}`}>{a.type === "RECEIVABLE" ? "a receber" : "a pagar"}</span></td>
                      <td className="t-right num t-strong">{money(a.amount_cents)}</td>
                      <td className="num muted">{a.due_date.slice(0, 10).split("-").reverse().join("/")}</td>
                      <td><StatusBadge status={a.status} /></td>
                      <td><SyncBadge status={a.sync_status} /></td>
                      <td>
                        <div className="cell-actions">
                          {a.status === "OPEN" && (
                            <button className="btn btn-primary btn-sm" onClick={() => void act(() => receiveLocalPayment(db, { organizationId: ctx.organizationId, accountId: a.id, amountCents: a.amount_cents, method, userId: ctx.userId }, { deviceId: ctx.deviceId }))}>
                              <IconCheck size={13} /> Receber
                            </button>
                          )}
                          {a.status === "PAID" && active[0] && (
                            <button className="btn btn-danger btn-sm" onClick={() => void act(() => reverseLocalPayment(db, { organizationId: ctx.organizationId, paymentId: active[0].id, userId: ctx.userId, note: "Estorno pelo operador" }, { deviceId: ctx.deviceId }))}>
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
