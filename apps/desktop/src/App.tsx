import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { anonymizeLocalCustomer, createLocalCustomer, listLocalCustomers, recoverStuckOutbox, updateLocalCustomer, type LocalCustomerRow, type LocalDbExecutor } from "../../../packages/database-local/src";
import { loadStoredAuth, loginOffline, loginOnline, TwoFactorRequiredError, type StoredAuth } from "./auth";
import { runDailyBackup } from "./backup";
import {
  IconAlert, IconBike, IconBolt, IconCash, IconChart, IconCheck, IconEdit, IconEye, IconEyeOff, IconFile, IconInfo, IconLogout,
  IconCart, IconGrid, IconMoon, IconPackage, IconPlus, IconShield, IconSun, IconSync, IconUsers, IconWallet, IconWifiOff, IconWrench, IconX,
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
import { documentLabel, entityLabel, hasPermission, roleLabel, statusLabel, SUPPORT_EMAIL, syncEventTypeLabel, type RoleValue } from "../../../packages/domain/src";
import { EmptyState, ErrorLine, PageHead, SyncBadge, cleanText, documentMask, errorMessage, onlyDigits, parseDocument, parseEmail, type PageContext } from "./ui";

type Theme = "dark" | "light";

// O tema vive no App (e não no Shell) para que a tela de login e a de abertura já respeitem a escolha da oficina.
function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("theme") as Theme) ?? "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
  }, [theme]);
  return { theme, toggle: () => setTheme((t) => (t === "dark" ? "light" : "dark")) };
}
type ThemeControl = ReturnType<typeof useTheme>;

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Estado de conexão reativo (navigator.onLine + eventos online/offline). */
function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  return online;
}

/** Tremidinha curta no erro de login; sem movimento quando o sistema pede redução. */
function shake(el: HTMLElement | null) {
  if (!el || reducedMotion() || typeof el.animate !== "function") return;
  el.animate(
    [{ transform: "translateX(0)" }, { transform: "translateX(-9px)" }, { transform: "translateX(8px)" }, { transform: "translateX(-5px)" }, { transform: "translateX(3px)" }, { transform: "translateX(0)" }],
    { duration: 360, easing: "ease-out" },
  );
}

type Boot = { status: "loading" } | { status: "ready"; boot: LocalBoot; stored: StoredAuth | null } | { status: "error"; message: string };

export function App() {
  const [boot, setBoot] = useState<Boot>({ status: "loading" });
  const [auth, setAuth] = useState<StoredAuth | null>(null);
  const theme = useTheme();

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

  if (boot.status === "loading") return <BootScreen />;
  if (boot.status === "error") return <BootScreen error={boot.message} />;
  if (!auth) return <Login boot={boot.boot} stored={boot.stored} onLogin={setAuth} theme={theme} />;
  return <Shell db={boot.boot.db} deviceId={boot.boot.deviceId} auth={auth} theme={theme} onLogout={() => setAuth(null)} />;
}

function BrandMark({ big }: { big?: boolean }) {
  return <span className="brand-mark"><IconBolt size={big ? 22 : 18} /></span>;
}

/** Abertura do banco local e erro de boot: mesma linguagem visual do login (arco girando em volta da marca). */
function BootScreen({ error }: { error?: string }) {
  return (
    <div className="boot">
      <div className="boot-inner anim-in" role={error ? "alert" : "status"}>
        <div className="boot-gauge">
          <svg viewBox="0 0 84 84" aria-hidden="true">
            <circle cx="42" cy="42" r="38" fill="none" stroke="var(--surface-3)" strokeWidth="3" />
            {!error && <circle className="boot-arc" cx="42" cy="42" r="38" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" strokeDasharray="60 180" />}
          </svg>
          <BrandMark big />
        </div>
        {error ? (
          <>
            <div className="boot-title">Não foi possível abrir o banco local</div>
            <ErrorLine>Erro ao abrir o banco local: {error}</ErrorLine>
            <p className="boot-text">Feche e abra o Moto-OS de novo. Se o erro continuar, fale com o suporte: <strong>{SUPPORT_EMAIL}</strong></p>
          </>
        ) : (
          <>
            <div className="boot-title">Moto-OS</div>
            <p className="boot-text">Abrindo banco local…</p>
          </>
        )}
      </div>
    </div>
  );
}

// ---- vitrine do login (dados fictícios, só ilustração) ----
// 28 marcas no arco de 270° do conta-giros (começa em 135°, como o SVG do arco).
const REV_TICKS = Array.from({ length: 28 }, (_, i) => {
  const angle = ((135 + i * (270 / 27)) * Math.PI) / 180;
  const major = i % 3 === 0;
  const r1 = major ? 88 : 91;
  const r2 = 97;
  return {
    key: i, major,
    x1: +(100 + r1 * Math.cos(angle)).toFixed(2), y1: +(100 + r1 * Math.sin(angle)).toFixed(2),
    x2: +(100 + r2 * Math.cos(angle)).toFixed(2), y2: +(100 + r2 * Math.sin(angle)).toFixed(2),
  };
});

const SHOWCASE_OS = [
  { os: "1042", bike: "Honda CG 160", who: "Carlos Almeida", status: statusLabel("IN_PROGRESS"), tone: "is-live" },
  { os: "1041", bike: "Yamaha Fazer 250", who: "Bruno Tavares", status: statusLabel("WAITING_PARTS"), tone: "is-warn" },
  { os: "1039", bike: "Honda PCX 160", who: "Renata Duarte", status: statusLabel("READY"), tone: "is-ok" },
  { os: "1038", bike: "Honda Biz 125", who: "Dona Cida", status: statusLabel("DIAGNOSIS"), tone: "is-info" },
] as const;

/** Número do conta-giros sobe de 0 a `target` ao abrir (sem animação quando o sistema pede redução). */
function useCountUp(target: number, durationMs = 1100) {
  const [value, setValue] = useState(() => (reducedMotion() ? target : 0));
  useEffect(() => {
    if (reducedMotion()) { setValue(target); return; }
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      setValue(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);
  return value;
}

function LoginShowcase() {
  const bench = useCountUp(7);
  return (
    <div className="login-showcase" aria-hidden="true">
      <div className="rev">
        <svg viewBox="0 0 200 200">
          <defs>
            <linearGradient id="revGrad" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="#d9520c" />
              <stop offset="1" stopColor="#ff8b45" />
            </linearGradient>
          </defs>
          {REV_TICKS.map((t) => <line key={t.key} className={`rev-tick ${t.major ? "is-major" : ""}`} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} />)}
          <g transform="rotate(135 100 100)" fill="none" strokeWidth="12">
            <circle className="rev-track" cx="100" cy="100" r="78" pathLength={100} strokeLinecap="round" strokeDasharray="75 100" />
            <circle className="rev-red" cx="100" cy="100" r="78" pathLength={100} strokeDasharray="12 100" strokeDashoffset={-63} />
            <circle className="rev-val" cx="100" cy="100" r="78" pathLength={100} />
          </g>
        </svg>
        <div className="rev-read"><b>{bench}</b><small>na bancada</small></div>
      </div>
      <ul className="login-chips">
        {SHOWCASE_OS.map((o, i) => (
          <li key={o.os} className={`login-chip ${o.tone}`} style={{ "--i": i } as CSSProperties}>
            <span className="chip-os">OS <b>{o.os}</b></span>
            <span className="chip-st"><i />{o.status}</span>
            <span className="chip-what">{o.bike} <small>· {o.who}</small></span>
            <span className="chip-prog"><i /></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type LoginMode = "online" | "offline";

function Login({ boot, stored, onLogin, theme }: { boot: LocalBoot; stored: StoredAuth | null; onLogin: (a: StoredAuth) => void; theme: ThemeControl }) {
  const [apiBaseUrl, setApiBaseUrl] = useState(stored?.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const [email, setEmail] = useState(stored?.email ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [serverOpen, setServerOpen] = useState(false);
  // 2º fator: o servidor responde "2fa_required" e a tela passa a pedir o código (do app ou de recuperação)
  const [twoFactor, setTwoFactor] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [busyMode, setBusyMode] = useState<LoginMode | null>(null);
  const [igniting, setIgniting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = useOnline();
  const formRef = useRef<HTMLFormElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const busy = busyMode !== null;

  // Regra dos botões: com internet, "Entrar" (online) é o principal e "Entrar sem internet" o secundário (precisa de acesso
  // anterior neste computador); sem internet e com acesso anterior, "Entrar sem internet" vira o principal;
  // sem internet e sem acesso anterior, o principal vira "Tentar mesmo assim" (login online): navigator.onLine pode dar falso
  // negativo (VPN, portal cativo, WebView2) e o primeiro acesso nunca pode ficar sem botão.
  const firstAccessOffline = !online && !stored;
  const primaryMode: LoginMode = online ? "online" : stored ? "offline" : "online";
  const secondaryMode: LoginMode = online ? "offline" : "online";
  const lastAccess = stored ? new Date(stored.lastOnlineLoginAt).toLocaleString("pt-BR") : null;

  async function submit(event: FormEvent, mode: LoginMode) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (mode === "online") {
      if (!apiBaseUrl.trim()) { setServerOpen(true); setError("Informe o endereço do servidor em “Configuração do servidor”."); shake(formRef.current); return; }
      if (twoFactor && !useRecovery && code.length !== 6) { setError("Digite os 6 números do aplicativo autenticador."); shake(formRef.current); return; }
      if (twoFactor && useRecovery && !code.trim()) { setError("Digite o código de recuperação."); shake(formRef.current); return; }
    }
    setBusyMode(mode);
    try {
      const second = twoFactor ? (useRecovery ? { recoveryCode: code } : { totp: code }) : {};
      const next = mode === "online" ? await loginOnline(boot.db, { apiBaseUrl, email, password, deviceId: boot.deviceId, ...second }) : await loginOffline(boot.db, { email, password });
      // "ignição": o arco do conta-giros completa antes de abrir o sistema (≤ 400 ms)
      setIgniting(true);
      await wait(reducedMotion() ? 0 : 380);
      onLogin(next);
    } catch (e) {
      if (e instanceof TwoFactorRequiredError) setTwoFactor(true);
      else {
        setError(errorMessage(e));
        shake(formRef.current);
        passwordRef.current?.focus();
      }
    } finally {
      setBusyMode(null);
    }
  }

  // Enter dispara o botão principal; o clique usa o modo do botão que enviou o formulário.
  const modeOf = (event: FormEvent<HTMLFormElement>): LoginMode => {
    const sent = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-mode");
    return sent === "online" || sent === "offline" ? sent : primaryMode;
  };

  const hint = online
    ? stored
      ? <>Último acesso online: {lastAccess}. Sem internet, você entra com a mesma senha.</>
      : <>“Entrar sem internet” fica disponível depois do primeiro acesso com internet neste computador.</>
    : stored
      ? <>Sem conexão: você entra com os dados salvos neste computador e tudo sincroniza quando a internet voltar. Último acesso online: {lastAccess}.</>
      : null;

  return (
    <div className={`login ${igniting ? "is-igniting" : ""}`}>
      {igniting && <div className="login-flash" aria-hidden="true" />}

      <aside className="login-brand-panel">
        <div className="login-brand">
          <BrandMark big />
          <div>
            <div className="brand-name">Moto-OS</div>
            <div className="brand-sub">Gestão de oficina</div>
          </div>
        </div>

        <div className="login-pitch">
          <p className="login-eyebrow">Versão da oficina · offline-first</p>
          <p className="login-headline">A oficina funciona <em>mesmo sem internet.</em></p>
          <p className="login-sub">Ordens de serviço, caixa e estoque ficam salvos neste computador e sincronizam sozinhos quando a conexão volta.</p>
        </div>

        <LoginShowcase />

        <p className="login-note"><span className="sync-dot" aria-hidden="true" /> Tudo salvo neste computador · exemplo ilustrativo</p>
      </aside>

      <section className="login-form-panel">
        <button type="button" className="btn btn-quiet login-theme" onClick={theme.toggle} aria-label={theme.theme === "dark" ? "Usar tema claro" : "Usar tema escuro"} title={theme.theme === "dark" ? "Tema claro (oficina iluminada)" : "Tema escuro"}>
          {theme.theme === "dark" ? <IconSun size={16} /> : <IconMoon size={16} />}
        </button>

        <div className="col" style={{ gap: 20, width: "100%", maxWidth: 408 }}>
          <form ref={formRef} className="login-card anim-pop" onSubmit={(e) => void submit(e, modeOf(e))}>
            <div className="login-title-row">
              <h1>Entrar na oficina</h1>
              <span className={`sync-pill ${online ? "is-ok" : "is-pending"}`} role="status"><span className="sync-dot" />{online ? "conectado" : "sem internet"}</span>
            </div>

            <div className="field">
              <label htmlFor="mail">E-mail</label>
              <input id="mail" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@oficina.com.br" required autoComplete="username" autoFocus={email === ""} />
            </div>
            <div className="field">
              <label htmlFor="pwd">Senha</label>
              <div className="input-wrap">
                <input id="pwd" ref={passwordRef} className="input" type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required autoComplete="current-password" autoFocus={email !== ""} />
                <button type="button" className="input-eye" onClick={() => setShowPassword((v) => !v)} aria-pressed={showPassword} aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"} title={showPassword ? "Ocultar senha" : "Mostrar senha"}>
                  {showPassword ? <IconEyeOff size={18} /> : <IconEye size={18} />}
                </button>
              </div>
            </div>
            {twoFactor && (
              <div className="field">
                <label htmlFor="otp">{useRecovery ? "Código de recuperação" : "Código da verificação em duas etapas"}</label>
                <input id="otp" className="input" value={code} onChange={(e) => setCode(useRecovery ? e.target.value : onlyDigits(e.target.value, 6))} inputMode={useRecovery ? "text" : "numeric"} maxLength={useRecovery ? 11 : 6} placeholder={useRecovery ? "XXXXX-XXXXX" : "123456"} autoComplete="one-time-code" autoFocus />
                <button type="button" className="link-btn" onClick={() => { setUseRecovery(!useRecovery); setCode(""); }}>
                  {useRecovery ? "usar código do aplicativo autenticador" : "usar código de recuperação"}
                </button>
              </div>
            )}

            <div className="login-actions">
              <button className={`btn btn-primary btn-lg ${busyMode === primaryMode && busy ? "is-busy" : ""}`} type="submit" data-mode={primaryMode} disabled={busy}>
                {busyMode !== null && busyMode === primaryMode ? <span className="spinner" /> : primaryMode === "offline" ? <IconWifiOff size={17} /> : <IconShield size={17} />}
                {busyMode !== null && busyMode === primaryMode ? "Entrando…" : primaryMode === "offline" ? "Entrar sem internet" : firstAccessOffline ? "Tentar mesmo assim" : "Entrar"}
              </button>
              {(online || stored) && (
                <button className={`btn btn-ghost btn-lg ${busyMode === secondaryMode ? "is-busy" : ""}`} type="submit" data-mode={secondaryMode} disabled={busy || (secondaryMode === "offline" && !stored)} aria-describedby="login-hint"
                  title={secondaryMode === "offline" && !stored ? "Disponível depois do primeiro acesso com internet neste computador" : undefined}>
                  {busyMode === secondaryMode ? <span className="spinner" /> : secondaryMode === "offline" ? <IconWifiOff size={17} /> : <IconShield size={17} />}
                  {busyMode === secondaryMode ? "Entrando…" : secondaryMode === "offline" ? "Entrar sem internet" : "Tentar entrar online"}
                </button>
              )}
            </div>

            <div role="alert" className="login-alert"><ErrorLine>{error}</ErrorLine></div>

            {firstAccessOffline && (
              <div className="panel panel-warn" role="status">
                <strong>O primeiro acesso precisa de internet</strong>
                <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>Este computador parece estar sem internet. Se a conexão estiver ok (VPN, Wi-Fi com página de acesso), use “Tentar mesmo assim”. Depois do primeiro acesso, a oficina funciona mesmo sem conexão.</p>
              </div>
            )}
            {hint && <p id="login-hint" className="login-hint"><IconInfo size={15} /><span>{hint}</span></p>}
            {!hint && <span id="login-hint" hidden>Sem acesso anterior neste computador.</span>}

            <p className="login-forgot">
              <strong>Esqueci minha senha:</strong> crie uma nova pelo navegador em <code>{apiBaseUrl.replace(/\/$/, "")}/login/recuperar</code>
            </p>

            <details className="login-details" open={serverOpen} onToggle={(e) => setServerOpen(e.currentTarget.open)}>
              <summary>Configuração do servidor</summary>
              <div className="field">
                <label htmlFor="srv">Servidor</label>
                <input id="srv" className="input" value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} placeholder="https://moto-os-mmi7aeuqoa-rj.a.run.app" autoComplete="off" spellCheck={false} />
                <span className="field-hint">Já vem preenchido. Só altere se o suporte pedir.</span>
              </div>
            </details>
          </form>

          <div className="login-foot">
            <span>Dispositivo <code>{boot.deviceId.slice(0, 8)}</code> · Suporte: <strong>{SUPPORT_EMAIL}</strong></span>
            <span>Produzido por <strong>VSTACK Solutions</strong></span>
          </div>
        </div>
      </section>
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

// Ordem por frequência de uso no balcão: o que se faz o dia todo primeiro, o que se confere no fim do dia depois.
const pages = [
  { key: "dashboard", label: "Painel", icon: IconGrid, group: "Operação" },
  { key: "orders", label: "Ordens de serviço", icon: IconWrench, group: "Operação" },
  { key: "pos", label: "Venda de balcão", icon: IconCart, group: "Operação" },
  { key: "customers", label: "Clientes", icon: IconUsers, group: "Atendimento" },
  { key: "vehicles", label: "Motos", icon: IconBike, group: "Atendimento" },
  { key: "quotes", label: "Orçamentos", icon: IconFile, group: "Atendimento" },
  { key: "inventory", label: "Produtos e estoque", icon: IconPackage, group: "Estoque e dinheiro" },
  { key: "cash", label: "Caixa", icon: IconCash, group: "Estoque e dinheiro" },
  { key: "finance", label: "Financeiro", icon: IconWallet, group: "Estoque e dinheiro" },
  { key: "reports", label: "Relatórios", icon: IconChart, group: "Estoque e dinheiro" },
  { key: "sync", label: "Sincronização", icon: IconSync, group: "Sistema" },
] as const;
type PageKey = (typeof pages)[number]["key"];

function SyncPill({ state, busy }: { state: SyncState | null; busy: boolean }) {
  if (!state) return <span className="sync-pill"><span className="sync-dot" />verificando</span>;
  const tone = state.error > 0 ? "is-error" : busy || state.syncing > 0 ? "is-syncing" : !state.online ? "is-pending" : state.pending > 0 ? "is-pending" : "is-ok";
  return <span className={`sync-pill ${tone}`} title={state.lastError ?? undefined}><span className="sync-dot" />{state.indicator}</span>;
}

const initials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "")).toUpperCase() || "?";
};

function Shell({ db, deviceId, auth, theme, onLogout }: { db: LocalDbExecutor; deviceId: string; auth: StoredAuth; theme: ThemeControl; onLogout: () => void }) {
  const [page, setPage] = useState<PageKey>("dashboard");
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
          <div className="me">
            <span className="avatar" aria-hidden="true">{initials(auth.session.name)}</span>
            <div className="me-text">
              <div className="me-name" title={auth.session.name}>{auth.session.name}</div>
              <div className="me-role">{roleLabel(auth.session.role)}</div>
            </div>
          </div>
          <div className="device-line" style={{ marginTop: 10 }} title={`Suporte: ${SUPPORT_EMAIL} · Dispositivo ${deviceId.slice(0, 8)}`}>Produzido por VSTACK Solutions</div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <current.icon size={17} />
          <span className="topbar-title">{current.label}</span>
          <span className="topbar-spacer" />
          <SyncPill state={sync.state} busy={sync.busy} />
          <button className="btn btn-quiet" onClick={() => void sync.run()} disabled={sync.busy || !navigator.onLine} aria-label="Sincronizar agora" title="Sincronizar agora">
            {sync.busy ? <span className="spinner" /> : <IconSync size={15} />}
          </button>
          <button className="btn btn-quiet" onClick={theme.toggle} aria-label={theme.theme === "dark" ? "Usar tema claro" : "Usar tema escuro"} title={theme.theme === "dark" ? "Tema claro (oficina iluminada)" : "Tema escuro"}>
            {theme.theme === "dark" ? <IconSun size={15} /> : <IconMoon size={15} />}
          </button>
          <button className="btn btn-quiet" onClick={onLogout} aria-label="Sair" title="Sair"><IconLogout size={15} /></button>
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

      <div className="grid grid-kpi stagger mb">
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
          {info("Suporte", <span style={{ userSelect: "text" }}>{SUPPORT_EMAIL}</span>)}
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
