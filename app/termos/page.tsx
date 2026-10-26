import type { Metadata } from "next";
import Link from "next/link";
import { CUPOM_VOLTA } from "@/packages/domain/src/cupom";
import { PLANS, SUBSCRIPTION_RULES, formatBRL, type PlanCode } from "@/packages/domain/src/plans";
import { SUPPORT_EMAIL } from "@/packages/domain/src/support";

// E-mail de suporte confirmado pelo dono (2026-10-25). Razão social/CNPJ e comarca: conferir com o contador.
const CONTATO = SUPPORT_EMAIL;
const EMPRESA = "VSTACK Solutions";
const CNPJ = "40.204.602/0001-85";
const SEDE = "Caieiras/SP";
/** Identificação completa do fornecedor, usada no rodapé e no primeiro parágrafo. */
const EMPRESA_COMPLETA = `${EMPRESA}, CNPJ ${CNPJ}, com sede em ${SEDE}`;
const FORO = "comarca de Caieiras/SP";

export const metadata: Metadata = { title: "Termos de uso — Moto-OS", description: "Termos de uso do Moto-OS: planos, teste grátis, cobrança, cancelamento e responsabilidades." };

const R = SUBSCRIPTION_RULES;
const h2 = { fontSize: 18, margin: "28px 0 8px" } as const;

export default function Termos() {
  const planos = Object.keys(PLANS) as PlanCode[];
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "32px 20px", lineHeight: 1.6 }}>
      <div className="card">
        <div className="logo-big">Moto<span>-OS</span></div>
        <h1 style={{ fontSize: 26, margin: "8px 0 4px" }}>Termos de uso</h1>
        <p className="muted tiny">Versão {R.termsVersion}. Vale para quem cria conta a partir desta data. Leia também a <Link href="/privacidade" style={{ color: "var(--accent)" }}>Política de privacidade</Link>.</p>

        <h2 style={h2}>1. O que é o Moto-OS</h2>
        <p>O Moto-OS é um software de gestão para oficinas de motos: ordens de serviço, orçamentos, clientes, motos, estoque, caixa, financeiro e portal do cliente. Ele é oferecido por {EMPRESA_COMPLETA} ("nós") como <strong>licença de uso por assinatura</strong>: você paga enquanto usa e não compra o programa. Inclui a versão web e o aplicativo para Windows, que funciona sem internet e sincroniza quando ela volta.</p>

        <h2 style={h2}>2. Sua conta</h2>
        <p>Ao criar a conta você informa dados verdadeiros da oficina e do responsável e confirma o e-mail pelo link que enviamos. A senha é sua e intransferível; recomendamos ativar a verificação em duas etapas. O que for feito na sua conta é de sua responsabilidade. Você pode convidar sua equipe conforme o limite de usuários do plano.</p>

        <h2 style={h2}>3. Teste grátis</h2>
        <p>Toda conta nova começa com <strong>{R.trialDays} dias de teste grátis, sem cartão</strong>, com tudo do plano {PLANS.OFICINA.name}. Ao fim do teste você escolhe um plano. Se não assinar, o sistema segue funcionando por {R.graceDays} dias e depois fica <strong>somente leitura</strong>: você continua vendo e exportando tudo, mas não edita. Se a oficina não assinar em até {R.retentionDays} dias depois do fim do teste, os dados são anonimizados (item 8). Avisamos por e-mail antes.</p>

        <h2 style={h2}>4. Planos e preços</h2>
        <table>
          <thead><tr><th>Plano</th><th>Para quem</th><th>Mensal</th><th>Anual (2 meses grátis)</th></tr></thead>
          <tbody>
            {planos.map((c) => {
              const p = PLANS[c];
              const pre = p.contactSales ? "a partir de " : "";
              return <tr key={c}><td><strong>{p.name}</strong><br /><span className="muted tiny">{p.users >= 999 ? "usuários ilimitados" : `${p.users} usuário${p.users > 1 ? "s" : ""}`} · {p.devices >= 999 ? "vários computadores" : `${p.devices} computador${p.devices > 1 ? "es" : ""}`}</span></td><td>{p.description}</td><td>{pre}{formatBRL(p.monthlyCents)}</td><td>{pre}{formatBRL(p.yearlyCents)}</td></tr>;
            })}
          </tbody>
        </table>
        <p className="muted tiny">Valores em reais, já com impostos. O plano {PLANS.REDE.name} é fechado com o comercial conforme o número de unidades.</p>
        <p><strong>Cupom de volta ({CUPOM_VOLTA.codigo}):</strong> quem não assinou durante o teste pode receber {CUPOM_VOLTA.percentual}% de desconto <strong>só na primeira mensalidade</strong> do plano mensal, a partir de {CUPOM_VOLTA.apartirDoDiaDepoisDoTeste} dias depois do fim do teste e enquanto os dados estiverem guardados. Da segunda mensalidade em diante vale o preço normal do plano. Não vale para o plano anual nem para o {PLANS.REDE.name}, não se soma a outro desconto e vale <strong>uma vez por CPF ou CNPJ</strong>, mesmo com outra conta ou outro e-mail. Para isso pedimos o documento na hora de usar o cupom e guardamos só uma impressão digital dele (Política de privacidade, item 2).</p>

        <h2 style={h2}>5. Cobrança</h2>
        <p>O pagamento é feito pelo <strong>Mercado Pago</strong> (Pix ou cartão, com renovação automática no plano mensal ou anual). Nós não guardamos os dados do seu cartão; quem processa é o Mercado Pago. A cobrança acontece no início de cada período. Se o pagamento falhar ou atrasar, você tem <strong>{R.graceDays} dias de tolerância</strong> com tudo funcionando e um aviso na tela; depois disso o sistema fica somente leitura até a regularização. Nada é apagado por atraso.</p>

        <h2 style={h2}>6. Preço travado por {R.priceLockMonths} meses</h2>
        <p>Se reajustarmos os preços, o novo valor vale só para quem assinar depois do reajuste. Quem já é assinante mantém o preço por pelo menos {R.priceLockMonths} meses a partir da assinatura e é avisado por e-mail com 30 dias de antecedência antes de qualquer mudança no seu valor.</p>

        <h2 style={h2}>7. Cancelamento</h2>
        <p>Você pode cancelar a qualquer momento, dentro do sistema, <strong>sem multa e sem precisar explicar</strong>. O acesso continua até o fim do período já pago. Na primeira contratação vale o direito de arrependimento de 7 dias (art. 49 do Código de Defesa do Consumidor), com devolução integral. Fora disso, não há reembolso proporcional do período em andamento.</p>

        <h2 style={h2}>8. Seus dados depois do cancelamento</h2>
        <p>Após cancelar, ou depois que o teste grátis termina sem assinatura, seus dados ficam <strong>guardados por {R.retentionDays} dias</strong> e podem ser exportados a qualquer momento nesse prazo. Depois disso são anonimizados de forma irreversível, exceto o que a lei nos obrigar a manter (por exemplo, registros fiscais da nossa cobrança). Se assinar dentro dos {R.retentionDays} dias, tudo volta como estava; depois disso, um novo cadastro começa do zero, sem nenhum dado antigo. Atraso de pagamento não apaga nada (item 5).</p>

        <h2 style={h2}>9. Funcionamento sem internet</h2>
        <p>O aplicativo da oficina para Windows trabalha sem conexão e sincroniza quando ela volta. Ele funciona por até {R.offlineDays} dias sem confirmar a assinatura com o nosso servidor; depois disso precisa de uma conexão para continuar. É sua responsabilidade manter o computador com backup e antivírus; os dados locais ficam na sua máquina.</p>

        <h2 style={h2}>10. Dados dos seus clientes (LGPD)</h2>
        <p>Os dados que você cadastra sobre os seus clientes (nome, CPF, telefone, endereço, motos, fotos das OS) são <strong>seus</strong>: a oficina é a <strong>controladora</strong> desses dados e responde por ter uma base legal para tratá-los. O Moto-OS ({EMPRESA}) atua como <strong>operador</strong>: trata os dados só para prestar o serviço, seguindo suas instruções e a nossa Política de privacidade, sem usá-los para outros fins nem vendê-los. Você se compromete a informar seus clientes sobre o uso do sistema e do portal público.</p>

        <h2 style={h2}>11. Uso aceitável</h2>
        <p>Não use o Moto-OS para atividades ilegais, para tentar acessar dados de outras oficinas, burlar limites do plano ou a segurança do sistema, nem para revender o acesso. Podemos suspender a conta em caso de fraude, ataque ou inadimplência prolongada, avisando por e-mail.</p>

        <h2 style={h2}>12. Disponibilidade, suporte e responsabilidade</h2>
        <p>Trabalhamos para manter o serviço no ar 24 horas por dia, com backups diários, mas não garantimos funcionamento ininterrupto: pode haver manutenção e falhas de terceiros (nuvem, internet, gateway de pagamento). O suporte é por e-mail ({CONTATO}), em dias úteis e horário comercial. Não respondemos pelo conteúdo que a oficina cadastra, por decisões tomadas com base nos relatórios nem por lucros cessantes. Nossa responsabilidade por danos fica limitada ao valor pago por você nos últimos 12 meses.</p>

        <h2 style={h2}>13. Mudanças nestes termos</h2>
        <p>Podemos atualizar estes termos. Mudanças relevantes são avisadas por e-mail com 30 dias de antecedência, e a versão vigente fica sempre nesta página com a data no topo. Continuar usando depois do aviso significa aceitar a nova versão; se não concordar, basta cancelar sem custo.</p>

        <h2 style={h2}>14. Lei e foro</h2>
        <p>Valem as leis do Brasil, em especial o Código de Defesa do Consumidor, o Marco Civil da Internet e a LGPD. Fica eleito o foro da {FORO} para resolver o que não for resolvido diretamente conosco pelo e-mail {CONTATO}.</p>

        <p className="muted tiny" style={{ marginTop: 28 }}>Moto-OS · {EMPRESA_COMPLETA} · Termos versão {R.termsVersion}</p>
      </div>
    </main>
  );
}
