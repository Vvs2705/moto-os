import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createLocalProduct, createLocalStockMovement, getLocalStockAvailability, listLocalProducts, updateLocalProduct, type LocalDbExecutor, type LocalProductRow, type StockAvailabilityRow } from "../../../../packages/database-local/src";
import { errorMessage, money, parseCents, parseThousandths, qty, styles, type PageContext } from "../ui";

export function InventoryPage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [products, setProducts] = useState<LocalProductRow[]>([]);
  const [availability, setAvailability] = useState<Map<string, StockAvailabilityRow>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ sku: "", name: "", cost: "", price: "" });
  const [entry, setEntry] = useState({ productId: "", quantity: "", unitCost: "" });

  const refresh = useCallback(async () => {
    setProducts(await listLocalProducts(db, ctx.organizationId));
    setAvailability(new Map((await getLocalStockAvailability(db, ctx.organizationId)).map((a) => [a.id, a])));
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  const [editing, setEditing] = useState<{ id: string; baseVersion: number; price: string } | null>(null);

  async function saveEdit() {
    if (!editing) return;
    try {
      await updateLocalProduct(db, { organizationId: ctx.organizationId, productId: editing.id, baseVersion: editing.baseVersion, patch: { priceCents: parseCents(editing.price) } }, { deviceId: ctx.deviceId });
      setEditing(null);
      setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function submitProduct(event: FormEvent) {
    event.preventDefault();
    try {
      await createLocalProduct(db, { organizationId: ctx.organizationId, sku: form.sku.trim(), name: form.name.trim(), costCents: parseCents(form.cost), priceCents: parseCents(form.price) }, { deviceId: ctx.deviceId });
      setForm({ sku: "", name: "", cost: "", price: "" });
      setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function submitEntry(event: FormEvent) {
    event.preventDefault();
    try {
      await createLocalStockMovement(db, { organizationId: ctx.organizationId, productId: entry.productId, type: "PURCHASE", quantityThousandths: parseThousandths(entry.quantity), unitCostCents: parseCents(entry.unitCost), userId: ctx.userId }, { deviceId: ctx.deviceId });
      setEntry({ productId: entry.productId, quantity: "", unitCost: "" });
      setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <h2>Produtos e estoque</h2>
      <form onSubmit={submitProduct} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        <input style={styles.input} placeholder="SKU" required value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
        <input style={styles.input} placeholder="Nome" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input style={styles.input} placeholder="Custo (R$)" required value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
        <input style={styles.input} placeholder="Preço (R$)" required value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
        <button style={styles.button} type="submit">Cadastrar produto</button>
      </form>
      <form onSubmit={submitEntry} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        <select style={styles.input} required value={entry.productId} onChange={(e) => setEntry({ ...entry, productId: e.target.value })}>
          <option value="">Produto…</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
        </select>
        <input style={styles.input} placeholder="Quantidade" required value={entry.quantity} onChange={(e) => setEntry({ ...entry, quantity: e.target.value })} />
        <input style={styles.input} placeholder="Custo unit. (R$)" required value={entry.unitCost} onChange={(e) => setEntry({ ...entry, unitCost: e.target.value })} />
        <button style={styles.secondary} type="submit">Entrada (compra)</button>
      </form>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      <table style={styles.table}>
        <thead><tr><th align="left">SKU</th><th align="left">Produto</th><th align="right">Custo</th><th align="right">Preço</th><th align="right">Estoque</th><th align="right">Reservado</th><th align="right">Disponível</th><th align="left">Sync</th></tr></thead>
        <tbody>
          {products.map((p) => {
            const a = availability.get(p.id);
            return (
              <tr key={p.id} style={styles.row}>
                <td>{p.sku}</td><td>{p.name}</td><td align="right">{money(p.cost_cents)}</td>
                <td align="right">
                  {editing?.id === p.id ? (
                    <>
                      <input style={{ ...styles.input, width: 90 }} value={editing.price} onChange={(e) => setEditing({ ...editing, price: e.target.value })} />
                      <button style={styles.button} onClick={() => void saveEdit()}>Salvar edição</button>
                      <button style={styles.secondary} onClick={() => setEditing(null)}>Cancelar</button>
                    </>
                  ) : (
                    <>
                      {money(p.price_cents)}
                      <button style={{ ...styles.secondary, marginLeft: 6, padding: "2px 8px" }} onClick={() => setEditing({ id: p.id, baseVersion: p.version, price: (p.price_cents / 100).toFixed(2).replace(".", ",") })}>Editar</button>
                    </>
                  )}
                </td>
                <td align="right">{qty(a?.stock ?? 0)}</td><td align="right">{qty(a?.reserved ?? 0)}</td><td align="right"><strong>{qty(a?.available ?? 0)}</strong></td>
                <td><small>[{p.sync_status}]</small></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
