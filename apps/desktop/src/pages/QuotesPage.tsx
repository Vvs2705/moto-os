import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  addLocalQuoteVersion, approveLocalQuote, createLocalQuote, listLocalCustomers, listLocalProducts, listLocalQuoteItems, listLocalQuotes, listLocalVehicles,
  type LocalCustomerRow, type LocalDbExecutor, type LocalProductRow, type LocalQuoteItemInput, type LocalQuoteRow, type LocalVehicleRow,
} from "../../../../packages/database-local/src";
import { errorMessage, money, parseCents, parseThousandths, styles, type PageContext } from "../ui";

type DraftItem = { type: LocalQuoteItemInput["type"]; description: string; productId: string; quantity: string; unitPrice: string };
const emptyItem: DraftItem = { type: "SERVICE", description: "", productId: "", quantity: "1", unitPrice: "" };

export function QuotesPage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [customers, setCustomers] = useState<LocalCustomerRow[]>([]);
  const [vehicles, setVehicles] = useState<LocalVehicleRow[]>([]);
  const [products, setProducts] = useState<LocalProductRow[]>([]);
  const [quotes, setQuotes] = useState<LocalQuoteRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState("");
  const [revisingQuoteId, setRevisingQuoteId] = useState<string | null>(null);
  const [vehicleId, setVehicleId] = useState("");
  const [items, setItems] = useState<DraftItem[]>([{ ...emptyItem }]);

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
          next.unitPrice = (product.price_cents / 100).toFixed(2).replace(".", ",");
        }
      }
      return next;
    }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const parsed: LocalQuoteItemInput[] = items.filter((i) => i.description.trim()).map((i) => ({
        type: i.type, description: i.description.trim(), productId: i.productId || null,
        quantityThousandths: parseThousandths(i.quantity), unitPriceCents: parseCents(i.unitPrice),
      }));
      if (revisingQuoteId) {
        await addLocalQuoteVersion(db, { organizationId: ctx.organizationId, quoteId: revisingQuoteId, userId: ctx.userId, items: parsed }, { deviceId: ctx.deviceId });
        setRevisingQuoteId(null);
      } else {
        await createLocalQuote(db, { organizationId: ctx.organizationId, customerId, vehicleId, userId: ctx.userId, items: parsed }, { deviceId: ctx.deviceId });
      }
      setItems([{ ...emptyItem }]);
      setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function approve(quoteId: string) {
    try {
      await approveLocalQuote(db, { organizationId: ctx.organizationId, quoteId, userId: ctx.userId, channel: "PRESENCIAL" }, { deviceId: ctx.deviceId });
      setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const customerName = (id: string) => customers.find((c) => c.id === id)?.name ?? id.slice(0, 8);

  return (
    <>
      <h2>Orçamentos</h2>
      <form onSubmit={submit} style={{ display: "grid", gap: 8, marginBottom: 16 }}>
        {revisingQuoteId && (
          <p style={{ background: "#fef9c3", padding: 8, borderRadius: 4 }}>
            Editando o orçamento {quotes.find((q) => q.id === revisingQuoteId)?.number}: os itens abaixo criarão uma NOVA versão.
            <button type="button" style={{ ...styles.secondary, marginLeft: 8 }} onClick={() => setRevisingQuoteId(null)}>Cancelar revisão</button>
          </p>
        )}
        <div style={{ display: revisingQuoteId ? "none" : "flex", gap: 8 }}>
          <select style={styles.input} required={!revisingQuoteId} value={customerId} onChange={(e) => { setCustomerId(e.target.value); setVehicleId(""); }}>
            <option value="">Cliente…</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select style={styles.input} required={!revisingQuoteId} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
            <option value="">Moto…</option>
            {vehicles.filter((v) => v.customer_id === customerId).map((v) => <option key={v.id} value={v.id}>{v.brand} {v.model} {v.plate ?? ""}</option>)}
          </select>
        </div>
        {items.map((item, i) => (
          <div key={i} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <select style={styles.input} value={item.type} onChange={(e) => updateItem(i, { type: e.target.value as DraftItem["type"] })}>
              <option value="SERVICE">Serviço</option><option value="PART">Peça</option><option value="SUPPLY">Insumo</option>
            </select>
            <select style={styles.input} value={item.productId} onChange={(e) => updateItem(i, { productId: e.target.value })}>
              <option value="">(sem produto)</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </select>
            <input style={styles.input} placeholder="Descrição" value={item.description} onChange={(e) => updateItem(i, { description: e.target.value })} />
            <input style={{ ...styles.input, width: 80 }} placeholder="Qtd" value={item.quantity} onChange={(e) => updateItem(i, { quantity: e.target.value })} />
            <input style={{ ...styles.input, width: 110 }} placeholder="Preço (R$)" value={item.unitPrice} onChange={(e) => updateItem(i, { unitPrice: e.target.value })} />
          </div>
        ))}
        <div style={{ display: "flex", gap: 8 }}>
          <button style={styles.secondary} type="button" onClick={() => setItems([...items, { ...emptyItem }])}>+ Item</button>
          <button style={styles.button} type="submit">{revisingQuoteId ? "Salvar nova versão" : "Criar orçamento"}</button>
        </div>
      </form>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      <table style={styles.table}>
        <thead><tr><th align="left">Número</th><th align="left">Cliente</th><th align="left">Status</th><th align="right">Total</th><th align="left">Sync</th><th /></tr></thead>
        <tbody>
          {quotes.map((q) => (
            <tr key={q.id} style={styles.row}>
              <td>{q.number}</td><td>{customerName(q.customer_id)}</td><td>{q.status}{q.approved_version ? ` (v${q.approved_version})` : ""}</td>
              <td align="right">{money(q.total_cents)}</td><td><small>[{q.sync_status}]</small></td>
              <td style={{ display: "flex", gap: 6 }}>
                {(q.status === "DRAFT" || q.status === "SENT") && (
                  <>
                    <button style={styles.secondary} onClick={() => void approve(q.id)}>Aprovar (presencial)</button>
                    <button style={styles.secondary} onClick={() => { setRevisingQuoteId(q.id); void listLocalQuoteItems(db, ctx.organizationId, q.id, q.current_version).then((rows) => setItems(rows.map((r) => ({ type: r.type as DraftItem["type"], description: r.description, productId: r.product_id ?? "", quantity: String(r.quantity_thousandths / 1000), unitPrice: (r.unit_price_cents / 100).toFixed(2).replace(".", ",") })))); }}>Revisar (v{q.current_version + 1})</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
