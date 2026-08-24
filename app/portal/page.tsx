"use client";

import { useState, type FormEvent } from "react";
import { portalStyles } from "./portal-styles";

type Step = { key: string; label: string; description: string; at: string | null; done: boolean; current: boolean };
type Consulta = {
  workOrder: { number: string; status: string; headline: { title: string; tone: string }; entryAt: string; completedAt: string | null; deliveredAt: string | null; complaint: string | null; total: string; mechanicName: string | null };
  customer: { name: string; document: string };
  vehicle: { brand: string; model: string; plate: string | null; modelYear: number | null };
  shop: { name: string; phone: string | null; whatsapp: string | null; address: string | null };
  timeline: Step[];
  items: Array<{ type: string; description: string; quantity: string; unitPrice: string }>;
  partsReplaced: Array<{ name: string; quantity: string; at: string }>;
};

const brl = (value: string) => Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateTime = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const dayOnly = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");

function daysBetween(from: string, to: string | null) {
  const end = to ? new Date(to) : new Date();
  return Math.max(1, Math.ceil((end.getTime() - new Date(from).getTime()) / 86_400_000));
}

export default function PortalPage() {
  const [cpf, setCpf] = useState("");
  const [numero, setNumero] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<Consulta | null>(null);

  async function consultar(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/portal/consulta", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cpf, workOrderNumber: numero }),
      });
      const body = await res.json();
      if (!res.ok) {
        setData(null);
        setError(body.error ?? "Não foi possível consultar agora. Tente novamente em instantes.");
        return;
      }
      setData(body as Consulta);
    } catch {
      setError("Sem conexão no momento. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pw">
      <style dangerouslySetInnerHTML={{ __html: portalStyles }} />

      <header className="ph">
        <div className="pmark">CM</div>
        <div>
          <div className="pname">{data?.shop.name ?? "Caio Motos"}</div>
          <div className="psub">Acompanhamento de serviço</div>
        </div>
      </header>

      <main className="pmain">
        {!data && (
          <section className="pcard pintro">
            <h1>Acompanhe sua moto</h1>
            <p className="pdim">
              Informe seu CPF e o número da ordem de serviço que a oficina passou. Você verá em que
              etapa o serviço está, sem precisar ligar.
            </p>
            <form onSubmit={consultar} className="pform">
              <label>
                <span>CPF</span>
                <input inputMode="numeric" autoComplete="off" value={cpf} onChange={(e) => setCpf(e.target.value)} placeholder="000.000.000-00" required />
              </label>
              <label>
                <span>Número da OS</span>
                <input autoComplete="off" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="OS-2026-XXXX-000000" required />
              </label>
              <button className="pbtn" type="submit" disabled={busy}>{busy ? "Consultando…" : "Consultar serviço"}</button>
            </form>
            {error && <p className="perr">{error}</p>}
          </section>
        )}

        {data && (
          <>
            <section className={`pcard phead tone-${data.workOrder.headline.tone}`}>
              <div className="pkicker">{data.workOrder.number}</div>
              <h1>{data.workOrder.headline.title}</h1>
              <p className="pdim">
                {data.vehicle.brand} {data.vehicle.model}
                {data.vehicle.modelYear ? ` ${data.vehicle.modelYear}` : ""}
                {data.vehicle.plate ? ` · placa ${data.vehicle.plate}` : ""}
                {" · "}entrada em {dayOnly(data.workOrder.entryAt)}
                {" · "}{daysBetween(data.workOrder.entryAt, data.workOrder.deliveredAt ?? data.workOrder.completedAt)} dia(s) na oficina
              </p>
              <p className="pwho">{data.customer.name} · {data.customer.document}</p>
            </section>

            <section className="pcard">
              <h2>Andamento</h2>
              <ol className="ptl">
                {data.timeline.map((step) => (
                  <li key={step.key} className={`${step.done ? "is-done" : ""} ${step.current ? "is-now" : ""}`}>
                    <div className="ptl-dot" aria-hidden="true" />
                    <div>
                      <div className="ptl-label">{step.label}{step.current && <span className="pnow">agora</span>}</div>
                      <div className="ptl-desc">{step.description}</div>
                      {step.at && <div className="ptl-at">{dateTime(step.at)}</div>}
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            {data.partsReplaced.length > 0 && (
              <section className="pcard">
                <h2>Peças aplicadas</h2>
                <ul className="plist">
                  {data.partsReplaced.map((p, i) => (
                    <li key={i}><span>{p.name}</span><span className="pdim">{Number(p.quantity).toLocaleString("pt-BR")} un · {dayOnly(p.at)}</span></li>
                  ))}
                </ul>
              </section>
            )}

            {data.items.length > 0 && (
              <section className="pcard">
                <h2>Serviços e peças do orçamento aprovado</h2>
                <ul className="plist">
                  {data.items.map((i, index) => (
                    <li key={index}>
                      <span>{i.description}<span className="ptag">{i.type === "SERVICE" ? "serviço" : i.type === "PART" ? "peça" : "insumo"}</span></span>
                      <span className="pdim">{Number(i.quantity).toLocaleString("pt-BR")} × {brl(i.unitPrice)}</span>
                    </li>
                  ))}
                </ul>
                <div className="ptotal"><span>Total do serviço</span><strong>{brl(data.workOrder.total)}</strong></div>
              </section>
            )}

            <section className="pcard pshop">
              <h2>A oficina</h2>
              <p><strong>{data.shop.name}</strong></p>
              {data.shop.address && <p className="pdim">{data.shop.address}</p>}
              {(data.shop.phone || data.shop.whatsapp) && <p className="pdim">Contato: {data.shop.whatsapp ?? data.shop.phone}</p>}
              {data.workOrder.mechanicName && <p className="pdim">Mecânico responsável: {data.workOrder.mechanicName}</p>}
              <button className="pbtn pbtn-ghost" onClick={() => { setData(null); setNumero(""); }}>Consultar outra OS</button>
            </section>
          </>
        )}
      </main>

      <footer className="pfoot">
        <span>Produzido por <strong>VSTACK Solutions</strong></span>
      </footer>
    </div>
  );
}
