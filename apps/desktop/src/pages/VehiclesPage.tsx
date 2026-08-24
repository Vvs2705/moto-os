import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createLocalVehicle, listLocalCustomers, listLocalVehicles, updateLocalVehicle, type LocalCustomerRow, type LocalDbExecutor, type LocalVehicleRow } from "../../../../packages/database-local/src";
import { errorMessage, styles, type PageContext } from "../ui";

export function VehiclesPage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [customers, setCustomers] = useState<LocalCustomerRow[]>([]);
  const [vehicles, setVehicles] = useState<LocalVehicleRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ customerId: "", brand: "", model: "", plate: "", modelYear: "", currentKm: "" });

  const refresh = useCallback(async () => {
    setCustomers(await listLocalCustomers(db, ctx.organizationId));
    setVehicles(await listLocalVehicles(db, ctx.organizationId));
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  const customerName = (id: string) => customers.find((c) => c.id === id)?.name ?? id.slice(0, 8);
  const [editing, setEditing] = useState<{ id: string; baseVersion: number; currentKm: string; color: string } | null>(null);

  async function saveEdit() {
    if (!editing) return;
    try {
      await updateLocalVehicle(db, { organizationId: ctx.organizationId, vehicleId: editing.id, baseVersion: editing.baseVersion, patch: { currentKm: Number(editing.currentKm) || 0, color: editing.color.trim() || null } }, { deviceId: ctx.deviceId });
      setEditing(null);
      setError(null);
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
      <h2>Motos</h2>
      <form onSubmit={submit} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        <select style={styles.input} required value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
          <option value="">Cliente…</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input style={styles.input} placeholder="Marca" required value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} />
        <input style={styles.input} placeholder="Modelo" required value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
        <input style={styles.input} placeholder="Placa" value={form.plate} onChange={(e) => setForm({ ...form, plate: e.target.value })} />
        <input style={styles.input} placeholder="Ano" type="number" value={form.modelYear} onChange={(e) => setForm({ ...form, modelYear: e.target.value })} />
        <input style={styles.input} placeholder="KM atual" type="number" value={form.currentKm} onChange={(e) => setForm({ ...form, currentKm: e.target.value })} />
        <button style={styles.button} type="submit">Salvar</button>
      </form>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      <table style={styles.table}>
        <thead><tr><th align="left">Cliente</th><th align="left">Moto</th><th align="left">Placa</th><th align="left">KM</th><th align="left">Sync</th><th /></tr></thead>
        <tbody>
          {vehicles.map((v) => (
            <tr key={v.id} style={styles.row}>
              <td>{customerName(v.customer_id)}</td><td>{v.brand} {v.model}{v.model_year ? ` ${v.model_year}` : ""}</td><td>{v.plate ?? "—"}</td>
              <td>{editing?.id === v.id ? <input style={{ ...styles.input, width: 90 }} value={editing.currentKm} onChange={(e) => setEditing({ ...editing, currentKm: e.target.value })} /> : v.current_km}</td>
              <td><small>[{v.sync_status}]</small></td>
              <td>
                {editing?.id === v.id ? (
                  <>
                    <input style={{ ...styles.input, width: 90 }} placeholder="Cor" value={editing.color} onChange={(e) => setEditing({ ...editing, color: e.target.value })} />
                    <button style={styles.button} onClick={() => void saveEdit()}>Salvar edição</button>
                    <button style={styles.secondary} onClick={() => setEditing(null)}>Cancelar</button>
                  </>
                ) : (
                  <button style={{ ...styles.secondary, padding: "2px 8px" }} onClick={() => setEditing({ id: v.id, baseVersion: v.version, currentKm: String(v.current_km), color: v.color ?? "" })}>Editar</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
