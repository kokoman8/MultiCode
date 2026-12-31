// The page around a widget: theme colours, height reports and sendPrompt().

const LIGHT = { bg: '#ffffff', surface: '#f5f4f1', raised: '#ffffff', text: '#1f1e1c', muted: '#6d6a63', faint: '#97938a', border: '#e0ddd5', accent: '#c4623f', blue: '#2f6fd0', green: '#3d8b4f', red: '#c0392f', amber: '#a86a12' }
const DARK = { bg: '#1b1b1a', surface: '#262625', raised: '#2e2e2c', text: '#ecebe6', muted: '#a6a39b', faint: '#7a776f', border: '#3a3936', accent: '#dd8060', blue: '#6ea3ee', green: '#74bd82', red: '#ec7f76', amber: '#dba14b' }

/** Own names first, then the names widgets from other Claude apps use, so old ones keep their colours. */
const variables = (c: typeof LIGHT): string => `
  --bg:${c.bg};--surface:${c.surface};--text:${c.text};--muted:${c.muted};--border:${c.border};--accent:${c.accent};
  --blue:${c.blue};--green:${c.green};--red:${c.red};--amber:${c.amber};
  --color-background-primary:${c.bg};--color-background-secondary:${c.surface};--color-background-tertiary:${c.raised};
  --color-background-info:color-mix(in srgb,${c.blue} 16%,${c.bg});--color-background-success:color-mix(in srgb,${c.green} 16%,${c.bg});
  --color-background-warning:color-mix(in srgb,${c.amber} 16%,${c.bg});--color-background-danger:color-mix(in srgb,${c.red} 16%,${c.bg});
  --color-text-primary:${c.text};--color-text-secondary:${c.muted};--color-text-tertiary:${c.faint};
  --color-text-info:${c.blue};--color-text-success:${c.green};--color-text-warning:${c.amber};--color-text-danger:${c.red};
  --color-border-primary:${c.faint};--color-border-secondary:${c.border};--color-border-tertiary:${c.border};
  --color-border-info:${c.blue};--color-border-success:${c.green};--color-border-warning:${c.amber};--color-border-danger:${c.red};`

const STYLE = `
:root{${variables(LIGHT)}
  --font-sans:"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;--font-serif:Georgia,serif;--font-mono:"Cascadia Mono",Consolas,monospace;
  --border-radius-sm:4px;--border-radius-md:8px;--border-radius-lg:12px;--border-radius-xl:16px;color-scheme:light}
:root[data-theme=dark]{${variables(DARK)};color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;background:transparent;color:var(--text);font:14px/1.5 var(--font-sans)}
body{padding:2px;overflow-x:auto}
svg{max-width:100%;height:auto}
button,input,select,textarea{font:inherit;color:inherit}
button{background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:5px 12px;cursor:pointer}
button:hover{background:color-mix(in srgb,var(--surface) 85%,var(--text))}
input,select,textarea{background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:5px 9px}
a{color:var(--blue)}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}`

const BRIDGE = `(() => {
  const send = (kind, value) => parent.postMessage({ switchboard: kind, value }, '*');
  window.sendPrompt = (text) => send('prompt', String(text));
  window.openLink = (url) => send('link', String(url));
  const measure = () => send('height', Math.ceil(document.body.getBoundingClientRect().height));
  addEventListener('DOMContentLoaded', () => { measure(); new ResizeObserver(measure).observe(document.body); });
  addEventListener('load', measure);
  addEventListener('message', (e) => { if (e.source === parent && e.data && e.data.theme) document.documentElement.dataset.theme = e.data.theme; });
  addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[href]'); if (a) { e.preventDefault(); send('link', a.href); } });
})();`

export const widgetPage = (code: string, theme: 'light' | 'dark'): string =>
  `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><style>${STYLE}</style><script>${BRIDGE}</script></head><body>${code}</body></html>`
