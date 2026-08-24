import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createLocalVehicle, listLocalCustomers, listLocalVehicles, updateLocalVehicle, type LocalCustomerRow, type LocalDbExecutor, type LocalVehicleRow } from "../../../../packages/database-local/src";
import { IconCheck, IconEdit, IconPlus, IconX } from "../icons";
import { EmptyState, ErrorLine, PageHead, SyncBadge, cleanText, errorMessage, modelYears, onlyDigits, plateInput, type PageContext } from "../ui";

export function VehiclesPage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [customers, setCustomers] = useState<LocalCustomerRow[]>([]);
  const [vehicles, setVehicles] = useState<LocalVehicleRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ customerId: "", brand: "", model: "", plate: "", modelYear: "", currentKm: "" });
  const [editing, setEditing] = useState<{ id: string; baseVersion: number; currentKm: string; color: string } | null>(null);

  const refresh = useCallback(async () => {
    setCustomers(await listLocalCustomers(db, ctx.organizationId));
    setVehicles(await listLocalVehicles(db, ctx.organizationId));
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  const customerName = (id: string) => customers.find((c) => c.id === id)?.name ?? id.slice(0, 8);

  async function saveEdit() {
    if (!editing) return;
    try {
      await updateLocalVehicle(db, { organizationId: ctx.organizationId, vehicleId: editing.id, baseVersion: editing.baseVersion, patch: { currentKm: Number(editing.currentKm) || 0, color: editing.color.trim() || null } }, { deviceId: ctx.deviceId });
      setEditing(null); setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await createLocalVehicle(db, {
        organizationId: ctx.organizationId,
        customerId: form.customerId,
        brand: form.brand.trim(),
        model: form.model.trim(),
        plate: form.plate.trim() || null,
        modelYear: form.modelYear ? Number(form.modelYear) : null,
        currentKm: form.currentKm ? Number(form.currentKm) : 0,
      }, { deviceId: ctx.deviceId });
      setForm({ customerId: form.customerId, brand: "", model: "", plate: "", modelYear: "", currentKm: "" });
      setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <PageHead title="Motos" subtitle={`${vehicles.length} veículo${vehicles.length === 1 ? "" : "s"} vinculado${vehicles.length === 1 ? "" : "s"} a clientes`} />

      <form className="card card-pad form-bar mb" onSubmit={submit}>
        <select className="select" required value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
          <option value="">Cliente…</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input className="input input-w-md" placeholder="Marca" required value={form.brand} onChange={(e) => setForm({ ...form, brand: cleanText(e.target.value) })} />
        <input className="input input-w-md" placeholder="Modelo" required value={form.model} onChange={(e) => setForm({ ...form, model: cleanText(e.target.value) })} />
        <input className="input input-w-sm" placeholder="Placa" value={form.plate} onChange={(e) => setForm({ ...form, plate: plateInput(e.target.value) })} />
        <select className="select input-w-sm" value={form.modelYear} onChange={(e) => setForm({ ...form, modelYear: e.target.value })}>
          <option value="">Ano…</option>
          {modelYears().map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <input className="input input-w-sm" placeholder="KM atual" inputMode="numeric" value={form.currentKm} onChange={(e) => setForm({ ...form, currentKm: onlyDigits(e.target.value, 7) })} />
        <button className="btn btn-primary" type="submit"><IconPlus size={15} /> Cadastrar moto</button>
      </form>

      <div className="card">
        <div className="card-head"><h3>Frota atendida</h3><span className="badge badge-mute">{vehicles.length}</span></div>
        <ErrorLine>{error}</ErrorLine>
        {vehicles.length === 0 ? (
          <EmptyState title="Nenhuma moto cadastrada" hint="Selecione um cliente e cadastre a primeira moto." />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Cliente</th><th>Moto</th><th>Placa</th><th className="t-right">KM</th><th>Cor</th><th>Sinc.</th><th /></tr></thead>
              <tbody>
                {vehicles.map((v) => (
                  <tr key={v.id}>
                    <td className="muted">{customerName(v.customer_id)}</td>
                    <td className="t-strong">{v.brand} {v.model}{v.model_year ? ` · ${v.model_year}` : ""}</td>
                    <td><span className="badge badge-mute">{v.plate ?? "sem placa"}</span></td>
                    <td className="t-right num">
                      {editing?.id === v.id
                        ? <input className="input input-w-sm" inputMode="numeric" value={editing.currentKm} onChange={(e) => setEditing({ ...editing, currentKm: onlyDigits(e.target.value, 7) })} autoFocus />
                        : v.current_km.toLocaleString("pt-BR")}
                    </td>
                    <td className="muted">
                      {editing?.id === v.id
                        ? <input className="input input-w-sm" placeholder="Cor" value={editing.color} onChange={(e) => setEditing({ ...editing, color: cleanText(e.target.value) })} />
                        : (v.color ?? "—")}
                    </td>
                    <td><SyncBadge status={v.sync_status} /></td>
                    <td>
                      <div className="cell-actions">
                        {editing?.id === v.id ? (
                          <>
                            <button className="btn btn-primary btn-sm" onClick={() => void saveEdit()}><IconCheck size={13} /> Salvar edição</button>
                            <button className="btn btn-quiet btn-sm" onClick={() => setEditing(null)}><IconX size={13} /></button>
                          </>
                        ) : (
                          <button className="btn btn-quiet btn-sm" onClick={() => setEditing({ id: v.id, baseVersion: v.version, currentKm: String(v.current_km), color: v.color ?? "" })}><IconEdit size={13} /> Editar</button>
                        )}
                      </div>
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
