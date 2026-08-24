import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createLocalPartSale, getLocalStockAvailability, getOpenLocalCashSession, listLocalCustomers, listLocalPartSales, listLocalProducts,
  type LocalCustomerRow, type LocalDbExecutor, type LocalPartSaleRow, type LocalProductRow, type StockAvailabilityRow,
} from "../../../../packages/database-local/src";
import { assertPartNatureAuthorization, isPartNature, partsRequiringAuthorization, type PartNature } from "../../../../packages/domain/src";
import { IconCash, IconCheck, IconPlus, IconX } from "../icons";
import { EmptyState, ErrorLine, NatureSelect, PageHead, errorMessage, money, qty, type PageContext } from "../ui";

type CartLine = { productId: string; name: string; unitPriceCents: number; quantityThousandths: number; availableThousandths: number; nature: PartNature };
const methods = ["PIX", "DINHEIRO", "CARTAO_DEBITO", "CARTAO_CREDITO", "FIADO"] as const;
const methodLabel: Record<string, string> = { PIX: "PIX", DINHEIRO: "Dinheiro", CARTAO_DEBITO: "Débito", CARTAO_CREDITO: "Crédito", FIADO: "Fiado" };

export function PosPage({ db, ctx, version, onChanged }: { db: LocalDbExecutor; ctx: PageContext; version: number; onChanged: () => void }) {
  const [products, setProducts] = useState<LocalProductRow[]>([]);
  const [availability, setAvailability] = useState<Map<string, StockAvailabilityRow>>(new Map());
  const [customers, setCustomers] = useState<LocalCustomerRow[]>([]);
  const [sales, setSales] = useState<LocalPartSaleRow[]>([]);
  const [cashOpen, setCashOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [method, setMethod] = useState<string>("PIX");
  const [customerId, setCustomerId] = useState("");
  const [partsAuthorization, setPartsAuthorization] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ number: string; totalCents: number } | null>(null);

  const refresh = useCallback(async () => {
    setProducts(await listLocalProducts(db, ctx.organizationId));
    setAvailability(new Map((await getLocalStockAvailability(db, ctx.organizationId)).map((a) => [a.id, a])));
    setCustomers(await listLocalCustomers(db, ctx.organizationId));
    setSales(await listLocalPartSales(db, ctx.organizationId, 8));
    setCashOpen(Boolean(await getOpenLocalCashSession(db, ctx.organizationId)));
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh, version]);

  const term = search.trim().toLowerCase();
  const shown = useMemo(
    () => products.filter((p) => !term || p.name.toLowerCase().includes(term) || p.sku.toLowerCase().includes(term)).slice(0, 40),
    [products, term],
  );

  const totalCents = cart.reduce((sum, l) => sum + Math.round((l.quantityThousandths * l.unitPriceCents) / 1000), 0);

  function add(product: LocalProductRow) {
    const available = availability.get(product.id)?.stock ?? 0;
    setDone(null);
    setCart((current) => {
      const existing = current.find((l) => l.productId === product.id);
      if (existing) {
        if (existing.quantityThousandths + 1000 > available) { setError(`Só há ${available / 1000} de ${product.name} em estoque.`); return current; }
        return current.map((l) => (l.productId === product.id ? { ...l, quantityThousandths: l.quantityThousandths + 1000 } : l));
      }
      return [...current, { productId: product.id, name: product.name, unitPriceCents: product.price_cents, quantityThousandths: 1000, availableThousandths: available, nature: isPartNature(product.default_nature) ? product.default_nature : "NOVA_ORIGINAL" }];
    });
    setError(null);
  }

  function changeQty(productId: string, delta: number) {
    setCart((current) => current.flatMap((l) => {
      if (l.productId !== productId) return [l];
      const next = l.quantityThousandths + delta * 1000;
      if (next <= 0) return [];
      if (next > l.availableThousandths) { setError(`Só há ${l.availableThousandths / 1000} de ${l.name} em estoque.`); return [l]; }
      return [{ ...l, quantityThousandths: next }];
    }));
  }

  async function confirm() {
    if (cart.length === 0) return;
    setBusy(true);
    try {
      assertPartNatureAuthorization(cart, partsAuthorization); // bloqueia peça não-original sem autorização (CDC art. 21/70)
      const sale = await createLocalPartSale(db, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        paymentMethod: method,
        customerId: customerId || null,
        partsAuthorization: partsAuthorization.trim() || undefined,
        items: cart.map((l) => ({ productId: l.productId, quantityThousandths: l.quantityThousandths, unitPriceCents: l.unitPriceCents, description: l.name, nature: l.nature })),
      }, { deviceId: ctx.deviceId });
      setCart([]);
      setCustomerId("");
      setPartsAuthorization("");
      setError(null);
      setDone({ number: sale.number, totalCents: sale.totalCents });
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Venda de balcão"
        subtitle="Peça avulsa, sem ordem de serviço — o estoque baixa junto com a confirmação"
        actions={<span className={`badge ${cashOpen ? "badge-ok" : "badge-mute"}`}><IconCash size={12} /> {cashOpen ? "caixa aberto" : "caixa fechado"}</span>}
      />

      <div className="grid" style={{ gridTemplateColumns: "1fr 340px", alignItems: "start" }}>
        <div className="card">
          <div className="card-head">
            <input className="input input-grow" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar peça por nome ou SKU…" autoFocus />
            <span className="badge badge-mute">{shown.length} item(ns)</span>
          </div>
          {shown.length === 0 ? (
            <EmptyState title={term ? "Nenhuma peça encontrada" : "Nenhum produto cadastrado"} hint={term ? "Tente outro termo." : "Cadastre produtos em Produtos e estoque."} />
          ) : (
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>SKU</th><th>Produto</th><th className="t-right">Saldo</th><th className="t-right">Preço</th><th /></tr></thead>
                <tbody>
                  {shown.map((p) => {
                    const stock = availability.get(p.id)?.stock ?? 0;
                    const inCart = cart.find((l) => l.productId === p.id)?.quantityThousandths ?? 0;
                    const out = stock - inCart <= 0;
                    return (
                      <tr key={p.id} style={out ? { opacity: 0.5 } : undefined}>
                        <td><span className="badge badge-mute">{p.sku}</span></td>
                        <td className="t-strong">{p.name}</td>
                        <td className="t-right num" style={{ color: out ? "var(--danger)" : undefined }}>{qty(stock)}</td>
                        <td className="t-right num">{money(p.price_cents)}</td>
                        <td>
                          <div className="cell-actions">
                            <button className="btn btn-ghost btn-sm" disabled={out} onClick={() => add(p)}>
                              {out ? "Sem estoque" : <><IconPlus size={12} /> Adicionar</>}
                            </button>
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

        <div className="card card-pad col">
          <h4>Carrinho</h4>
          {cart.length === 0 ? (
            <p className="mute-2" style={{ fontSize: 12.5 }}>Adicione peças da lista ao lado.</p>
          ) : cart.map((l) => (
            <div key={l.productId} className="row" style={{ justifyContent: "space-between", borderBottom: "1px dashed var(--border-soft)", paddingBottom: 8, gap: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 12.5 }}>{l.name}</div>
                <div className="mute-2" style={{ fontSize: 11 }}>{money(l.unitPriceCents)} un · saldo {qty(l.availableThousandths)}</div>
                <NatureSelect value={l.nature} onChange={(nature) => setCart((cur) => cur.map((x) => (x.productId === l.productId ? { ...x, nature } : x)))} className="input-w-md" />
              </div>
              <div className="row" style={{ gap: 4 }}>
                <button className="btn btn-quiet btn-sm" onClick={() => changeQty(l.productId, -1)}>−</button>
                <span className="num" style={{ minWidth: 28, textAlign: "center", fontSize: 12.5 }}>{qty(l.quantityThousandths)}</span>
                <button className="btn btn-quiet btn-sm" onClick={() => changeQty(l.productId, 1)}>+</button>
              </div>
              <strong className="num" style={{ width: 78, textAlign: "right", fontSize: 12.5 }}>{money(Math.round((l.quantityThousandths * l.unitPriceCents) / 1000))}</strong>
            </div>
          ))}

          <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <span className="kpi-label">Total</span>
            <strong className="num" style={{ fontSize: 25, color: "var(--accent)", letterSpacing: "-.04em" }}>{money(totalCents)}</strong>
          </div>

          <div>
            <div className="kpi-label mb">Forma de pagamento</div>
            <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", gap: 6 }}>
              {methods.map((m) => (
                <button key={m} className={`btn btn-sm ${method === m ? "btn-primary" : "btn-ghost"}`} onClick={() => setMethod(m)} style={{ justifyContent: "center" }}>
                  {methodLabel[m]}
                </button>
              ))}
            </div>
          </div>

          <select className="select" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">Cliente (opcional)</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {method === "FIADO" && !customerId && <p className="mute-2" style={{ fontSize: 11.5, color: "var(--warn)" }}>Venda fiada sem cliente fica sem responsável pela cobrança.</p>}

          {partsRequiringAuthorization(cart).length > 0 && (
            <div className="panel panel-warn col" style={{ gap: 6 }}>
              <span style={{ fontSize: 11.5 }}>Peça não original no carrinho — registre a autorização expressa do cliente (CDC art. 21/70).</span>
              <input className="input" placeholder="Ex.: cliente autorizou peça usada no balcão" value={partsAuthorization} onChange={(e) => setPartsAuthorization(e.target.value)} />
            </div>
          )}

          <button className="btn btn-primary" style={{ justifyContent: "center", padding: "11px 18px", fontSize: 14 }} disabled={cart.length === 0 || busy} onClick={() => void confirm()}>
            {busy ? <span className="spinner" /> : <IconCheck size={16} />} Confirmar venda
          </button>

          <p className="mute-2" style={{ fontSize: 11, lineHeight: 1.45 }}>
            Ao confirmar: baixa no estoque, conta a receber {method === "FIADO" ? "em aberto" : "já quitada"}
            {method === "DINHEIRO" && cashOpen ? " e lançamento no caixa" : ""}.
          </p>

          <ErrorLine>{error}</ErrorLine>
          {done && (
            <div className="panel" style={{ borderColor: "var(--ok)", background: "var(--ok-wash)" }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span style={{ color: "var(--ok)", fontWeight: 600, fontSize: 12.5 }}><IconCheck size={13} /> Venda {done.number}</span>
                <strong className="num">{money(done.totalCents)}</strong>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card mt">
        <div className="card-head"><h3>Últimas vendas de balcão</h3><span className="badge badge-mute">{sales.length}</span></div>
        {sales.length === 0 ? (
          <EmptyState title="Nenhuma venda ainda" hint="As vendas de peça avulsa aparecem aqui." />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Número</th><th>Quando</th><th>Pagamento</th><th className="t-right">Total</th><th>Sinc.</th></tr></thead>
              <tbody>
                {sales.map((s) => (
                  <tr key={s.id}>
                    <td className="t-strong num">{s.number}</td>
                    <td className="muted num">{new Date(s.created_at).toLocaleString("pt-BR")}</td>
                    <td><span className="badge badge-mute">{methodLabel[s.payment_method] ?? s.payment_method}</span></td>
                    <td className="t-right num t-strong">{money(s.total_cents)}</td>
                    <td><span className={`badge ${s.sync_status === "SYNCED" ? "badge-ok" : "badge-pending"}`}>{s.sync_status === "SYNCED" ? "sincronizado" : "pendente"}</span></td>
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
