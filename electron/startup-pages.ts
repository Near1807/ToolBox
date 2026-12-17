// v0.53.2: the two pages the window shows WITHOUT the server — never again
// a black window that says nothing (the v0.53.1 bug). Both are local (data:
// URLs built here), in French, and need nothing from the engine:
// - « ToolBox démarre… », shown at once, while the base opens and migrates;
// - the problem page, when the main page did not come after 20 s, failed to
//   load, or its page process stopped: what happens, where the logs are,
//   « Réessayer » and « Ouvrir le dossier des journaux » (preload: startup).
// Colours: the window's own (light or dark, as the last theme used).

type Scheme = 'dark' | 'light';

const COLORS: Record<Scheme, { bg: string; text: string; soft: string; accent: string }> = {
  dark: { bg: '#06070c', text: '#e8eaf2', soft: '#9aa0b4', accent: '#7c8cff' },
  light: { bg: '#f3f4f9', text: '#1b1e2b', soft: '#5b6075', accent: '#3f51d8' },
};

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function page(scheme: Scheme, title: string, body: string, script = ''): string {
  const c = COLORS[scheme];
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escape(title)}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
html,body{margin:0;height:100%;background:${c.bg};color:${c.text};font:15px/1.5 "Segoe UI",system-ui,sans-serif}
main{max-width:640px;margin:0 auto;padding:12vh 24px 24px}
h1{font-size:22px;font-weight:600;margin:0 0 12px}
p{margin:0 0 12px;color:${c.soft}}
code{font-family:Consolas,monospace;font-size:13px;color:${c.text};word-break:break-all}
.row{display:flex;gap:12px;flex-wrap:wrap;margin-top:20px}
button{font:inherit;padding:8px 16px;border-radius:8px;border:1px solid ${c.accent};background:transparent;color:${c.text};cursor:pointer}
button.main{background:${c.accent};color:${c.bg}}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:${c.accent};margin-right:10px;animation:b 1.2s ease-in-out infinite}
@keyframes b{50%{opacity:.25}}
</style></head><body><main>${body}</main>${script ? `<script>${script}</script>` : ''}</body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** Shown at once, before the engine is ready (the base can take a while to copy before a migration). */
export function startupPage(scheme: Scheme): string {
  return page(
    scheme,
    'ToolBox',
    `<h1><span class="dot"></span>ToolBox démarre…</h1>
<p>Ouverture de tes données. Après une mise à jour, une copie de sécurité de la base est faite d'abord : cela peut prendre quelques secondes.</p>`,
  );
}

/** What went wrong, in Thomas's words. */
export interface StartupProblem {
  /** « La page de ToolBox ne s'est pas chargée ». */
  title: string;
  /** What happened, one or two sentences. */
  detail: string;
  /** The technical part (code, reason), shown small; empty: none. */
  technical: string;
  logsDir: string;
}

/** The problem page: what happened, where the logs are, Réessayer / Ouvrir le dossier des journaux. */
export function problemPage(scheme: Scheme, problem: StartupProblem): string {
  return page(
    scheme,
    'ToolBox — problème au démarrage',
    `<h1>${escape(problem.title)}</h1>
<p>${escape(problem.detail)}</p>
${problem.technical ? `<p>Détail : <code>${escape(problem.technical)}</code></p>` : ''}
<p>Le journal de ToolBox (un fichier par jour) est ici : <code>${escape(problem.logsDir)}</code>. Envoie le dernier fichier avec une capture de cette page.</p>
<div class="row"><button class="main" id="retry">Réessayer</button><button id="logs">Ouvrir le dossier des journaux</button></div>`,
    `const s=window.toolbox&&window.toolbox.startup;
document.getElementById('retry').onclick=()=>s&&s.retry();
document.getElementById('logs').onclick=()=>s&&s.openLogs();`,
  );
}
