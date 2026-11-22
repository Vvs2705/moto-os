import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { Field } from "@/components/FormField";
import { createVehicle, updateVehicle } from "@/app/actions";
import { db } from "@/lib/db";
import { requirePage } from "@/lib/session";
import { CLIENTE_ANONIMIZADO } from "@/lib/lgpd";

export default async function Vehicles({ searchParams }: { searchParams: Promise<{ editar?: string }> }) {
  const s = await requirePage("/vehicles");
  const { editar } = await searchParams;
  const [rows, customers] = await Promise.all([
    db.vehicle.findMany({ where: { organizationId: s.organizationId, deletedAt: null }, include: { customer: true, _count: { select: { workOrders: true } } }, orderBy: { createdAt: "desc" }, take: 200 }),
    // cliente com dados excluídos (LGPD) não aparece para receber moto nova
    db.customer.findMany({ where: { organizationId: s.organizationId, deletedAt: null, name: { not: CLIENTE_ANONIMIZADO } }, orderBy: { name: "asc" }, take: 200 }),
  ]);
  const found = editar ? rows.find((v) => v.id === editar) ?? null : null;
  const edit = found && found.customer.name !== CLIENTE_ANONIMIZADO ? found : null;
  return (
    <AppShell title="Motos">
      <div className="grid">
        <section className="card span4">
          <div className="section-title"><h2>{edit ? "Editar moto" : "Nova moto"}</h2>{edit && <Link className="tiny" href="/vehicles">Cancelar</Link>}</div>
          <form action={edit ? updateVehicle : createVehicle} className="stack" key={edit?.id ?? "nova"}>
            {edit ? (
              <>
                <input type="hidden" name="id" value={edit.id} />
                <p className="muted tiny">Cliente: <b>{edit.customer.name}</b>{edit.displacementCc ? ` · ${edit.displacementCc} cc` : ""}</p>
              </>
            ) : (
              <Field label="Cliente"><select name="customerId" required><option value="">Selecione</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            )}
            <div className="formgrid">
              <Field label="Marca"><input name="brand" required defaultValue={edit?.brand} /></Field>
              <Field label="Modelo"><input name="model" required defaultValue={edit?.model} /></Field>
              <Field label="Placa"><input name="plate" placeholder="ABC1D23" defaultValue={edit?.plate ?? ""} /></Field>
              <Field label="Ano modelo"><input name="modelYear" type="text" inputMode="numeric" defaultValue={edit?.modelYear ?? ""} /></Field>
              <Field label="KM atual"><input name="currentKm" type="text" inputMode="numeric" defaultValue={edit?.currentKm ?? ""} /></Field>
              {!edit && <Field label="Cilindrada"><input name="displacementCc" type="text" inputMode="numeric" /></Field>}
            </div>
            <Field label="Cor"><input name="color" defaultValue={edit?.color ?? ""} /></Field>
            <Field label="Observações técnicas"><textarea name="notes" defaultValue={edit?.notes ?? ""} /></Field>
            <button>{edit ? "Salvar alterações" : "Cadastrar moto"}</button>
          </form>
        </section>
        <section className="card span8">
          <div className="section-title"><h2>Frota atendida</h2><span className="muted">{rows.length} {rows.length === 1 ? "moto" : "motos"}</span></div>
          <table>
            <thead><tr><th>Moto</th><th>Cliente</th><th>KM</th><th>Histórico</th><th><span className="sr-only">Ações</span></th></tr></thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.id}>
                  <td><b>{v.brand} {v.model}</b><div className="muted tiny">{v.plate || "Sem placa"} · {v.modelYear || "—"}</div></td>
                  <td>{v.customer.name}</td>
                  <td>{v.currentKm.toLocaleString("pt-BR")}</td>
                  <td>{v._count.workOrders} OS</td>
                  <td>{v.customer.name === CLIENTE_ANONIMIZADO ? <span className="muted tiny">Dados excluídos</span> : <Link className="tiny" href={`/vehicles?editar=${v.id}`} aria-label={`Editar ${v.brand} ${v.model} ${v.plate ?? ""}`}>Editar</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="empty">Nenhuma moto ainda. Cadastre o cliente primeiro e depois a moto dele.</div>}
        </section>
      </div>
    </AppShell>
  );
}
