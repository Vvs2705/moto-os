"use client";

import { useRef } from "react";
import { OsTracker } from "@/app/portal/os-tracker";

/**
 * CTA "Acompanhe sua OS" + diálogo modal (native <dialog>: foco preso, Esc fecha, backdrop — de graça).
 * Reusa o OsTracker do portal, escopado por slug da oficina.
 */
export function TrackDialog({ slug, shopName }: { slug: string; shopName: string }) {
  const ref = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button type="button" className="lp-cta" onClick={() => ref.current?.showModal()}>
        <span aria-hidden="true">🔧</span> Acompanhe sua OS
      </button>

      <dialog
        ref={ref}
        className="lp-dialog"
        aria-label="Acompanhe sua ordem de serviço"
        onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}
      >
        <div className="lp-dialog-bar">
          <strong>{shopName}</strong>
          <button type="button" className="lp-dialog-close" aria-label="Fechar" onClick={() => ref.current?.close()}>×</button>
        </div>
        <div className="lp-dialog-body pw">
          <OsTracker slug={slug} />
        </div>
      </dialog>
    </>
  );
}
