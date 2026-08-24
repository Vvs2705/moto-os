/**
 * Estilo do portal público. Fica isolado do CSS do app interno de propósito: o portal é
 * aberto pelo cliente no celular, em qualquer navegador, e não deve herdar nada da oficina.
 * Tema claro fixo — é lido na rua, no sol, em tela pequena.
 */
export const portalStyles = `
.pw {
  --ink:#101720; --dim:#5c6b7e; --line:#e2e7ee; --card:#fff; --bg:#f4f6f9;
  --accent:#e8590c; --ok:#0f9d58; --info:#1d6fe0; --warn:#b45309; --danger:#c0392b;
  min-height:100vh; background:var(--bg); color:var(--ink);
  font-family:"Segoe UI",system-ui,-apple-system,sans-serif; font-size:16px; line-height:1.55;
  display:flex; flex-direction:column;
}
.pw *, .pw *::before, .pw *::after { box-sizing:border-box; }

.ph { display:flex; align-items:center; gap:12px; padding:16px 20px; background:#0d1219; color:#fff; }
.pmark { width:38px; height:38px; border-radius:10px; display:grid; place-items:center; flex:none;
  background:linear-gradient(145deg,#ff8b45,#d9520c); color:#180a02; font-weight:800; font-size:14px; letter-spacing:-.02em; }
.pname { font-weight:700; letter-spacing:-.02em; line-height:1.15; }
.psub { font-size:12px; color:#8b98a8; letter-spacing:.08em; text-transform:uppercase; }

.pmain { flex:1; width:100%; max-width:620px; margin:0 auto; padding:20px 16px 40px; display:flex; flex-direction:column; gap:14px; }

.pcard { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:20px; box-shadow:0 1px 2px rgba(16,23,32,.04); }
.pcard h1 { font-size:22px; font-weight:750; letter-spacing:-.025em; margin:0 0 8px; line-height:1.2; }
.pcard h2 { font-size:13px; font-weight:700; letter-spacing:.09em; text-transform:uppercase; color:var(--dim); margin:0 0 14px; }
.pdim { color:var(--dim); font-size:14px; margin:0; }
.pkicker { font-size:12px; font-weight:700; letter-spacing:.12em; color:var(--accent); margin-bottom:6px; font-variant-numeric:tabular-nums; }
.pwho { font-size:13px; color:var(--dim); margin:10px 0 0; padding-top:10px; border-top:1px solid var(--line); }

.phead { border-left:4px solid var(--accent); }
.phead.tone-ready { border-left-color:var(--ok); }
.phead.tone-done { border-left-color:var(--dim); }
.phead.tone-info { border-left-color:var(--info); }
.phead.tone-canceled { border-left-color:var(--danger); }

.pintro h1 { font-size:26px; }
.pform { display:flex; flex-direction:column; gap:14px; margin-top:18px; }
.pform label { display:flex; flex-direction:column; gap:6px; }
.pform span { font-size:12px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:var(--dim); }
.pform input {
  font:inherit; font-size:17px; padding:12px 14px; border:1px solid var(--line); border-radius:10px;
  background:#fbfcfd; color:var(--ink); width:100%;
}
.pform input:focus { outline:none; border-color:var(--accent); box-shadow:0 0 0 3px rgba(232,89,12,.14); background:#fff; }

.pbtn {
  font:inherit; font-size:16px; font-weight:650; padding:13px 18px; border-radius:10px; border:0; cursor:pointer;
  background:linear-gradient(180deg,#ff7a2f,#d9520c); color:#fff; width:100%;
}
.pbtn:disabled { opacity:.6; cursor:progress; }
.pbtn:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.pbtn-ghost { background:none; border:1px solid var(--line); color:var(--ink); margin-top:14px; font-size:15px; }

.perr { margin:14px 0 0; padding:12px 14px; border-radius:10px; background:#fdecea; border:1px solid #f5c6c0; color:var(--danger); font-size:14px; }

/* linha do tempo */
.ptl { list-style:none; margin:0; padding:0; }
.ptl li { position:relative; padding:0 0 20px 30px; border-left:2px solid var(--line); }
.ptl li:last-child { border-left-color:transparent; padding-bottom:0; }
.ptl li.is-done { border-left-color:var(--ok); }
.ptl-dot { position:absolute; left:-8px; top:2px; width:14px; height:14px; border-radius:50%; background:#fff; border:2px solid var(--line); }
.ptl li.is-done .ptl-dot { background:var(--ok); border-color:var(--ok); }
.ptl li.is-now .ptl-dot { background:var(--accent); border-color:var(--accent); box-shadow:0 0 0 5px rgba(232,89,12,.16); }
.ptl-label { font-weight:650; font-size:15.5px; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.ptl li:not(.is-done) .ptl-label { color:var(--dim); font-weight:550; }
.ptl-desc { font-size:14px; color:var(--dim); margin-top:2px; }
.ptl-at { font-size:12.5px; color:#8593a5; margin-top:4px; font-variant-numeric:tabular-nums; }
.pnow { font-size:10.5px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:#fff; background:var(--accent); padding:2px 7px; border-radius:99px; }

.plist { list-style:none; margin:0; padding:0; }
.plist li { display:flex; justify-content:space-between; gap:14px; padding:10px 0; border-bottom:1px dashed var(--line); font-size:14.5px; }
.plist li:last-child { border-bottom:0; }
.ptag { font-size:10.5px; font-weight:700; letter-spacing:.06em; text-transform:uppercase; color:var(--dim); background:#eef1f5; padding:2px 7px; border-radius:99px; margin-left:8px; }
.ptotal { display:flex; justify-content:space-between; align-items:baseline; margin-top:14px; padding-top:14px; border-top:2px solid var(--ink); font-size:15px; }
.ptotal strong { font-size:22px; letter-spacing:-.02em; font-variant-numeric:tabular-nums; }

.pshop p { margin:0 0 4px; }
.pfoot { text-align:center; padding:20px; font-size:12.5px; color:var(--dim); border-top:1px solid var(--line); }
.pfoot strong { color:var(--ink); font-weight:650; }

@media (max-width:420px) { .pmain { padding:14px 12px 30px; } .pcard { padding:16px; } }
@media (prefers-reduced-motion:reduce) { .pw * { transition:none !important; animation:none !important; } }
`;
