import { OsTracker } from "./os-tracker";

/**
 * Portal genérico (sem oficina): consulta de OS por CPF + número, sem escopo de tenant.
 * A landing por oficina (app/[slug]) reusa o mesmo OsTracker, mas escopado por slug.
 */
export default function PortalPage() {
  return (
    <div className="pw">
      <header className="ph">
        <div className="pmark">CM</div>
        <div>
          <div className="pname">Caio Motos</div>
          <div className="psub">Acompanhamento de serviço</div>
        </div>
      </header>

      <main className="pmain">
        <OsTracker />
      </main>

      <footer className="pfoot">
        <span>Produzido por <strong>VSTACK Solutions</strong></span>
      </footer>
    </div>
  );
}
