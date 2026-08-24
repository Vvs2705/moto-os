import { useEffect, useState } from "react";
import { type LocalDbExecutor, type LocalWorkOrderRow } from "../../../../packages/database-local/src";
import { isPartNature, partNatureLabels, requiresPartAuthorization } from "../../../../packages/domain/src";
import { IconX } from "../icons";
import { PartNatureBadge, errorMessage, money, qty, type PageContext } from "../ui";

export type ReceiptData = {
  order: LocalWorkOrderRow;
  customerName: string;
  customerDocument: string | null;
  vehicle: { brand: string; model: string; plate: string | null; modelYear: number | null; currentKm: number };
  shopName: string;
};

type Line = { description: string; type: string; quantity_thousandths: number; unit_price_cents: number; nature: string | null };

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-BR") : "—");
const dayTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR") : "—");

/**
 * Comprovante de serviço entregue ao cliente no fechamento da OS.
 * O conteúdo segue o que o CDC exige de um serviço de oficina: identificação das partes,
 * do veículo, discriminação de peças e mão de obra com valor, prazo de execução e a
 * garantia legal de 90 dias (art. 26, II). A observação do mecânico NUNCA entra aqui.
 */
export function Receipt({ db, ctx, data, onClose }: { db: LocalDbExecutor; ctx: PageContext; data: ReceiptData; onClose: () => void }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [parts, setParts] = useState<Array<{ description: string; quantity_thousandths: number }>>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const items = await db.select<Line>(
        "SELECT description, type, quantity_thousandths, unit_price_cents, nature FROM work_order_items WHERE organization_id = ? AND work_order_id = ? AND deleted_at IS NULL ORDER BY rowid",
        [ctx.organizationId, data.order.id],
      );
      setLines(items);
      setParts(await db.select(
        `SELECT p.name AS description, -m.quantity_thousandths AS quantity_thousandths
         FROM stock_movements m JOIN products p ON p.id = m.product_id
         WHERE m.organization_id = ? AND m.work_order_id = ? AND m.type = 'WORK_ORDER_CONSUMPTION' ORDER BY m.created_at`,
        [ctx.organizationId, data.order.id],
      ));
    })().catch((e: unknown) => setError(errorMessage(e)));
  }, [db, ctx.organizationId, data.order.id]);

  const finishedAt = data.order.delivered_at ?? data.order.completed_at;
  const days = Math.max(1, Math.ceil(((finishedAt ? new Date(finishedAt) : new Date()).getTime() - new Date(data.order.entry_at).getTime()) / 86_400_000));
  const services = lines.filter((l) => l.type === "SERVICE");
  const materials = lines.filter((l) => l.type !== "SERVICE");
  const sum = (rows: Line[]) => rows.reduce((s, l) => s + Math.round((l.quantity_thousandths * l.unit_price_cents) / 1000), 0);
  // Peças não originais (equivalente/recondicionada/usada) exigem que o texto acima da assinatura declare a natureza
  // e cite a autorização registrada — o contrário assinaria uma afirmação falsa (CDC art. 21/70).
  const nonOriginalParts = materials.filter((l) => requiresPartAuthorization(isPartNature(l.nature) ? l.nature : null));

  return (
    <div className="rc-backdrop" onClick={onClose}>
      <div className="rc-modal" onClick={(e) => e.stopPropagation()}>
        <div className="rc-actions">
          <button className="btn btn-primary" onClick={() => window.print()}>Imprimir / salvar PDF</button>
          <button className="btn btn-ghost" onClick={onClose}><IconX size={14} /> Fechar</button>
        </div>

        <article className="rc-sheet" id="comprovante">
          <header className="rc-head">
            <div>
              <div className="rc-shop">{data.shopName}</div>
              <div className="rc-sub">Comprovante de serviço · Ordem {data.order.number}</div>
            </div>
            <div className="rc-num">
              <div>Entrada <strong>{day(data.order.entry_at)}</strong></div>
              <div>Conclusão <strong>{day(finishedAt)}</strong></div>
              <div>Permanência <strong>{days} dia(s)</strong></div>
            </div>
          </header>

          {error && <p style={{ color: "#b3261e" }}>{error}</p>}

          <section className="rc-grid">
            <div>
              <h4>Cliente</h4>
              <p><strong>{data.customerName}</strong></p>
              {data.customerDocument && <p>CPF/CNPJ: {data.customerDocument}</p>}
            </div>
            <div>
              <h4>Veículo</h4>
              <p><strong>{data.vehicle.brand} {data.vehicle.model}{data.vehicle.modelYear ? ` ${data.vehicle.modelYear}` : ""}</strong></p>
              <p>Placa: {data.vehicle.plate ?? "não informada"} · KM de entrada: {data.order.entry_km.toLocaleString("pt-BR")}</p>
            </div>
          </section>

          {(data.order.complaint || data.order.diagnosis) && (
            <section>
              <h4>Relato e diagnóstico</h4>
              {data.order.complaint && <p><em>Relato do cliente:</em> {data.order.complaint}</p>}
              {data.order.diagnosis && <p><em>Diagnóstico:</em> {data.order.diagnosis}</p>}
            </section>
          )}

          {services.length > 0 && (
            <section>
              <h4>Serviços executados</h4>
              <table className="rc-tbl">
                <thead><tr><th>Descrição</th><th className="r">Qtd</th><th className="r">Unitário</th><th className="r">Total</th></tr></thead>
                <tbody>
                  {services.map((l, i) => (
                    <tr key={i}>
                      <td>{l.description}</td>
                      <td className="r">{qty(l.quantity_thousandths)}</td>
                      <td className="r">{money(l.unit_price_cents)}</td>
                      <td className="r">{money(Math.round((l.quantity_thousandths * l.unit_price_cents) / 1000))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {materials.length > 0 && (
            <section>
              <h4>Peças e materiais aplicados</h4>
              <table className="rc-tbl">
                <thead><tr><th>Descrição</th><th className="r">Qtd</th><th className="r">Unitário</th><th className="r">Total</th></tr></thead>
                <tbody>
                  {materials.map((l, i) => (
                    <tr key={i}>
                      <td>{l.description}{isPartNature(l.nature) && <> <PartNatureBadge nature={l.nature} /></>}</td>
                      <td className="r">{qty(l.quantity_thousandths)}</td>
                      <td className="r">{money(l.unit_price_cents)}</td>
                      <td className="r">{money(Math.round((l.quantity_thousandths * l.unit_price_cents) / 1000))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {nonOriginalParts.length > 0 ? (
                <p className="rc-note">
                  Foram empregadas peças de natureza {nonOriginalParts.map((l) => `${l.description} — ${partNatureLabels[isPartNature(l.nature) ? l.nature : "NOVA_ORIGINAL"].toLowerCase()}`).join("; ")}, ou seja, não originais.
                  {data.order.parts_authorization
                    ? ` O cliente autorizou expressamente esse emprego, conforme registro: "${data.order.parts_authorization}" (art. 21 e 70, CDC).`
                    : " Emprego condicionado à autorização expressa do cliente (art. 21 e 70, CDC)."}
                  {" "}As peças substituídas ficam à disposição do cliente para retirada na oficina.
                </p>
              ) : (
                <p className="rc-note">
                  Peças empregadas novas, originais ou de especificação técnica equivalente à do fabricante (art. 21, CDC).
                  O emprego de peça usada ou recondicionada depende de autorização escrita e específica do cliente.
                  As peças substituídas ficam à disposição do cliente para retirada na oficina.
                </p>
              )}
            </section>
          )}

          <section className="rc-totals">
            <div><span>Serviços</span><strong>{money(sum(services))}</strong></div>
            <div><span>Peças e materiais</span><strong>{money(sum(materials))}</strong></div>
            <div className="rc-total"><span>Total do serviço</span><strong>{money(data.order.total_cents)}</strong></div>
          </section>

          <section className="rc-grid">
            <div>
              <h4>Execução</h4>
              <p>Mecânico responsável: <strong>{data.order.mechanic_name ?? "equipe da oficina"}</strong></p>
              <p>Abertura: {dayTime(data.order.entry_at)}</p>
              <p>Conclusão: {dayTime(finishedAt)}</p>
              {parts.length > 0 && <p>Peças aplicadas: {parts.map((p) => `${p.description} (${qty(p.quantity_thousandths)})`).join(", ")}</p>}
            </div>
            <div>
              <h4>Termo de garantia</h4>
              <p><strong>Prazo:</strong> 90 dias corridos, contados da data de entrega acima (art. 26, II, CDC).</p>
              <p><strong>Abrangência:</strong> os serviços listados e as peças aplicadas nesta ordem.</p>
              <p><strong>Como acionar:</strong> comparecer à oficina com este comprovante e a moto.</p>
              <p><strong>Onde:</strong> no endereço da oficina indicado neste documento.</p>
              <p><strong>Não cobre:</strong> desgaste natural, mau uso, acidente, intervenção de terceiros no serviço executado e itens não listados aqui.</p>
              <p className="rc-note">Garantia legal, complementada por eventual garantia contratual escrita (art. 50, CDC).</p>
            </div>
          </section>

          <section className="rc-sign">
            <div><span></span><p>Assinatura da oficina</p></div>
            <div><span></span><p>Assinatura do cliente — declaro ter recebido a moto e este comprovante</p></div>
          </section>

          <p className="rc-fiscal">Documento não fiscal — comprovante de serviço para controle do cliente e da oficina.</p>

          <footer className="rc-foot">
            <span>{data.shopName} · Ordem {data.order.number} · emitido em {new Date().toLocaleString("pt-BR")}</span>
            <span>Produzido por VSTACK Solutions</span>
          </footer>
        </article>
      </div>
    </div>
  );
}
