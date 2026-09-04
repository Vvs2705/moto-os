import { invoke } from "@tauri-apps/api/core";
import { bindDeviceToOrganization, type LocalDbExecutor } from "../../../packages/database-local/src";
import { APP_VERSION } from "./local-db";

export type AuthSession = { userId: string; organizationId: string; role: string; name: string; organizationName?: string; deviceId: string };
export type StoredAuth = { session: AuthSession; apiBaseUrl: string; lastOnlineLoginAt: string; tokenExpiresAt: string; email: string };

const OFFLINE_LOGIN_DAYS_DEFAULT = 30;
const SECRET_TOKEN = "device_token";
// One offline credential per user e-mail, so any user who already logged in online on this
// device can keep working offline (not only the last one).
const offlineSecretKey = (email: string) => `offline_credential:${email.toLowerCase()}`;
const userProfileKey = (email: string) => `auth_user:${email.toLowerCase()}`;

// --- OS credential store (Windows Credential Manager via keyring) ---
export const secrets = {
  set: (key: string, value: string) => invoke<void>("secret_set", { key, value }),
  get: (key: string) => invoke<string | null>("secret_get", { key }),
  delete: (key: string) => invoke<void>("secret_delete", { key }),
};

async function settingGet(db: LocalDbExecutor, key: string) {
  const rows = await db.select<{ value: string }>("SELECT value FROM app_settings WHERE key = ?", [key]);
  return rows[0]?.value ?? null;
}
async function settingSet(db: LocalDbExecutor, key: string, value: string) {
  await db.execute("INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [key, value, new Date().toISOString()]);
}

export async function loadStoredAuth(db: LocalDbExecutor): Promise<StoredAuth | null> {
  const raw = await settingGet(db, "auth");
  return raw ? (JSON.parse(raw) as StoredAuth) : null;
}

export async function getOfflineLoginDays(db: LocalDbExecutor) {
  const raw = await settingGet(db, "offline_login_days");
  return raw ? Number(raw) : OFFLINE_LOGIN_DAYS_DEFAULT;
}

// --- PBKDF2 hash of the password for offline verification (never the password itself) ---
const toHex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => new Uint8Array(hex.match(/.{2}/g)!.map((h) => parseInt(h, 16)));

// OWASP Password Storage Cheat Sheet: 600k for PBKDF2-HMAC-SHA256 (210k is the figure for SHA-512).
const PBKDF2_ITERATIONS = 600_000;
// Credentials written before the bump have no "iterations" field; they still verify at the old cost and
// are re-derived at the current cost on the next online login (storeOfflineCredential runs on every one).
const LEGACY_PBKDF2_ITERATIONS = 210_000;

async function deriveHash(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return toHex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256));
}

async function storeOfflineCredential(email: string, password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await deriveHash(password, salt, PBKDF2_ITERATIONS);
  await secrets.set(offlineSecretKey(email), JSON.stringify({ salt: toHex(salt.buffer), iterations: PBKDF2_ITERATIONS, hash }));
}

async function verifyOfflineCredential(email: string, password: string) {
  const raw = await secrets.get(offlineSecretKey(email));
  if (!raw) return false;
  const { salt, hash, iterations } = JSON.parse(raw) as { salt: string; hash: string; iterations?: number };
  return (await deriveHash(password, fromHex(salt), iterations ?? LEGACY_PBKDF2_ITERATIONS)) === hash;
}

// The operator types the server address by hand on the login screen and it is reused by every push/pull/upload.
// Over plain http on the workshop Wi-Fi (the same network customers use) the e-mail, the password and the
// 30-day bearer token travel in the clear, so anything that is not loopback must be https.
export function assertSecureApiBaseUrl(apiBaseUrl: string) {
  let url: URL;
  try {
    url = new URL(apiBaseUrl);
  } catch {
    throw new Error("Endereço do servidor inválido. Use https://servidor.dominio.com.br");
  }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !loopback) {
    throw new Error(`O endereço do servidor precisa começar com https:// (recebido "${url.protocol}//"). Sem isso a senha e o token de acesso trafegam abertos na rede da oficina.`);
  }
}

/** Senha certa, mas a conta tem verificação em duas etapas: a UI pede o código e chama loginOnline de novo. */
export class TwoFactorRequiredError extends Error {
  constructor() { super("Informe o código da verificação em duas etapas."); this.name = "TwoFactorRequiredError"; }
}

export type LoginOnlineInput = { apiBaseUrl: string; email: string; password: string; deviceId: string; totp?: string; recoveryCode?: string };

// --- Online login (first login on a device requires the server) ---
export async function loginOnline(db: LocalDbExecutor, input: LoginOnlineInput): Promise<StoredAuth> {
  assertSecureApiBaseUrl(input.apiBaseUrl);
  const res = await fetch(`${input.apiBaseUrl.replace(/\/$/, "")}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // JSON.stringify omite undefined: totp/recoveryCode só vão quando informados
    body: JSON.stringify({ email: input.email, password: input.password, totp: input.totp || undefined, recoveryCode: input.recoveryCode || undefined, device: { id: input.deviceId, name: `Desktop ${navigator.platform || "Windows"}`, platform: "windows", appVersion: APP_VERSION } }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    if (body.code === "2fa_required") throw new TwoFactorRequiredError();
    throw new Error(body.error ?? `Falha no login (${res.status})`);
  }
  const body = (await res.json()) as { token: string; expiresInSeconds: number; session: AuthSession };
  const now = new Date();
  const stored: StoredAuth = {
    session: body.session,
    apiBaseUrl: input.apiBaseUrl.replace(/\/$/, ""),
    email: input.email,
    lastOnlineLoginAt: now.toISOString(),
    tokenExpiresAt: new Date(now.getTime() + body.expiresInSeconds * 1000).toISOString(),
  };
  await secrets.set(SECRET_TOKEN, body.token);
  await storeOfflineCredential(input.email, input.password);
  await settingSet(db, "auth", JSON.stringify(stored));
  await settingSet(db, userProfileKey(input.email), JSON.stringify(stored));
  await settingSet(db, "organization_id", body.session.organizationId);
  await bindDeviceToOrganization(db, { deviceId: input.deviceId, organizationId: body.session.organizationId, name: `Desktop ${navigator.platform || "Windows"}`, platform: "windows", appVersion: APP_VERSION });
  return stored;
}

// --- Offline login: allowed only within the configurable window after the last online login ---
export async function loginOffline(db: LocalDbExecutor, input: { email: string; password: string }): Promise<StoredAuth> {
  const raw = await settingGet(db, userProfileKey(input.email));
  const profile = raw ? (JSON.parse(raw) as StoredAuth) : null;
  if (!profile) throw new Error("Primeiro acesso deste usuário neste computador exige internet.");
  const days = await getOfflineLoginDays(db);
  const limit = new Date(profile.lastOnlineLoginAt).getTime() + days * 86_400_000;
  if (Date.now() > limit) throw new Error(`Período offline de ${days} dias expirou; conecte à internet para renovar.`);
  if (!(await verifyOfflineCredential(input.email, input.password))) throw new Error("Credenciais inválidas.");
  await settingSet(db, "auth", JSON.stringify(profile));
  return profile;
}

export async function getDeviceToken() {
  return secrets.get(SECRET_TOKEN);
}

export async function logout(db: LocalDbExecutor) {
  // Keeps the offline credential + token so the next login can still be offline; only ends the UI session.
  await settingSet(db, "session_active", "0");
}
