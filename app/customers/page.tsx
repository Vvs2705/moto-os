import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { Field } from "@/components/FormField";
import { anonymizeCustomer, createCustomer, updateCustomer } from "@/app/actions";
import { db } from "@/lib/db";
import { documentLabel } from "@/packages/domain/src";
import { can, requirePage } from "@/lib/session";
import { CLIENTE_ANONIMIZADO } from "@/lib/lgpd";

export default async function Customers({ searchParams }: { searchParams: Promise<{ editar?: string }> }) {
  const s = await requirePage("/customers");
  const { editar } = await searchParams;
  const rows = await db.customer.findMany({ where: { organizationId: s.organizationId, deletedAt: null }, include: { _count: { select: { vehicles: true, workOrders: true } } }, orderBy: { createdAt: "desc" }, take: 200 });
  // edição na mesma tela: o formulário da esquerda vira "Editar cliente" com os dados atuais
  const found = editar ? await db.customer.findFirst({ where: { id: editar, organizationId: s.organizationId, deletedAt: null } }) : null;
  // cliente anonimizado (LGPD) não abre para edição
  const edit = found && found.name !== CLIENTE_ANONIMIZADO ? found : null;
  const canDelete = can(s.role, "privacy");
  return (
    <AppShell title="Clientes">
      <div className="grid">
        <section className="card span4">
          <div className="section-title"><h2>{edit ? "Editar cliente" : "Novo cliente"}</h2>{edit && <Link className="tiny" href="/customers">Cancelar</Link>}</div>
          <form action={edit ? updateCustomer : createCustomer} className="stack" key={edit?.id ?? "novo"}>
            {edit && <input type="hidden" name="id" value={edit.id} />}
            <Field label="Nome"><input name="name" required defaultValue={edit?.name} /></Field>
            <Field label="CPF/CNPJ"><input name="document" inputMode="numeric" defaultValue={edit?.document ?? ""} /></Field>
            <Field label="Telefone"><input name="phone" inputMode="tel" defaultValue={edit?.phone ?? ""} /></Field>
            <Field label="WhatsApp"><input name="whatsapp" inputMode="tel" defaultValue={edit?.whatsapp ?? ""} /></Field>
            <Field label="E-mail"><input name="email" type="email" defaultValue={edit?.email ?? ""} /></Field>
            <Field label="Endereço"><input name="address" defaultValue={edit?.address ?? ""} /></Field>
            <Field label="Cidade"><input name="city" defaultValue={edit?.city ?? ""} /></Field>
            <Field label="Observações"><textarea name="notes" defaultValue={edit?.notes ?? ""} /></Field>
            <label className="tiny"><input style={{ width: "auto" }} type="checkbox" name="marketingConsent" defaultChecked={edit?.marketingConsent ?? false} /> Consentimento para marketing</label>
            <button>{edit ? "Salvar alterações" : "Cadastrar cliente"}</button>
          </form>
          {edit && canDelete && (
            <form action={anonymizeCustomer} className="stack" style={{ marginTop: 24 }}>
              <input type="hidden" name="id" value={edit.id} />
              <h3>Excluir dados do cliente</h3>
              <p className="muted tiny">Apaga nome, documento, contatos, endereço e os dados das motos dele (placa, chassi e observações), como pede a LGPD. As OS e o financeiro ficam, sem identificação. Não dá para desfazer.</p>
              <Field label="Digite EXCLUIR para confirmar"><input name="confirm" autoComplete="off" required /></Field>
              <button className="danger">Excluir dados</button>
            </form>
          )}
        </section>
        <section className="card span8">
          <div className="section-title"><h2>Base de clientes</h2><span className="muted">{rows.length} {rows.length === 1 ? "registro" : "registros"}</span></div>
          <table>
            <thead><tr><th>Cliente</th><th>Contato</th><th>Motos</th><th>OS</th><th><span className="sr-only">Ações</span></th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b><div className="muted tiny">{documentLabel(c.document) || "Sem documento"}</div></td>
                  <td>{c.whatsapp || c.phone || "—"}<div className="muted tiny">{c.email}</div></td>
                  <td>{c._count.vehicles}</td>
                  <td>{c._count.workOrders}</td>
                  <td>{c.name === CLIENTE_ANONIMIZADO ? <span className="muted tiny">Dados excluídos</span> : <Link className="tiny" href={`/customers?editar=${c.id}`} aria-label={`Editar ${c.name}`}>Editar</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="empty">Nenhum cliente ainda.</div>}
        </section>
      </div>
    </AppShell>
  );
}
