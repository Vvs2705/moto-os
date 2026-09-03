/**
 * Estilo da landing pública da oficina. Mobile-first: o cliente abre no celular.
 * Escopo próprio (.lp) para não colidir com o portal (.pw) nem com o app interno.
 * Tema claro fixo, alto contraste — lido na rua, no sol, em tela pequena.
 */
export const landingStyles = `
.lp {
  --ink:#101720; --dim:#5c6b7e; --line:#e2e7ee; --card:#fff; --bg:#f4f6f9;
  --accent:#e8590c; --ok:#0f9d58;
  min-height:100vh; background:var(--bg); color:var(--ink);
  font-family:"Segoe UI",system-ui,-apple-system,sans-serif; font-size:16px; line-height:1.55;
  display:flex; flex-direction:column;
}
.lp *, .lp *::before, .lp *::after { box-sizing:border-box; }

.lp-hero { background:#0d1219; color:#fff; padding:36px 20px 30px; text-align:center; }
.lp-logo, .lp-mono {
  width:96px; height:96px; border-radius:22px; margin:0 auto 18px; display:block;
}
.lp-logo { object-fit:cover; background:#fff; }
.lp-mono {
  display:grid; place-items:center; font-weight:800; font-size:34px; letter-spacing:-.03em; color:#180a02;
  background:linear-gradient(145deg,#ff8b45,#d9520c);
}
.lp-name { font-size:26px; font-weight:780; letter-spacing:-.03em; line-height:1.15; margin:0; }
.lp-tag { color:#aab6c4; font-size:12px; letter-spacing:.14em; text-transform:uppercase; margin:8px 0 0; }

.lp-main { flex:1; width:100%; max-width:560px; margin:0 auto; padding:20px 16px 40px; display:flex; flex-direction:column; gap:14px; }

.lp-cta {
  font:inherit; font-size:18px; font-weight:700; padding:18px 20px; border-radius:14px; border:0; cursor:pointer;
  background:linear-gradient(180deg,#ff7a2f,#d9520c); color:#fff; width:100%; text-align:center;
  box-shadow:0 6px 18px rgba(217,82,12,.28); display:flex; align-items:center; justify-content:center; gap:10px;
}
.lp-cta:focus-visible { outline:3px solid var(--accent); outline-offset:3px; }
.lp-cta:active { transform:translateY(1px); }

.lp-card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:20px; box-shadow:0 1px 2px rgba(16,23,32,.04); }
.lp-card h2 { font-size:13px; font-weight:700; letter-spacing:.09em; text-transform:uppercase; color:var(--dim); margin:0 0 12px; }
.lp-about { font-size:15.5px; color:var(--ink); margin:0; white-space:pre-line; }
.lp-addr { font-size:15px; color:var(--dim); margin:0 0 14px; white-space:pre-line; }

.lp-actions { display:flex; flex-direction:column; gap:10px; }
.lp-link {
  font:inherit; font-size:15.5px; font-weight:600; padding:13px 16px; border-radius:11px; text-decoration:none;
  border:1px solid var(--line); color:var(--ink); background:#fbfcfd;
  display:flex; align-items:center; gap:12px; min-height:48px;
}
.lp-link:active { background:#f1f4f8; }
.lp-link:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.lp-link .lp-ico { font-size:18px; width:22px; text-align:center; flex:none; }
.lp-link.is-wa { border-color:#25d366; color:#0b6b34; background:#eafaf0; }
.lp-link.is-map { border-color:#1d6fe0; color:#134a97; background:#eef4fe; }

.lp-addr-link { display:block; text-decoration:underline; text-decoration-color:#9fb3c8; text-underline-offset:3px; color:var(--ink); }
.lp-addr-link:active { color:var(--accent); }
.lp-link .lp-ico svg { width:22px; height:22px; display:block; }
.lp-social { display:grid; grid-template-columns:repeat(auto-fit,minmax(120px,1fr)); gap:10px; margin-top:12px; }
.lp-soc { display:flex; flex-direction:column; align-items:center; gap:6px; padding:14px 8px; border-radius:12px;
  text-decoration:none; font-size:13px; font-weight:650; color:#fff; border:1px solid transparent; }
.lp-soc svg { width:28px; height:28px; }
.lp-soc.is-ig { background:linear-gradient(45deg,#f58529,#dd2a7b 55%,#8134af); }
.lp-soc.is-fb { background:#1877f2; }
.lp-soc:active { filter:brightness(.92); }
.lp-soc:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }

.lp-foot { text-align:center; padding:20px; font-size:12.5px; color:var(--dim); border-top:1px solid var(--line); }
.lp-foot strong { color:var(--ink); font-weight:650; }

/* diálogo "Acompanhe sua OS" — native <dialog>, escopo .pw dentro herda o estilo do portal */
.lp-dialog { border:0; border-radius:16px 16px 0 0; padding:0; width:100%; max-width:620px; max-height:92vh;
  margin:auto auto 0; background:var(--bg); color:var(--ink); overflow:hidden; }
.lp-dialog::backdrop { background:rgba(8,12,18,.55); }
.lp-dialog .pw { min-height:0; }
.lp-dialog-bar { position:sticky; top:0; z-index:1; display:flex; align-items:center; justify-content:space-between;
  gap:12px; padding:14px 18px; background:#0d1219; color:#fff; }
.lp-dialog-bar strong { font-weight:700; letter-spacing:-.01em; }
.lp-dialog-close {
  font:inherit; font-size:22px; line-height:1; width:38px; height:38px; border-radius:10px; border:0; cursor:pointer;
  background:rgba(255,255,255,.1); color:#fff; display:grid; place-items:center; flex:none;
}
.lp-dialog-close:focus-visible { outline:2px solid #fff; outline-offset:2px; }
.lp-dialog-body { overflow-y:auto; max-height:calc(92vh - 66px); padding:16px; display:flex; flex-direction:column; gap:14px; }

@media (min-width:560px) {
  .lp-dialog { border-radius:16px; margin:auto; max-height:88vh; }
  .lp-dialog-body { max-height:calc(88vh - 66px); }
}
@media (prefers-reduced-motion:reduce) { .lp * { transition:none !important; animation:none !important; } }
`;
