import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { anonymizeLocalCustomer, createLocalCustomer, listLocalCustomers, recoverStuckOutbox, updateLocalCustomer, type LocalCustomerRow, type LocalDbExecutor } from "../../../packages/database-local/src";
import { loadStoredAuth, loginOffline, loginOnline, TwoFactorRequiredError, type StoredAuth } from "./auth";
import { runDailyBackup } from "./backup";
import {
  IconAlert, IconBike, IconBolt, IconCash, IconChart, IconCheck, IconEdit, IconFile, IconLogout,
  IconCart, IconGrid, IconMoon, IconPackage, IconPlus, IconShield, IconSun, IconSync, IconUsers, IconWallet, IconWrench, IconX,
} from "./icons";
import { DEFAULT_API_BASE_URL, openLocalDb, type LocalBoot } from "./local-db";
import { CashPage } from "./pages/CashPage";
import { DashboardPage } from "./pages/DashboardPage";
import { FinancePage } from "./pages/FinancePage";
import { InventoryPage } from "./pages/InventoryPage";
import { PosPage } from "./pages/PosPage";
import { QuotesPage } from "./pages/QuotesPage";
import { ReportsPage } from "./pages/ReportsPage";
import { VehiclesPage } from "./pages/VehiclesPage";
import { WorkOrdersPage } from "./pages/WorkOrdersPage";
import { listLocalOutboxErrors, listLocalSyncConflicts, readSyncState, resolveLocalSyncConflict, SYNC_INTERVAL_MS, syncNow, type SyncState } from "./sync";
import { documentLabel, entityLabel, hasPermission, roleLabel, SUPPORT_EMAIL, syncEventTypeLabel, type RoleValue } from "../../../packages/domain/src";
import { EmptyState, ErrorLine, PageHead, SyncBadge, cleanText, documentMask, errorMessage, onlyDigits, parseDocument, parseEmail, type PageContext } from "./ui";

type Theme = "dark" | "light";

function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("theme") as Theme) ?? "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
  }, [theme]);
  return { theme, toggle: () => setTheme((t) => (t === "dark" ? "light" : "dark")) };
}

type Boot = { status: "loading" } | { status: "ready"; boot: LocalBoot; stored: StoredAuth | null } | { status: "error"; message: string };

export function App() {
  const [boot, setBoot] = useState<Boot>({ status: "loading" });
  const [auth, setAuth] = useState<StoredAuth | null>(null);

  useEffect(() => {
    openLocalDb()
      .then(async (b) => {
        runDailyBackup(b.db).catch((error: unknown) => console.error("backup failed", error));
        // Events left as SYNCING by a crash/power cut during a push never return to PENDING on their own;
        // awaited here so the outbox is clean before the first syncNow (which only starts once auth is set).
        await recoverStuckOutbox(b.db).catch((error: unknown) => console.error("outbox recovery failed", error));
        setBoot({ status: "ready", boot: b, stored: await loadStoredAuth(b.db) });
      })
      .catch((error: unknown) => setBoot({ status: "error", message: errorMessage(error) }));
  }, []);

  if (boot.status === "loading") {
    return (
      <div className="login-wrap">
        <div className="row anim-in" style={{ color: "var(--text-dim)" }}><span className="spinner" /> Abrindo banco local…</div>
      </div>
    );
  }
  if (boot.status === "error") {
    return (
      <div className="login-wrap">
        <div className="login-card card card-pad anim-pop">
          <ErrorLine>Erro ao abrir o banco local: {boot.message}</ErrorLine>
        </div>
      </div>
    );
  }
  if (!auth) return <Login boot={boot.boot} stored={boot.stored} onLogin={setAuth} />;
  return <Shell db={boot.boot.db} deviceId={boot.boot.deviceId} auth={auth} onLogout={() => setAuth(null)} />;
}

function BrandMark({ big }: { big?: boolean }) {
  return <span className="brand-mark"><IconBolt size={big ? 22 : 18} /></span>;
}

function Login({ boot, stored, onLogin }: { boot: LocalBoot; stored: StoredAuth | null; onLogin: (a: StoredAuth) => void }) {
  const [apiBaseUrl, setApiBaseUrl] = useState(stored?.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const [email, setEmail] = useState(stored?.email ?? "");
  const [password, setPassword] = useState("");
  // 2º fator: o servidor responde "2fa_required" e a tela passa a pedir o código (do app ou de recuperação)
  const [twoFactor, setTwoFactor] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = navigator.onLine;

  async function submit(event: FormEvent, mode: "online" | "offline") {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const second = twoFactor ? (useRecovery ? { recoveryCode: code } : { totp: code }) : {};
      onLogin(mode === "online" ? await loginOnline(boot.db, { apiBaseUrl, email, password, deviceId: boot.deviceId, ...second }) : await loginOffline(boot.db, { email, password }));
    } catch (e) {
      if (e instanceof TwoFactorRequiredError) setTwoFactor(true);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card anim-pop" onSubmit={(e) => submit(e, online ? "online" : "offline")}>
        <div className="login-brand">
          <BrandMark big />
          <div>
            <div className="brand-name" style={{ fontSize: 20 }}>Moto-OS</div>
            <div className="brand-sub">Gestão de oficina · offline-first</div>
          </div>
        </div>

        <div className="card card-pad col" style={{ gap: 14 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h3>Entrar</h3>
            <span className={`sync-pill ${online ? "is-ok" : "is-pending"}`}><span className="sync-dot" />{online ? "conectado" : "sem internet"}</span>
          </div>

          <div className="field">
            <label htmlFor="srv">Servidor</label>
            <input id="srv" className="input" value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} placeholder="https://moto-os-mmi7aeuqoa-rj.a.run.app" required />
          </div>
          <div className="field">
            <label htmlFor="mail">E-mail</label>
            <input id="mail" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@oficina.com.br" required autoComplete="username" />
          </div>
          <div className="field">
            <label htmlFor="pwd">Senha</label>
            <input id="pwd" className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required autoComplete="current-password" />
          </div>
          {twoFactor && (
            <div className="field">
              <label htmlFor="otp">{useRecovery ? "Código de recuperação" : "Código da verificação em duas etapas"}</label>
              <input id="otp" className="input" value={code} onChange={(e) => setCode(e.target.value)} inputMode={useRecovery ? "text" : "numeric"} maxLength={useRecovery ? 11 : 6} pattern={useRecovery ? undefined : "[0-9]{6}"} placeholder={useRecovery ? "XXXXX-XXXXX" : "123456"} autoComplete="one-time-code" autoFocus required />
              <button type="button" className="btn btn-ghost" style={{ alignSelf: "flex-start", padding: 0, fontSize: 12 }} onClick={() => { setUseRecovery(!useRecovery); setCode(""); }}>
                {useRecovery ? "usar código do aplicativo autenticador" : "usar código de recuperação"}
              </button>
            </div>
          )}

          <div className="btn-row" style={{ marginTop: 2 }}>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={(e) => submit(e, "online")}>
              {busy ? <span className="spinner" /> : <IconShield size={15} />} Entrar (online)
            </button>
            <button className="btn btn-ghost" type="button" disabled={busy || !stored} onClick={(e) => submit(e, "offline")}>Entrar offline</button>
          </div>

          <ErrorLine>{error}</ErrorLine>

          <p className="mute-2" style={{ fontSize: 11.5, borderTop: "1px solid var(--border-soft)", paddingTop: 12 }}>
            {stored
              ? <>Último acesso online: {new Date(stored.lastOnlineLoginAt).toLocaleString("pt-BR")}. Você pode entrar offline.</>
              : <>O primeiro acesso neste computador exige internet. Depois, a oficina trabalha mesmo sem conexão.</>}
            <br />Dispositivo <code>{boot.deviceId.slice(0, 8)}</code>
          </p>
          <p className="mute-2" style={{ fontSize: 11.5, userSelect: "text" }}>
            Esqueceu a senha? Crie uma nova pelo navegador em <code>{apiBaseUrl.replace(/\/$/, "")}/login/recuperar</code>.
            <br />Suporte: <strong>{SUPPORT_EMAIL}</strong>
          </p>
        </div>
        <p className="login-mark">Produzido por <strong>VSTACK Solutions</strong></p>
      </form>
    </div>
  );
}

function useSync(db: LocalDbExecutor, auth: StoredAuth) {
  const deviceId = auth.session.deviceId;
  const organizationId = auth.session.organizationId;
  const [state, setState] = useState<SyncState | null>(null);
  const [busy, setBusy] = useState(false);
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
    setBusy(true);
    try {
      const summary = await readSyncState(db, organizationId, { online: true, lastError: null, lastRunAt: null });
      const result = await syncNow(db, organizationId, deviceId, auth.apiBaseUrl);
      lastError.current = result.error;
      lastRunAt.current = new Date().toISOString();
      await refresh(summary.pending + summary.error);
    } finally {
      running.current = false;
      setBusy(false);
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

  return { state, run, refresh, busy };
}

const pages = [
  { key: "dashboard", label: "Painel", icon: IconGrid, group: "Operação" },
  { key: "pos", label: "Venda de balcão", icon: IconCart, group: "Operação" },
  { key: "customers", label: "Clientes", icon: IconUsers, group: "Atendimento" },
  { key: "vehicles", label: "Motos", icon: IconBike, group: "Atendimento" },
  { key: "quotes", label: "Orçamentos", icon: IconFile, group: "Atendimento" },
  { key: "orders", label: "Ordens de serviço", icon: IconWrench, group: "Oficina" },
  { key: "inventory", label: "Produtos e estoque", icon: IconPackage, group: "Oficina" },
  { key: "finance", label: "Financeiro", icon: IconWallet, group: "Gestão" },
  { key: "cash", label: "Caixa", icon: IconCash, group: "Gestão" },
  { key: "reports", label: "Relatórios", icon: IconChart, group: "Gestão" },
  { key: "sync", label: "Sincronização", icon: IconSync, group: "Sistema" },
] as const;
type PageKey = (typeof pages)[number]["key"];

function SyncPill({ state, busy }: { state: SyncState | null; busy: boolean }) {
  if (!state) return <span className="sync-pill"><span className="sync-dot" />verificando</span>;
  const tone = state.error > 0 ? "is-error" : busy || state.syncing > 0 ? "is-syncing" : !state.online ? "is-pending" : state.pending > 0 ? "is-pending" : "is-ok";
  return <span className={`sync-pill ${tone}`} title={state.lastError ?? undefined}><span className="sync-dot" />{state.indicator}</span>;
}

function Shell({ db, deviceId, auth, onLogout }: { db: LocalDbExecutor; deviceId: string; auth: StoredAuth; onLogout: () => void }) {
  const [page, setPage] = useState<PageKey>("dashboard");
  const theme = useTheme();
  const sync = useSync(db, auth);
  const ctx: PageContext = { organizationId: auth.session.organizationId, userId: auth.session.userId, deviceId };

  // Uma gravação em qualquer tela incrementa esta versão; as telas que dependem de dados
  // de outras áreas (Painel, PDV) a usam como dependência e releem na hora. É o que
  // mantém o Painel refletindo a operação sem precisar trocar de tela.
  const [dataVersion, setDataVersion] = useState(0);
  const onChanged = useCallback(() => {
    setDataVersion((v) => v + 1);
    void sync.refresh();
  }, [sync]);

  // o que chega do servidor no pull também precisa acordar as telas
  useEffect(() => { setDataVersion((v) => v + 1); }, [sync.state?.lastSyncedAt]);

  const portalUrl = `${auth.apiBaseUrl}/portal`;
  const pending = (sync.state?.pending ?? 0) + (sync.state?.error ?? 0);
  const current = pages.find((p) => p.key === page)!;
  let lastGroup = "";

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <BrandMark />
          <div>
            <div className="brand-name">Moto-OS</div>
            <div className="brand-sub">Oficina</div>
          </div>
        </div>

        <nav className="nav">
          {pages.map((p) => {
            const header = p.group !== lastGroup ? ((lastGroup = p.group), p.group) : null;
            const Icon = p.icon;
            return (
              <div key={p.key}>
                {header && <div className="nav-label">{header}</div>}
                <button className={`nav-item ${page === p.key ? "is-active" : ""}`} onClick={() => setPage(p.key)}>
                  <Icon size={16} />
                  {p.label}
                  {p.key === "sync" && pending > 0 && <span className="nav-count">{pending}</span>}
                </button>
              </div>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <div className="device-line"><IconShield size={12} /> {auth.session.name} · {roleLabel(auth.session.role)}</div>
          <div className="device-line" style={{ marginTop: 5 }}>Dispositivo <code>{deviceId.slice(0, 8)}</code></div>
          <div className="device-line" style={{ marginTop: 5, userSelect: "text" }} title="E-mail do suporte">Suporte: {SUPPORT_EMAIL}</div>
          <div className="device-line vstack-mark">Produzido por <strong>VSTACK Solutions</strong></div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <current.icon size={17} />
          <span className="topbar-title">{current.label}</span>
          <span className="topbar-spacer" />
          <SyncPill state={sync.state} busy={sync.busy} />
          <button className="btn btn-quiet" onClick={() => void sync.run()} disabled={sync.busy || !navigator.onLine} title="Sincronizar agora">
            {sync.busy ? <span className="spinner" /> : <IconSync size={15} />}
          </button>
          <button className="btn btn-quiet" onClick={theme.toggle} title={theme.theme === "dark" ? "Tema claro (oficina iluminada)" : "Tema escuro"}>
            {theme.theme === "dark" ? <IconSun size={15} /> : <IconMoon size={15} />}
          </button>
          <button className="btn btn-quiet" onClick={onLogout} title="Sair"><IconLogout size={15} /></button>
        </header>

        <main className="content">
          <div key={page} className="anim-page">
            {page === "dashboard" && <DashboardPage db={db} ctx={ctx} version={dataVersion} userName={auth.session.name} portalUrl={portalUrl} onNavigate={setPage} />}
            {page === "pos" && <PosPage db={db} ctx={ctx} version={dataVersion} onChanged={onChanged} />}
            {page === "customers" && <Customers db={db} ctx={ctx} canAnonymize={hasPermission(auth.session.role as RoleValue, "privacy")} onChanged={onChanged} />}
            {page === "vehicles" && <VehiclesPage db={db} ctx={ctx} onChanged={onChanged} />}
            {page === "inventory" && <InventoryPage db={db} ctx={ctx} onChanged={onChanged} />}
            {page === "quotes" && <QuotesPage db={db} ctx={ctx} onChanged={onChanged} />}
            {page === "orders" && <WorkOrdersPage db={db} ctx={ctx} version={dataVersion} shopName={auth.session.organizationName ?? auth.session.name} portalUrl={`${auth.apiBaseUrl}/portal`} onChanged={onChanged} />}
            {page === "finance" && <FinancePage db={db} ctx={ctx} onChanged={onChanged} />}
            {page === "cash" && <CashPage db={db} ctx={ctx} onChanged={onChanged} />}
            {page === "reports" && <ReportsPage db={db} ctx={ctx} />}
            {page === "sync" && <SyncDiagnostics db={db} deviceId={deviceId} auth={auth} state={sync.state} busy={sync.busy} onSyncNow={() => void sync.run()} />}
          </div>
        </main>
      </div>
    </div>
  );
}

type CustomerDraft = { name: string; document: string; phone: string; whatsapp: string; email: string };
const emptyCustomer: CustomerDraft = { name: "", document: "", phone: "", whatsapp: "", email: "" };

// Valida e normaliza antes de gravar: CPF/CNPJ só com dígitos (o portal do cliente entra com CPF + nº da OS).
function customerFields(d: CustomerDraft) {
  return {
    name: d.name.trim(),
    document: parseDocument(d.document),
    phone: d.phone.trim() || null,
    whatsapp: d.whatsapp.trim() || null,
    email: parseEmail(d.email),
  };
}

function CustomerInputs({ draft, onChange, autoFocus }: { draft: CustomerDraft; onChange: (d: CustomerDraft) => void; autoFocus?: boolean }) {
  return (
    <>
      <input className="input input-grow" aria-label="Nome do cliente" value={draft.name} onChange={(e) => onChange({ ...draft, name: cleanText(e.target.value) })} placeholder="Nome do cliente" required autoFocus={autoFocus} />
      <input className="input input-w-lg" aria-label="CPF ou CNPJ" inputMode="numeric" value={draft.document} onChange={(e) => onChange({ ...draft, document: documentMask(e.target.value) })} placeholder="CPF ou CNPJ" title="Necessário para o cliente acompanhar a OS no portal" />
      <input className="input input-w-md" aria-label="Telefone" inputMode="numeric" value={draft.phone} onChange={(e) => onChange({ ...draft, phone: onlyDigits(e.target.value, 11) })} placeholder="Telefone" />
      <input className="input input-w-md" aria-label="WhatsApp" inputMode="numeric" value={draft.whatsapp} onChange={(e) => onChange({ ...draft, whatsapp: onlyDigits(e.target.value, 11) })} placeholder="WhatsApp" />
      <input className="input input-w-lg" aria-label="E-mail" type="email" value={draft.email} onChange={(e) => onChange({ ...draft, email: e.target.value.replace(/\s/g, "") })} placeholder="E-mail" />
    </>
  );
}

function Customers({ db, ctx, canAnonymize, onChanged }: { db: LocalDbExecutor; ctx: PageContext; canAnonymize: boolean; onChanged: () => void }) {
  const [customers, setCustomers] = useState<LocalCustomerRow[]>([]);
  const [draft, setDraft] = useState<CustomerDraft>(emptyCustomer);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<({ id: string; baseVersion: number } & CustomerDraft) | null>(null);
  // Anonimizar é irreversível: o primeiro clique só pede a confirmação na própria linha.
  const [anonymizing, setAnonymizing] = useState<string | null>(null);
  const refresh = useCallback(() => listLocalCustomers(db, ctx.organizationId).then(setCustomers).catch((e: unknown) => setError(errorMessage(e))), [db, ctx.organizationId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await createLocalCustomer(db, { organizationId: ctx.organizationId, ...customerFields(draft) }, { deviceId: ctx.deviceId });
      setDraft(emptyCustomer); setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function saveEdit() {
    if (!editing) return;
    try {
      await updateLocalCustomer(db, { organizationId: ctx.organizationId, customerId: editing.id, baseVersion: editing.baseVersion, patch: customerFields(editing) }, { deviceId: ctx.deviceId });
      setEditing(null); setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function anonymize(customerId: string) {
    try {
      await anonymizeLocalCustomer(db, { organizationId: ctx.organizationId, customerId }, { deviceId: ctx.deviceId });
      setAnonymizing(null); setError(null);
      await refresh();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const term = search.trim().toLowerCase();
  const termDigits = term.replace(/\D/g, "");
  const shown = term
    ? customers.filter((c) => c.name.toLowerCase().includes(term) || (termDigits !== "" && [c.phone, c.whatsapp, c.document].some((v) => (v ?? "").replace(/\D/g, "").includes(termDigits))))
    : customers;
  const withoutDocument = customers.filter((c) => !c.document).length;

  return (
    <>
      <PageHead title="Clientes" subtitle={`${customers.length} cadastrado${customers.length === 1 ? "" : "s"} neste computador`} />

      <form className="card card-pad form-bar mb" onSubmit={submit}>
        <CustomerInputs draft={draft} onChange={setDraft} />
        <button className="btn btn-primary" type="submit"><IconPlus size={15} /> Novo cliente</button>
      </form>

      <div className="card">
        <div className="card-head">
          <h3>Cadastrados</h3>
          <input className="input input-w-md" aria-label="Buscar cliente" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar…" />
        </div>
        {withoutDocument > 0 && <p className="mute-2" style={{ fontSize: 12.5, padding: "0 16px 10px" }}><IconAlert size={13} /> {withoutDocument === 1 ? "1 cliente está" : `${withoutDocument} clientes estão`} sem CPF/CNPJ: sem ele, o cliente não consegue acompanhar a OS pelo portal.</p>}
        <ErrorLine>{error}</ErrorLine>
        {shown.length === 0 ? (
          <EmptyState title={term ? "Nenhum cliente encontrado" : "Nenhum cliente ainda"} hint={term ? "Tente outro termo." : "Cadastre o primeiro cliente acima — funciona sem internet."} />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Cliente</th><th>CPF/CNPJ</th><th>Contato</th><th>Sinc.</th><th /></tr></thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id}>
                    {editing?.id === c.id ? (
                      <>
                        <td colSpan={4}>
                          <div className="form-bar">
                            <CustomerInputs draft={editing} onChange={(d) => setEditing({ ...editing, ...d })} autoFocus />
                          </div>
                        </td>
                        <td>
                          <div className="cell-actions">
                            <button className="btn btn-primary btn-sm" onClick={() => void saveEdit()}><IconCheck size={13} /> Salvar edição</button>
                            <button className="btn btn-quiet btn-sm" aria-label="Cancelar edição" title="Cancelar edição" onClick={() => setEditing(null)}><IconX size={13} /></button>
                          </div>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="t-strong">{c.name}{c.email && <div className="mute-2" style={{ fontSize: 12, fontWeight: 400 }}>{c.email}</div>}</td>
                        <td className="num muted">{c.document ? documentLabel(c.document) : <span className="badge badge-pending">sem CPF</span>}</td>
                        <td className="num muted">{c.phone ?? "—"}{c.whatsapp && c.whatsapp !== c.phone && <div className="mute-2" style={{ fontSize: 12 }}>WhatsApp {c.whatsapp}</div>}</td>
                        <td><SyncBadge status={c.sync_status} /></td>
                        <td>
                          <div className="cell-actions">
                            <button className="btn btn-quiet btn-sm" onClick={() => setEditing({ id: c.id, baseVersion: c.version, name: c.name, document: c.document ? documentMask(c.document) : "", phone: c.phone ?? "", whatsapp: c.whatsapp ?? "", email: c.email ?? "" })}><IconEdit size={13} /> Editar</button>
                            {canAnonymize && (anonymizing === c.id ? (
                              <>
                                <button className="btn btn-danger btn-sm" onClick={() => void anonymize(c.id)} title="Apaga nome, CPF, contatos, placas e fotos deste cliente. Não dá para desfazer.">Confirmar: anonimizar (não dá para desfazer)</button>
                                <button className="btn btn-quiet btn-sm" aria-label="Cancelar anonimização" title="Cancelar" onClick={() => setAnonymizing(null)}><IconX size={13} /></button>
                              </>
                            ) : (
                              <button className="btn btn-quiet btn-sm" onClick={() => setAnonymizing(c.id)} title="Pedido do cliente para apagar os dados dele (LGPD)">Anonimizar</button>
                            ))}
                          </div>
                        </td>
                      </>
                    )}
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

function SyncDiagnostics({ db, deviceId, auth, state, busy, onSyncNow }: { db: LocalDbExecutor; deviceId: string; auth: StoredAuth; state: SyncState | null; busy: boolean; onSyncNow: () => void }) {
  const [errors, setErrors] = useState<Awaited<ReturnType<typeof listLocalOutboxErrors>>>([]);
  const [conflicts, setConflicts] = useState<Awaited<ReturnType<typeof listLocalSyncConflicts>>>([]);
  const organizationId = auth.session.organizationId;
  const reload = useCallback(() => Promise.all([listLocalOutboxErrors(db, organizationId).then(setErrors), listLocalSyncConflicts(db, organizationId).then(setConflicts)]), [db, organizationId]);
  useEffect(() => { void reload(); }, [reload, state]);

  const info = (label: string, value: ReactNode) => (
    <div className="row" style={{ justifyContent: "space-between", padding: "7px 0", borderBottom: "1px solid var(--border-soft)", gap: 20 }}>
      <span className="mute-2" style={{ fontSize: 12 }}>{label}</span>
      <span style={{ fontSize: 12.5, textAlign: "right" }}>{value}</span>
    </div>
  );

  return (
    <>
      <PageHead
        title="Sincronização"
        subtitle="Estado da fila local, conflitos e diagnóstico do dispositivo"
        actions={<button className="btn btn-primary" onClick={onSyncNow} disabled={busy || !navigator.onLine}>{busy ? <span className="spinner" /> : <IconSync size={15} />} Sincronizar agora</button>}
      />

      <div className="grid grid-auto stagger mb">
        <div className="card card-pad kpi">
          <span className="kpi-label">Pendentes</span>
          <span className={`kpi-value ${(state?.pending ?? 0) > 0 ? "is-accent" : ""}`}>{state?.pending ?? 0}</span>
          <span className="kpi-foot">aguardando envio ao servidor</span>
        </div>
        <div className="card card-pad kpi">
          <span className="kpi-label">Enviando</span>
          <span className="kpi-value">{state?.syncing ?? 0}</span>
          <span className="kpi-foot">no lote atual</span>
        </div>
        <div className="card card-pad kpi">
          <span className="kpi-label">Com erro</span>
          <span className={`kpi-value ${(state?.error ?? 0) > 0 ? "is-danger" : "is-ok"}`}>{state?.error ?? 0}</span>
          <span className="kpi-foot">serão reenviados com backoff</span>
        </div>
        <div className="card card-pad kpi">
          <span className="kpi-label">Conflitos abertos</span>
          <span className={`kpi-value ${conflicts.length > 0 ? "is-danger" : "is-ok"}`}>{conflicts.length}</span>
          <span className="kpi-foot">exigem decisão manual</span>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(280px, 380px) 1fr", alignItems: "start" }}>
        <div className="card card-pad">
          <h4 className="mb">Dispositivo</h4>
          {info("Servidor", <code>{auth.apiBaseUrl}</code>)}
          {info("Dispositivo", <code>{deviceId.slice(0, 13)}…</code>)}
          {info("Organização", <code>{auth.session.organizationId}</code>)}
          {info("Conexão", navigator.onLine ? <span className="badge badge-ok">online</span> : <span className="badge badge-pending">offline</span>)}
          {info("Última sincronização", state?.lastSyncedAt ? new Date(state.lastSyncedAt).toLocaleString("pt-BR") : "nunca")}
          {info("Última tentativa", state?.lastRunAt ? new Date(state.lastRunAt).toLocaleTimeString("pt-BR") : "—")}
          {info("Último login online", new Date(auth.lastOnlineLoginAt).toLocaleString("pt-BR"))}
          {info("Token expira", new Date(auth.tokenExpiresAt).toLocaleDateString("pt-BR"))}
          {state?.lastError && <p className="err mt"><IconAlert size={14} /> {state.lastError}</p>}
        </div>

        <div className="col">
          <div className="card">
            <div className="card-head"><h3>Conflitos</h3><span className="badge badge-mute">{conflicts.length}</span></div>
            {conflicts.length === 0 ? <EmptyState title="Nenhum conflito" hint="Alterações remotas foram aplicadas sem divergência." /> : (
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>Evento</th><th>Entidade</th><th>Motivo</th><th /></tr></thead>
                  <tbody>
                    {conflicts.map((c) => (
                      <tr key={c.id}>
                        <td className="t-strong" title={c.event_type}>{syncEventTypeLabel(c.event_type)}</td>
                        <td className="muted">{entityLabel(c.entity_type)} <code>{c.entity_id.slice(0, 8)}</code></td>
                        <td className="muted">{c.reason}</td>
                        <td><div className="cell-actions"><button className="btn btn-ghost btn-sm" onClick={() => void resolveLocalSyncConflict(db, organizationId, c.id, "KEEP_LOCAL", "Mantido estado local pelo operador").then(reload)}>Manter local</button></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-head"><h3>Eventos com erro</h3><span className="badge badge-mute">{errors.length}</span></div>
            {errors.length === 0 ? <EmptyState title="Fila limpa" hint="Nenhum evento falhou no envio." /> : (
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>Evento</th><th>Entidade</th><th className="t-right">Tentativas</th><th>Erro</th><th>Próxima</th></tr></thead>
                  <tbody>
                    {errors.map((e) => (
                      <tr key={e.id}>
                        <td className="t-strong" title={e.event_type}>{syncEventTypeLabel(e.event_type)}</td>
                        <td className="muted">{entityLabel(e.entity_type)} <code>{e.entity_id.slice(0, 8)}</code></td>
                        <td className="t-right num">{e.attempts}</td>
                        <td style={{ color: "var(--danger)", maxWidth: 320 }}>{e.last_error}</td>
                        <td className="num mute-2">{e.next_retry_at ? new Date(e.next_retry_at).toLocaleTimeString("pt-BR") : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
