import { useCallback, useEffect, useState, type FormEvent } from "react";
import { reopenableWorkOrderStatuses, workOrderTransitions } from "../../../../packages/domain/src";
import {
  changeLocalWorkOrderStatus, consumeLocalStockForWorkOrder, createLocalChecklistEntry, createLocalWorkOrder, listLocalChecklistEntries, reopenLocalWorkOrder,
  listLocalCustomers, listLocalMedia, listLocalProducts, listLocalVehicles, listLocalWorkOrderHistory, listLocalWorkOrders,
  type LocalCustomerRow, type LocalDbExecutor, type LocalMediaRow, type LocalProductRow, type LocalVehicleRow, type LocalWorkOrderHistoryRow, type LocalWorkOrderRow,
} from "../../../../packages/database-local/src";
import { saveLocalFile } from "../files";
import { errorMessage, money, parseThousandths, styles, type PageContext } from "../ui";

const checklistKeys = ["combustivel", "quilometragem", "chave", "retrovisores", "manetes", "carenagem", "banco", "farol", "setas", "lanterna", "pneus", "rodas", "escapamento", "placa", "riscos", "trincas"] as const;

export function WorkOrdersPage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [customers, setCustomers] = useState<LocalCustomerRow[]>([]);
  const [vehicles, setVehicles] = useState<LocalVehicleRow[]>([]);
  const [orders, setOrders] = useState<LocalWorkOrderRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ customerId: "", vehicleId: "", entryKm: "", complaint: "" });

  const refresh = useCallback(async () => {
    setCustomers(await listLocalCustomers(db, ctx.organizationId));
    setVehicles(await listLocalVehicles(db, ctx.organizationId));
    setOrders(await listLocalWorkOrders(db, ctx.organizationId));
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await createLocalWorkOrder(db, { organizationId: ctx.organizationId, customerId: form.customerId, vehicleId: form.vehicleId, entryKm: Number(form.entryKm) || 0, complaint: form.complaint.trim() || null, userId: ctx.userId }, { deviceId: ctx.deviceId });
      setForm({ customerId: "", vehicleId: "", entryKm: "", complaint: "" });
      setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const customerName = (id: string) => customers.find((c) => c.id === id)?.name ?? id.slice(0, 8);
  const selected = orders.find((o) => o.id === selectedId) ?? null;

  return (
    <>
      <h2>Ordens de serviço</h2>
      <form onSubmit={submit} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        <select style={styles.input} required value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value, vehicleId: "" })}>
          <option value="">Cliente…</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select style={styles.input} required value={form.vehicleId} onChange={(e) => setForm({ ...form, vehicleId: e.target.value })}>
          <option value="">Moto…</option>
          {vehicles.filter((v) => v.customer_id === form.customerId).map((v) => <option key={v.id} value={v.id}>{v.brand} {v.model} {v.plate ?? ""}</option>)}
        </select>
        <input style={styles.input} placeholder="KM entrada" type="number" required value={form.entryKm} onChange={(e) => setForm({ ...form, entryKm: e.target.value })} />
        <input style={{ ...styles.input, minWidth: 220 }} placeholder="Reclamação" value={form.complaint} onChange={(e) => setForm({ ...form, complaint: e.target.value })} />
        <button style={styles.button} type="submit">Abrir OS</button>
      </form>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      <table style={styles.table}>
        <thead><tr><th align="left">Número</th><th align="left">Cliente</th><th align="left">Status</th><th align="right">Total</th><th align="left">Sync</th><th /></tr></thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id} style={styles.row}>
              <td>{o.number}</td><td>{customerName(o.customer_id)}</td><td>{o.status}</td><td align="right">{money(o.total_cents)}</td><td><small>[{o.sync_status}]</small></td>
              <td><button style={styles.secondary} onClick={() => setSelectedId(o.id === selectedId ? null : o.id)}>{o.id === selectedId ? "Fechar" : "Detalhes"}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {selected && <WorkOrderDetail key={selected.id} db={db} ctx={ctx} order={selected} onChanged={() => { void refresh(); onChanged(); }} />}
    </>
  );
}

function WorkOrderDetail({ db, ctx, order, onChanged }: { db: LocalDbExecutor; ctx: PageContext; order: LocalWorkOrderRow; onChanged: () => void }) {
  const [history, setHistory] = useState<LocalWorkOrderHistoryRow[]>([]);
  const [checklists, setChecklists] = useState<Awaited<ReturnType<typeof listLocalChecklistEntries>>>([]);
  const [media, setMedia] = useState<LocalMediaRow[]>([]);
  const [products, setProducts] = useState<LocalProductRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [consume, setConsume] = useState({ productId: "", quantity: "1" });
  const [checklist, setChecklist] = useState<Record<string, string>>({});
  const [signedName, setSignedName] = useState("");
  const [reopenReason, setReopenReason] = useState("");

  const refresh = useCallback(async () => {
    setHistory(await listLocalWorkOrderHistory(db, ctx.organizationId, order.id));
    setChecklists(await listLocalChecklistEntries(db, ctx.organizationId, order.id));
    setMedia(await listLocalMedia(db, ctx.organizationId, "WorkOrder", order.id));
    setProducts(await listLocalProducts(db, ctx.organizationId));
  }, [db, ctx.organizationId, order.id]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  const act = (fn: () => Promise<unknown>) => fn().then(() => { setError(null); return refresh(); }).then(onChanged).catch((e: unknown) => setError(errorMessage(e)));

  return (
    <section style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 16, marginTop: 16 }}>
      <h3>{order.number} — {order.status}</h3>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      <p>
        {workOrderTransitions[order.status].map((to) => (
          <button key={to} style={{ ...styles.secondary, marginRight: 8 }} onClick={() => void act(() => changeLocalWorkOrderStatus(db, { organizationId: ctx.organizationId, workOrderId: order.id, to, userId: ctx.userId }, { deviceId: ctx.deviceId }))}>
            → {to}
          </button>
        ))}
      </p>
      {reopenableWorkOrderStatuses.includes(order.status) && (
        <div style={{ display: "flex", gap: 8, background: "#fef2f2", padding: 8, borderRadius: 4 }}>
          <input style={{ ...styles.input, minWidth: 280 }} placeholder="Motivo da reabertura (obrigatório)" value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
          <button style={styles.secondary} onClick={() => void act(async () => { await reopenLocalWorkOrder(db, { organizationId: ctx.organizationId, workOrderId: order.id, userId: ctx.userId, reason: reopenReason }, { deviceId: ctx.deviceId }); setReopenReason(""); })}>
            Reabrir OS
          </button>
        </div>
      )}
      <h4>Consumir peça</h4>
      <div style={{ display: "flex", gap: 8 }}>
        <select style={styles.input} value={consume.productId} onChange={(e) => setConsume({ ...consume, productId: e.target.value })}>
          <option value="">Produto…</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
        </select>
        <input style={{ ...styles.input, width: 90 }} value={consume.quantity} onChange={(e) => setConsume({ ...consume, quantity: e.target.value })} />
        <button style={styles.secondary} disabled={!consume.productId} onClick={() => void act(() => consumeLocalStockForWorkOrder(db, { organizationId: ctx.organizationId, productId: consume.productId, workOrderId: order.id, quantityThousandths: parseThousandths(consume.quantity), userId: ctx.userId }, { deviceId: ctx.deviceId }))}>
          Consumir
        </button>
      </div>
      <h4>Fotos</h4>
      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => { const file = e.target.files?.[0]; if (file) void act(() => saveLocalFile(db, { organizationId: ctx.organizationId, entityType: "WorkOrder", entityId: order.id, category: "ENTRADA", userId: ctx.userId, file }, { deviceId: ctx.deviceId })); }} />
      <ul>{media.map((m) => <li key={m.id}><small>{m.original_name} [{m.upload_status}]</small></li>)}</ul>
      <h4>Checklist de entrada ({checklists.length} registrado{checklists.length === 1 ? "" : "s"})</h4>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 4, maxWidth: 720 }}>
        {checklistKeys.map((key) => (
          <label key={key} style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <span style={{ width: 110 }}>{key}</span>
            <select style={styles.input} value={checklist[key] ?? "NA"} onChange={(e) => setChecklist({ ...checklist, [key]: e.target.value })}>
              <option value="NA">NA</option><option value="OK">OK</option><option value="AVARIADO">AVARIADO</option>
            </select>
          </label>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <input style={styles.input} placeholder="Assinado por" value={signedName} onChange={(e) => setSignedName(e.target.value)} />
        <button style={styles.secondary} onClick={() => void act(() => createLocalChecklistEntry(db, { organizationId: ctx.organizationId, workOrderId: order.id, userId: ctx.userId, payload: Object.fromEntries(checklistKeys.map((k) => [k, checklist[k] ?? "NA"])), signedName: signedName.trim() || null }, { deviceId: ctx.deviceId }))}>
          Registrar checklist
        </button>
      </div>
      <h4>Histórico</h4>
      <ul>{history.map((h) => <li key={h.id}><small>{new Date(h.created_at).toLocaleString()} — {h.from_status ?? "•"} → {h.to_status}{h.note ? ` (${h.note})` : ""}</small></li>)}</ul>
    </section>
  );
}
