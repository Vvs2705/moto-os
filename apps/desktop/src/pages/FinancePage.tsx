import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  createLocalFinancialAccount, listLocalFinancialAccounts, listLocalPayments, receiveLocalPayment, reverseLocalPayment,
  type LocalDbExecutor, type LocalFinancialAccountRow, type LocalPaymentRow,
} from "../../../../packages/database-local/src";
import { errorMessage, money, parseCents, styles, type PageContext } from "../ui";

export function FinancePage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [accounts, setAccounts] = useState<LocalFinancialAccountRow[]>([]);
  const [payments, setPayments] = useState<Map<string, LocalPaymentRow[]>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ type: "RECEIVABLE", description: "", amount: "", dueDate: "" });
  const [method, setMethod] = useState("PIX");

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

  return (
    <>
      <h2>Financeiro</h2>
      <form onSubmit={submit} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        <select style={styles.input} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
          <option value="RECEIVABLE">A receber</option><option value="PAYABLE">A pagar</option>
        </select>
        <input style={{ ...styles.input, minWidth: 200 }} placeholder="Descrição" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <input style={styles.input} placeholder="Valor (R$)" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        <input style={styles.input} type="date" required value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
        <button style={styles.button} type="submit">Criar conta</button>
        <select style={styles.input} value={method} onChange={(e) => setMethod(e.target.value)}>
          {["PIX", "DINHEIRO", "CARTAO_DEBITO", "CARTAO_CREDITO"].map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </form>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      <table style={styles.table}>
        <thead><tr><th align="left">Descrição</th><th align="left">Tipo</th><th align="right">Valor</th><th align="left">Vencimento</th><th align="left">Status</th><th align="left">Sync</th><th /></tr></thead>
        <tbody>
          {accounts.map((a) => {
            const paid = (payments.get(a.id) ?? []).filter((p) => !p.reverses_payment_id && !(payments.get(a.id) ?? []).some((r) => r.reverses_payment_id === p.id));
            return (
              <tr key={a.id} style={styles.row}>
                <td>{a.description}</td><td>{a.type === "RECEIVABLE" ? "A receber" : "A pagar"}</td><td align="right">{money(a.amount_cents)}</td>
                <td>{a.due_date.slice(0, 10)}</td><td>{a.status}</td><td><small>[{a.sync_status}]</small></td>
                <td>
                  {a.status === "OPEN" && <button style={styles.secondary} onClick={() => void act(() => receiveLocalPayment(db, { organizationId: ctx.organizationId, accountId: a.id, amountCents: a.amount_cents, method, userId: ctx.userId }, { deviceId: ctx.deviceId }))}>Receber</button>}
                  {a.status === "PAID" && paid[0] && <button style={styles.secondary} onClick={() => void act(() => reverseLocalPayment(db, { organizationId: ctx.organizationId, paymentId: paid[0].id, userId: ctx.userId, note: "Estorno pelo operador" }, { deviceId: ctx.deviceId }))}>Estornar</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
