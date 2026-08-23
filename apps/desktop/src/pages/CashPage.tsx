import { useCallback, useEffect, useState } from "react";
import {
  closeLocalCash, createLocalCashMovement, getLocalCashExpectedCents, getOpenLocalCashSession, openLocalCash,
  cashMovementTypes, type CashMovementTypeValue, type LocalCashSessionRow, type LocalDbExecutor,
} from "../../../../packages/database-local/src";
import { errorMessage, money, parseCents, styles, type PageContext } from "../ui";

export function CashPage({ db, ctx, onChanged }: { db: LocalDbExecutor; ctx: PageContext; onChanged: () => void }) {
  const [session, setSession] = useState<LocalCashSessionRow | null>(null);
  const [expected, setExpected] = useState(0);
  const [movements, setMovements] = useState<Array<{ id: string; type: string; description: string; amount_cents: number; created_at: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState("");
  const [movement, setMovement] = useState({ type: "SALE" as CashMovementTypeValue, description: "", amount: "" });
  const [counted, setCounted] = useState("");

  const refresh = useCallback(async () => {
    const open = await getOpenLocalCashSession(db, ctx.organizationId);
    setSession(open);
    if (open) {
      setExpected(await getLocalCashExpectedCents(db, ctx.organizationId, open.id));
      setMovements(await db.select("SELECT id, type, description, amount_cents, created_at FROM cash_movements WHERE cash_session_id = ? ORDER BY created_at, rowid", [open.id]));
    } else {
      setMovements([]);
    }
  }, [db, ctx.organizationId]);
  useEffect(() => { refresh().catch((e: unknown) => setError(errorMessage(e))); }, [refresh]);

  const act = (fn: () => Promise<unknown>) => fn().then(() => { setError(null); return refresh(); }).then(onChanged).catch((e: unknown) => setError(errorMessage(e)));

  return (
    <>
      <h2>Caixa</h2>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      {!session ? (
        <div style={{ display: "flex", gap: 8 }}>
          <input style={styles.input} placeholder="Fundo de troco (R$)" value={opening} onChange={(e) => setOpening(e.target.value)} />
          <button style={styles.button} onClick={() => void act(() => openLocalCash(db, { organizationId: ctx.organizationId, openingAmountCents: parseCents(opening || "0"), userId: ctx.userId }, { deviceId: ctx.deviceId }))}>Abrir caixa</button>
        </div>
      ) : (
        <>
          <p>Aberto em {new Date(session.opened_at).toLocaleString()} — abertura {money(session.opening_amount_cents)} — <strong>esperado em caixa: {money(expected)}</strong></p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
            <select style={styles.input} value={movement.type} onChange={(e) => setMovement({ ...movement, type: e.target.value as CashMovementTypeValue })}>
              {cashMovementTypes.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <input style={{ ...styles.input, minWidth: 200 }} placeholder="Descrição" value={movement.description} onChange={(e) => setMovement({ ...movement, description: e.target.value })} />
            <input style={styles.input} placeholder="Valor (R$, negativo = saída)" value={movement.amount} onChange={(e) => setMovement({ ...movement, amount: e.target.value })} />
            <button style={styles.secondary} onClick={() => void act(async () => { await createLocalCashMovement(db, { organizationId: ctx.organizationId, type: movement.type, description: movement.description.trim(), amountCents: parseCents(movement.amount), userId: ctx.userId }, { deviceId: ctx.deviceId }); setMovement({ ...movement, description: "", amount: "" }); })}>Lançar</button>
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
            <input style={styles.input} placeholder="Valor contado (R$)" value={counted} onChange={(e) => setCounted(e.target.value)} />
            <button style={styles.button} onClick={() => void act(() => closeLocalCash(db, { organizationId: ctx.organizationId, closingCountedCents: parseCents(counted || "0"), userId: ctx.userId }, { deviceId: ctx.deviceId }))}>Fechar caixa</button>
          </div>
          <table style={styles.table}>
            <thead><tr><th align="left">Hora</th><th align="left">Tipo</th><th align="left">Descrição</th><th align="right">Valor</th></tr></thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.id} style={styles.row}><td>{new Date(m.created_at).toLocaleTimeString()}</td><td>{m.type}</td><td>{m.description}</td><td align="right">{money(m.amount_cents)}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
