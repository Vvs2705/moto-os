import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createLocalCustomer, listLocalCustomers, updateLocalCustomer, type LocalCustomerRow, type LocalDbExecutor } from "../../../packages/database-local/src";
import { loadStoredAuth, loginOffline, loginOnline, type StoredAuth } from "./auth";
import { runDailyBackup } from "./backup";
import { DEFAULT_API_BASE_URL, openLocalDb, type LocalBoot } from "./local-db";
import { CashPage } from "./pages/CashPage";
import { FinancePage } from "./pages/FinancePage";
import { InventoryPage } from "./pages/InventoryPage";
import { QuotesPage } from "./pages/QuotesPage";
import { ReportsPage } from "./pages/ReportsPage";
import { VehiclesPage } from "./pages/VehiclesPage";
import { WorkOrdersPage } from "./pages/WorkOrdersPage";
import { listLocalOutboxErrors, listLocalSyncConflicts, readSyncState, resolveLocalSyncConflict, SYNC_INTERVAL_MS, syncNow, type SyncState } from "./sync";
import { errorMessage, styles, type PageContext } from "./ui";

type Boot = { status: "loading" } | { status: "ready"; boot: LocalBoot; stored: StoredAuth | null } | { status: "error"; message: string };

export function App() {
  const [boot, setBoot] = useState<Boot>({ status: "loading" });
  const [auth, setAuth] = useState<StoredAuth | null>(null);

  useEffect(() => {
    openLocalDb()
      .then(async (b) => {
        runDailyBackup(b.db).catch((error: unknown) => console.error("backup failed", error));
        setBoot({ status: "ready", boot: b, stored: await loadStoredAuth(b.db) });
      })
      .catch((error: unknown) => setBoot({ status: "error", message: errorMessage(error) }));
  }, []);

  if (boot.status === "loading") return <Frame><p>Abrindo banco local…</p></Frame>;
  if (boot.status === "error") return <Frame><p style={{ color: "crimson" }}>Erro ao abrir banco local: {boot.message}</p></Frame>;
  if (!auth) return <Frame><Login boot={boot.boot} stored={boot.stored} onLogin={setAuth} /></Frame>;
  return <Shell db={boot.boot.db} deviceId={boot.boot.deviceId} auth={auth} onLogout={() => setAuth(null)} />;
}

function Frame({ children }: { children: React.ReactNode }) {
  return <main style={{ fontFamily: "system-ui", padding: 24, maxWidth: 1100, margin: "0 auto" }}><h1>Caio Motos — Desktop</h1>{children}</main>;
}

function Login({ boot, stored, onLogin }: { boot: LocalBoot; stored: StoredAuth | null; onLogin: (a: StoredAuth) => void }) {
  const [apiBaseUrl, setApiBaseUrl] = useState(stored?.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const [email, setEmail] = useState(stored?.email ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent, mode: "online" | "offline") {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onLogin(mode === "online" ? await loginOnline(boot.db, { apiBaseUrl, email, password, deviceId: boot.deviceId }) : await loginOffline(boot.db, { email, password }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => submit(e, navigator.onLine ? "online" : "offline")} style={{ display: "grid", gap: 8, maxWidth: 420 }}>
      <h2>Entrar</h2>
      <p style={{ color: "#475569" }}>
        Dispositivo <code>{boot.deviceId}</code>. {stored ? `Último login online: ${new Date(stored.lastOnlineLoginAt).toLocaleString()}` : "Primeiro acesso neste computador exige internet."}
      </p>
      <input style={styles.input} value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} placeholder="URL do servidor (ex.: https://app.caiomotos.com.br)" required />
      <input style={styles.input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail" required autoComplete="username" />
      <input style={styles.input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Senha" required autoComplete="current-password" />
      <div style={{ display: "flex", gap: 8 }}>
        <button style={styles.button} type="button" disabled={busy} onClick={(e) => submit(e, "online")}>Entrar (online)</button>
        <button style={styles.secondary} type="button" disabled={busy || !stored} onClick={(e) => submit(e, "offline")}>Entrar offline</button>
      </div>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
    </form>
  );
}

function useSync(db: LocalDbExecutor, auth: StoredAuth) {
  const deviceId = auth.session.deviceId;
  const organizationId = auth.session.organizationId;
  const [state, setState] = useState<SyncState | null>(null);
  const running = useRef(false);
  const lastError = useRef<string | null>(null);
  const lastRunAt = useRef<string | null>(null);

  // "online" means the server answered the last push, not merely that the NIC is up.
  const refresh = useCallback(async (batchTotal?: number) => {
    setState(await readSyncState(db, organizationId, { online: navigator.onLine && lastError.current === null, lastError: lastError.current, lastRunAt: lastRunAt.current, batchTotal }));
  }, [db, organizationId]);

  const run = useCallback(async () => {
    if (running.current || !navigator.onLine) return refresh();
    running.current = true;
    try {
      const summary = await readSyncState(db, organizationId, { online: true, lastError: null, lastRunAt: null });
      const result = await syncNow(db, organizationId, deviceId, auth.apiBaseUrl);
      lastError.current = result.error;
      lastRunAt.current = new Date().toISOString();
      await refresh(summary.pending + summary.error);
    } finally {
      running.current = false;
    }
  }, [db, organizationId, deviceId, auth.apiBaseUrl, refresh]);

  useEffect(() => {
    void run();
    const timer = setInterval(() => void run(), SYNC_INTERVAL_MS);
    const onOnline = () => void run();
    const onOffline = () => void refresh();
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => { clearInterval(timer); window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); };
  }, [run, refresh]);

  return { state, run, refresh };
}

const pages = [
  ["customers", "Clientes"], ["vehicles", "Motos"], ["inventory", "Produtos/Estoque"], ["quotes", "Orçamentos"],
  ["orders", "OS"], ["finance", "Financeiro"], ["cash", "Caixa"], ["reports", "Relatórios"], ["sync", "Sincronização"],
] as const;
type PageKey = (typeof pages)[number][0];

function Shell({ db, deviceId, auth, onLogout }: { db: LocalDbExecutor; deviceId: string; auth: StoredAuth; onLogout: () => void }) {
  const [page, setPage] = useState<PageKey>("customers");
  const sync = useSync(db, auth);
  const indicator = sync.state?.indicator ?? "VERIFICANDO…";
  const tone = indicator.startsWith("ERRO") ? "#b91c1c" : indicator.startsWith("OFFLINE") ? "#b45309" : indicator.startsWith("SINCRONIZANDO") ? "#1d4ed8" : "#15803d";
  const ctx: PageContext = { organizationId: auth.session.organizationId, userId: auth.session.userId, deviceId };
  const onChanged = () => void sync.refresh();

  return (
    <main style={{ fontFamily: "system-ui", maxWidth: 1100, margin: "0 auto" }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 24px", background: tone, color: "white" }}>
        <strong>{indicator}</strong>
        <span>{auth.session.name} · <button style={{ ...styles.secondary, padding: "2px 8px" }} onClick={onLogout}>Sair</button></span>
      </header>
      <nav style={{ display: "flex", gap: 8, padding: "8px 24px", borderBottom: "1px solid #e2e8f0", flexWrap: "wrap" }}>
        {pages.map(([key, label]) => (
          <button key={key} style={page === key ? styles.button : styles.secondary} onClick={() => setPage(key)}>{label}</button>
        ))}
      </nav>
      <section style={{ padding: 24 }}>
        {page === "customers" && <Customers db={db} ctx={ctx} onChanged={onChanged} />}
        {page === "vehicles" && <VehiclesPage db={db} ctx={ctx} onChanged={onChanged} />}
        {page === "inventory" && <InventoryPage db={db} ctx={ctx} onChanged={onChanged} />}
        {page === "quotes" && <QuotesPage db={db} ctx={ctx} onChanged={onChanged} />}
        {page === "orders" && <WorkOrdersPage db={db} ctx={ctx} onChanged={onChanged} />}
        {page === "finance" && <FinancePage db={db} ctx={ctx} onChanged={onChanged} />}
        {page === "cash" && <CashPage db={db} ctx={ctx} onChanged={onChanged} />}
        {page === "reports" && <ReportsPage db={db} ctx={ctx} />}
        {page === "sync" && <SyncDiagnostics db={db} deviceId={deviceId} auth={auth} state={sync.state} onSyncNow={() => void sync.run()} />}
      </section>
    </main>
  );
}

function Customers({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [customers, setCustomers] = useState<LocalCustomerRow[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; baseVersion: number; name: string; phone: string } | null>(null);
  const refresh = useCallback(() => listLocalCustomers(db, ctx.organizationId).then(setCustomers).catch((e: unknown) => setError(errorMessage(e))), [db, ctx.organizationId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await createLocalCustomer(db, { organizationId: ctx.organizationId, name: name.trim(), phone: phone.trim() || null }, { deviceId: ctx.deviceId });
      setName(""); setPhone(""); setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function saveEdit() {
    if (!editing) return;
    try {
      await updateLocalCustomer(db, { organizationId: ctx.organizationId, customerId: editing.id, baseVersion: editing.baseVersion, patch: { name: editing.name.trim(), phone: editing.phone.trim() || null } }, { deviceId: ctx.deviceId });
      setEditing(null);
      setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <h2>Clientes</h2>
      <form onSubmit={submit} style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <input style={styles.input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome" required />
        <input style={styles.input} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Telefone" />
        <button style={styles.button} type="submit">Salvar</button>
      </form>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      <ul>
        {customers.map((c) => (
          <li key={c.id} style={{ marginBottom: 4 }}>
            {editing?.id === c.id ? (
              <span style={{ display: "inline-flex", gap: 8 }}>
                <input style={styles.input} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                <input style={styles.input} value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} placeholder="Telefone" />
                <button style={styles.button} onClick={() => void saveEdit()}>Salvar edição</button>
                <button style={styles.secondary} onClick={() => setEditing(null)}>Cancelar</button>
              </span>
            ) : (
              <>
                {c.name} {c.phone ? `— ${c.phone}` : ""} <small style={{ color: c.sync_status === "SYNCED" ? "#15803d" : "#b45309" }}>[{c.sync_status} v{c.version}]</small>
                <button style={{ ...styles.secondary, marginLeft: 8, padding: "2px 8px" }} onClick={() => setEditing({ id: c.id, baseVersion: c.version, name: c.name, phone: c.phone ?? "" })}>Editar</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function SyncDiagnostics({ db, deviceId, auth, state, onSyncNow }: { db: LocalDbExecutor; deviceId: string; auth: StoredAuth; state: SyncState | null; onSyncNow: () => void }) {
  const [errors, setErrors] = useState<Awaited<ReturnType<typeof listLocalOutboxErrors>>>([]);
  const [conflicts, setConflicts] = useState<Awaited<ReturnType<typeof listLocalSyncConflicts>>>([]);
  const organizationId = auth.session.organizationId;
  const reload = useCallback(() => Promise.all([listLocalOutboxErrors(db, organizationId).then(setErrors), listLocalSyncConflicts(db, organizationId).then(setConflicts)]), [db, organizationId]);
  useEffect(() => { void reload(); }, [reload, state]);

  return (
    <>
      <h2>Diagnóstico de sincronização</h2>
      <button style={styles.button} onClick={onSyncNow} disabled={!navigator.onLine}>Sincronizar agora</button>
      <dl style={{ display: "grid", gridTemplateColumns: "220px 1fr", rowGap: 4, marginTop: 16 }}>
        <dt>Servidor</dt><dd>{auth.apiBaseUrl}</dd>
        <dt>Dispositivo</dt><dd><code>{deviceId}</code></dd>
        <dt>Organização</dt><dd><code>{auth.session.organizationId}</code></dd>
        <dt>Conexão</dt><dd>{navigator.onLine ? "online" : "offline"}</dd>
        <dt>Pendentes / Enviando / Erros</dt><dd>{state ? `${state.pending} / ${state.syncing} / ${state.error}` : "—"}</dd>
        <dt>Última sincronização</dt><dd>{state?.lastSyncedAt ? new Date(state.lastSyncedAt).toLocaleString() : "nunca"}</dd>
        <dt>Última tentativa</dt><dd>{state?.lastRunAt ? new Date(state.lastRunAt).toLocaleString() : "—"}</dd>
        <dt>Último erro de transporte</dt><dd style={{ color: "crimson" }}>{state?.lastError ?? "—"}</dd>
        <dt>Último login online</dt><dd>{new Date(auth.lastOnlineLoginAt).toLocaleString()}</dd>
        <dt>Token expira em</dt><dd>{new Date(auth.tokenExpiresAt).toLocaleString()}</dd>
      </dl>
      <h3>Conflitos de sincronização ({conflicts.length})</h3>
      {conflicts.length === 0 ? <p>Nenhum.</p> : (
        <table style={styles.table}>
          <thead><tr><th align="left">Evento remoto</th><th align="left">Entidade</th><th align="left">Motivo</th><th align="left">Ação</th></tr></thead>
          <tbody>
            {conflicts.map((c) => (
              <tr key={c.id} style={styles.row}>
                <td>{c.event_type}</td><td>{c.entity_type} <code>{c.entity_id.slice(0, 8)}</code></td><td>{c.reason}</td>
                <td><button style={styles.secondary} onClick={() => void resolveLocalSyncConflict(db, organizationId, c.id, "KEEP_LOCAL", "Mantido estado local pelo operador").then(reload)}>Manter local</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>Eventos com erro</h3>
      {errors.length === 0 ? <p>Nenhum.</p> : (
        <table style={styles.table}>
          <thead><tr><th align="left">Evento</th><th align="left">Entidade</th><th align="left">Tentativas</th><th align="left">Erro</th><th align="left">Próxima tentativa</th></tr></thead>
          <tbody>
            {errors.map((e) => (
              <tr key={e.id} style={styles.row}>
                <td>{e.event_type}</td><td>{e.entity_type} <code>{e.entity_id.slice(0, 8)}</code></td><td>{e.attempts}</td><td style={{ color: "crimson" }}>{e.last_error}</td><td>{e.next_retry_at ? new Date(e.next_retry_at).toLocaleTimeString() : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
