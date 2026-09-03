"use server";
import { compare, hash } from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/session";
import { audit } from "@/lib/audit";
import { generateRecoveryCodes, generateSecret, hashRecoveryCode, matchRecoveryCode, verifyTotp } from "@/lib/totp";
import { passwordRejectionReason } from "@/packages/domain/src";

const PAGE = "/settings/seguranca";
const text = (v: FormDataEntryValue | null) => String(v ?? "").trim();
const back = (msg: string) => redirect(`${PAGE}?error=${encodeURIComponent(msg)}`);

/** Passo 1 da ativação: gera o segredo e guarda com twoFactorEnabled=false (pendente de confirmação). */
export async function startTwoFactorSetupAction() {
  const s = await requireSession();
  const u = await db.user.findUniqueOrThrow({ where: { id: s.userId }, select: { twoFactorEnabled: true } });
  if (u.twoFactorEnabled) return back("A verificação em duas etapas já está ativa.");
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

/** Desativar exige senha atual + código (TOTP ou de recuperação): quem roubou a sessão não desliga sozinho. */
export async function disableTwoFactorAction(formData: FormData) {
  const s = await requireSession();
  const u = await db.user.findUniqueOrThrow({ where: { id: s.userId } });
  if (!u.twoFactorEnabled || !u.totpSecret) return back("A verificação em duas etapas não está ativa.");
  if (!(await compare(text(formData.get("password")), u.passwordHash))) return back("Senha atual incorreta.");
  const code = text(formData.get("code"));
  if (verifyTotp(u.totpSecret, code) === null && matchRecoveryCode(code, u.recoveryCodes) < 0) return back("Código inválido.");
  await db.user.update({ where: { id: s.userId }, data: { twoFactorEnabled: false, totpSecret: null, totpLastStep: null, recoveryCodes: [] } });
  await audit({ organizationId: s.organizationId, userId: s.userId, action: "auth.2fa.disabled", entity: "User", entityId: s.userId });
  revalidatePath(PAGE); redirect(`${PAGE}?saved=2fa_off`);
}

export async function changePasswordAction(formData: FormData) {
  const s = await requireSession();
  const current = text(formData.get("currentPassword")), next = text(formData.get("newPassword")), confirm = text(formData.get("confirmPassword"));
  const u = await db.user.findUniqueOrThrow({ where: { id: s.userId }, select: { passwordHash: true } });
  if (!(await compare(current, u.passwordHash))) return back("Senha atual incorreta.");
  const reason = passwordRejectionReason(next);
  if (reason) return back(reason);
  if (next !== confirm) return back("A confirmação não confere com a nova senha.");
  if (next === current) return back("A nova senha deve ser diferente da atual.");
  await db.user.update({ where: { id: s.userId }, data: { passwordHash: await hash(next, 12) } });
  await audit({ organizationId: s.organizationId, userId: s.userId, action: "auth.password.changed", entity: "User", entityId: s.userId });
  redirect(`${PAGE}?saved=senha`);
}
