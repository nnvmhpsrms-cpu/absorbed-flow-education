// Liquid-glass skin for the member pages.
//
// The ~770 member pages in site-full/ are compiled Astro output with no source project, so they are not
// edited by hand. Instead every member HTML response gets two small additions on the way out:
//   1. before </head>: the theme decided before first paint, the Satoshi font, glass.css (after the
//      page's own CSS so its overrides win) and glass.js (deferred).
//   2. right after the page's own #light-theme checkbox: one line that ticks it to match the saved theme,
//      so the page's own :has(#light-theme:checked) rules agree with ours on the very first paint.
// The theme key is shared with /welcome and /signin ("afe-theme"); with nothing saved, glass is light.
import fs from "node:fs";
import path from "node:path";

const CHECKBOX = /<input[^>]*\bid="light-theme"[^>]*>/;
const SYNC = `<script data-glass>try{document.getElementById('light-theme').checked=document.documentElement.dataset.theme!=='dark'}catch(e){}</script>`;

function head(v) {
  return (
    `<script data-glass>(function(){var d=document.documentElement;try{d.dataset.theme=localStorage.getItem('afe-theme')==='dark'?'dark':'light'}catch(e){d.dataset.theme='light'}})();</script>` +
    `<link rel="preconnect" href="https://api.fontshare.com" crossorigin>` +
    `<link rel="stylesheet" href="https://api.fontshare.com/v2/css?f[]=satoshi@400,500,700,900&display=swap">` +
    `<link rel="stylesheet" href="/glass/glass.css?v=${v}">` +
    `<script src="/glass/glass.js?v=${v}" defer></script>`
  );
}

export function injectGlass(html, v = "1") {
  if (html.includes("data-glass")) return html; // already done
  let out = html.replace(/<\/head>/i, head(v) + "</head>");
  if (CHECKBOX.test(out)) out = out.replace(CHECKBOX, (m) => m + SYNC);
  return out;
}

// Cache-busting version from the glass files' own timestamps, so an edit to glass.css shows up at once.
export function makeGlass(glassDir) {
  const files = ["glass.css", "glass.js"].map((f) => path.join(glassDir, f));
  const version = () => {
    try {
      return Math.max(...files.map((f) => fs.statSync(f).mtimeMs)).toString(36);
    } catch {
      return "0";
    }
  };
  const cache = new Map(); // file -> { key, body }
  return function glassHtmlFile(file) {
    const v = version();
    const key = fs.statSync(file).mtimeMs + ":" + v;
    const hit = cache.get(file);
    if (hit && hit.key === key) return hit.body;
    const body = injectGlass(fs.readFileSync(file, "utf8"), v);
    if (cache.size > 1500) cache.clear();
    cache.set(file, { key, body });
    return body;
  };
}
