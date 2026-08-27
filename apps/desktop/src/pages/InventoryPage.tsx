import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createLocalProduct, createLocalStockMovement, getLocalStockAvailability, listLocalProducts, updateLocalProduct, type LocalDbExecutor, type LocalProductRow, type StockAvailabilityRow } from "../../../../packages/database-local/src";
import { isPartNature, type PartNature } from "../../../../packages/domain/src";
import { IconCheck, IconPlus, IconX } from "../icons";
import { EmptyState, ErrorLine, NatureSelect, PageHead, PartNatureBadge, SyncBadge, centsToInput, cleanText, decimalInput, errorMessage, money, moneyMask, parseCents, parseThousandths, qty, type PageContext } from "../ui";

export function InventoryPage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [products, setProducts] = useState<LocalProductRow[]>([]);
  const [availability, setAvailability] = useState<Map<string, StockAvailabilityRow>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ sku: string; name: string; cost: string; price: string; defaultNature: PartNature }>({ sku: "", name: "", cost: "", price: "", defaultNature: "NOVA_ORIGINAL" });
  const [entry, setEntry] = useState({ productId: "", quantity: "", unitCost: "" });
  const [editing, setEditing] = useState<{ id: string; baseVersion: number; price: string } | null>(null);

  const refresh = useCallback(async () => {
    setProducts(await listLocalProducts(db, ctx.organizationId));
    setAvailability(new Map((await getLocalStockAvailability(db, ctx.organizationId)).map((a) => [a.id, a])));
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  async function saveEdit() {
    if (!editing) return;
    try {
      await updateLocalProduct(db, { organizationId: ctx.organizationId, productId: editing.id, baseVersion: editing.baseVersion, patch: { priceCents: parseCents(editing.price) } }, { deviceId: ctx.deviceId });
      setEditing(null); setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function submitProduct(event: FormEvent) {
    event.preventDefault();
    try {
      await createLocalProduct(db, { organizationId: ctx.organizationId, sku: form.sku.trim(), name: form.name.trim(), costCents: parseCents(form.cost), priceCents: parseCents(form.price), defaultNature: form.defaultNature }, { deviceId: ctx.deviceId });
      setForm({ sku: "", name: "", cost: "", price: "", defaultNature: "NOVA_ORIGINAL" });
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

  const low = products.filter((p) => (availability.get(p.id)?.available ?? 0) < (availability.get(p.id)?.minStock ?? 0)).length;
  const stockValue = products.reduce((sum, p) => sum + Math.round(((availability.get(p.id)?.stock ?? 0) / 1000) * p.cost_cents), 0);

  return (
    <>
      <PageHead title="Produtos e estoque" subtitle="O saldo é sempre derivado do ledger de movimentos — nunca editado direto" />

      <div className="grid grid-auto stagger mb">
        <div className="card card-pad kpi"><span className="kpi-label">Itens ativos</span><span className="kpi-value">{products.length}</span><span className="kpi-foot">produtos cadastrados</span></div>
        <div className="card card-pad kpi"><span className="kpi-label">Valor em estoque</span><span className="kpi-value is-accent num">{money(stockValue)}</span><span className="kpi-foot">a preço de custo</span></div>
        <div className="card card-pad kpi"><span className="kpi-label">Abaixo do mínimo</span><span className={`kpi-value ${low > 0 ? "is-danger" : "is-ok"}`}>{low}</span><span className="kpi-foot">itens para repor</span></div>
      </div>

      <div className="grid mb" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <form className="card card-pad col" onSubmit={submitProduct}>
          <h4>Novo produto</h4>
          <div className="form-bar">
            <input className="input input-w-md" placeholder="SKU" required value={form.sku} onChange={(e) => setForm({ ...form, sku: cleanText(e.target.value) })} />
            <input className="input input-grow" placeholder="Nome" required value={form.name} onChange={(e) => setForm({ ...form, name: cleanText(e.target.value) })} />
          </div>
          <div className="form-bar">
            <input className="input input-w-md" placeholder="Custo (R$)" inputMode="decimal" required value={form.cost} onChange={(e) => setForm({ ...form, cost: moneyMask(e.target.value) })} />
            <input className="input input-w-md" placeholder="Preço (R$)" inputMode="decimal" required value={form.price} onChange={(e) => setForm({ ...form, price: moneyMask(e.target.value) })} />
            <NatureSelect className="input-w-md" value={form.defaultNature} onChange={(defaultNature) => setForm({ ...form, defaultNature })} />
            <button className="btn btn-primary" type="submit"><IconPlus size={15} /> Cadastrar produto</button>
          </div>
        </form>

        <form className="card card-pad col panel-accent" onSubmit={submitEntry}>
          <h4>Entrada de compra</h4>
          <select className="select" required value={entry.productId} onChange={(e) => setEntry({ ...entry, productId: e.target.value })}>
            <option value="">Produto…</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
          </select>
          <div className="form-bar">
            <input className="input input-w-sm" placeholder="Quantidade" inputMode="decimal" required value={entry.quantity} onChange={(e) => setEntry({ ...entry, quantity: decimalInput(e.target.value) })} />
            <input className="input input-w-md" placeholder="Custo unit. (R$)" inputMode="decimal" required value={entry.unitCost} onChange={(e) => setEntry({ ...entry, unitCost: moneyMask(e.target.value) })} />
            <button className="btn btn-ghost" type="submit">Registrar entrada</button>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="card-head"><h3>Estoque</h3><span className="badge badge-mute">{products.length}</span></div>
        <ErrorLine>{error}</ErrorLine>
        {products.length === 0 ? (
          <EmptyState title="Nenhum produto cadastrado" hint="Cadastre um produto e registre a entrada de compra." />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr><th>SKU</th><th>Produto</th><th className="t-right">Custo</th><th className="t-right">Preço</th><th className="t-right">Saldo</th><th className="t-right">Reservado</th><th className="t-right">Disponível</th><th>Sinc.</th></tr>
              </thead>
              <tbody>
                {products.map((p) => {
                  const a = availability.get(p.id);
                  const belowMin = (a?.available ?? 0) < (a?.minStock ?? 0);
                  return (
                    <tr key={p.id}>
                      <td><span className="badge badge-mute">{p.sku}</span></td>
                      <td className="t-strong">
                        {p.name}
                        {isPartNature(p.default_nature) && p.default_nature !== "NOVA_ORIGINAL" && <> <PartNatureBadge nature={p.default_nature} /></>}
                      </td>
                      <td className="t-right num muted">{money(p.cost_cents)}</td>
                      <td className="t-right num">
                        {editing?.id === p.id ? (
                          <div className="cell-actions">
                            <input className="input input-w-sm" inputMode="decimal" value={editing.price} onChange={(e) => setEditing({ ...editing, price: moneyMask(e.target.value) })} autoFocus />
                            <button className="btn btn-primary btn-sm" onClick={() => void saveEdit()}><IconCheck size={13} /> Salvar edição</button>
                            <button className="btn btn-quiet btn-sm" onClick={() => setEditing(null)}><IconX size={13} /></button>
                          </div>
                        ) : (
                          <span className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                            {money(p.price_cents)}
                            <button className="btn btn-quiet btn-sm" onClick={() => setEditing({ id: p.id, baseVersion: p.version, price: moneyMask(String(p.price_cents / 100)) })}>Editar</button>
                          </span>
                        )}
                      </td>
                      <td className="t-right num">{qty(a?.stock ?? 0)}</td>
                      <td className="t-right num muted">{qty(a?.reserved ?? 0)}</td>
                      <td className="t-right num t-strong" style={{ color: belowMin ? "var(--danger)" : "var(--ok)" }}>{qty(a?.available ?? 0)}</td>
                      <td><SyncBadge status={p.sync_status} /></td>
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
