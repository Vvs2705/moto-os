import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { descadastroValido } from "@/lib/cupom";

// Link do rodapé dos e-mails de oferta (assinado com HMAC por oficina, sem login). A saída é por botão (POST):
// leitor de link de antivírus abre o GET e não pode descadastrar ninguém sozinho.
export const metadata: Metadata = { title: "Sair da lista de ofertas — Moto-OS", robots: { index: false } };

async function descadastrar(formData: FormData) {
  "use server";
  const o = String(formData.get("o") ?? ""), t = String(formData.get("t") ?? "");
  if (!o || !t || !descadastroValido(o, t)) redirect("/descadastrar?erro=1");
  const r = await db.organization.updateMany({ where: { id: o, marketingOptOutAt: null }, data: { marketingOptOutAt: new Date() } });
  if (r.count > 0) await audit({ organizationId: o, action: "email.ofertas.descadastro", entity: "Organization", entityId: o });
  redirect("/descadastrar?ok=1");
}

export default async function Descadastrar({ searchParams }: { searchParams: Promise<{ o?: string; t?: string; ok?: string; erro?: string }> }) {
  const { o = "", t = "", ok, erro } = await searchParams;
  const valido = Boolean(o && t && descadastroValido(o, t));
  return (
    <main style={{ maxWidth: 560, margin: "0 auto", padding: "32px 20px", lineHeight: 1.6 }}>
      <div className="card">
        <div className="logo-big">Moto<span>-OS</span></div>
        <h1 style={{ fontSize: 22, margin: "8px 0 12px" }}>Sair da lista de ofertas</h1>
        {ok ? <p role="status">Pronto. Você não vai mais receber ofertas do Moto-OS. Avisos sobre a sua conta, como cobrança e exclusão de dados, continuam chegando.</p>
          : erro || !valido ? <p role="alert">Este link não é válido. Abra de novo o link do e-mail, sem alterar o endereço.</p>
          : <form action={descadastrar} className="stack">
              <input type="hidden" name="o" value={o} />
              <input type="hidden" name="t" value={t} />
              <p>Confirme para deixar de receber ofertas e descontos por e-mail. Avisos sobre a sua conta continuam chegando.</p>
              <button>Não quero mais receber ofertas</button>
            </form>}
      </div>
    </main>
  );
}
