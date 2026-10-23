import { useCallback, useEffect, useState } from "react";
import {
  cashMovementTypes, closeLocalCash, createLocalCashMovement, getLocalCashExpectedCents, getOpenLocalCashSession, openLocalCash,
  type CashMovementTypeValue, type LocalCashSessionRow, type LocalDbExecutor,
} from "../../../../packages/database-local/src";
import { cashMovementLabel } from "../../../../packages/domain/src";
import { IconCash, IconCheck, IconPlus } from "../icons";
import { EmptyState, ErrorLine, PageHead, errorMessage, money, moneyMask, parseCents, type PageContext } from "../ui";

type MovementRow = { id: string; type: string; description: string; amount_cents: number; created_at: string };

export function CashPage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [session, setSession] = useState<LocalCashSessionRow | null>(null);
  const [expected, setExpected] = useState(0);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState("");
  const [movement, setMovement] = useState({ type: "SALE" as CashMovementTypeValue, direction: "in" as "in" | "out", description: "", amount: "" });
  const [counted, setCounted] = useState("");
  // Fechar caixa é irreversível (caixa fechado só aceita correção compensatória): pede o valor contado
  // e uma segunda confirmação mostrando a diferença, para um clique errado não registrar quebra de caixa.
  const [confirmingClose, setConfirmingClose] = useState(false);

  const refresh = useCallback(async () => {
    const open = await getOpenLocalCashSession(db, ctx.organizationId);
    setSession(open);
    if (open) {
      setExpected(await getLocalCashExpectedCents(db, ctx.organizationId, open.id));
      setMovements(await db.select<MovementRow>("SELECT id, type, description, amount_cents, created_at FROM cash_movements WHERE cash_session_id = ? ORDER BY created_at DESC, rowid DESC", [open.id]));
    } else {
      setMovements([]);
    }
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  const act = (fn: () => Promise<unknown>) => fn().then(() => { setError(null); return refresh(); }).then(onChanged).catch((e: unknown) => setError(errorMessage(e)));

  const inflow = movements.filter((m) => m.amount_cents > 0).reduce((s, m) => s + m.amount_cents, 0);
  const outflow = movements.filter((m) => m.amount_cents < 0).reduce((s, m) => s - m.amount_cents, 0);
  let difference: number | null = null;
  try { difference = counted.trim() ? parseCents(counted) - expected : null; } catch { difference = null; }

  return (
    <>
      <PageHead title="Caixa" subtitle="Caixa fechado não recebe lançamentos — correção só por movimento compensatório" />

      {!session ? (
        <div className="card card-pad col" style={{ maxWidth: 460 }}>
          <div className="row"><IconCash size={18} /><h3>Abrir o caixa do dia</h3></div>
          <p className="mute-2" style={{ fontSize: 12.5 }}>Informe o fundo de troco para começar a registrar entradas e saídas.</p>
          <div className="form-bar">
            <input className="input input-w-md" placeholder="Fundo de troco (R$)" inputMode="decimal" value={opening} onChange={(e) => setOpening(moneyMask(e.target.value))} />
            <button className="btn btn-primary" onClick={() => void act(() => openLocalCash(db, { organizationId: ctx.organizationId, openingAmountCents: parseCents(opening || "0"), userId: ctx.userId }, { deviceId: ctx.deviceId }))}>
              <IconPlus size={15} /> Abrir caixa
            </button>
          </div>
          <ErrorLine>{error}</ErrorLine>
        </div>
      ) : (
        <>
          <div className="grid grid-auto stagger mb">
            <div className="card card-pad kpi"><span className="kpi-label">Abertura</span><span className="kpi-value num">{money(session.opening_amount_cents)}</span><span className="kpi-foot">{new Date(session.opened_at).toLocaleString("pt-BR")}</span></div>
            <div className="card card-pad kpi"><span className="kpi-label">Entradas</span><span className="kpi-value is-ok num">{money(inflow)}</span><span className="kpi-foot">{movements.filter((m) => m.amount_cents > 0).length} lançamento(s)</span></div>
            <div className="card card-pad kpi"><span className="kpi-label">Saídas</span><span className="kpi-value is-danger num">{money(outflow)}</span><span className="kpi-foot">{movements.filter((m) => m.amount_cents < 0).length} lançamento(s)</span></div>
            <div className="card card-pad kpi"><span className="kpi-label">Esperado em caixa</span><span className="kpi-value is-accent num">{money(expected)}</span><span className="kpi-foot">abertura + entradas − saídas</span></div>
          </div>

          <div className="grid mb" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="card card-pad col">
              <h4>Novo lançamento</h4>
              <div className="form-bar">
                <select className="select input-w-sm" value={movement.direction} onChange={(e) => setMovement({ ...movement, direction: e.target.value as "in" | "out" })}>
                  <option value="in">Entrada</option>
                  <option value="out">Saída</option>
                </select>
                <select className="select input-w-md" value={movement.type} onChange={(e) => setMovement({ ...movement, type: e.target.value as CashMovementTypeValue })}>
                  {cashMovementTypes.map((t) => <option key={t} value={t}>{cashMovementLabel(t)}</option>)}
                </select>
                <input className="input input-grow" placeholder="Descrição" value={movement.description} onChange={(e) => setMovement({ ...movement, description: e.target.value })} />
              </div>
              <div className="form-bar">
                <input className="input input-w-md" placeholder="Valor (R$)" inputMode="decimal" value={movement.amount} onChange={(e) => setMovement({ ...movement, amount: moneyMask(e.target.value) })} />
                <button className="btn btn-ghost" onClick={() => { if (!movement.amount) return; void act(async () => { const cents = parseCents(movement.amount); await createLocalCashMovement(db, { organizationId: ctx.organizationId, type: movement.type, description: movement.description.trim(), amountCents: movement.direction === "out" ? -Math.abs(cents) : Math.abs(cents), userId: ctx.userId }, { deviceId: ctx.deviceId }); setMovement({ ...movement, description: "", amount: "" }); }); }}>
                  Lançar
                </button>
              </div>
            </div>

            <div className="card card-pad col panel-accent">
              <h4>Fechamento</h4>
              <div className="form-bar">
                <input className="input input-w-md" aria-label="Valor contado na gaveta (R$)" placeholder="Valor contado (R$)" inputMode="decimal" value={counted} onChange={(e) => { setCounted(moneyMask(e.target.value)); setConfirmingClose(false); }} />
                {!confirmingClose && (
                  <button className="btn btn-primary" disabled={difference === null} title={difference === null ? "Conte a gaveta e informe o valor antes de fechar" : undefined} onClick={() => setConfirmingClose(true)}>
                    <IconCheck size={15} /> Fechar caixa
                  </button>
                )}
              </div>
              {difference === null && <p className="mute-2" style={{ fontSize: 12.5 }}>Conte o dinheiro da gaveta e informe o valor para fechar.</p>}
              {difference !== null && (
                <p className="row" style={{ fontSize: 13 }}>
                  Diferença:&nbsp;
                  <strong className="num" style={{ color: difference === 0 ? "var(--ok)" : Math.abs(difference) < 500 ? "var(--warn)" : "var(--danger)" }}>{money(difference)}</strong>
                  {difference === 0 && <span className="badge badge-ok">confere</span>}
                </p>
              )}
              {confirmingClose && difference !== null && (
                <div className="col" role="alertdialog" aria-label="Confirmar fechamento do caixa" style={{ gap: 8 }}>
                  <p style={{ fontSize: 13 }}>
                    Fechar o caixa com <strong className="num">{money(parseCents(counted))}</strong> contado
                    {difference === 0 ? ", sem diferença?" : <> e diferença de <strong className="num">{money(difference)}</strong> ({difference < 0 ? "falta" : "sobra"})?</>}
                    {" "}Depois de fechado, o caixa não recebe mais lançamentos.
                  </p>
                  <div className="form-bar">
                    <button className="btn btn-primary" autoFocus onClick={() => void act(async () => { await closeLocalCash(db, { organizationId: ctx.organizationId, closingCountedCents: parseCents(counted), userId: ctx.userId }, { deviceId: ctx.deviceId }); setCounted(""); setConfirmingClose(false); })}>
                      <IconCheck size={15} /> Confirmar fechamento
                    </button>
                    <button className="btn btn-ghost" onClick={() => setConfirmingClose(false)}>Voltar</button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <ErrorLine>{error}</ErrorLine>

          <div className="card">
            <div className="card-head"><h3>Movimentos do caixa</h3><span className="badge badge-mute">{movements.length}</span></div>
            {movements.length === 0 ? (
              <EmptyState title="Nenhum lançamento ainda" hint="Registre vendas, recebimentos e sangrias acima." />
            ) : (
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>Hora</th><th>Tipo</th><th>Descrição</th><th className="t-right">Valor</th></tr></thead>
                  <tbody>
                    {movements.map((m) => (
                      <tr key={m.id}>
                        <td className="num mute-2">{new Date(m.created_at).toLocaleTimeString("pt-BR")}</td>
                        <td><span className="badge badge-mute">{cashMovementLabel(m.type)}</span></td>
                        <td>{m.description}</td>
                        <td className="t-right num t-strong" style={{ color: m.amount_cents < 0 ? "var(--danger)" : "var(--ok)" }}>{money(m.amount_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
