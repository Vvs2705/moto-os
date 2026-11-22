"use client";

import { useFormStatus } from "react-dom";

/** Botão de envio com estado pendente (spinner + bloqueio de clique duplo). Só apresentação: a action é a do <form>. */
export function SubmitButton({ children, pendingLabel, className = "btn-submit" }: { children: React.ReactNode; pendingLabel?: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending}>
      {pending && <span className="spinner" aria-hidden="true" />}
      <span>{pending ? (pendingLabel ?? children) : children}</span>
    </button>
  );
}
