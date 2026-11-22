import Link from "next/link";
import { verifyTwoFactorAction } from "@/app/actions";
import { getPendingTwoFactor, getActiveSession } from "@/lib/session";
import { redirect } from "next/navigation";
import { Logo } from "../Logo";
import { SubmitButton } from "../SubmitButton";

export default async function TwoFactorStep({searchParams}:{searchParams:Promise<{error?:string}>}) {
 if(await getActiveSession()) redirect("/");
 if(!(await getPendingTwoFactor())) redirect("/login?error=2fa");
 const q=await searchParams;
 return <main className="login"><div className="card"><Logo /><h1 className="auth-title">Verificação em duas etapas</h1><p className="auth-sub">Abra o aplicativo autenticador e digite o código de 6 dígitos. Se perdeu o acesso ao aplicativo, use um dos seus códigos de recuperação.</p>{q.error&&<p role="alert" className="alert danger">Código inválido ou já utilizado.</p>}<form action={verifyTwoFactorAction} className="stack"><div className="field"><label htmlFor="code">Código</label><input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus required/></div><SubmitButton pendingLabel="Confirmando...">Confirmar</SubmitButton></form><p className="auth-links"><Link href="/login">Voltar ao login</Link></p></div></main>
}
