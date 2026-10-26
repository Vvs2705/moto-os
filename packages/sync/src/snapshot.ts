/**
 * Carga inicial do app da oficina (GET /api/v1/sync/snapshot). Um PC novo, trocado ou reinstalado
 * recebia o estado só refazendo o log de sync inteiro desde o primeiro evento: com o log podado ele
 * travava em FK (achado ALTO A2 de 2026-10-23). Agora ele baixa o estado ATUAL de cada tabela e segue
 * pelo pull a partir do cursor que veio junto.
 *
 * Contrato compartilhado entre o servidor (que monta as linhas) e o desktop (que grava no SQLite): as
 * colunas são as do SQLite, em centavos/milésimos, na ordem desta lista. O desktop só aceita tabela e
 * coluna que estão AQUI — nada vindo do JSON vira nome de tabela ou coluna no SQL.
 * A ordem das tabelas respeita as FKs do SQLite (pai antes de filho).
 */
export type SnapshotTableKind = "entity" | "event";
export type SnapshotTable = { table: string; kind: SnapshotTableKind; columns: readonly string[] };

export const snapshotTables = [
  { table: "customers", kind: "entity", columns: ["id", "name", "document", "phone", "whatsapp", "email", "address", "city", "notes", "marketing_consent", "version", "deleted_at", "created_at", "updated_at"] },
  { table: "vehicles", kind: "entity", columns: ["id", "customer_id", "plate", "chassis", "renavam", "engine_number", "brand", "model", "model_version", "manufacture_year", "model_year", "color", "fuel", "displacement_cc", "current_km", "type", "oil_spec", "oil_volume", "oil_filter", "spark_plug", "battery", "front_tire", "rear_tire", "chain_kit", "notes", "version", "deleted_at", "created_at", "updated_at"] },
  { table: "products", kind: "entity", columns: ["id", "sku", "barcode", "oem_code", "manufacturer_code", "name", "category", "brand", "unit", "location", "cost_cents", "price_cents", "min_stock_thousandths", "max_stock_thousandths", "active", "default_nature", "version", "created_at", "updated_at"] },
  { table: "quotes", kind: "entity", columns: ["id", "customer_id", "vehicle_id", "number", "status", "current_version", "approved_version", "valid_until", "expected_at", "notes", "total_cents", "discount_cents", "approved_at", "approval_channel", "version", "created_at", "updated_at"] },
  { table: "quote_items", kind: "entity", columns: ["id", "quote_id", "quote_version", "type", "description", "product_id", "quantity_thousandths", "unit_price_cents", "unit_cost_cents", "discount_cents", "nature", "version", "created_at", "updated_at"] },
  { table: "work_orders", kind: "entity", columns: ["id", "customer_id", "vehicle_id", "quote_id", "number", "status", "entry_km", "exit_km", "complaint", "diagnosis", "notes", "entry_at", "expected_at", "completed_at", "delivered_at", "total_cents", "mechanic_notes", "mechanic_user_id", "mechanic_name", "parts_authorization", "version", "created_at", "updated_at"] },
  { table: "work_order_items", kind: "entity", columns: ["id", "work_order_id", "type", "description", "product_id", "quantity_thousandths", "unit_price_cents", "unit_cost_cents", "nature", "version", "created_at", "updated_at"] },
  { table: "work_order_status_history", kind: "event", columns: ["id", "work_order_id", "from_status", "to_status", "user_id", "note", "created_at"] },
  { table: "checklist_entries", kind: "event", columns: ["id", "work_order_id", "user_id", "template_name", "payload", "signed_name", "created_at"] },
  { table: "stock_reservations", kind: "entity", columns: ["id", "product_id", "quote_id", "quantity_thousandths", "active", "released_at", "version", "created_at", "updated_at"] },
  { table: "stock_movements", kind: "event", columns: ["id", "product_id", "work_order_id", "type", "quantity_thousandths", "unit_cost_cents", "reference", "note", "user_id", "created_at"] },
  { table: "part_sales", kind: "entity", columns: ["id", "number", "customer_id", "total_cents", "payment_method", "status", "note", "user_id", "parts_authorization", "version", "created_at", "updated_at"] },
  { table: "part_sale_items", kind: "entity", columns: ["id", "part_sale_id", "product_id", "description", "quantity_thousandths", "unit_price_cents", "unit_cost_cents", "nature", "version", "created_at", "updated_at"] },
  { table: "financial_accounts", kind: "entity", columns: ["id", "customer_id", "type", "description", "amount_cents", "due_date", "paid_at", "status", "origin_type", "origin_id", "category", "version", "created_at", "updated_at"] },
  { table: "payments", kind: "event", columns: ["id", "financial_account_id", "amount_cents", "method", "reverses_payment_id", "user_id", "note", "created_at"] },
  { table: "cash_sessions", kind: "entity", columns: ["id", "opened_by_user_id", "closed_by_user_id", "opening_amount_cents", "closing_counted_cents", "opened_at", "closed_at", "version", "created_at", "updated_at"] },
  { table: "cash_movements", kind: "event", columns: ["id", "cash_session_id", "type", "description", "amount_cents", "user_id", "created_at"] },
] as const satisfies readonly SnapshotTable[];

export type SnapshotTableName = (typeof snapshotTables)[number]["table"];
export type SnapshotValue = string | number | null;

/** Evento já refletido nas linhas da carga, mas com sequence acima do cursor: o pull não deve reaplicá-lo. */
export type SnapshotCoveredEvent = { id: string; sequence: number; deviceId: string; eventType: string };

export type SyncSnapshot = {
  /** Cursor do pull a partir do qual o dispositivo continua (mesma marca d'água do /pull). */
  cursor: number;
  covered: SnapshotCoveredEvent[];
  /** Linhas por tabela, cada linha na ordem de `columns` da tabela. Tabela ausente = o papel não vê. */
  tables: Partial<Record<SnapshotTableName, SnapshotValue[][]>>;
  generatedAt: string;
};

/** Id do "dispositivo" dono das linhas da carga inicial no SQLite (as linhas exigem device_id com FK). */
export const SNAPSHOT_DEVICE_ID = "servidor-carga-inicial";

/**
 * Carga em lotes (GET /api/v1/sync/snapshot com `Accept: application/x-ndjson`): uma linha JSON por parte,
 * nesta ordem — `start` (cursor e eventos cobertos, da mesma foto das linhas), vários `rows` (até mil linhas
 * de UMA tabela, pai antes dos filhos) e `end` com o total de linhas. Sem o `end` a carga está incompleta
 * (conexão caiu ou o servidor falhou no meio) e o PC não marca a carga como feita.
 */
export const SNAPSHOT_NDJSON = "application/x-ndjson";
export type SnapshotPart =
  | { type: "start"; cursor: number; covered: SnapshotCoveredEvent[]; generatedAt: string }
  | { type: "rows"; table: SnapshotTableName; rows: SnapshotValue[][] }
  | { type: "end"; rows: number };
