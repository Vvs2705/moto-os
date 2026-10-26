import { redirect } from "next/navigation";
import { SUPPORT_EMAIL } from "@/packages/domain/src/support";
import { AppShell } from "@/components/AppShell";
import { requireSession } from "@/lib/session";
import { getSubscription } from "@/lib/billing";
import { mpConfigurado } from "@/lib/mercadopago";
import { PLANS, SUBSCRIPTION_RULES, billingCycleLabel, formatBRL, planLabel, subscriptionStatusLabel, type BillingCycle } from "@/packages/domain/src/plans";
import { whatsappShareLink } from "@/packages/domain/src/whatsapp";
import { CUPOM_VOLTA, valorComCupomCents } from "@/packages/domain/src/cupom";
import { oficinaElegivelAoCupom } from "@/lib/cupom";
import { assinarAnual, assinarMensal, cancelarAssinatura } from "./actions";

const data = (d: Date | null | undefined) => (d ? d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—");
const RETORNO: Record<string, string> = {
  success: "Pagamento recebido! A confirmação chega em alguns instantes e a assinatura aparece como ativa aqui.",
  pending: "Pagamento em análise (Pix ou boleto). Assim que o Mercado Pago confirmar, a assinatura fica ativa.",
  failure: "O pagamento não foi concluído. Você pode tentar de novo quando quiser.",
};
const REGRAS = [
  `Teste grátis de ${SUBSCRIPTION_RULES.trialDays} dias, sem cartão, com tudo do plano Oficina.`,
  `Venceu? Você tem ${SUBSCRIPTION_RULES.graceDays} dias de tolerância com tudo funcionando e um aviso na tela.`,
  "Depois da tolerância o sistema fica somente leitura: nada é apagado, você continua vendo e exportando tudo.",
  `O app da oficina segue funcionando sem internet por até ${SUBSCRIPTION_RULES.offlineDays} dias sem confirmar a assinatura.`,
  `Cancelou, ou o teste acabou sem assinatura? Seus dados ficam guardados por ${SUBSCRIPTION_RULES.retentionDays} dias; depois os dados pessoais são removidos.`,
  `Preço travado por ${SUBSCRIPTION_RULES.priceLockMonths} meses: reajuste só vale para novos assinantes.`,
  "Cancelamento a qualquer momento, sem multa, direto nesta tela.",
];
const RECADO_COMERCIAL = "Olá! Tenho interesse no plano Rede do Moto-OS (várias bancadas/unidades). Podem me passar as condições?";

export default async function Assinatura({ searchParams }: { searchParams: Promise<{ error?: string; retorno?: string; cancelada?: string }> }) {
  const s = await requireSession();
  if (s.role !== "OWNER" && s.role !== "MANAGER") redirect("/settings");
  const { error, retorno, cancelada } = await searchParams;
  const sub = await getSubscription(s.organizationId);
  const dono = s.role === "OWNER";
  const configurado = mpConfigurado();
  const cancelada_ = sub.subscriptionStatus === "CANCELED";
  const cupom = dono && configurado && (await oficinaElegivelAoCupom(s.organizationId));
  const planosCupom = Object.values(PLANS).filter((p) => !p.contactSales);
  const tom = sub.state.readOnly ? "danger" : sub.state.effective === "PAST_DUE" ? "warn" : "ok";

  return <AppShell title="Assinatura">
    <div className="grid">
      <section className="card span12">
        <h2>Sua assinatura</h2>
        {error && <p role="alert" className="badge danger">{error}</p>}
        {retorno && RETORNO[retorno] && <p role="status" className="badge">{RETORNO[retorno]}</p>}
        {cancelada && <p role="status" className="badge">Assinatura cancelada. Seus dados ficam guardados por {SUBSCRIPTION_RULES.retentionDays} dias.</p>}
        <div className="formgrid">
          <div><p className="muted">Plano</p><p><strong>{planLabel(sub.plan)}</strong>{sub.billingCycle && ` · ${billingCycleLabel[sub.billingCycle as BillingCycle] ?? sub.billingCycle}`}</p></div>
          <div><p className="muted">Situação</p><p><span className={`badge ${tom}`}>{subscriptionStatusLabel[sub.state.effective] ?? sub.state.effective}</span></p></div>
          <div><p className="muted">{sub.subscriptionStatus === "TRIALING" ? "Fim do teste" : "Próxima cobrança / fim do período"}</p><p>{data(sub.subscriptionStatus === "TRIALING" ? sub.trialEndsAt : sub.currentPeriodEnd)}</p></div>
          {sub.mpPayerEmail && <div><p className="muted">E-mail do pagador</p><p>{sub.mpPayerEmail}</p></div>}
        </div>
        <p>{sub.state.message}</p>
        {!dono && <p className="muted">Só o dono da oficina pode assinar ou cancelar.</p>}
      </section>

      {cupom && <section className="card span12">
        <h2>Cupom {CUPOM_VOLTA.codigo}: {CUPOM_VOLTA.percentual}% na primeira mensalidade</h2>
        <p>Assine o plano mensal e pague {CUPOM_VOLTA.percentual}% a menos na primeira cobrança. Da segunda em diante vale o preço normal do plano.</p>
        <form action={assinarMensal} className="stack">
          <div className="formgrid">
            <label className="field">Plano
              <select name="plano" defaultValue="OFICINA">
                {planosCupom.map((p) => <option key={p.code} value={p.code}>{p.name}: {formatBRL(valorComCupomCents(p.code))} no 1º mês, depois {formatBRL(p.monthlyCents)}/mês</option>)}
              </select>
            </label>
            <label className="field">CPF ou CNPJ do responsável
              <input name="documento" required inputMode="text" autoComplete="off" maxLength={18} placeholder="000.000.000-00 ou 00.000.000/0000-00" />
            </label>
          </div>
          <button>Assinar mensal com o cupom (cartão)</button>
        </form>
        <p className="muted">O cupom vale uma vez por CPF ou CNPJ. Não guardamos o número: guardamos só uma impressão digital dele, um código que não permite descobrir o documento, por {CUPOM_VOLTA.retencaoAnos} anos, para evitar uso repetido com outra conta (prevenção a fraude, ver a <a href="/privacidade">Política de privacidade</a>).</p>
      </section>}

      <section className="card span12">
        <h2>Planos</h2>
        {!configurado && <p role="alert" className="badge warn">Pagamento em configuração; fale com o suporte: {SUPPORT_EMAIL}.</p>}
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Plano</th><th>Para quem</th><th>Mensal</th><th>Anual (2 meses grátis)</th><th>Inclui</th>{dono && configurado && <th>Assinar</th>}</tr></thead>
            <tbody>
              {Object.values(PLANS).map((p) => <tr key={p.code}>
                <td><strong>{p.name}</strong>{sub.plan === p.code && <> <span className="badge">atual</span></>}</td>
                <td>{p.description}</td>
                <td>{p.contactSales ? `a partir de ${formatBRL(p.monthlyCents)}` : formatBRL(p.monthlyCents)}</td>
                <td>{p.contactSales ? `a partir de ${formatBRL(p.yearlyCents)}` : <>{formatBRL(p.yearlyCents)} <span className="muted">({formatBRL(Math.round(p.yearlyCents / 12))}/mês)</span></>}</td>
                <td><ul style={{ margin: 0, paddingLeft: "1rem" }}>{p.features.map((f) => <li key={f}>{f}</li>)}</ul></td>
                {dono && configurado && <td>
                  {p.contactSales
                    ? <a className="btn secondary" href={whatsappShareLink(RECADO_COMERCIAL)} target="_blank" rel="noopener noreferrer">Falar com o comercial</a>
                    : <div className="stack">
                        <form action={assinarMensal}><input type="hidden" name="plano" value={p.code} /><button>Assinar mensal (cartão)</button></form>
                        <form action={assinarAnual}><input type="hidden" name="plano" value={p.code} /><button className="secondary">Assinar anual (Pix ou cartão, 2 meses grátis)</button></form>
                      </div>}
                </td>}
              </tr>)}
            </tbody>
          </table>
        </div>
        <p className="muted">O pagamento é feito na página segura do Mercado Pago. Não guardamos dados do seu cartão.</p>
      </section>

      <section className="card span6">
        <h2>Regras claras</h2>
        <ul>{REGRAS.map((r) => <li key={r}>{r}</li>)}</ul>
      </section>

      {dono && !cancelada_ && <section className="card span6">
        <h2>Cancelar assinatura</h2>
        <p className="muted">Sem multa. O acesso passa a somente leitura e nada é apagado nos próximos {SUBSCRIPTION_RULES.retentionDays} dias.</p>
        <form action={cancelarAssinatura} className="stack">
          <label className="field" style={{ flexDirection: "row", gap: ".5rem", alignItems: "center" }}>
            <input type="checkbox" name="confirmar" required /> Entendi que a oficina fica somente leitura após o cancelamento.
          </label>
          <button className="danger">Cancelar assinatura</button>
        </form>
      </section>}
    </div>
  </AppShell>;
}
