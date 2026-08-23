# Phase 2 Desktop Offline Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the first testable offline-first foundation for Caio Motos without rewriting the current MVP.

**Architecture:** Extract pure domain rules from the Next/Prisma app into `packages/domain`, then add local-first primitives for device identity and outbox events in small, tested modules. Tauri and SQLite setup should consume these primitives instead of duplicating business rules.

**Tech Stack:** TypeScript strict, Vitest, Next.js 15, Prisma/PostgreSQL current app, future Tauri desktop, future SQLite local database.

**Spec:** `docs/offline-first-migration-plan.md`

## Global Constraints

- Local database is persistent source of truth, not cache.
- Every business entity must carry `organization_id`.
- Critical sync operations must be idempotent.
- Stock, cash and finance must sync immutable events, not final balances.
- No production code without a failing test first.
- Do not rewrite the current Next.js MVP from scratch.
- Do not deploy yet.

---

### Task 1: Domain Package For Pure Rules

**Files:**
- Create: `packages/domain/src/work-order.ts`
- Create: `packages/domain/src/rbac.ts`
- Create: `packages/domain/src/stock.ts`
- Create: `packages/domain/src/index.ts`
- Create: `packages/domain/src/*.test.ts`
- Modify: `package.json`
- Modify: `tsconfig.json`

**Interfaces:**
- Produces: `canTransitionWorkOrder(from: WorkOrderStatusValue, to: WorkOrderStatusValue): boolean`
- Produces: `assertWorkOrderTransition(from: WorkOrderStatusValue, to: WorkOrderStatusValue): void`
- Produces: `hasPermission(role: RoleValue, permission: PermissionValue): boolean`
- Produces: `calculateStockAvailability(input: StockAvailabilityInput): StockAvailabilityResult[]`

- [x] **Step 1: Write failing tests**

Use Vitest tests for allowed/blocked OS transitions, OWNER wildcard permission, MECHANIC order-only permission, and stock availability from movements minus reservations.

- [x] **Step 2: Run tests to verify RED**

Run: `npm test -- --run packages/domain/src/*.test.ts`

Expected: FAIL because `vitest` and production modules do not exist yet.

- [x] **Step 3: Add minimal implementation**

Install Vitest and create the domain files with string literal types that mirror current Prisma enums without importing `@prisma/client`.

- [x] **Step 4: Run tests to verify GREEN**

Run: `npm test -- --run packages/domain/src/*.test.ts`

Expected: PASS.

- [x] **Step 5: Integrate existing app where low-risk**

Modify `lib/workflow.ts` to delegate transition checks to `packages/domain/src/work-order.ts` while preserving the exported `transitions` and `canTransition` API used by pages.

- [x] **Step 6: Verify app**

Run: `npx tsc --noEmit` and `npm run build`.

### Task 2: Local Sync Types And Outbox Contract

**Files:**
- Create: `packages/sync/src/events.ts`
- Create: `packages/sync/src/outbox.ts`
- Create: `packages/sync/src/index.ts`
- Create: `packages/sync/src/*.test.ts`

**Interfaces:**
- Produces: `SyncEventType`
- Produces: `OutboxEvent`
- Produces: `createOutboxEvent(input: CreateOutboxEventInput): OutboxEvent`
- Produces: `makeIdempotencyKey(deviceId: string, eventId: string): string`

- [x] **Step 1: Write failing tests**

Test that `createOutboxEvent` creates a pending event with UUID, organization ID, device ID, payload, zero attempts and `device_id:event_id` idempotency key.

- [x] **Step 2: Run RED**

Run: `npm test -- --run packages/sync/src/*.test.ts`

Expected: FAIL because package files do not exist.

- [x] **Step 3: Implement minimal sync contract**

Create pure TypeScript event/outbox helpers without database access.

- [x] **Step 4: Run GREEN**

Run: `npm test -- --run packages/sync/src/*.test.ts`

Expected: PASS.

### Task 3: Device Identity Contract

**Files:**
- Create: `packages/device/src/device.ts`
- Create: `packages/device/src/index.ts`
- Create: `packages/device/src/device.test.ts`

**Interfaces:**
- Produces: `DeviceRecord`
- Produces: `createDeviceRecord(input: CreateDeviceRecordInput): DeviceRecord`

- [x] **Step 1: Write failing tests**

Test UUID creation, organization ID preservation, platform/name/app version fields, and empty `revokedAt`.

- [x] **Step 2: Run RED**

Run: `npm test -- --run packages/device/src/device.test.ts`

Expected: FAIL because package files do not exist.

- [x] **Step 3: Implement minimal device contract**

Use `crypto.randomUUID()` and ISO timestamps.

- [x] **Step 4: Run GREEN**

Run: `npm test -- --run packages/device/src/device.test.ts`

Expected: PASS.

### Task 4: Desktop Scaffold Decision Point

**Files:**
- Modify: `docs/offline-first-migration-plan.md`
- Create or modify after package verification: Tauri files under `apps/desktop`.

**Interfaces:**
- Consumes: domain, sync and device package contracts.
- Produces: documented desktop scaffold command and local data directory convention.

- [x] **Step 1: Verify current Tauri requirements**

Use official Tauri documentation before adding dependencies.

Result on 2026-08-23: official Tauri v2 docs confirm Windows requires Microsoft C++ Build Tools, WebView2 and Rust. This machine has `winget`, but `rustc`, `cargo` and `cl` are not currently available in PATH, so Tauri build/installer validation is blocked until prerequisites are installed.

- [x] **Step 2: Add scaffold only after packages pass**

Create `apps/desktop` with Tauri/React/TypeScript wiring and no duplicated business rules.

- [ ] **Step 3: Verify scaffold**

Run the package tests, typecheck and Tauri build prerequisites check. Do not claim Windows installer readiness until `CaioMotos-Setup.exe` is generated and tested.

### Task 5: Local SQLite Schema Foundation

**Files:**
- Create: `packages/database-local/src/schema.ts`
- Create: `packages/database-local/src/schema.test.ts`
- Create: `packages/database-local/src/index.ts`

**Interfaces:**
- Produces: `localDatabaseSchema: string`

- [x] **Step 1: Write failing tests**

Use `node:sqlite` `DatabaseSync(":memory:")` to apply the schema and insert a device, a customer and an outbox event.

- [x] **Step 2: Run RED**

Run: `npm test -- --run packages/database-local/src`

Expected: FAIL because `./schema` does not exist.

- [x] **Step 3: Implement minimal SQLite schema**

Create `devices`, `sync_outbox` and `customers` tables with offline-first metadata and indexes.

- [x] **Step 4: Run GREEN and app verification**

Run: `npm test -- --run packages/database-local/src`, `npm test -- --run packages`, `npx tsc --noEmit` and `npm run build`.
