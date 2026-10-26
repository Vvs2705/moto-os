import Link from "next/link";
import { verifyTwoFactorAction } from "@/app/actions";
import { getPendingTwoFactor, getActiveSession } from "@/lib/session";
import { redirect } from "next/navigation";

export default async function TwoFactorStep({searchParams}:{searchParams:Promise<{error?:string}>}) {
 if(await getActiveSession()) redirect("/");
 if(!(await getPendingTwoFactor())) redirect("/login?error=2fa");
 const q=await searchParams;
 return <div className="login"><div className="card"><div className="logo-big">Moto-<span>OS</span></div><p className="muted">Verificação em duas etapas</p><p>Abra o aplicativo autenticador e digite o código de 6 dígitos. Se perdeu o acesso ao aplicativo, use um dos seus códigos de recuperação.</p>{q.error&&<p role="alert" className="badge danger">Código inválido ou já utilizado.</p>}<form action={verifyTwoFactorAction} className="stack"><div className="field"><label>Código</label><input name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus required/></div><button>Confirmar</button></form><p className="muted"><Link href="/login">Voltar ao login</Link></p></div></div>
}
