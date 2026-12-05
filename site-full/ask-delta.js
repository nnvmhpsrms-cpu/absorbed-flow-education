/* The Δ assistant panel. Loaded deferred on every page; builds nothing until the launcher is clicked.
   Answers come from /api/ask, which searches the site and has a small model answer from what it finds.

   Three things in here are worth knowing about.

   The panel is draggable, and the drag and the open/close animation deliberately use different CSS
   properties — `translate` for the drag, `scale` and `opacity` for the animation. They are separate
   properties in modern CSS, so they compose instead of overwriting each other, and both stay on the
   compositor. Nothing here animates a property that triggers layout.

   The answer is typed out rather than dropped in. /api/ask returns the whole answer at once, so this is
   a reveal and not a live stream: the markup is rendered first, every text node is emptied, and then the
   characters are put back at a steady rate. Doing it that way keeps links, bold and lists intact, which
   typing raw HTML character by character would not.

   Closing waits for its own animation. `display:none` cannot be transitioned, so the close runs a class,
   listens for the animation to end, and only then takes the panel out of the layout. */
(() => {
  const POS = 'askd-pos';
  const OPEN = 'askd-open';   // which conversation this tab is in
  const STARTERS = [
    'What should I read first?',
    'Explain the gamma flip simply',
    'Which tools do I check pre-market?',
    'What is the difference between order-flow delta and DEX?'
  ];
  /** Characters revealed per second. Fast enough not to be a wait, slow enough to read along with. */
  const TYPE_RATE = 420;

  let panel, log, input, form, busy = false, typing = null;
  // The conversation on screen, and every conversation ever had. `convo` is the single source of
  // truth: what is painted, what is sent as context, and what is written to the record all read it.
  let convo = null, history = [], histView = null;
  // Whether the conversation on screen was deliberately reopened from the list. It decides what the
  // day rollover does, and it is not stored: it describes this moment, not the conversation.
  let resumed = false;
  // Attachments for the message being written, and whether the configured model can read them at all.
  let shots = [], tray = null, attachBtn = null, canSee = null;

  const SRC_KEY = 'askd-sources';     // 'open' | 'shut'
  const FULL_KEY = 'askd-full';
  const pref = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
  const setPref = (key, value) => { try { localStorage.setItem(key, value); } catch {} };

  /**
   * Load KaTeX the first time an answer actually contains maths.
   *
   * 268KB is a lot to spend on a reader who only asks prose questions, and most answers carry no formula
   * at all. The stylesheet and fonts are already on the site for the lesson figures, so this is only the
   * engine. If it fails to load the dollar signs stay as written -- ugly but readable, never a blank
   * where the formula was.
   */
  let katexReady = null;
  const D = '$';
  const hasMath = text => text.includes(D + D) || new RegExp('\\' + D + '[^' + D + '\\n]+\\' + D).test(text);
  function loadKatex() {
    if (katexReady) return katexReady;
    katexReady = new Promise(resolve => {
      const done = () => resolve(Boolean(window.katex && window.renderMathInElement));
      // Astro emits katex.min.css only on pages that use the <Formula> component, and the assistant is
      // on every page -- so without this the maths renders unstyled wherever a lesson has no formula.
      if (!document.querySelector('link[data-askd-katex]')) {
        const css = document.createElement('link');
        css.rel = 'stylesheet'; css.href = '/katex/katex.min.css';
        css.setAttribute('data-askd-katex', '');
        document.head.appendChild(css);
      }
      const engine = document.createElement('script');
      engine.src = '/katex/katex.min.js';
      engine.onload = () => {
        const auto = document.createElement('script');
        auto.src = '/katex/contrib/auto-render.min.js';
        auto.onload = done; auto.onerror = done;
        document.head.appendChild(auto);
      };
      engine.onerror = done;
      document.head.appendChild(engine);
    });
    return katexReady;
  }

  /**
   * Pull the maths out before the markdown runs, and put it back typeset.
   *
   * Auto-render after the fact cannot work here. The markdown renderer wraps every non-empty line in
   * its own paragraph, so a model that writes the delimiters on their own lines -- which they do --
   * produces <p>$$</p><p>formula</p><p>$$</p>, and nothing can match a delimiter pair across
   * three elements. The escaper is the second problem: a < or an & inside TeX would already have become
   * an entity by then. Lifting the maths out first sidesteps both, and the formula arrives whole rather
   * than being typed out one glyph at a time.
   */
  function extractMath(md) {
    const blocks = [];
    let text = md.replace(/\$\$([\s\S]+?)\$\$/g, (all, tex) => {
      blocks.push({ tex: tex.trim(), display: true });
      return '\u0000M' + (blocks.length - 1) + '\u0000';
    });
    // Inline maths, but never a plain price: "$50 a point" and "= $200" are all over this curriculum.
    text = text.replace(/\$([^\$\n]{1,200}?)\$/g, (all, tex) => {
      if (!/[\\^_{}]|\\frac|[A-Za-z]/.test(tex) || /^\s*[\d.,]+\s*$/.test(tex)) return all;
      blocks.push({ tex: tex.trim(), display: false });
      return '\u0000M' + (blocks.length - 1) + '\u0000';
    });
    return { text, blocks };
  }

  /**
   * Put the typeset maths back.
   *
   * A display formula is wrapped in the same .fx card the lessons use, so a formula in an answer looks
   * like a formula in the curriculum rather than like something else. A paragraph containing nothing but
   * the placeholder is replaced outright, because a figure does not belong inside a <p>.
   */
  function restoreMath(html, blocks) {
    if (!blocks.length) return html;
    return html.replace(/<p>\u0000M(\d+)\u0000<\/p>|\u0000M(\d+)\u0000/g, (all, alone, inline) => {
      const i = Number(alone ?? inline);
      const block = blocks[i];
      if (!block) return '';
      let rendered;
      try {
        rendered = window.katex.renderToString(block.tex, {
          displayMode: block.display, throwOnError: false, output: 'htmlAndMathml', trust: false
        });
      } catch { return esc(D + block.tex + D); }
      if (alone != null || block.display) {
        return '<figure class="fx askd-fx"><div class="fx-eq">' + rendered + '</div></figure>';
      }
      return '<span class="askd-fx-inline">' + rendered + '</span>';
    });
  }

  const MAX_SHOTS = 3;
  const MAX_EDGE = 1024;   // px on the long side
  const JPEG_Q = 0.82;

  /**
   * Shrink a picture in the browser before it goes anywhere.
   *
   * A phone screenshot is three to five megabytes and base64 adds a third on top, which is slow to send
   * and expensive to have a model read. Drawn to a canvas at 1024px on the long edge it lands near
   * 120KB -- small enough that three are unremarkable, and still legible for "what is this showing".
   */
  function shrink(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type)) return reject(new Error('That is not an image.'));
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Could not read that image.'));
        // A JPEG has no alpha, so a transparent PNG would otherwise come out on a black box.
        const keepAlpha = file.type === 'image/png';
        if (!keepAlpha) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); }
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ url: canvas.toDataURL(keepAlpha ? 'image/png' : 'image/jpeg', JPEG_Q) });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')); };
      img.src = url;
    });
  }

  /** Add from the picker, a paste or a drop, stopping at the limit rather than dropping silently. */
  async function addShots(files) {
    const room = MAX_SHOTS - shots.length;
    if (room <= 0) return trayNote('That is the limit of ' + MAX_SHOTS + '.');
    const list = [...files].filter(f => /^image\//.test(f.type));
    if (!list.length) return;
    const over = list.length > room;
    for (const file of list.slice(0, room)) {
      try { shots.push(await shrink(file)); } catch (e) { trayNote(e.message); }
    }
    drawTray();
    if (over) trayNote('Only the first ' + room + ' fitted; ' + MAX_SHOTS + ' is the limit.');
  }

  function trayNote(text) {
    if (!tray) return;
    const note = tray.querySelector('.askd-tray-note');
    if (!note) return;
    note.textContent = text;
    setTimeout(() => { if (note.textContent === text) note.textContent = ''; }, 3200);
  }

  /** The thumbnails above the box, each removable before sending. */
  function drawTray() {
    if (!tray) return;
    tray.hidden = shots.length === 0;
    tray.querySelectorAll('.askd-shot').forEach(node => node.remove());
    const note = tray.querySelector('.askd-tray-note');
    shots.forEach((shot, i) => {
      const fig = document.createElement('span');
      fig.className = 'askd-shot';
      const img = document.createElement('img');
      img.src = shot.url; img.alt = '';
      fig.appendChild(img);
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'askd-shot-x';
      x.setAttribute('aria-label', 'Remove image ' + (i + 1));
      x.textContent = '\u00d7';
      x.addEventListener('click', () => { shots.splice(i, 1); drawTray(); input.focus(); });
      fig.appendChild(x);
      tray.insertBefore(fig, note);
    });
    if (attachBtn) {
      attachBtn.disabled = shots.length >= MAX_SHOTS;
      attachBtn.setAttribute('aria-label', 'Attach an image, ' + shots.length + ' of ' + MAX_SHOTS + ' added');
    }
  }

  /** Grow the box with the text, up to a point, then let it scroll. */
  function grow() {
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 168) + 'px';
  }

  /* ── the record ───────────────────────────────────────────────────────

     Conversations used to live in sessionStorage and die with the tab, which made the assistant
     something you consulted rather than something you studied with: an explanation worth keeping was
     gone the next morning. They are kept in localStorage now, on this machine only -- there is no
     account behind this and nothing is sent anywhere.

     A conversation, not a day, is the unit, but a conversation can never span two days: typing after
     midnight starts a new one. Otherwise the day headings in the list would be lying about what is
     filed under them, which is the one thing a history has to get right.

     Images are deliberately not kept. They are data URLs, a single screenshot runs to megabytes, and
     three of them would exhaust the origin's storage in one turn. The words survive; the chart does
     not. The alternative -- downscaled thumbnails -- buys a tiny picture at the cost of the whole
     store, and the words are what anyone comes back for. */
  const HKEY = 'askd-history-v1';
  const MAX_CONVOS = 60;     // past this, the oldest is dropped
  const MAX_MSGS = 80;       // one conversation cannot grow without bound either
  const BUDGET = 1_100_000;  // ~a fifth of a 5MB origin, so the site's other tools keep their room

  /** Local-time day stamp. "Today" has to mean the reader's today, not UTC's. */
  const dayKey = t => {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  /** The first question, stripped of markup, is the only title anyone would have written anyway. */
  function titleOf(md) {
    const line = String(md).replace(/[*_`#>\[\]]/g, '')
      .replace(/\((?:https?:|\/)[^)]*\)/g, '').replace(/\s+/g, ' ').trim();
    if (!line) return 'Untitled';
    if (line.length <= 64) return line;
    return line.slice(0, 63).replace(/\s+\S*$/, '') + '\u2026';
  }

  /**
   * Bring a list back within every cap, newest first.
   *
   * Three limits rather than one because they fail differently: a long tail of old conversations, one
   * runaway conversation, and the origin quota. The byte budget is checked last and against the real
   * serialised length, since that is the number the browser actually enforces.
   */
  function trimHistory(items) {
    const out = items
      .filter(c => c && Array.isArray(c.msgs) && c.msgs.length)
      .sort((a, b) => b.updated - a.updated)
      .slice(0, MAX_CONVOS)
      // Truncated in place rather than copied: `convo` is one of these objects, and replacing it
      // here would leave the panel writing into a conversation the record no longer holds.
      .map(c => { if (c.msgs.length > MAX_MSGS) c.msgs = c.msgs.slice(-MAX_MSGS); return c; });
    while (out.length > 1 && JSON.stringify(out).length > BUDGET) out.pop();
    return out;
  }

  function loadHistory() {
    try {
      const raw = JSON.parse(localStorage.getItem(HKEY));
      return raw && raw.v === 1 && Array.isArray(raw.items) ? trimHistory(raw.items) : [];
    } catch { return []; }
  }

  /**
   * Write, and if the origin is full, keep dropping the oldest until it fits.
   *
   * A write that throws must not lose the conversation in front of the reader, so the loop always
   * leaves at least one and the last resort is to store that alone.
   */
  function saveHistory(items) {
    let keep = trimHistory(items);
    for (;;) {
      try {
        localStorage.setItem(HKEY, JSON.stringify({ v: 1, items: keep }));
        return keep;
      } catch {
        if (keep.length <= 1) { try { localStorage.removeItem(HKEY); } catch {} return keep; }
        keep = keep.slice(0, Math.max(1, keep.length - Math.ceil(keep.length / 4)));
      }
    }
  }

  /** Group for display: a list of `{ key, label, items }`, newest day first. */
  function byDay(items, now = Date.now()) {
    const today = dayKey(now), yesterday = dayKey(now - 864e5);
    const seen = new Map();
    for (const c of [...items].sort((a, b) => b.updated - a.updated)) {
      const key = dayKey(c.updated);
      if (!seen.has(key)) {
        seen.set(key, {
          key,
          label: key === today ? 'Today' : key === yesterday ? 'Yesterday'
            : new Date(c.updated).toLocaleDateString(undefined,
                { weekday: 'long', day: 'numeric', month: 'long' }),
          items: []
        });
      }
      seen.get(key).items.push(c);
    }
    return [...seen.values()];
  }


  /* ── the conversation on screen ───────────────────────────────────────

     One object, `convo`, is what is painted, what is sent as context, and what is written to the
     record. Keeping those three in step used to be three separate arrays, and a restored thread quietly
     lost its sources because only one of them carried any. */

  const slim = items => (items ?? []).map(x => ({ title: x.title, url: x.url }));
  const slimRead = items => (items ?? []).map(x => ({ title: x.title, url: x.url, host: x.host, kind: x.kind }));

  /**
   * Append a turn, opening a conversation -- or rolling the day over -- when one is needed.
   *
   * A panel left open overnight starts a new conversation in the morning rather than growing last
   * night's, because that is a different sitting. Deliberately reopening an old one from the list is
   * the exception: a follow-up there continues what the reader is looking at, and the conversation
   * moves to Today, which is what the heading has meant all along -- last touched, not begun.
   */
  function remember(msg) {
    const now = Date.now();
    if (convo && !resumed && dayKey(convo.updated) !== dayKey(now)) convo = null;
    if (!convo) {
      resumed = false;
      convo = {
        id: 'c' + now.toString(36) + Math.random().toString(36).slice(2, 6),
        started: now, updated: now, title: 'Untitled', msgs: []
      };
      history.unshift(convo);
    }
    convo.msgs.push(msg);
    convo.updated = now;
    if (convo.title === 'Untitled' && msg.r === 'u') convo.title = titleOf(msg.c);
    persist();
  }

  /** Undo a turn whose request failed, so a question that never got an answer is not filed as one. */
  function forget() {
    if (!convo) return;
    convo.msgs.pop();
    if (!convo.msgs.length) { history = history.filter(c => c !== convo); convo = null; }
    persist();
  }

  /** Note which conversation this tab is in, so navigating within the site does not lose it. */
  function remit() {
    try {
      if (convo) sessionStorage.setItem(OPEN, convo.id);
      else sessionStorage.removeItem(OPEN);
    } catch {}
  }

  function persist() {
    remit();
    history = saveHistory(history);
    // Eviction works from the oldest end, so the conversation in front of the reader survives it; the
    // guard is for the pathological case where the origin is so full that only one entry fits.
    if (convo && convo.msgs.length && !history.includes(convo)) history.unshift(convo);
  }

  /** The few previous turns the model is given as context. Words only, and never the whole record. */
  const apiHistory = () => (convo?.msgs ?? []).slice(-7, -1)
    .map(m => ({ role: m.r === 'u' ? 'user' : 'assistant', content: m.c }));

  /**
   * Draw whatever `convo` holds, sources and formulas included.
   *
   * A saved conversation is raw markdown, so any formula in it goes through the same extract-and-typeset
   * path as a fresh answer. The engine is usually not here on the first paint, so the thread is drawn
   * once without it and drawn again if it turns out to be needed -- one repaint, against blocking the
   * open on a 268KB download.
   */
  function paintThread() {
    const msgs = convo?.msgs ?? [];
    if (!msgs.length) { greet(); return; }
    const items = msgs.map(m => ({ role: m.r === 'u' ? 'you' : 'bot', math: extractMath(m.c), m }));
    const paint = () => {
      log.textContent = '';
      for (const it of items) {
        const el = bubble(it.role, render(it.math.text, window.katex ? it.math.blocks : []));
        if (it.m.s?.length || it.m.k?.length) el.appendChild(sourceLine(it.m.s ?? [], it.m.k ?? []));
        if (it.m.f?.length) el.appendChild(readingBlock(it.m.f));
      }
      toBottom();
    };
    paint();
    if (items.some(it => it.math.blocks.length) && !window.katex) {
      loadKatex().then(ok => { if (ok) paint(); });
    }
  }

  /** The empty state: an offer and four things worth asking. */
  function greet() {
    log.textContent = '';
    bubble('bot', '<p>I can explain anything on this site, walk through a setup, or tell you what to read next. What are you working on?</p>');
    const chips = document.createElement('div');
    chips.className = 'askd-chips';
    for (const s of STARTERS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = s;
      b.addEventListener('click', () => { chips.remove(); ask(s); });
      chips.appendChild(b);
    }
    log.appendChild(chips);
  }

  /**
   * Carry a tab-lifetime thread from the previous build into the record, once.
   *
   * Without this, shipping the record would throw away the conversation the reader had open at the
   * moment the deploy landed -- the one case where adding history would lose history.
   */
  function migrate() {
    let old = null;
    try { old = JSON.parse(sessionStorage.getItem('askd-thread')); } catch { return; }
    if (!Array.isArray(old) || !old.length) return;
    try { sessionStorage.removeItem('askd-thread'); } catch {}
    const now = Date.now();
    convo = {
      id: 'c' + now.toString(36) + 'old', started: now, updated: now,
      title: titleOf(old.find(m => m.role === 'user')?.content ?? ''),
      msgs: old.filter(m => m && typeof m.content === 'string')
        .map(m => ({ r: m.role === 'user' ? 'u' : 'a', c: m.content }))
    };
    if (!convo.msgs.length) { convo = null; return; }
    history.unshift(convo);
    persist();
  }

  /* ── the history view ─────────────────────────────────────────────────

     An overlay inside the panel rather than a page of its own: the assistant is a thing you keep open
     beside a lesson, and sending someone to another route to find last week's explanation would mean
     leaving the lesson they are reading. The composer is hidden while it is open, because there is no
     sensible answer to what typing would do while you are browsing away from the conversation. */

  function drawHistory() {
    const list = histView.querySelector('.askd-hist-list');
    const clear = histView.querySelector('.askd-hist-clear');
    const days = byDay(history);
    clear.disabled = !days.length;
    if (!days.length) {
      list.innerHTML = '<p class="askd-hist-empty">Nothing saved yet. Ask something and it will still be here tomorrow.</p>';
      return;
    }
    let html = '';
    for (const day of days) {
      html += '<p class="askd-hist-day">' + esc(day.label) + '</p><ul>';
      for (const c of day.items) {
        const when = new Date(c.updated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const turns = c.msgs.filter(m => m.r === 'u').length;
        html += '<li' + (c === convo ? ' class="is-current"' : '') + '>'
          + '<button type="button" class="askd-hist-open" data-id="' + esc(c.id) + '">'
          + '<span class="askd-hist-title">' + esc(c.title) + '</span>'
          + '<span class="askd-hist-meta">' + esc(when) + ' \u00b7 ' + turns
          + (turns === 1 ? ' question' : ' questions') + '</span></button>'
          + '<button type="button" class="askd-hist-del" data-id="' + esc(c.id)
          + '" aria-label="Delete \u201c' + esc(c.title) + '\u201d">\u00d7</button></li>';
      }
      html += '</ul>';
    }
    list.innerHTML = html;
  }

  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Markdown-lite: the model only ever sends bold, lists, and site links. Everything is escaped first. */
  function render(md, blocks) {
    const inline = t => esc(t)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, '<a href="$2">$1</a>')
      .replace(/\*\*\*([^*]+)\*\*\*/g, '<b class="chris-key">$1</b>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
    const out = [];
    let list = null;
    for (const raw of md.split('\n')) {
      const line = raw.trim();
      const item = line.match(/^[-*]\s+(.*)$/);
      if (item) { (list ??= []).push(`<li>${inline(item[1])}</li>`); continue; }
      if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
      if (line) out.push(`<p>${inline(line)}</p>`);
    }
    if (list) out.push(`<ul>${list.join('')}</ul>`);
    return restoreMath(out.join(''), blocks ?? []);
  }

  const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const toBottom = () => { log.scrollTop = log.scrollHeight; };

  function bubble(role, html, sources) {
    const el = document.createElement('div');
    el.className = `askd-msg askd-${role}`;
    el.innerHTML = html;
    if (sources?.length) el.appendChild(sourceLine(sources));
    log.appendChild(el);
    toBottom();
    return el;
  }

  /**
   * The lessons an answer came from, folded away.
   *
   * Open under every answer they competed with the answer itself, so they are a disclosure now and the
   * choice is remembered: set it once and every later answer follows. <details> rather than a
   * hand-rolled toggle, because it is keyboard-operable and announced correctly without writing any of
   * that again here.
   */
  function sourceLine(sources, readLinks) {
    const d = document.createElement('details');
    d.className = 'askd-src';
    d.open = pref(SRC_KEY, 'shut') === 'open';
    // What to read next used to sit at the foot of every answer as a row of links. Folding the sources
    // away and leaving that there would have moved the clutter rather than removed it, so it lives in
    // here too -- the reader opens one thing to find everything the answer points at.
    const picked = (readLinks ?? []).slice(0, 4);
    const rest = sources.filter(s => !picked.some(r => r.url === s.url)).slice(0, 4);
    const count = picked.length + rest.length;
    const row = items => items.map(x =>
      '<li><a href="' + esc(x.url) + '"><mark>' + esc(x.title) + '</mark></a></li>').join('');
    d.innerHTML = '<summary>' + count + ' from this site</summary>'
      + (picked.length ? '<p class="askd-src-head">Read next</p><ul>' + row(picked) + '</ul>' : '')
      + (rest.length ? '<p class="askd-src-head">' + (picked.length ? 'Also drawn on' : 'Drawn on')
          + '</p><ul>' + row(rest) + '</ul>' : '');
    // One preference, not one per answer.
    d.addEventListener('toggle', () => {
      setPref(SRC_KEY, d.open ? 'open' : 'shut');
      for (const other of log.querySelectorAll('details.askd-src')) if (other !== d) other.open = d.open;
    });
    return d;
  }

  /**
   * Outside reading, kept apart from the site's own lessons and labelled as what it is.
   *
   * These come from the model rather than a checked list, so the note says so. A reader who knows a
   * suggestion is a suggestion can judge a dead link; one who thinks the site vouched for it cannot.
   */
  function readingBlock(items) {
    const d = document.createElement('details');
    d.className = 'askd-reading';
    d.innerHTML = '<summary>Going further · ' + items.length + ' outside this site</summary><ul>'
      + items.map(x => '<li><span class="askd-reading-kind">' + esc(x.kind || 'Outside link') + '</span>'
          + '<a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer"><mark>'
          + esc(x.title) + '</mark></a>'
          + '<span class="askd-reading-src">' + esc(x.host) + '</span></li>').join('')
      + '</ul><p class="askd-reading-note">Suggested by the assistant, not checked by the site. '
      + 'It can get a reference wrong — confirm one before you rely on it.</p>';
    return d;
  }

  /**
   * Put `html` into `el` and reveal it a character at a time.
   *
   * The markup goes in whole and every text node is emptied, so the structure — links, bold, list items —
   * exists from the first frame and only the characters arrive late. Returns a cancel function, because a
   * reader who asks the next question midway through should not have the old answer still filling in.
   */
  function typeInto(el, html, onDone) {
    el.innerHTML = html;
    if (reduced()) { onDone?.(); return () => {}; }

    // A formula is revealed whole. KaTeX output is hundreds of one-character text nodes, and typing
    // through them looks like the layout is breaking rather than like something being written.
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.parentElement?.closest('.katex, .askd-fx')
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    });
    const parts = [];
    let total = 0, node;
    while ((node = walker.nextNode())) {
      if (!node.data) continue;
      parts.push({ node, text: node.data });
      total += node.data.length;
      node.data = '';
    }
    if (!total) { onDone?.(); return () => {}; }

    el.classList.add('askd-typing');
    let shown = 0, raf = 0, last = performance.now(), stick = true;

    const step = now => {
      const want = Math.min(total, shown + Math.max(1, Math.round((now - last) / 1000 * TYPE_RATE)));
      last = now;
      if (want > shown) {
        shown = want;
        let left = shown;
        for (const p of parts) {
          if (left <= 0) { if (p.node.data) p.node.data = ''; continue; }
          const take = Math.min(left, p.text.length);
          if (p.node.data.length !== take) p.node.data = p.text.slice(0, take);
          left -= take;
        }
        if (stick) toBottom();
      }
      if (shown < total) { raf = requestAnimationFrame(step); return; }
      el.classList.remove('askd-typing');
      typing = null;
      onDone?.();
    };

    // If the reader scrolls up to re-read something, stop yanking them back down.
    const onScroll = () => { stick = atBottom(); };
    log.addEventListener('scroll', onScroll, { passive: true });
    raf = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(raf);
      log.removeEventListener('scroll', onScroll);
      for (const p of parts) p.node.data = p.text;
      el.classList.remove('askd-typing');
    };
  }

  /** The waiting state: the mark turning over while the model reads the site. */
  const THINKING = `<div class="askd-think" role="status" aria-label="Thinking">
    <span class="askd-think-mark"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 6 L27 26 H5 Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg></span>
    <span class="askd-think-bars"><i></i><i></i><i></i></span>
  </div>`;

  async function ask(question) {
    if (busy || (!question.trim() && !shots.length)) return;
    if (shots.length && question.trim().length < 3) return trayNote('Add a question with the image.');
    if (typing) { typing(); typing = null; }
    busy = true;
    const sending = shots.slice();
    input.value = '';
    shots = [];
    drawTray();
    grow();
    form.classList.add('is-busy');
    bubble('you', render(question)
      + sending.map(shot => '<img class="askd-sent" src="' + shot.url + '" alt="Attached image">').join(''));
    // The record keeps the words only. Images belong to the turn they went with: replaying them on
    // every later turn would multiply the cost of a conversation for nothing, and a handful of data
    // URLs would fill the browser's storage on their own.
    remember({ r: 'u', c: question });
    const pending = bubble('bot', THINKING);
    try {
      const res = await fetch('/api/ask', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question, history: apiHistory(),
          ...(sending.length ? { images: sending.map(shot => shot.url) } : {}) })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Something went wrong.');
      const answer = data.answer || 'No answer came back.';
      // Whether to follow the answer down is decided once, when it starts, and honoured to the end. It
      // used to be re-asserted on completion, which dragged a reader who had scrolled up mid-answer back
      // to the bottom at the moment they were halfway through a paragraph.
      const follow = atBottom();
      const math = extractMath(answer);
      // The engine has to be here before the markup is built, because the formula is typeset into the
      // markup rather than hunted for afterwards.
      if (math.blocks.length) await loadKatex();
      const html = render(math.text, window.katex ? math.blocks : []);
      const links = [...(data.read ?? []), ...(data.tools ?? [])];
      typing = typeInto(pending, html, () => {
        if (data.sources?.length || links.length) pending.appendChild(sourceLine(data.sources ?? [], links));
        if (data.reading?.length) pending.appendChild(readingBlock(data.reading));
        if (follow && atBottom()) toBottom();
      });
      // The links are filed with the answer, not just drawn under it. They were drawn only, which was
      // survivable while a thread lasted one tab and is not once an answer can be reopened next week:
      // what you come back for is usually the lesson it pointed you at.
      remember({
        r: 'a', c: answer,
        ...(data.sources?.length ? { s: slim(data.sources) } : {}),
        ...(links.length ? { k: slim(links) } : {}),
        ...(data.reading?.length ? { f: slimRead(data.reading) } : {})
      });
      if (histView && !histView.hidden) drawHistory();
    } catch (err) {
      pending.innerHTML = `<p class="askd-err">${esc(err.message)}</p>`;
      forget();
    } finally {
      busy = false;
      form.classList.remove('is-busy');
      // Deliberately no scroll here. Once the answer is on its way the reader's position is theirs.
      input.focus();
    }
  }

  /* ── dragging ─────────────────────────────────────────────────────────── */

  /**
   * Drag by the header. The offset is written straight to the `translate` property on every pointermove,
   * which the compositor can do without touching layout, and it is clamped so the panel can never be
   * dragged somewhere it cannot be grabbed again. Position survives navigation within the session.
   */
  function makeDraggable(handle) {
    let dx = 0, dy = 0, startX = 0, startY = 0, ox = 0, oy = 0, dragging = false, raf = 0;

    try {
      const saved = JSON.parse(sessionStorage.getItem(POS) || 'null');
      if (saved) { dx = saved.x; dy = saved.y; apply(); }
    } catch {}

    function apply() { panel.style.translate = `${dx}px ${dy}px`; }

    function clamp() {
      const r = panel.getBoundingClientRect();
      const pad = 12;
      // Work out how far the panel may move from where CSS put it, not from where it is now.
      const left = r.left - dx, top = r.top - dy;
      dx = Math.min(Math.max(dx, pad - left), innerWidth - pad - 120 - left);
      dy = Math.min(Math.max(dy, pad - top), innerHeight - pad - 44 - top);
    }

    handle.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;             // the close button is not a handle
      if (matchMedia('(max-width: 560px)').matches) return; // full-width on a phone; nowhere to drag to
      dragging = true;
      startX = e.clientX; startY = e.clientY; ox = dx; oy = dy;
      handle.setPointerCapture(e.pointerId);
      panel.classList.add('is-dragging');
    });

    handle.addEventListener('pointermove', e => {
      if (!dragging) return;
      dx = ox + (e.clientX - startX);
      dy = oy + (e.clientY - startY);
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; clamp(); apply(); });
    });

    const end = e => {
      if (!dragging) return;
      dragging = false;
      try { handle.releasePointerCapture(e.pointerId); } catch {}
      panel.classList.remove('is-dragging');
      clamp(); apply();
      try { sessionStorage.setItem(POS, JSON.stringify({ x: dx, y: dy })); } catch {}
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);

    // A panel parked off the edge after a resize is a panel you cannot close.
    addEventListener('resize', () => { clamp(); apply(); }, { passive: true });
  }

  /* ── building, opening, closing ───────────────────────────────────────── */

  function build() {
    panel = document.createElement('section');
    panel.className = 'askd-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Ask Absorbed');
    panel.innerHTML = `
      <header class="askd-head">
        <b>Ask</b>
        <span class="mono">study assistant</span>
        <button type="button" class="askd-hist-btn" aria-label="Conversation history" aria-expanded="false">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M3.2 12a8.8 8.8 0 1 0 2.6-6.2M3 4.2v4h4" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M12 7.6V12l3.1 1.9" stroke-linecap="round"/>
          </svg>
        </button>
        <button type="button" class="askd-full" aria-label="Expand to fullscreen" aria-pressed="false">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M4 9V4h5M20 15v5h-5M20 9V4h-5M4 15v5h5" stroke-linecap="round"/>
          </svg>
        </button>
        <button type="button" class="askd-x" aria-label="Close">&#10005;</button>
      </header>
      <div class="askd-log" tabindex="0"></div>
      <div class="askd-hist" hidden>
        <div class="askd-hist-top">
          <button type="button" class="askd-hist-new">New conversation</button>
          <button type="button" class="askd-hist-clear">Clear all</button>
        </div>
        <div class="askd-hist-list"></div>
        <p class="askd-hist-note">Kept in this browser only. Nothing is uploaded, and clearing the site&rsquo;s data clears this with it.</p>
      </div>
      <form class="askd-form">
        <div class="askd-tray" hidden><p class="askd-tray-note"></p></div>
        <div class="askd-row">
          <button type="button" class="askd-attach" aria-label="Attach an image" hidden>
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M14.5 6.5 8 13a2.5 2.5 0 0 0 3.5 3.5l7-7a4.5 4.5 0 0 0-6.4-6.3l-7 7a6.5 6.5 0 0 0 9.2 9.2l5.2-5.2" stroke-linecap="round"/>
            </svg>
          </button>
          <input type="file" class="askd-file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden>
          <textarea name="q" rows="1" autocomplete="off" maxlength="1200" placeholder="Ask about a lesson, a level, a setup&hellip;"></textarea>
          <button type="submit" aria-label="Send">&rarr;</button>
        </div>
        <p class="askd-hint">Enter sends &middot; Shift + Enter for a new line</p>
      </form>
      <p class="askd-foot">Answers come from this site's lessons. Educational only, never advice, and it can be wrong &mdash; check the lesson it links.</p>`;
    document.body.appendChild(panel);
    log = panel.querySelector('.askd-log');
    histView = panel.querySelector('.askd-hist');
    form = panel.querySelector('.askd-form');
    input = form.querySelector('textarea');
    tray = form.querySelector('.askd-tray');
    attachBtn = form.querySelector('.askd-attach');
    const picker = form.querySelector('.askd-file');
    panel.querySelector('.askd-x').addEventListener('click', close);

    // Fullscreen, for a long sitting. Dragging is meaningless once it fills the window, and an inline
    // translate left over from an earlier drag has to come off or it would sit off-centre.
    const fullBtn = panel.querySelector('.askd-full');
    const setFull = on => {
      panel.classList.toggle('is-full', on);
      fullBtn.setAttribute('aria-pressed', String(on));
      fullBtn.setAttribute('aria-label', on ? 'Leave fullscreen' : 'Expand to fullscreen');
      if (on) panel.style.translate = '';
      setPref(FULL_KEY, on ? '1' : '0');
      setTimeout(() => { toBottom(); input.focus(); }, 60);
    };
    fullBtn.addEventListener('click', () => setFull(!panel.classList.contains('is-full')));
    if (pref(FULL_KEY, '0') === '1') setFull(true);
    form.addEventListener('submit', e => { e.preventDefault(); ask(input.value); });

    // A textarea takes Enter for a newline, so the roles invert: Enter sends, Shift+Enter breaks.
    // isComposing matters -- without it an IME candidate is submitted by the Enter meant to accept it.
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(input.value); }
    });
    input.addEventListener('input', grow);

    attachBtn.addEventListener('click', () => picker.click());
    picker.addEventListener('change', () => { addShots(picker.files); picker.value = ''; });
    // Pasting a screenshot is how anyone actually attaches a chart.
    input.addEventListener('paste', e => {
      const files = [...(e.clipboardData?.files ?? [])].filter(f => /^image\//.test(f.type));
      if (files.length) { e.preventDefault(); addShots(files); }
    });
    panel.addEventListener('dragover', e => {
      if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
      e.preventDefault(); panel.classList.add('is-dropping');
    });
    panel.addEventListener('dragleave', () => panel.classList.remove('is-dropping'));
    panel.addEventListener('drop', e => {
      if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
      e.preventDefault(); panel.classList.remove('is-dropping'); addShots(e.dataTransfer.files);
    });

    // Offer the button only once the deployment confirms its model can actually read an image, so a
    // text-only model means the feature is absent rather than failing after the question is written.
    if (canSee === null) {
      fetch('/api/ask?check=1').then(r => r.json()).then(d => {
        canSee = Boolean(d?.vision);
        attachBtn.hidden = !canSee;
      }).catch(() => { canSee = false; });
    } else {
      attachBtn.hidden = !canSee;
    }
    makeDraggable(panel.querySelector('.askd-head'));

    /* ── history wiring ───────────────────────────────────────────────── */

    const histBtn = panel.querySelector('.askd-hist-btn');
    const showHistory = on => {
      histView.hidden = !on;
      log.hidden = on;
      form.hidden = on;
      histBtn.setAttribute('aria-expanded', String(on));
      histBtn.setAttribute('aria-label', on ? 'Back to the conversation' : 'Conversation history');
      if (on) { drawHistory(); histView.querySelector('.askd-hist-new').focus(); }
      else { input.focus(); }
    };
    histBtn.addEventListener('click', () => showHistory(histView.hidden));

    histView.querySelector('.askd-hist-new').addEventListener('click', () => {
      // An empty conversation is never filed, so starting a new one twice in a row is a no-op rather
      // than two blank rows in the list.
      convo = null;
      resumed = false;
      remit();
      greet();
      showHistory(false);
    });

    histView.querySelector('.askd-hist-clear').addEventListener('click', () => {
      if (!confirm('Delete every saved conversation? This cannot be undone.')) return;
      history = [];
      convo = null;
      resumed = false;
      remit();
      try { localStorage.removeItem(HKEY); } catch {}
      greet();
      drawHistory();
    });

    // Delegated, because the list is redrawn whenever it changes and per-row listeners would have to
    // be rebound every time.
    histView.querySelector('.askd-hist-list').addEventListener('click', e => {
      const del = e.target.closest('.askd-hist-del');
      if (del) {
        const id = del.dataset.id;
        history = history.filter(c => c.id !== id);
        if (convo?.id === id) { convo = null; resumed = false; remit(); greet(); }
        history = saveHistory(history);
        drawHistory();
        return;
      }
      const open = e.target.closest('.askd-hist-open');
      if (!open) return;
      const found = history.find(c => c.id === open.dataset.id);
      if (!found) return;
      convo = found;
      resumed = true;
      remit();
      paintThread();
      showHistory(false);
    });

    history = loadHistory();
    migrate();
    // The most recent conversation is reopened only if it is one the reader could plausibly still be
    // in the middle of. Yesterday's thread is kept, but it is not what you want in front of you when
    // you open the panel the next morning -- a blank one is.
    if (!convo) {
      // Which conversation is open is a property of this tab, not of the record, so it travels with
      // the reader from lesson to lesson and is gone tomorrow. Without it, clicking through to the
      // next lesson would throw away the old answer you reopened to read alongside it.
      const held = history.find(c => c.id === sessionStorage.getItem(OPEN));
      if (held) { convo = held; resumed = true; }
      else {
        const latest = history[0];
        if (latest && dayKey(latest.updated) === dayKey(Date.now())) convo = latest;
      }
    }
    paintThread();
  }

  function open() {
    if (!panel) build();
    panel.classList.remove('is-closing');
    document.body.classList.add('askd-on');
    document.querySelector('[data-ask-open]').setAttribute('aria-expanded', 'true');
    setTimeout(() => input.focus(), 120);
  }

  function close() {
    if (!panel || !document.body.classList.contains('askd-on')) return;
    const launch = document.querySelector('[data-ask-open]');
    launch.setAttribute('aria-expanded', 'false');

    const done = () => {
      panel.classList.remove('is-closing');
      document.body.classList.remove('askd-on');
      launch.focus();
    };
    if (reduced()) { done(); return; }
    panel.classList.add('is-closing');
    panel.addEventListener('animationend', done, { once: true });
    // If the animation never fires — a hidden tab, a cancelled transition — do not strand the panel open.
    setTimeout(() => { if (panel.classList.contains('is-closing')) done(); }, 400);
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-ask-open]');
    if (t) { e.preventDefault(); document.body.classList.contains('askd-on') ? close() : open(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !document.body.classList.contains('askd-on')) return;
    // One layer at a time: Escape out of the list first, and only then out of the panel.
    if (histView && !histView.hidden) { panel.querySelector('.askd-hist-btn').click(); return; }
    close();
  });
})();
