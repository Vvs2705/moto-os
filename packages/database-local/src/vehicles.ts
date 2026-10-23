import type { LocalDbExecutor } from "./bootstrap";
import { insertWithOutbox, updateWithOutbox, type LocalWriteContext } from "./entity-write";

export type LocalVehicleInput = {
  organizationId: string;
  customerId: string;
  brand: string;
  model: string;
  plate?: string | null;
  chassis?: string | null;
  modelYear?: number | null;
  color?: string | null;
  currentKm?: number;
  notes?: string | null;
};

export type LocalVehicleRow = {
  id: string;
  organization_id: string;
  customer_id: string;
  brand: string;
  model: string;
  plate: string | null;
  model_year: number | null;
  color: string | null;
  current_km: number;
  version: number;
  sync_status: string;
};

export async function createLocalVehicle(db: LocalDbExecutor, input: LocalVehicleInput, ctx: LocalWriteContext) {
  const { id, outboxEventId } = await insertWithOutbox(
    db,
    {
      table: "vehicles",
      entityType: "Vehicle",
      eventType: "VehicleCreated",
      organizationId: input.organizationId,
      row: {
        customer_id: input.customerId,
        brand: input.brand,
        model: input.model,
        plate: input.plate ?? null,
        chassis: input.chassis ?? null,
        model_year: input.modelYear ?? null,
        color: input.color ?? null,
        current_km: input.currentKm ?? 0,
        notes: input.notes ?? null,
      },
      payload: { ...input },
    },
    ctx,
  );
  return { vehicleId: id, outboxEventId };
}

export function listLocalVehicles(db: LocalDbExecutor, organizationId: string, customerId?: string) {
  const base = "SELECT * FROM vehicles WHERE organization_id = ? AND deleted_at IS NULL";
  return customerId
    ? db.select<LocalVehicleRow>(`${base} AND customer_id = ? ORDER BY brand, model`, [organizationId, customerId])
    : db.select<LocalVehicleRow>(`${base} ORDER BY brand, model`, [organizationId]);
}

export type LocalVehiclePatch = Partial<Pick<LocalVehicleInput, "brand" | "model" | "plate" | "chassis" | "modelYear" | "color" | "currentKm" | "notes">>;

export async function updateLocalVehicle(
  db: LocalDbExecutor,
  input: { organizationId: string; vehicleId: string; baseVersion: number; patch: LocalVehiclePatch },
  ctx: LocalWriteContext,
) {
  const columns: Record<string, string | number | null> = {};
  const p = input.patch;
  if (p.brand !== undefined) columns.brand = p.brand;
  if (p.model !== undefined) columns.model = p.model;
  if (p.plate !== undefined) columns.plate = p.plate ?? null;
  if (p.chassis !== undefined) columns.chassis = p.chassis ?? null;
  if (p.modelYear !== undefined) columns.model_year = p.modelYear ?? null;
  if (p.color !== undefined) columns.color = p.color ?? null;
  if (p.notes !== undefined) columns.notes = p.notes ?? null;
  if (p.currentKm !== undefined) {
    if (!Number.isInteger(p.currentKm) || p.currentKm < 0) throw new Error("KM inválido: use número inteiro, zero ou mais.");
    columns.current_km = p.currentKm;
  }
  if (Object.keys(columns).length === 0) throw new Error("Nenhum campo para atualizar.");
  return updateWithOutbox(
    db,
    { table: "vehicles", entityType: "Vehicle", eventType: "VehicleUpdated", organizationId: input.organizationId, id: input.vehicleId, baseVersion: input.baseVersion, columns, patch: p },
    ctx,
  );
}
