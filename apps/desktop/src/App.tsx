import { useEffect, useState, type FormEvent } from "react";
import { createLocalCustomer, listLocalCustomers, type LocalCustomerRow } from "../../../packages/database-local/src";
import { bindOrganization, openLocalDb, type LocalSession } from "./local-db";

type Boot = { status: "loading" } | { status: "ready"; session: LocalSession } | { status: "error"; message: string };

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function App() {
  const [boot, setBoot] = useState<Boot>({ status: "loading" });

  useEffect(() => {
    openLocalDb()
      .then((session) => setBoot({ status: "ready", session }))
      .catch((error: unknown) => setBoot({ status: "error", message: errorMessage(error) }));
  }, []);

  return (
    <main style={{ fontFamily: "system-ui", padding: 24, maxWidth: 720 }}>
      <h1>Caio Motos — Desktop</h1>
      {boot.status === "loading" && <p>Abrindo banco local…</p>}
      {boot.status === "error" && <p style={{ color: "crimson" }}>Erro ao abrir banco local: {boot.message}</p>}
      {boot.status === "ready" && (
        <>
          <p>
            Dispositivo: <code>{boot.session.deviceId}</code>
          </p>
          {boot.session.organizationId ? (
            <Customers session={boot.session} />
          ) : (
            <OrganizationSetup session={boot.session} onBound={(session) => setBoot({ status: "ready", session })} />
          )}
        </>
      )}
    </main>
  );
}

function OrganizationSetup({ session, onBound }: { session: LocalSession; onBound: (s: LocalSession) => void }) {
  const [organizationId, setOrganizationId] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      onBound(await bindOrganization(session, organizationId.trim()));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <form onSubmit={submit}>
      <h2>Vincular este computador à oficina</h2>
      <p>Informe o identificador da organização (o mesmo usado no servidor).</p>
      <input value={organizationId} onChange={(e) => setOrganizationId(e.target.value)} placeholder="ID da organização" required style={{ marginRight: 8 }} />
      <button type="submit">Vincular</button>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
    </form>
  );
}

function Customers({ session }: { session: LocalSession }) {
  const organizationId = session.organizationId!;
  const [customers, setCustomers] = useState<LocalCustomerRow[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => listLocalCustomers(session.db, organizationId).then(setCustomers).catch((e: unknown) => setError(errorMessage(e)));

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await createLocalCustomer(session.db, { organizationId, name: name.trim(), phone: phone.trim() || null }, { deviceId: session.deviceId });
      setName("");
      setPhone("");
      setError(null);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section>
      <h2>Clientes (offline)</h2>
      <form onSubmit={submit} style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome" required />
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Telefone" />
        <button type="submit">Salvar localmente</button>
      </form>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      <ul>
        {customers.map((c) => (
          <li key={c.id}>
            {c.name} {c.phone ? `— ${c.phone}` : ""} <small>[{c.sync_status}]</small>
          </li>
        ))}
      </ul>
    </section>
  );
}
