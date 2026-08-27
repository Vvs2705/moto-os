import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  addLocalQuoteVersion, approveLocalQuote, createLocalQuote, listLocalCustomers, listLocalProducts, listLocalQuoteItems, listLocalQuotes, listLocalVehicles,
  type LocalCustomerRow, type LocalDbExecutor, type LocalProductRow, type LocalQuoteItemInput, type LocalQuoteItemRow, type LocalQuoteRow, type LocalVehicleRow,
} from "../../../../packages/database-local/src";
import { assertPartNatureAuthorization, isPartNature, partsRequiringAuthorization, type PartNature } from "../../../../packages/domain/src";
import { IconCheck, IconEdit, IconPlus, IconX } from "../icons";
import { EmptyState, ErrorLine, NatureSelect, PageHead, StatusBadge, SyncBadge, centsToInput, decimalInput, errorMessage, money, moneyMask, parseCents, parseThousandths, type PageContext } from "../ui";

type DraftItem = { id: string; type: LocalQuoteItemInput["type"]; description: string; productId: string; quantity: string; unitPrice: string; nature: PartNature };
const newItem = (): DraftItem => ({ id: globalThis.crypto.randomUUID(), type: "SERVICE", description: "", productId: "", quantity: "1", unitPrice: "", nature: "NOVA_ORIGINAL" });

export function QuotesPage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [customers, setCustomers] = useState<LocalCustomerRow[]>([]);
  const [vehicles, setVehicles] = useState<LocalVehicleRow[]>([]);
  const [products, setProducts] = useState<LocalProductRow[]>([]);
  const [quotes, setQuotes] = useState<LocalQuoteRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState("");
  const [revisingQuoteId, setRevisingQuoteId] = useState<string | null>(null);
  const [vehicleId, setVehicleId] = useState("");
  const [items, setItems] = useState<DraftItem[]>([newItem()]);
  // Aprovação de orçamento com peça não-original: exige autorização expressa antes de fechar (CDC art. 21/70).
  const [approving, setApproving] = useState<{ quoteId: string; authorization: string; items: LocalQuoteItemRow[] } | null>(null);

  const refresh = useCallback(async () => {
    setCustomers(await listLocalCustomers(db, ctx.organizationId));
    setVehicles(await listLocalVehicles(db, ctx.organizationId));
    setProducts(await listLocalProducts(db, ctx.organizationId));
    setQuotes(await listLocalQuotes(db, ctx.organizationId));
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  function updateItem(index: number, patch: Partial<DraftItem>) {
    setItems(items.map((item, i) => {
      if (i !== index) return item;
      const next = { ...item, ...patch };
      if (patch.productId) {
        const product = products.find((p) => p.id === patch.productId);
        if (product) {
          next.description = product.name;
          next.type = "PART";
          next.unitPrice = moneyMask(String(product.price_cents / 100));
          if (isPartNature(product.default_nature)) next.nature = product.default_nature;
        }
      }
      return next;
    }));
  }

  const draftTotal = items.reduce((sum, i) => {
    try { return sum + Math.round((parseThousandths(i.quantity) * parseCents(i.unitPrice)) / 1000); } catch { return sum; }
  }, 0);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const parsed: LocalQuoteItemInput[] = items.filter((i) => i.description.trim()).map((i) => ({
        type: i.type, description: i.description.trim(), productId: i.productId || null,
        quantityThousandths: parseThousandths(i.quantity), unitPriceCents: parseCents(i.unitPrice),
        nature: i.type === "PART" ? i.nature : undefined,
      }));
      if (revisingQuoteId) {
        await addLocalQuoteVersion(db, { organizationId: ctx.organizationId, quoteId: revisingQuoteId, userId: ctx.userId, items: parsed }, { deviceId: ctx.deviceId });
        setRevisingQuoteId(null);
      } else {
        await createLocalQuote(db, { organizationId: ctx.organizationId, customerId, vehicleId, userId: ctx.userId, items: parsed }, { deviceId: ctx.deviceId });
      }
      setItems([newItem()]);
      setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function doApprove(quoteId: string, partsAuthorization?: string) {
    await approveLocalQuote(db, { organizationId: ctx.organizationId, quoteId, userId: ctx.userId, channel: "PRESENCIAL", partsAuthorization }, { deviceId: ctx.deviceId });
    setApproving(null);
    setError(null);
    await refresh();
    onChanged();
  }

  // A OS aprovada congela os itens da versão corrente; a checagem de autorização é sobre eles, não sobre o rascunho editável.
  async function approve(q: LocalQuoteRow) {
    try {
      const rows = await listLocalQuoteItems(db, ctx.organizationId, q.id, q.current_version);
      if (partsRequiringAuthorization(rows).length > 0) {
        setApproving({ quoteId: q.id, authorization: "", items: rows });
        setError(null);
        return;
      }
      await doApprove(q.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function confirmApprove() {
    if (!approving) return;
    try {
      assertPartNatureAuthorization(approving.items, approving.authorization); // bloqueia com a mensagem do domínio se faltar
      await doApprove(approving.quoteId, approving.authorization.trim());
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function startRevision(q: LocalQuoteRow) {
    setRevisingQuoteId(q.id);
    const rows = await listLocalQuoteItems(db, ctx.organizationId, q.id, q.current_version);
    setItems(rows.map((r) => ({ id: globalThis.crypto.randomUUID(), type: r.type as DraftItem["type"], description: r.description, productId: r.product_id ?? "", quantity: String(r.quantity_thousandths / 1000), unitPrice: moneyMask(String(r.unit_price_cents / 100)), nature: isPartNature(r.nature) ? r.nature : "NOVA_ORIGINAL" })));
  }

  const customerName = (id: string) => customers.find((c) => c.id === id)?.name ?? id.slice(0, 8);
  const revising = quotes.find((q) => q.id === revisingQuoteId);

  return (
    <>
      <PageHead title="Orçamentos" subtitle="Editar um orçamento não aprovado cria uma nova versão — a anterior fica imutável" />

      <form className={`card card-pad col mb ${revising ? "panel-accent" : ""}`} onSubmit={submit}>
        {revising ? (
          <div className="row panel panel-warn" style={{ justifyContent: "space-between" }}>
            <span><IconEdit size={14} /> Revisando <strong>{revising.number}</strong> — os itens abaixo criarão a <strong>versão {revising.current_version + 1}</strong>.</span>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => { setRevisingQuoteId(null); setItems([newItem()]); }}><IconX size={13} /> Cancelar revisão</button>
          </div>
        ) : (
          <div className="form-bar">
            <select className="select input-grow" required value={customerId} onChange={(e) => { setCustomerId(e.target.value); setVehicleId(""); }}>
              <option value="">Cliente…</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className="select input-grow" required value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
              <option value="">Moto…</option>
              {vehicles.filter((v) => v.customer_id === customerId).map((v) => <option key={v.id} value={v.id}>{v.brand} {v.model} {v.plate ?? ""}</option>)}
            </select>
          </div>
        )}

        <div className="col" style={{ gap: 7 }}>
          {items.map((item, i) => (
            <div key={item.id} className="form-bar">
              <select className="select input-w-md" value={item.type} onChange={(e) => updateItem(i, { type: e.target.value as DraftItem["type"] })}>
                <option value="SERVICE">Serviço</option><option value="PART">Peça</option><option value="SUPPLY">Insumo</option>
              </select>
              <select className="select input-w-md" value={item.productId} onChange={(e) => updateItem(i, { productId: e.target.value })}>
                <option value="">(sem produto)</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
              </select>
              <input className="input input-grow" placeholder="Descrição do item" value={item.description} onChange={(e) => updateItem(i, { description: e.target.value })} />
              <input className="input input-w-sm" placeholder="Qtd" value={item.quantity} onChange={(e) => updateItem(i, { quantity: decimalInput(e.target.value) })} />
              <input className="input input-w-md" placeholder="Preço (R$)" value={item.unitPrice} onChange={(e) => updateItem(i, { unitPrice: moneyMask(e.target.value) })} />
              {item.type === "PART" && <NatureSelect className="input-w-md" value={item.nature} onChange={(nature) => updateItem(i, { nature })} />}
              {items.length > 1 && <button type="button" className="btn btn-quiet btn-sm" onClick={() => setItems(items.filter((_, j) => j !== i))}><IconX size={13} /></button>}
            </div>
          ))}
        </div>

        <div className="row" style={{ justifyContent: "space-between" }}>
          <button className="btn btn-ghost" type="button" onClick={() => setItems([...items, newItem()])}><IconPlus size={15} /> Item</button>
          <div className="row">
            <span className="mute-2" style={{ fontSize: 12 }}>Total do orçamento</span>
            <strong className="num" style={{ fontSize: 19, color: "var(--accent)" }}>{money(draftTotal)}</strong>
            <button className="btn btn-primary" type="submit">{revising ? "Salvar nova versão" : "Criar orçamento"}</button>
          </div>
        </div>
        <ErrorLine>{error}</ErrorLine>
      </form>

      <div className="card">
        <div className="card-head"><h3>Emitidos</h3><span className="badge badge-mute">{quotes.length}</span></div>
        {quotes.length === 0 ? (
          <EmptyState title="Nenhum orçamento" hint="Monte o primeiro orçamento acima — funciona sem internet." />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Número</th><th>Cliente</th><th>Status</th><th>Versão</th><th className="t-right">Total</th><th>Sinc.</th><th /></tr></thead>
              <tbody>
                {quotes.map((q) => (
                  <tr key={q.id}>
                    <td className="t-strong num">{q.number}</td>
                    <td className="muted">{customerName(q.customer_id)}</td>
                    <td><StatusBadge status={q.status} kind="quote" /></td>
                    <td className="num mute-2">v{q.current_version}{q.approved_version ? ` · aprovada v${q.approved_version}` : ""}</td>
                    <td className="t-right num t-strong">{money(q.total_cents)}</td>
                    <td><SyncBadge status={q.sync_status} /></td>
                    <td>
                      {approving?.quoteId === q.id ? (
                        <div className="panel panel-warn col" style={{ gap: 6, alignItems: "stretch" }}>
                          <span style={{ fontSize: 12 }}>Peça não original neste orçamento — registre a autorização expressa do cliente (CDC art. 21/70).</span>
                          <div className="form-bar">
                            <input className="input input-grow" autoFocus placeholder="Ex.: cliente autorizou peça recondicionada por telefone em 24/08" value={approving.authorization} onChange={(e) => setApproving({ ...approving, authorization: e.target.value })} />
                            <button className="btn btn-primary btn-sm" onClick={() => void confirmApprove()}><IconCheck size={13} /> Aprovar com autorização</button>
                            <button className="btn btn-quiet btn-sm" onClick={() => { setApproving(null); setError(null); }}><IconX size={13} /></button>
                          </div>
                        </div>
                      ) : (
                        <div className="cell-actions">
                          {(q.status === "DRAFT" || q.status === "SENT") && (
                            <>
                              <button className="btn btn-quiet btn-sm" onClick={() => void startRevision(q)}><IconEdit size={13} /> Revisar (v{q.current_version + 1})</button>
                              <button className="btn btn-primary btn-sm" onClick={() => void approve(q)}><IconCheck size={13} /> Aprovar (presencial)</button>
                            </>
                          )}
                        </div>
                      )}
                    </td>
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
