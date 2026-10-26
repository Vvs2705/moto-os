"use server";
import { compare, hash } from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { createSession, requireSession, verifySecondFactor } from "@/lib/session";
import { audit } from "@/lib/audit";
import { generateRecoveryCodes, generateSecret, hashRecoveryCode, verifyTotp } from "@/lib/totp";
import { passwordRejectionReason } from "@/packages/domain/src";

const PAGE = "/settings/seguranca";
const text = (v: FormDataEntryValue | null) => String(v ?? "").trim();
// só códigos na URL; a página traduz (texto livre em ?error= era refletido na tela)
const back = (code: string) => redirect(`${PAGE}?error=${code}`);

/** Passo 1 da ativação: gera o segredo e guarda com twoFactorEnabled=false (pendente de confirmação). */
export async function startTwoFactorSetupAction() {
  const s = await requireSession();
  const u = await db.user.findUniqueOrThrow({ where: { id: s.userId }, select: { twoFactorEnabled: true } });
  if (u.twoFactorEnabled) return back("2fa_ativa");
  await db.user.update({ where: { id: s.userId }, data: { totpSecret: generateSecret(), totpLastStep: null } });
  revalidatePath(PAGE); redirect(PAGE);
}

export async function cancelTwoFactorSetupAction() {
  const s = await requireSession();
  await db.user.updateMany({ where: { id: s.userId, twoFactorEnabled: false }, data: { totpSecret: null } });
  revalidatePath(PAGE); redirect(PAGE);
}

export type ConfirmState = { error?: string; recoveryCodes?: string[] };
/** Passo 2: um código válido prova que o app foi configurado; só então liga o 2FA e mostra os códigos UMA vez. */
export async function confirmTwoFactorAction(_prev: ConfirmState, formData: FormData): Promise<ConfirmState> {
  const s = await requireSession();
  const u = await db.user.findUniqueOrThrow({ where: { id: s.userId }, select: { twoFactorEnabled: true, totpSecret: true } });
  if (u.twoFactorEnabled || !u.totpSecret) return { error: "Nenhuma configuração pendente. Recarregue a página." };
  const step = verifyTotp(u.totpSecret, text(formData.get("code")));
  if (step === null) return { error: "Código inválido. Confira o relógio do celular e tente de novo." };
  const codes = generateRecoveryCodes();
  await db.user.update({ where: { id: s.userId }, data: { twoFactorEnabled: true, totpLastStep: step, recoveryCodes: codes.map(hashRecoveryCode) } });
  await audit({ organizationId: s.organizationId, userId: s.userId, action: "auth.2fa.enabled", entity: "User", entityId: s.userId });
  revalidatePath(PAGE);
  return { recoveryCodes: codes };
}

/** Desativar exige senha atual + código (TOTP com anti-replay ou recuperação): quem roubou a sessão não desliga sozinho. */
export async function disableTwoFactorAction(formData: FormData) {
  const s = await requireSession();
  const u = await db.user.findUniqueOrThrow({ where: { id: s.userId } });
  if (!u.twoFactorEnabled) return back("2fa_inativa");
  if (!(await compare(text(formData.get("password")), u.passwordHash))) return back("senha_atual");
  const result = await verifySecondFactor(u, text(formData.get("code")));
  if (result === "locked") return back("codigo_limite");
  if (result === "invalid") return back("codigo");
  // sessionVersion+1 derruba todas as sessões e tokens de dispositivo; esta sessão é reemitida com a versão nova
  const updated = await db.user.update({ where: { id: s.userId }, data: { twoFactorEnabled: false, totpSecret: null, totpLastStep: null, recoveryCodes: [], sessionVersion: { increment: 1 } } });
  await createSession(s, updated.sessionVersion);
  await audit({ organizationId: s.organizationId, userId: s.userId, action: "auth.2fa.disabled", entity: "User", entityId: s.userId });
  revalidatePath(PAGE); redirect(`${PAGE}?saved=2fa_off`);
}

export async function changePasswordAction(formData: FormData) {
  const s = await requireSession();
  const current = text(formData.get("currentPassword")), next = text(formData.get("newPassword")), confirm = text(formData.get("confirmPassword"));
  const u = await db.user.findUniqueOrThrow({ where: { id: s.userId }, select: { passwordHash: true } });
  if (!(await compare(current, u.passwordHash))) return back("senha_atual");
  if (passwordRejectionReason(next)) return back("senha_politica");
  if (next !== confirm) return back("confirmacao");
  if (next === current) return back("senha_igual");
  const updated = await db.user.update({ where: { id: s.userId }, data: { passwordHash: await hash(next, 12), sessionVersion: { increment: 1 }, passwordResetTokenHash: null, passwordResetExpiresAt: null } }); // link de "esqueci a senha" pendente deixa de valer
  await createSession(s, updated.sessionVersion); // outras sessões/dispositivos caem; esta continua
  await audit({ organizationId: s.organizationId, userId: s.userId, action: "auth.password.changed", entity: "User", entityId: s.userId });
  redirect(`${PAGE}?saved=senha`);
}

/** Device não tem dono (só organização): revogar é de OWNER/MANAGER. O dispositivo revogado não sincroniza nem entra mais. */
export async function revokeDeviceAction(formData: FormData) {
  const s = await requireSession();
  if (s.role !== "OWNER" && s.role !== "MANAGER") return back("permissao");
  const id = text(formData.get("deviceId"));
  const r = await db.device.updateMany({ where: { id, organizationId: s.organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (r.count) await audit({ organizationId: s.organizationId, userId: s.userId, action: "device.revoke", entity: "Device", entityId: id });
  revalidatePath(PAGE); redirect(`${PAGE}?saved=dispositivo`);
}
