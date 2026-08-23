import type { LocalDbExecutor } from "./bootstrap";
import { insertWithOutbox, type LocalWriteContext } from "./entity-write";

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
