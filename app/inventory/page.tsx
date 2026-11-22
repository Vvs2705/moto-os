import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { Field } from "@/components/FormField";
import { addStock, createProduct, deactivateProduct, updateProduct } from "@/app/actions";
import { requirePage } from "@/lib/session";
import { stockSnapshot } from "@/lib/stock";
import { money } from "@/lib/format";

// número para o campo de edição em pt-BR ("42,90"), que é o que o servidor lê
const br = (v: unknown) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

export default async function Inventory({ searchParams }: { searchParams: Promise<{ editar?: string }> }) {
  const s = await requirePage("/inventory");
  const { editar } = await searchParams;
  const rows = await stockSnapshot(s.organizationId);
  const edit = editar ? rows.find((p) => p.id === editar) ?? null : null;
  return (
    <AppShell title="Estoque / Peças">
      <div className="grid">
        <section className="card span4">
          <div className="section-title"><h2>{edit ? `Editar ${edit.sku}` : "Novo produto"}</h2>{edit && <Link className="tiny" href="/inventory">Cancelar</Link>}</div>
          <form action={edit ? updateProduct : createProduct} className="stack" key={edit?.id ?? "novo"}>
            {edit && <input type="hidden" name="id" value={edit.id} />}
            <div className="formgrid">
              {!edit && <Field label="SKU"><input name="sku" required /></Field>}
              <Field label="Código barras"><input name="barcode" defaultValue={edit?.barcode ?? ""} /></Field>
            </div>
            <Field label="Nome"><input name="name" required defaultValue={edit?.name} /></Field>
            <Field label="Categoria"><input name="category" defaultValue={edit?.category ?? ""} /></Field>
            <div className="formgrid">
              <Field label="Custo"><input name="cost" type="text" inputMode="decimal" required defaultValue={edit ? br(edit.cost) : undefined} /></Field>
              <Field label="Preço"><input name="price" type="text" inputMode="decimal" required defaultValue={edit ? br(edit.price) : undefined} /></Field>
            </div>
            <Field label="Estoque mínimo"><input name="minStock" type="text" inputMode="decimal" defaultValue={edit ? br(edit.minStock) : "0"} /></Field>
            <button>{edit ? "Salvar alterações" : "Cadastrar produto"}</button>
          </form>
          {edit && (
            <form action={deactivateProduct} className="stack" style={{ marginTop: 16 }}>
              <input type="hidden" name="id" value={edit.id} />
              <p className="muted tiny">Desativar tira a peça das listas e dos orçamentos novos. O histórico de estoque continua guardado.</p>
              <button className="secondary">Desativar peça</button>
            </form>
          )}
          <hr style={{ borderColor: "var(--line)", margin: "22px 0" }} />
          <h2>Entrada / ajuste</h2>
          <form action={addStock} className="stack">
            <Field label="Produto"><select name="productId" required><option value="">Selecione</option>{rows.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}</select></Field>
            <div className="formgrid">
              <Field label="Quantidade"><input name="quantity" type="text" inputMode="decimal" required /></Field>
              <Field label="Custo unitário"><input name="unitCost" type="text" inputMode="decimal" /></Field>
            </div>
            <Field label="Documento/ref."><input name="reference" /></Field>
            <button>Registrar movimento</button>
          </form>
        </section>
        <section className="card span8">
          <h2>Posição de estoque</h2>
          <table>
            <thead><tr><th>Produto</th><th>Físico</th><th>Reservado</th><th>Disponível</th><th>Preço</th><th><span className="sr-only">Ações</span></th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td><b>{p.name}</b><div className="muted tiny">{p.sku}</div></td>
                  <td>{p.stock}</td>
                  <td>{p.reserved}</td>
                  <td><span className={`badge ${p.available <= Number(p.minStock) ? "warn" : "ok"}`}>{p.available}</span></td>
                  <td>{money(p.price)}</td>
                  <td><Link className="tiny" href={`/inventory?editar=${p.id}`} aria-label={`Editar ${p.name}`}>Editar</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="empty">Nenhuma peça ainda.</div>}
          <p className="muted tiny">Saldo físico = soma imutável das movimentações. Reservas reduzem apenas o disponível.</p>
        </section>
      </div>
    </AppShell>
  );
}
