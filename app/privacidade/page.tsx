import type { Metadata } from "next";
import Link from "next/link";
import { SUBSCRIPTION_RULES } from "@/packages/domain/src/plans";
import { SUPPORT_EMAIL } from "@/packages/domain/src/support";

// Canal do encarregado (DPO) e do suporte: e-mail confirmado pelo dono (2026-10-25).
const CONTATO = SUPPORT_EMAIL;
const EMPRESA = "VSTACK Solutions";
const CNPJ = "40.204.602/0001-85";
const SEDE = "Caieiras/SP";
/** Identificação completa do fornecedor, usada no rodapé e no primeiro parágrafo. */
const EMPRESA_COMPLETA = `${EMPRESA}, CNPJ ${CNPJ}, com sede em ${SEDE}`;

export const metadata: Metadata = { title: "Política de privacidade — Moto-OS", description: "Como o Moto-OS coleta, usa, guarda e protege dados pessoais (LGPD)." };

const R = SUBSCRIPTION_RULES;
const h2 = { fontSize: 18, margin: "28px 0 8px" } as const;

export default function Privacidade() {
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "32px 20px", lineHeight: 1.6 }}>
      <div className="card">
        <div className="logo-big">Moto<span>-OS</span></div>
        <h1 style={{ fontSize: 26, margin: "8px 0 4px" }}>Política de privacidade</h1>
        <p className="muted tiny">Versão {R.termsVersion}. Escrita para ser entendida, não para assustar. Complementa os <Link href="/termos" style={{ color: "var(--accent)" }}>Termos de uso</Link>.</p>

        <h2 style={h2}>1. Quem trata os dados</h2>
        <p>O Moto-OS é operado por {EMPRESA_COMPLETA}. Há dois papéis, e é importante separá-los:</p>
        <ul>
          <li><strong>Dados da sua conta e da oficina</strong> (nome, e-mail, dados de cobrança): nós somos o <strong>controlador</strong>.</li>
          <li><strong>Dados dos clientes da oficina</strong> (o que você cadastra no sistema): a <strong>oficina é a controladora</strong> e nós somos o <strong>operador</strong>: tratamos só para prestar o serviço, seguindo suas instruções.</li>
        </ul>

        <h2 style={h2}>2. Quais dados coletamos</h2>
        <table>
          <thead><tr><th>Dado</th><th>Para quê</th><th>Base legal</th></tr></thead>
          <tbody>
            <tr><td><strong>Conta:</strong> nome, e-mail, senha (guardada só como hash bcrypt), segredo da verificação em duas etapas, registro de aceite dos termos</td><td>Entrar no sistema, recuperar acesso, provar o aceite</td><td>Execução de contrato</td></tr>
            <tr><td><strong>Oficina:</strong> nome, CNPJ (opcional), endereço, telefone, WhatsApp, logo</td><td>Identificar a oficina nos documentos e no portal público</td><td>Execução de contrato</td></tr>
            <tr><td><strong>Cobrança:</strong> e-mail do pagador, plano, situação e histórico de pagamentos (o cartão fica só no Mercado Pago)</td><td>Cobrar a assinatura e emitir comprovantes</td><td>Execução de contrato e obrigação legal (fiscal)</td></tr>
            <tr><td><strong>Clientes da oficina:</strong> nome, CPF, telefone, e-mail, endereço, motos (placa, chassi), ordens de serviço, fotos das OS</td><td>A oficina gerir seu atendimento; o cliente acompanhar a OS pelo portal</td><td>Definida pela oficina (em geral execução de contrato entre ela e o cliente); portal público só com o link/CPF fornecidos pelo próprio cliente</td></tr>
            <tr><td><strong>Cupom de volta:</strong> uma impressão digital (HMAC-SHA256 com chave secreta) do CPF ou CNPJ informado ao usar o cupom. O número em si não é guardado, e sem a chave, que fica fora do banco, não dá para saber de quem é</td><td>Impedir que o mesmo documento use o cupom de primeira assinatura mais de uma vez, inclusive com outra conta</td><td>Legítimo interesse (prevenção a fraude)</td></tr>
            <tr><td><strong>Avisos e ofertas por e-mail:</strong> nome e e-mail do responsável pela conta</td><td>Avisar sobre o fim do teste e a exclusão dos dados, e oferecer o desconto de primeira assinatura do próprio Moto-OS</td><td>Execução de contrato (avisos) e legítimo interesse (ofertas, com saída por um link em todo e-mail de oferta)</td></tr>
            <tr><td><strong>Uso técnico:</strong> IP, data/hora de login e ações relevantes (trilha de auditoria), dispositivos do app desktop, log de sincronização</td><td>Segurança, prevenção de fraude, resolver problemas de sincronização</td><td>Legítimo interesse (segurança) e obrigação legal (Marco Civil)</td></tr>
          </tbody>
        </table>
        <p>Não coletamos dados sensíveis (saúde, biometria, religião etc.), não vendemos dados a ninguém e não os usamos para publicidade de terceiros. As únicas ofertas que mandamos são do próprio Moto-OS, para o responsável pela conta.</p>

        <h2 style={h2}>3. Com quem compartilhamos</h2>
        <p>Só com fornecedores necessários para o serviço funcionar, cada um recebendo apenas o que precisa:</p>
        <ul>
          <li><strong>Google Cloud</strong> (hospedagem do sistema web, rotinas automáticas e guarda das chaves do sistema), com servidores em São Paulo.</li>
          <li><strong>Supabase</strong>: banco de dados PostgreSQL e armazenamento das fotos das OS (privadas) e das logos das oficinas, com servidores em São Paulo.</li>
          <li><strong>GitHub</strong> e <strong>Cloudflare</strong>: cópia de segurança diária do banco. Ela é gerada por uma rotina automática do GitHub, criptografada na hora com uma chave que só o Moto-OS tem, e guardada criptografada na Cloudflare por 30 dias. Esses dois serviços podem processar a cópia fora do Brasil.</li>
          <li><strong>Mercado Pago</strong>: processamento do pagamento da assinatura. Os dados do cartão vão direto para eles.</li>
          <li><strong>Resend</strong>: envio dos e-mails do sistema (confirmação de conta, avisos de assinatura e ofertas do Moto-OS).</li>
          <li><strong>WhatsApp</strong>: só quando a oficina clica em "Avisar no WhatsApp"; o recado abre no aparelho da oficina e é ela quem envia.</li>
        </ul>
        <p>Fora isso, compartilhamos dados apenas por ordem judicial ou obrigação legal, e avisamos a oficina quando a lei permitir.</p>

        <h2 style={h2}>4. Portal público do cliente</h2>
        <p>Cada oficina pode ativar uma página pública (moto-os.com/nome-da-oficina) onde o cliente consulta a situação da sua OS informando o CPF e o número da OS. A resposta mostra só o necessário (situação, previsão, valor) e mascara os dados pessoais. A oficina decide se ativa o portal e é responsável por informar seus clientes.</p>

        <h2 style={h2}>5. Por quanto tempo guardamos</h2>
        <ul>
          <li><strong>Enquanto a assinatura estiver ativa:</strong> tudo fica disponível para a oficina.</li>
          <li><strong>Após cancelamento ou fim do teste:</strong> os dados ficam guardados por <strong>{R.retentionDays} dias</strong> e podem ser exportados. Depois são anonimizados de forma irreversível, e o e-mail de quem só usava essa oficina fica livre para um novo cadastro, que começa do zero.</li>
          <li><strong>Impressão digital do documento do cupom:</strong> 5 anos depois do uso, mesmo que a oficina já tenha sido anonimizada, para o cupom não ser usado de novo. Se o cupom foi reservado e não pago, sai em 30 dias.</li>
          <li><strong>Log de sincronização e auditoria técnica:</strong> {R.retentionDays} dias.</li>
          <li><strong>Registros fiscais da cobrança:</strong> pelo prazo que a lei exige (em geral 5 anos).</li>
          <li><strong>Backups:</strong> diários, guardados por até 30 dias e depois descartados.</li>
        </ul>

        <h2 style={h2}>6. Seus direitos (e os dos clientes da oficina)</h2>
        <p>A LGPD garante ao titular: confirmar se tratamos seus dados, acessá-los, corrigir, anonimizar ou excluir o que for desnecessário, pedir portabilidade, saber com quem compartilhamos e revogar consentimento. Para exercer, escreva para <strong>{CONTATO}</strong>; respondemos em até 15 dias. Se você é cliente de uma oficina, o pedido pode ser feito à própria oficina (controladora) ou a nós, que encaminharemos a ela.</p>
        <p>O responsável pela oficina pode, a qualquer momento, exportar todos os dados da sua conta dentro do sistema.</p>

        <h2 style={h2}>7. Segurança</h2>
        <ul>
          <li>Tráfego sempre criptografado (HTTPS/TLS) entre o navegador, o app da oficina e nossos servidores.</li>
          <li>Senhas guardadas só como hash (bcrypt); bloqueio temporário após tentativas erradas; verificação em duas etapas (TOTP) disponível.</li>
          <li>Isolamento por oficina em toda consulta: uma oficina nunca vê dados de outra.</li>
          <li>Fotos das OS em armazenamento privado, servidas só para quem está autenticado na oficina.</li>
          <li>Backups diários e trilha de auditoria das ações relevantes.</li>
        </ul>
        <p>Nenhum sistema é 100% seguro. Se houver um incidente que afete seus dados, avisaremos você e a ANPD conforme a lei.</p>

        <h2 style={h2}>8. Cookies</h2>
        <p>Usamos apenas o cookie de sessão (para você continuar logado) e um cookie temporário durante a verificação em duas etapas. Não usamos cookies de publicidade nem de rastreamento entre sites.</p>

        <h2 style={h2}>9. Crianças e adolescentes</h2>
        <p>O Moto-OS é um sistema para empresas e não é destinado a menores de 18 anos. Se uma oficina cadastrar um cliente menor, cabe a ela obter o consentimento do responsável.</p>

        <h2 style={h2}>10. Mudanças nesta política</h2>
        <p>Se mudarmos algo relevante, avisamos por e-mail com 30 dias de antecedência e atualizamos a versão no topo desta página.</p>

        <h2 style={h2}>11. Contato</h2>
        <p>Encarregado de dados (DPO) e suporte: <strong>{CONTATO}</strong>. {EMPRESA_COMPLETA}.</p>

        <p className="muted tiny" style={{ marginTop: 28 }}>Moto-OS · {EMPRESA_COMPLETA} · Política versão {R.termsVersion}</p>
      </div>
    </main>
  );
}
