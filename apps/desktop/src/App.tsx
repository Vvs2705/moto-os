import { useEffect, useState } from "react";
import { workOrderTransitions } from "../../../packages/domain/src";
import { openLocalDb } from "./local-db";

type Boot = { status: "loading" } | { status: "ready"; deviceId: string } | { status: "error"; message: string };

export function App() {
  const [boot, setBoot] = useState<Boot>({ status: "loading" });

  useEffect(() => {
    openLocalDb()
      .then(({ deviceId }) => setBoot({ status: "ready", deviceId }))
      .catch((error: unknown) => setBoot({ status: "error", message: error instanceof Error ? error.message : String(error) }));
  }, []);

  return (
    <main style={{ fontFamily: "system-ui", padding: 24 }}>
      <h1>Caio Motos — Desktop</h1>
      {boot.status === "loading" && <p>Abrindo banco local…</p>}
      {boot.status === "error" && <p style={{ color: "crimson" }}>Erro ao abrir banco local: {boot.message}</p>}
      {boot.status === "ready" && (
        <>
          <p>Banco local pronto. Dispositivo: <code>{boot.deviceId}</code></p>
          <p>Estados de OS carregados do domínio compartilhado: {Object.keys(workOrderTransitions).length}</p>
        </>
      )}
    </main>
  );
}
