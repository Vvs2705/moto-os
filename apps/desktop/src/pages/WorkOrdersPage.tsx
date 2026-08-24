import { useCallback, useEffect, useState, type FormEvent } from "react";
import { reopenableWorkOrderStatuses, workOrderTransitions } from "../../../../packages/domain/src";
import {
  changeLocalWorkOrderStatus, consumeLocalStockForWorkOrder, createLocalChecklistEntry, createLocalWorkOrder, listLocalChecklistEntries, reopenLocalWorkOrder,
  listLocalCustomers, listLocalMedia, listLocalProducts, listLocalVehicles, listLocalWorkOrderHistory, listLocalWorkOrders,
  type LocalCustomerRow, type LocalDbExecutor, type LocalMediaRow, type LocalProductRow, type LocalVehicleRow, type LocalWorkOrderHistoryRow, type LocalWorkOrderRow,
} from "../../../../packages/database-local/src";
import { saveLocalFile } from "../files";
import { IconCamera, IconCheck, IconPlus, IconRotate, IconWrench } from "../icons";
import { EmptyState, ErrorLine, PageHead, StatusBadge, SyncBadge, errorMessage, money, parseThousandths, type PageContext } from "../ui";

const checklistKeys = ["combustivel", "quilometragem", "chave", "retrovisores", "manetes", "carenagem", "banco", "farol", "setas", "lanterna", "pneus", "rodas", "escapamento", "placa", "riscos", "trincas"] as const;

// Sequência "feliz" para desenhar o trilho de progresso da OS.
const rail = ["OPEN", "DIAGNOSIS", "QUOTE", "APPROVED", "IN_PROGRESS", "QUALITY_CHECK", "COMPLETED", "READY", "DELIVERED"] as const;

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
  const open = orders.filter((o) => !["DELIVERED", "CANCELED"].includes(o.status)).length;
  const inShop = orders.filter((o) => ["IN_PROGRESS", "QUALITY_CHECK", "WAITING_PARTS"].includes(o.status)).length;

  return (
    <>
      <PageHead title="Ordens de serviço" subtitle="Transições bloqueadas pela máquina de estados do domínio — não só pela tela" />

      <div className="grid grid-auto stagger mb">
        <div className="card card-pad kpi"><span className="kpi-label">Em aberto</span><span className="kpi-value is-accent">{open}</span><span className="kpi-foot">ainda não entregues</span></div>
        <div className="card card-pad kpi"><span className="kpi-label">Na bancada</span><span className="kpi-value">{inShop}</span><span className="kpi-foot">em serviço, QC ou aguardando peça</span></div>
        <div className="card card-pad kpi"><span className="kpi-label">Total</span><span className="kpi-value">{orders.length}</span><span className="kpi-foot">histórico neste dispositivo</span></div>
      </div>

      <form className="card card-pad form-bar mb" onSubmit={submit}>
        <select className="select" required value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value, vehicleId: "" })}>
          <option value="">Cliente…</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="select" required value={form.vehicleId} onChange={(e) => setForm({ ...form, vehicleId: e.target.value })}>
          <option value="">Moto…</option>
          {vehicles.filter((v) => v.customer_id === form.customerId).map((v) => <option key={v.id} value={v.id}>{v.brand} {v.model} {v.plate ?? ""}</option>)}
        </select>
        <input className="input input-w-sm" placeholder="KM entrada" type="number" required value={form.entryKm} onChange={(e) => setForm({ ...form, entryKm: e.target.value })} />
        <input className="input input-grow" placeholder="Reclamação do cliente" value={form.complaint} onChange={(e) => setForm({ ...form, complaint: e.target.value })} />
        <button className="btn btn-primary" type="submit"><IconPlus size={15} /> Abrir OS</button>
      </form>

      <div className="card">
        <div className="card-head"><h3>Ordens</h3><span className="badge badge-mute">{orders.length}</span></div>
        <ErrorLine>{error}</ErrorLine>
        {orders.length === 0 ? (
          <EmptyState title="Nenhuma OS aberta" hint="Abra a primeira ordem de serviço acima." />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Número</th><th>Cliente</th><th>Status</th><th className="t-right">Total</th><th>Sync</th><th /></tr></thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} style={o.id === selectedId ? { background: "var(--accent-wash)" } : undefined}>
                    <td className="t-strong num">{o.number}</td>
                    <td className="muted">{customerName(o.customer_id)}</td>
                    <td><StatusBadge status={o.status} /></td>
                    <td className="t-right num t-strong">{money(o.total_cents)}</td>
                    <td><SyncBadge status={o.sync_status} /></td>
                    <td><div className="cell-actions"><button className="btn btn-ghost btn-sm" onClick={() => setSelectedId(o.id === selectedId ? null : o.id)}>{o.id === selectedId ? "Fechar" : "Detalhes"}</button></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && <WorkOrderDetail key={selected.id} db={db} ctx={ctx} order={selected} customerName={customerName(selected.customer_id)} onChanged={() => { void refresh(); onChanged(); }} />}
    </>
  );
}

function WorkOrderDetail({ db, ctx, order, customerName, onChanged }: { db: LocalDbExecutor; ctx: PageContext; order: LocalWorkOrderRow; customerName: string; onChanged: () => void }) {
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
  const currentIndex = rail.indexOf(order.status as (typeof rail)[number]);

  return (
    <section className="card mt anim-pop">
      <div className="card-head">
        <div className="row">
          <IconWrench size={16} />
          <h3>{order.number}</h3>
          <span className="mute-2">·</span>
          <span className="muted">{customerName}</span>
          <StatusBadge status={order.status} />
        </div>
        <span className="num t-strong" style={{ fontSize: 17 }}>{money(order.total_cents)}</span>
      </div>

      <div className="card-pad col" style={{ gap: 18 }}>
        <div className="rail">
          {rail.map((s, i) => (
            <span key={s} className="row" style={{ gap: 5 }}>
              <span className={`rail-step ${order.status === s ? "is-now" : currentIndex > i ? "is-done" : ""}`}>{s}</span>
              {i < rail.length - 1 && <span className="rail-sep">→</span>}
            </span>
          ))}
        </div>

        <ErrorLine>{error}</ErrorLine>

        <div>
          <h4 className="mb">Mover status</h4>
          <div className="btn-row">
            {workOrderTransitions[order.status].length === 0 && <span className="mute-2" style={{ fontSize: 12.5 }}>Estado final — sem transições disponíveis.</span>}
            {workOrderTransitions[order.status].map((to) => (
              <button key={to} className={`btn ${to === "CANCELED" ? "btn-danger" : "btn-ghost"} btn-sm`} onClick={() => void act(() => changeLocalWorkOrderStatus(db, { organizationId: ctx.organizationId, workOrderId: order.id, to, userId: ctx.userId }, { deviceId: ctx.deviceId }))}>
                → {to}
              </button>
            ))}
          </div>
        </div>

        {reopenableWorkOrderStatuses.includes(order.status) && (
          <div className="panel panel-danger">
            <h4 className="mb" style={{ color: "var(--danger)" }}>Reabertura auditada</h4>
            <div className="form-bar">
              <input className="input input-grow" placeholder="Motivo da reabertura (obrigatório)" value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
              <button className="btn btn-danger" onClick={() => void act(async () => { await reopenLocalWorkOrder(db, { organizationId: ctx.organizationId, workOrderId: order.id, userId: ctx.userId, reason: reopenReason }, { deviceId: ctx.deviceId }); setReopenReason(""); })}>
                <IconRotate size={14} /> Reabrir OS
              </button>
            </div>
            <p className="mute-2" style={{ fontSize: 11.5, marginTop: 7 }}>OS finalizada só muda com motivo registrado — fica no histórico e na auditoria.</p>
          </div>
        )}

        <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <div className="panel col">
            <h4>Consumir peça do estoque</h4>
            <div className="form-bar">
              <select className="select input-grow" value={consume.productId} onChange={(e) => setConsume({ ...consume, productId: e.target.value })}>
                <option value="">Produto…</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
              </select>
              <input className="input input-w-sm" value={consume.quantity} onChange={(e) => setConsume({ ...consume, quantity: e.target.value })} />
              <button className="btn btn-ghost" disabled={!consume.productId} onClick={() => void act(() => consumeLocalStockForWorkOrder(db, { organizationId: ctx.organizationId, productId: consume.productId, workOrderId: order.id, quantityThousandths: parseThousandths(consume.quantity), userId: ctx.userId }, { deviceId: ctx.deviceId }))}>
                Consumir
              </button>
            </div>
          </div>

          <div className="panel col">
            <h4>Fotos e anexos</h4>
            <label className="file-drop row">
              <IconCamera size={16} />
              <span>Anexar foto da moto (fica no computador e sobe depois)</span>
              <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" style={{ display: "none" }}
                onChange={(e) => { const file = e.target.files?.[0]; if (file) void act(() => saveLocalFile(db, { organizationId: ctx.organizationId, entityType: "WorkOrder", entityId: order.id, category: "ENTRADA", userId: ctx.userId, file }, { deviceId: ctx.deviceId })); }} />
            </label>
            {media.length === 0 ? <span className="mute-2" style={{ fontSize: 12 }}>Nenhum anexo.</span> : (
              <div className="row">
                {media.map((m) => (
                  <span key={m.id} className={`badge ${m.upload_status === "UPLOADED" ? "badge-ok" : m.upload_status === "ERROR" ? "badge-error" : "badge-pending"}`}>{m.original_name}</span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="panel col">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h4>Checklist de entrada</h4>
            <span className="badge badge-mute">{checklists.length} registrado{checklists.length === 1 ? "" : "s"}</span>
          </div>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
            {checklistKeys.map((key) => (
              <label key={key} className="row" style={{ gap: 7, flexWrap: "nowrap" }}>
                <span className="mute-2" style={{ fontSize: 11.5, width: 92, textTransform: "capitalize" }}>{key}</span>
                <select className="select" style={{ flex: 1 }} value={checklist[key] ?? "NA"} onChange={(e) => setChecklist({ ...checklist, [key]: e.target.value })}>
                  <option value="NA">NA</option><option value="OK">OK</option><option value="AVARIADO">Avariado</option>
                </select>
              </label>
            ))}
          </div>
          <div className="form-bar">
            <input className="input input-grow" placeholder="Assinado por (nome do cliente)" value={signedName} onChange={(e) => setSignedName(e.target.value)} />
            <button className="btn btn-primary" onClick={() => void act(() => createLocalChecklistEntry(db, { organizationId: ctx.organizationId, workOrderId: order.id, userId: ctx.userId, payload: Object.fromEntries(checklistKeys.map((k) => [k, checklist[k] ?? "NA"])), signedName: signedName.trim() || null }, { deviceId: ctx.deviceId }))}>
              <IconCheck size={15} /> Registrar checklist
            </button>
          </div>
        </div>

        <div>
          <h4 className="mb">Histórico</h4>
          <ul className="timeline">
            {[...history].reverse().map((h) => (
              <li key={h.id}>
                <div className="timeline-time">{new Date(h.created_at).toLocaleString("pt-BR")}</div>
                <div className="timeline-text">{h.from_status ?? "abertura"} <span className="mute-2">→</span> <strong>{h.to_status}</strong>{h.note ? ` · ${h.note}` : ""}</div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
