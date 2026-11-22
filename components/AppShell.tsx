import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { can, pagePermission, requireSession } from "@/lib/session";
import { roleLabel, SUPPORT_EMAIL, supportMailto } from "@/packages/domain/src";
import { getSubscription } from "@/lib/billing";
import { db } from "@/lib/db";
import { reenviarConfirmacaoForm } from "@/app/cadastro/actions";
import { NavLinks, type NavGroup } from "@/components/NavLinks";

// Ordem por frequência de uso na oficina: o dia a dia primeiro, administração por último.
const groups: { label: string; items: [href: string, label: string][] }[] = [
  { label: "Operação", items: [["/", "Painel"], ["/yard", "Pátio"], ["/orders", "Ordens de serviço"], ["/quotes", "Orçamentos"]] },
  { label: "Cadastros", items: [["/customers", "Clientes"], ["/vehicles", "Motos"], ["/inventory", "Estoque"]] },
  { label: "Gestão", items: [["/cash", "Caixa"], ["/finance", "Financeiro"], ["/reports", "Relatórios"]] },
  { label: "Sistema", items: [["/settings", "Configurações"], ["/audit", "Auditoria"]] },
];
// rota → permissão vem de lib/session (a mesma que requirePage usa na página); rota sem entrada aparece para todo mundo
const perm: Record<string, string> = pagePermission;

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

export async function AppShell({ children, title }: { children: React.ReactNode; title: string }) {
  const s = await requireSession();
  const [sub, me] = await Promise.all([getSubscription(s.organizationId), db.user.findUnique({ where: { id: s.userId }, select: { emailVerifiedAt: true } })]);
  const navGroups: NavGroup[] = groups
    .map((g) => ({ label: g.label, items: g.items.filter(([href]) => !perm[href] || can(s.role, perm[href])).map(([href, label]) => ({ href, label })) }))
    .filter((g) => g.items.length > 0);
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="bolt"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M13 2 3 14h8l-1 8 11-13h-8l1-7z" /></svg></span><span className="wm">Moto-<span>OS</span></span></div>
        <div className="subtitle">Gestão de oficina</div>
        <NavLinks groups={navGroups} />
        <p className="muted tiny support-line">Ajuda: <a href={supportMailto("Ajuda com o Moto-OS")}>{SUPPORT_EMAIL}</a></p>
      </aside>
      <main className="main">
        <header className="topbar">
          <h1>{title}</h1>
          <div className="user">
            <span className="av" aria-hidden="true">{initials(s.name)}</span>
            <span className="user-meta"><b>{s.name}</b><small>{roleLabel(s.role)}</small></span>
            <form action={logoutAction}><button className="secondary">Sair</button></form>
          </div>
        </header>
        {sub.state.effective !== "ACTIVE" && (
          <div className={`notice${sub.state.readOnly ? " danger" : ""}`} role="status">
            <span>{sub.state.message}</span> <Link href="/settings/assinatura">Ver assinatura</Link>
          </div>
        )}
        {me && !me.emailVerifiedAt && (
          <div className="notice" role="status">
            <span>E-mail ainda não confirmado. Confira sua caixa de entrada.</span>
            <form action={reenviarConfirmacaoForm}><button className="secondary">Reenviar e-mail de confirmação</button></form>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
