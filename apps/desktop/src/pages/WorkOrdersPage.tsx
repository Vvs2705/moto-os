import { useCallback, useEffect, useState, type FormEvent } from "react";
import { reopenableWorkOrderStatuses, statusLabel, whatsappLink, whatsappMessageFor, whatsappShareLink, workOrderTransitions } from "../../../../packages/domain/src";
import { invoke } from "@tauri-apps/api/core";
import {
  changeLocalWorkOrderStatus, consumeLocalStockForWorkOrder, createLocalChecklistEntry, createLocalWorkOrder, listLocalChecklistEntries,
  listLocalCustomers, listLocalMedia, listLocalProducts, listLocalVehicles, listLocalWorkOrderHistory, listLocalWorkOrders,
  listLocalWorkOrdersByVehicle, reopenLocalWorkOrder, updateLocalWorkOrderNotes,
  type LocalCustomerRow, type LocalDbExecutor, type LocalMediaRow, type LocalProductRow, type LocalVehicleRow,
  type LocalWorkOrderHistoryRow, type LocalWorkOrderRow,
} from "../../../../packages/database-local/src";
import { saveLocalFile } from "../files";
import { IconCamera, IconCheck, IconGrid, IconList, IconNote, IconPlus, IconPrinter, IconRotate, IconWrench } from "../icons";
import { EmptyState, ErrorLine, PageHead, StatusBadge, SyncBadge, decimalInput, errorMessage, money, parseThousandths, type PageContext } from "../ui";
import { Receipt, type ReceiptData } from "./Receipt";

const checklistKeys = ["combustivel", "quilometragem", "chave", "retrovisores", "manetes", "carenagem", "banco", "farol", "setas", "lanterna", "pneus", "rodas", "escapamento", "placa", "riscos", "trincas"] as const;
const rail = ["OPEN", "DIAGNOSIS", "QUOTE", "APPROVED", "IN_PROGRESS", "QUALITY_CHECK", "COMPLETED", "READY", "DELIVERED"] as const;

/** Colunas do quadro. Cada uma agrupa os estados que, para a bancada, significam a mesma coisa. */
// Cada etapa é uma aba. A última é o histórico das já entregues/canceladas — separado das ativas
// para o quadro não virar uma lista gigante.
const boardColumns = [
  { name: "Recebida", statuses: ["OPEN", "DIAGNOSIS"] },
  { name: "Orçamento", statuses: ["QUOTE", "WAITING_APPROVAL"] },
  { name: "Em serviço", statuses: ["APPROVED", "WAITING_PARTS", "IN_PROGRESS", "PAUSED"] },
  { name: "Qualidade", statuses: ["QUALITY_CHECK", "COMPLETED"] },
  { name: "Pronta", statuses: ["READY"] },
  { name: "Concluídas", statuses: ["DELIVERED", "CANCELED"] },
] as const;

// Cor semântica na borda do card — mesma leitura das badges de status, para bater o olho e saber a
// etapa sem ler o texto. Alinhado com o mapa de StatusBadge.
function statusAccent(status: string): string {
  if (["APPROVED", "IN_PROGRESS"].includes(status)) return "os-card--accent";
  if (["WAITING_APPROVAL", "WAITING_PARTS", "PAUSED"].includes(status)) return "os-card--warn";
  if (["COMPLETED", "READY", "DELIVERED"].includes(status)) return "os-card--ok";
  if (status === "CANCELED") return "os-card--danger";
  return "os-card--info"; // OPEN, DIAGNOSIS, QUOTE, QUALITY_CHECK
}

export function WorkOrdersPage({
  db, ctx, version, shopName, portalUrl, onChanged,
}: { db: LocalDbExecutor; ctx: PageContext; version: number; shopName: string; portalUrl: string; onChanged: () => void }) {
  const [customers, setCustomers] = useState<LocalCustomerRow[]>([]);
  const [vehicles, setVehicles] = useState<LocalVehicleRow[]>([]);
  const [orders, setOrders] = useState<LocalWorkOrderRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<"board" | "list">("board");
  const [activeTab, setActiveTab] = useState<string>("Em serviço");
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ customerId: "", vehicleId: "", entryKm: "", complaint: "" });

  const refresh = useCallback(async () => {
    setCustomers(await listLocalCustomers(db, ctx.organizationId));
    setVehicles(await listLocalVehicles(db, ctx.organizationId));
    setOrders(await listLocalWorkOrders(db, ctx.organizationId));
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh, version]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      // toda OS nasce vinculada a cliente e moto — o formulário não deixa enviar sem os dois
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
  const vehicleOf = (id: string) => vehicles.find((v) => v.id === id);
  const selected = orders.find((o) => o.id === selectedId) ?? null;

  return (
    <>
      <PageHead
        title="Ordens de serviço"
        subtitle="Transições bloqueadas pela máquina de estados do domínio — não só pela tela"
        actions={
          <>
            <button className={`btn btn-sm ${view === "board" ? "btn-primary" : "btn-ghost"}`} onClick={() => setView("board")}><IconGrid size={13} /> Quadro</button>
            <button className={`btn btn-sm ${view === "list" ? "btn-primary" : "btn-ghost"}`} onClick={() => setView("list")}><IconList size={13} /> Lista</button>
          </>
        }
      />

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
        <input className="input input-grow" placeholder="Relato do cliente" value={form.complaint} onChange={(e) => setForm({ ...form, complaint: e.target.value })} />
        <button className="btn btn-primary" type="submit"><IconPlus size={15} /> Abrir OS</button>
      </form>

      <ErrorLine>{error}</ErrorLine>

      {view === "board" ? (
        <div>
          <div className="os-tabs" role="tablist">
            {boardColumns.map((col) => {
              const count = orders.filter((o) => (col.statuses as readonly string[]).includes(o.status)).length;
              return (
                <button
                  key={col.name}
                  role="tab"
                  aria-selected={activeTab === col.name}
                  className={`os-tab ${activeTab === col.name ? "is-active" : ""}`}
                  onClick={() => setActiveTab(col.name)}
                >
                  {col.name}<span className="os-tab-count">{count}</span>
                </button>
              );
            })}
          </div>
          {(() => {
            const col = boardColumns.find((c) => c.name === activeTab) ?? boardColumns[0];
            const items = orders.filter((o) => (col.statuses as readonly string[]).includes(o.status));
            if (items.length === 0) {
              return <EmptyState title={`Nenhuma OS em "${col.name}"`} hint="As ordens aparecem aqui conforme avançam pelas etapas." />;
            }
            return (
              <div className="os-grid">
                {items.map((o) => (
                  <button
                    key={o.id}
                    className={`os-card ${statusAccent(o.status)} ${o.id === selectedId ? "is-selected" : ""}`}
                    onClick={() => setSelectedId(o.id === selectedId ? null : o.id)}
                  >
                    <div className="os-card-n">{o.number}</div>
                    <div className="os-card-c">{customerName(o.customer_id)} · {vehicleOf(o.vehicle_id)?.model ?? "moto"}</div>
                    <div className="os-card-f">
                      <span className="num">{money(o.total_cents)}</span>
                      <StatusBadge status={o.status} />
                    </div>
                  </button>
                ))}
              </div>
            );
          })()}
        </div>
      ) : (
        <div className="card">
          <div className="card-head"><h3>Todas as ordens</h3><span className="badge badge-mute">{orders.length}</span></div>
          {orders.length === 0 ? (
            <EmptyState title="Nenhuma OS aberta" hint="Abra a primeira ordem de serviço acima." />
          ) : (
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Número</th><th>Cliente</th><th>Moto</th><th>Status</th><th className="t-right">Total</th><th>Sinc.</th><th /></tr></thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id} style={o.id === selectedId ? { background: "var(--accent-wash)" } : undefined}>
                      <td className="t-strong num">{o.number}</td>
                      <td>{customerName(o.customer_id)}</td>
                      <td className="muted">{vehicleOf(o.vehicle_id) ? `${vehicleOf(o.vehicle_id)!.brand} ${vehicleOf(o.vehicle_id)!.model}` : "—"}</td>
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
      )}

      {selected && (
        <WorkOrderDetail
          key={selected.id}
          db={db}
          ctx={ctx}
          order={selected}
          customer={customers.find((c) => c.id === selected.customer_id)}
          vehicle={vehicleOf(selected.vehicle_id)}
          shopName={shopName}
          portalUrl={portalUrl}
          onChanged={() => { void refresh(); onChanged(); }}
        />
      )}
    </>
  );
}

function WorkOrderDetail({
  db, ctx, order, customer, vehicle, shopName, portalUrl, onChanged,
}: {
  db: LocalDbExecutor; ctx: PageContext; order: LocalWorkOrderRow;
  customer?: LocalCustomerRow; vehicle?: LocalVehicleRow; shopName: string; portalUrl: string; onChanged: () => void;
}) {
  const [history, setHistory] = useState<LocalWorkOrderHistoryRow[]>([]);
  const [checklists, setChecklists] = useState<Awaited<ReturnType<typeof listLocalChecklistEntries>>>([]);
  const [media, setMedia] = useState<LocalMediaRow[]>([]);
  const [products, setProducts] = useState<LocalProductRow[]>([]);
  const [vehicleHistory, setVehicleHistory] = useState<LocalWorkOrderRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [consume, setConsume] = useState({ productId: "", quantity: "1" });
  const [checklist, setChecklist] = useState<Record<string, string>>({});
  const [signedName, setSignedName] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const [notes, setNotes] = useState(order.mechanic_notes ?? "");
  const [mechanic, setMechanic] = useState(order.mechanic_name ?? "");
  const [notesSaved, setNotesSaved] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);

  const refresh = useCallback(async () => {
    setHistory(await listLocalWorkOrderHistory(db, ctx.organizationId, order.id));
    setChecklists(await listLocalChecklistEntries(db, ctx.organizationId, order.id));
    setMedia(await listLocalMedia(db, ctx.organizationId, "WorkOrder", order.id));
    setProducts(await listLocalProducts(db, ctx.organizationId));
    setVehicleHistory(await listLocalWorkOrdersByVehicle(db, ctx.organizationId, order.vehicle_id));
  }, [db, ctx.organizationId, order.id, order.vehicle_id]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  const act = (fn: () => Promise<unknown>) => fn().then(() => { setError(null); return refresh(); }).then(onChanged).catch((e: unknown) => setError(errorMessage(e)));
  const currentIndex = rail.indexOf(order.status as (typeof rail)[number]);
  const canPrint = ["COMPLETED", "READY", "DELIVERED"].includes(order.status);
  // O servidor só aceita consumo de peça com a OS em execução; aqui evitamos o evento rejeitado.
  const canConsume = ["APPROVED", "IN_PROGRESS", "PAUSED", "QUALITY_CHECK", "COMPLETED"].includes(order.status);
  // Recado pronto para o WhatsApp do cliente (wa.me): o mecânico revisa e envia do próprio aparelho.
  const waMessage = customer
    ? whatsappMessageFor(order.status, {
        customerName: customer.name, shopName, orderNumber: String(order.number), portalUrl,
        vehicle: vehicle ? `${vehicle.brand} ${vehicle.model}${vehicle.plate ? ` · ${vehicle.plate}` : ""}` : null,
      })
    : null;
  const waDirect = waMessage ? whatsappLink(customer?.whatsapp || customer?.phone, waMessage) : null;
  // Sem número cadastrado, abre o WhatsApp só com o texto e o mecânico escolhe o contato.
  const waHref = waDirect ?? (waMessage ? whatsappShareLink(waMessage) : null);
  const openWhatsapp = () => { if (waHref) void invoke("plugin:opener|open_url", { url: waHref }).catch((e: unknown) => setError(errorMessage(e))); };

  async function saveNotes() {
    await act(async () => {
      await updateLocalWorkOrderNotes(db, {
        organizationId: ctx.organizationId, workOrderId: order.id, baseVersion: order.version, userId: ctx.userId,
        mechanicNotes: notes.trim() || null, mechanicName: mechanic.trim() || null,
      }, { deviceId: ctx.deviceId });
      setNotesSaved(true);
      setTimeout(() => setNotesSaved(false), 2200);
    });
  }

  return (
    <>
      <section className="card mt anim-pop">
        <div className="card-head">
          <div className="row">
            <IconWrench size={16} />
            <h3>{order.number}</h3>
            <span className="mute-2">·</span>
            <span className="muted">{customer?.name ?? "cliente"}</span>
            {vehicle && <span className="badge badge-mute">{vehicle.brand} {vehicle.model}{vehicle.plate ? ` · ${vehicle.plate}` : ""}</span>}
            <StatusBadge status={order.status} />
          </div>
          <div className="row">
            {waHref && (
              <button
                className="btn btn-ghost btn-sm"
                title={waDirect ? "Abre o WhatsApp na conversa do cliente com o recado pronto. Você revisa e envia." : "Cliente sem WhatsApp cadastrado: abre o WhatsApp com o recado e você escolhe o contato."}
                onClick={openWhatsapp}
              >
                Avisar no WhatsApp{!waDirect && <span className="mute-2" style={{ fontSize: 10.5, marginLeft: 6 }}>escolher contato</span>}
              </button>
            )}
            {canPrint && customer && vehicle && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setReceipt({
                  order,
                  customerName: customer.name,
                  customerDocument: customer.document,
                  vehicle: { brand: vehicle.brand, model: vehicle.model, plate: vehicle.plate, modelYear: vehicle.model_year, currentKm: vehicle.current_km },
                  shopName,
                })}
              >
                <IconPrinter size={13} /> Comprovante
              </button>
            )}
            <span className="num t-strong" style={{ fontSize: 17 }}>{money(order.total_cents)}</span>
          </div>
        </div>

        <div className="card-pad col" style={{ gap: 18 }}>
          <div className="rail">
            {rail.map((s, i) => (
              <span key={s} className="row" style={{ gap: 5 }}>
                <span className={`rail-step ${order.status === s ? "is-now" : currentIndex > i ? "is-done" : ""}`}>{statusLabel(s)}</span>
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
                  → {statusLabel(to)}
                </button>
              ))}
            </div>
            {order.status === "QUALITY_CHECK" && <p className="mute-2 mt" style={{ fontSize: 11.5 }}>Ao concluir, as peças do orçamento saem do estoque automaticamente.</p>}
          </div>

          {/* Observação interna: fica no aparelho e sincroniza com o servidor, mas nunca é
              exposta no portal do cliente nem no comprovante impresso. */}
          <div className="private-note col">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h4 style={{ color: "var(--warn)" }}><IconNote size={13} /> Observação do mecânico — interna</h4>
              <span className="badge badge-pending">o cliente não vê</span>
            </div>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anotações da bancada: o que encontrou, o que recomendou, o que o cliente recusou, cuidados na próxima revisão…"
            />
            <div className="form-bar">
              <input className="input input-w-md" placeholder="Mecânico responsável" value={mechanic} onChange={(e) => setMechanic(e.target.value)} />
              <button className="btn btn-primary btn-sm" onClick={() => void saveNotes()}>
                {notesSaved ? <><IconCheck size={13} /> Salvo</> : "Salvar observação"}
              </button>
              <span className="mute-2" style={{ fontSize: 11 }}>O nome do mecânico sai no comprovante do cliente; a observação, não.</span>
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
              <h4>Consumir peça do estoque</h4>{!canConsume && <p className="mute-2" style={{ fontSize: 11.5 }}>Disponível quando a OS estiver aprovada ou em execução.</p>}
              <div className="form-bar">
                <select className="select input-grow" value={consume.productId} onChange={(e) => setConsume({ ...consume, productId: e.target.value })}>
                  <option value="">Produto…</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                </select>
                <input className="input input-w-sm" inputMode="decimal" value={consume.quantity} onChange={(e) => setConsume({ ...consume, quantity: decimalInput(e.target.value) })} />
                <button className="btn btn-ghost" disabled={!consume.productId || !canConsume} onClick={() => void act(() => consumeLocalStockForWorkOrder(db, { organizationId: ctx.organizationId, productId: consume.productId, workOrderId: order.id, quantityThousandths: parseThousandths(consume.quantity), userId: ctx.userId }, { deviceId: ctx.deviceId }))}>
                  Consumir
                </button>
              </div>
              <span className="mute-2" style={{ fontSize: 11 }}>Abatido do que foi planejado no orçamento — a conclusão não repete a baixa.</span>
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
            <span className="mute-2" style={{ fontSize: 11 }}>O checklist assinado é a defesa da oficina sobre avarias que já existiam na entrada.</span>
          </div>

          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div>
              <h4 className="mb">Histórico desta OS</h4>
              <ul className="timeline">
                {[...history].reverse().map((h) => (
                  <li key={h.id}>
                    <div className="timeline-time">{new Date(h.created_at).toLocaleString("pt-BR")}</div>
                    <div className="timeline-text">{h.from_status ? statusLabel(h.from_status) : "abertura"} <span className="mute-2">→</span> <strong>{statusLabel(h.to_status)}</strong>{h.note ? ` · ${h.note}` : ""}</div>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="mb">Histórico desta moto ({vehicleHistory.length})</h4>
              {vehicleHistory.length <= 1 ? (
                <p className="mute-2" style={{ fontSize: 12.5 }}>Primeira passagem desta moto pela oficina.</p>
              ) : (
                <table className="tbl">
                  <thead><tr><th>OS</th><th>Entrada</th><th>Status</th><th className="t-right">Total</th></tr></thead>
                  <tbody>
                    {vehicleHistory.map((o) => (
                      <tr key={o.id} style={o.id === order.id ? { background: "var(--accent-wash)" } : undefined}>
                        <td className="num">{o.number}</td>
                        <td className="num muted">{new Date(o.entry_at).toLocaleDateString("pt-BR")}</td>
                        <td><StatusBadge status={o.status} /></td>
                        <td className="t-right num">{money(o.total_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </section>

      {receipt && <Receipt db={db} ctx={ctx} data={receipt} onClose={() => setReceipt(null)} />}
    </>
  );
}
