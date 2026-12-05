// Glossary popups: clicking any link to a glossary term opens its definition in an animated dialog
// instead of navigating away. The definition is read from the term's own static page (/glossary/<id>/)
// and cached. Without JavaScript, or with a modifier key, links behave as normal links.
(() => {
  const TERM = /^\/glossary\/([a-z0-9-]+)\/?$/;
  const cache = new Map();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let dialog, body, full, back, stack = [], opener = null, current = null;

  function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'term-modal';
    dialog.setAttribute('aria-labelledby', 'term-modal-title');
    dialog.innerHTML = `
      <div class="term-modal-bar">
        <button type="button" class="term-modal-back" hidden aria-label="Back to the previous term">← Back</button>
        <span class="term-modal-kicker">Glossary</span>
        <a class="term-modal-full" href="#">Open full page ↗</a>
        <button type="button" class="term-modal-close" aria-label="Close">×</button>
      </div>
      <div class="term-modal-body" tabindex="-1"></div>`;
    document.body.append(dialog);
    body = dialog.querySelector('.term-modal-body');
    body.classList.add('prose');
    full = dialog.querySelector('.term-modal-full');
    back = dialog.querySelector('.term-modal-back');
    dialog.querySelector('.term-modal-close').addEventListener('click', close);
    back.addEventListener('click', () => { const prev = stack.pop(); if (prev) show(prev, false); });
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    // A click on the backdrop (outside the panel) closes the dialog.
    dialog.addEventListener('click', e => {
      const r = dialog.getBoundingClientRect();
      if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) close();
    });
  }

  // Keep ids unique: the definition's tooltips and headings would otherwise collide with the page's.
  const uniquify = html => html
    .replace(/\b(id|aria-describedby)="([^"]+)"/g, (m, attr, v) => `${attr}="pop-${v}"`)
    .replace(/(anchor-name|position-anchor):\s*--([\w-]+)/g, (m, prop, v) => `${prop}: --pop-${v}`);

  async function load(id) {
    if (cache.has(id)) return cache.get(id);
    const res = await fetch(`/glossary/${id}/`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(res.status);
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const article = doc.querySelector('.definition-layout article');
    if (!article) throw new Error('no definition');
    article.querySelector('.back-link')?.remove();
    const h1 = article.querySelector('h1');
    if (h1) { h1.id = 'term-modal-title'; h1.removeAttribute('data-pagefind-meta'); }
    const kicker = article.querySelector('.definition-hero .eyebrow')?.textContent ?? 'Glossary';
    const entry = { html: uniquify(article.innerHTML).replace('id="pop-term-modal-title"', 'id="term-modal-title"'), kicker };
    cache.set(id, entry);
    return entry;
  }

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  async function show(id, push = true, label) {
    if (push && current && current !== id) stack.push(current);
    current = id;
    back.hidden = stack.length === 0;
    full.href = `/glossary/${id}/`;
    body.setAttribute('aria-busy', 'true');
    body.innerHTML = `<div class="term-modal-loading"><h1 id="term-modal-title">${esc(label ?? '')}</h1><span></span><span></span><span></span></div>`;
    try {
      const entry = await load(id);
      if (current !== id) return;
      dialog.querySelector('.term-modal-kicker').textContent = entry.kicker;
      body.innerHTML = entry.html;
      body.removeAttribute('aria-busy');
      body.scrollTop = 0;
      body.classList.remove('is-swapping'); void body.offsetWidth; body.classList.add('is-swapping');
    } catch {
      location.href = `/glossary/${id}/`; // fall back to the normal page
    }
  }

  function open(id, trigger) {
    if (!dialog) build();
    opener = trigger;
    stack = []; current = null;
    const label = trigger?.querySelector?.('.term-tip-name')?.textContent || trigger?.textContent?.trim() || '';
    show(id, false, label);
    if (!dialog.open) {
      dialog.classList.remove('is-closing');
      dialog.showModal();
      body.focus({ preventScroll: true });
    }
  }

  function close() {
    if (!dialog?.open || dialog.classList.contains('is-closing')) return;
    const done = () => { dialog.classList.remove('is-closing'); dialog.close(); opener?.focus?.({ preventScroll: true }); };
    if (reduce) return done();
    dialog.classList.add('is-closing');
    dialog.addEventListener('animationend', done, { once: true });
    setTimeout(() => dialog.open && done(), 400); // safety net if the animation event is missed
  }

  document.addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href]');
    if (!a || a.target === '_blank' || a.classList.contains('term-modal-full')) return;
    const url = new URL(a.getAttribute('href'), location.href);
    if (url.origin !== location.origin) return;
    const m = url.pathname.match(TERM);
    if (!m) return;
    if (location.pathname.replace(/\/$/, '') === url.pathname.replace(/\/$/, '') && !dialog?.open) return; // already on that page
    e.preventDefault();
    a.blur(); // hide the hover tooltip
    if (dialog?.open) show(m[1], true, a.textContent.trim()); else open(m[1], a);
  });
})();
