/** Marca do Moto-OS usada nas telas de autenticação (Server Component, sem JS no cliente). */
export function BoltIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M13 2 3 14h8l-1 8 11-13h-8l1-7z" /></svg>
  );
}

export function Logo() {
  return (
    <div className="logo">
      <span className="bolt"><BoltIcon /></span>
      <span className="wm">Moto-<span>OS</span></span>
    </div>
  );
}
