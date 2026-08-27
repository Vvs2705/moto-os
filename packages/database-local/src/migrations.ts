import { localDatabaseSchema } from "./schema";

export type LocalMigration = { version: number; name: string; sql: string };

// Mutable business entities: optimistic version + sync tracking + soft delete.
const entityColumns = `
  version INTEGER NOT NULL DEFAULT 1,
  sync_status TEXT NOT NULL DEFAULT 'PENDING',
  synced_at TEXT,
  device_id TEXT NOT NULL,
  created_by_device_id TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL`;

// Immutable events (ledger rows): never updated or deleted, only compensated.
const eventColumns = `
  sync_status TEXT NOT NULL DEFAULT 'PENDING',
  synced_at TEXT,
  device_id TEXT NOT NULL,
  created_at TEXT NOT NULL`;

// Money is stored as INTEGER cents and quantities as INTEGER thousandths: exact math, no REAL drift.
const p0Schema = `
CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  plate TEXT,
  chassis TEXT,
  renavam TEXT,
  engine_number TEXT,
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  model_version TEXT,
  manufacture_year INTEGER,
  model_year INTEGER,
  color TEXT,
  fuel TEXT,
  displacement_cc INTEGER,
  current_km INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL DEFAULT 'MOTO',
  oil_spec TEXT,
  oil_volume TEXT,
  oil_filter TEXT,
  spark_plug TEXT,
  battery TEXT,
  front_tire TEXT,
  rear_tire TEXT,
  chain_kit TEXT,
  notes TEXT,
  ${entityColumns},
  FOREIGN KEY (customer_id) REFERENCES customers(id)
);
CREATE INDEX IF NOT EXISTS idx_vehicles_org_plate ON vehicles (organization_id, plate);
CREATE INDEX IF NOT EXISTS idx_vehicles_org_customer ON vehicles (organization_id, customer_id);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  barcode TEXT,
  oem_code TEXT,
  manufacturer_code TEXT,
  name TEXT NOT NULL,
  category TEXT,
  brand TEXT,
  unit TEXT NOT NULL DEFAULT 'UN',
  location TEXT,
  cost_cents INTEGER NOT NULL DEFAULT 0,
  price_cents INTEGER NOT NULL DEFAULT 0,
  min_stock_thousandths INTEGER NOT NULL DEFAULT 0,
  max_stock_thousandths INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  ${entityColumns},
  UNIQUE (organization_id, sku)
);
CREATE INDEX IF NOT EXISTS idx_products_org_name ON products (organization_id, name);
CREATE INDEX IF NOT EXISTS idx_products_org_barcode ON products (organization_id, barcode);

CREATE TABLE IF NOT EXISTS quotes (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  current_version INTEGER NOT NULL DEFAULT 1,
  approved_version INTEGER,
  valid_until TEXT,
  expected_at TEXT,
  notes TEXT,
  total_cents INTEGER NOT NULL DEFAULT 0,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  approved_at TEXT,
  approval_channel TEXT,
  approved_by_user_id TEXT,
  ${entityColumns},
  UNIQUE (organization_id, number),
  FOREIGN KEY (customer_id) REFERENCES customers(id),
  FOREIGN KEY (vehicle_id) REFERENCES vehicles(id)
);
CREATE INDEX IF NOT EXISTS idx_quotes_org_status ON quotes (organization_id, status);

CREATE TABLE IF NOT EXISTS quote_items (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  quote_id TEXT NOT NULL,
  quote_version INTEGER NOT NULL,
  type TEXT NOT NULL,
  description TEXT NOT NULL,
  product_id TEXT,
  quantity_thousandths INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  ${entityColumns},
  FOREIGN KEY (quote_id) REFERENCES quotes(id),
  FOREIGN KEY (product_id) REFERENCES products(id)
);
CREATE INDEX IF NOT EXISTS idx_quote_items_quote_version ON quote_items (quote_id, quote_version);

CREATE TABLE IF NOT EXISTS work_orders (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  quote_id TEXT UNIQUE,
  number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  entry_km INTEGER NOT NULL,
  exit_km INTEGER,
  complaint TEXT,
  diagnosis TEXT,
  notes TEXT,
  entry_at TEXT NOT NULL,
  expected_at TEXT,
  completed_at TEXT,
  delivered_at TEXT,
  total_cents INTEGER NOT NULL DEFAULT 0,
  ${entityColumns},
  UNIQUE (organization_id, number),
  FOREIGN KEY (customer_id) REFERENCES customers(id),
  FOREIGN KEY (vehicle_id) REFERENCES vehicles(id),
  FOREIGN KEY (quote_id) REFERENCES quotes(id)
);
CREATE INDEX IF NOT EXISTS idx_work_orders_org_status ON work_orders (organization_id, status);

CREATE TABLE IF NOT EXISTS work_order_items (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  work_order_id TEXT NOT NULL,
  type TEXT NOT NULL,
  description TEXT NOT NULL,
  product_id TEXT,
  quantity_thousandths INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  ${entityColumns},
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id),
  FOREIGN KEY (product_id) REFERENCES products(id)
);
CREATE INDEX IF NOT EXISTS idx_work_order_items_wo ON work_order_items (work_order_id);

CREATE TABLE IF NOT EXISTS work_order_status_history (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  work_order_id TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  user_id TEXT NOT NULL,
  note TEXT,
  ${eventColumns},
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_history_wo_created ON work_order_status_history (work_order_id, created_at);

CREATE TABLE IF NOT EXISTS checklist_entries (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  work_order_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  template_name TEXT NOT NULL DEFAULT 'Entrada padrão',
  payload TEXT NOT NULL,
  signed_name TEXT,
  ${eventColumns},
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id)
);
CREATE INDEX IF NOT EXISTS idx_checklist_org_wo ON checklist_entries (organization_id, work_order_id);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  work_order_id TEXT,
  type TEXT NOT NULL,
  quantity_thousandths INTEGER NOT NULL,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  reference TEXT,
  note TEXT,
  user_id TEXT NOT NULL,
  compensates_movement_id TEXT,
  ${eventColumns},
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id)
);
CREATE INDEX IF NOT EXISTS idx_stock_movements_org_product ON stock_movements (organization_id, product_id, created_at);

CREATE TABLE IF NOT EXISTS stock_reservations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quote_id TEXT NOT NULL,
  quantity_thousandths INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  released_at TEXT,
  ${entityColumns},
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (quote_id) REFERENCES quotes(id)
);
CREATE INDEX IF NOT EXISTS idx_stock_reservations_org_product_active ON stock_reservations (organization_id, product_id, active);

CREATE TABLE IF NOT EXISTS financial_accounts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  customer_id TEXT,
  type TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  paid_at TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN',
  origin_type TEXT,
  origin_id TEXT,
  ${entityColumns},
  FOREIGN KEY (customer_id) REFERENCES customers(id)
);
CREATE INDEX IF NOT EXISTS idx_financial_accounts_org ON financial_accounts (organization_id, type, status, due_date);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  financial_account_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  method TEXT NOT NULL,
  reverses_payment_id TEXT,
  user_id TEXT NOT NULL,
  note TEXT,
  ${eventColumns},
  FOREIGN KEY (financial_account_id) REFERENCES financial_accounts(id)
);
CREATE INDEX IF NOT EXISTS idx_payments_org_account ON payments (organization_id, financial_account_id, created_at);

CREATE TABLE IF NOT EXISTS cash_sessions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  opened_by_user_id TEXT NOT NULL,
  closed_by_user_id TEXT,
  opening_amount_cents INTEGER NOT NULL,
  closing_counted_cents INTEGER,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  ${entityColumns}
);
CREATE INDEX IF NOT EXISTS idx_cash_sessions_org_opened ON cash_sessions (organization_id, opened_at);

CREATE TABLE IF NOT EXISTS cash_movements (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  cash_session_id TEXT NOT NULL,
  type TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  corrects_movement_id TEXT,
  ${eventColumns},
  FOREIGN KEY (cash_session_id) REFERENCES cash_sessions(id)
);
CREATE INDEX IF NOT EXISTS idx_cash_movements_session ON cash_movements (cash_session_id, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  user_id TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  before_json TEXT,
  after_json TEXT,
  ${eventColumns}
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created ON audit_logs (organization_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_org_entity ON audit_logs (organization_id, entity, entity_id);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  category TEXT NOT NULL,
  local_path TEXT NOT NULL,
  remote_url TEXT,
  mime_type TEXT NOT NULL,
  original_name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  visible_to_customer INTEGER NOT NULL DEFAULT 0,
  uploaded_by_user_id TEXT NOT NULL,
  upload_status TEXT NOT NULL DEFAULT 'PENDING',
  ${entityColumns}
);
CREATE INDEX IF NOT EXISTS idx_media_org_entity ON media (organization_id, entity_type, entity_id, created_at);
`;

export const localMigrations: LocalMigration[] = [
  { version: 1, name: "foundation", sql: localDatabaseSchema },
  { version: 2, name: "p0-entities", sql: p0Schema },
  {
    version: 3,
    name: "outbox-retry",
    sql: `ALTER TABLE sync_outbox ADD COLUMN next_retry_at TEXT;
CREATE INDEX IF NOT EXISTS idx_sync_outbox_retry ON sync_outbox (organization_id, status, next_retry_at);`,
  },
  {
    version: 4,
    name: "sync-inbox-and-conflicts",
    sql: `CREATE TABLE IF NOT EXISTS sync_inbox (
  event_id TEXT PRIMARY KEY,
  sequence INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_conflicts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  remote_payload TEXT NOT NULL,
  local_state TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN',
  resolution_note TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_open ON sync_conflicts (organization_id, status, created_at);`,
  },
  {
    version: 5,
    name: "tx-guard",
    // Usado por escritas otimistas: inserir 0 viola o CHECK e ABORTA a transação inteira.
    sql: `CREATE TABLE IF NOT EXISTS _tx_guard (ok INTEGER NOT NULL CHECK (ok = 1));`,
  },
  {
    version: 6,
    name: "part-sales-and-auto-consume",
    sql: `ALTER TABLE work_order_items ADD COLUMN consumed_thousandths INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS part_sales (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  number TEXT NOT NULL,
  customer_id TEXT,
  total_cents INTEGER NOT NULL,
  payment_method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMPLETED',
  note TEXT,
  user_id TEXT NOT NULL,
  ${entityColumns},
  UNIQUE (organization_id, number),
  FOREIGN KEY (customer_id) REFERENCES customers(id)
);
CREATE INDEX IF NOT EXISTS idx_part_sales_org_created ON part_sales (organization_id, created_at);

CREATE TABLE IF NOT EXISTS part_sale_items (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  part_sale_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  description TEXT NOT NULL,
  quantity_thousandths INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  ${entityColumns},
  FOREIGN KEY (part_sale_id) REFERENCES part_sales(id),
  FOREIGN KEY (product_id) REFERENCES products(id)
);
CREATE INDEX IF NOT EXISTS idx_part_sale_items_sale ON part_sale_items (part_sale_id);`,
  },
  {
    version: 7,
    name: "mechanic-notes-and-assignment",
    // mechanic_notes NUNCA sai para o portal do cliente — é anotação interna da bancada.
    sql: `ALTER TABLE work_orders ADD COLUMN mechanic_notes TEXT;
ALTER TABLE work_orders ADD COLUMN mechanic_user_id TEXT;
ALTER TABLE work_orders ADD COLUMN mechanic_name TEXT;`,
  },
  {
    version: 8,
    name: "drop-materialized-consumed",
    // O consumido por peça passou a ser DERIVADO dos stock_movements da OS. A coluna era local do
    // dispositivo (não existe no servidor, não viajava em nenhum evento): o outro balcão puxava a OS
    // com ela zerada, concluía, e dava baixa em dobro. Sem coluna, não há o que dessincronizar.
    sql: `ALTER TABLE work_order_items DROP COLUMN consumed_thousandths;`,
  },
  {
    version: 9,
    name: "part-nature",
    // Natureza da peça (CDC art. 21/70). default_nature é obrigatória (a UI sempre escolhe, default
    // legal = nova original); as demais colunas de item ficam NULL para linhas gravadas antes desta
    // regra ("não informado"), e a autorização é nullable pois só existe quando há peça não original.
    sql: `ALTER TABLE products ADD COLUMN default_nature TEXT NOT NULL DEFAULT 'NOVA_ORIGINAL';
ALTER TABLE quote_items ADD COLUMN nature TEXT;
ALTER TABLE work_order_items ADD COLUMN nature TEXT;
ALTER TABLE part_sale_items ADD COLUMN nature TEXT;
ALTER TABLE work_orders ADD COLUMN parts_authorization TEXT;
ALTER TABLE part_sales ADD COLUMN parts_authorization TEXT;`,
  },
  {
    version: 10,
    name: "financial-category",
    // Categoria do lançamento financeiro (SERVICO/VENDA nas entradas; PECA/MAO_DE_OBRA/COMISSAO/... nas
    // saídas). NULL em contas antigas. É o que transforma o financeiro num controle real de entrada e
    // saída, com mão de obra e comissão do mecânico separadas.
    sql: `ALTER TABLE financial_accounts ADD COLUMN category TEXT;`,
  },
  {
    version: 11,
    name: "cash-single-open",
    // Um caixa aberto por organização, imposto pelo banco (espelha o índice parcial do Postgres).
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_one_open ON cash_sessions (organization_id) WHERE closed_at IS NULL AND deleted_at IS NULL;`,
  },
];
