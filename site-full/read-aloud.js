/* Read a lesson aloud, using the voice already on the reader's device.
 *
 * No API and no audio files: the browser's speech synthesis does the work, which means it is free, works
 * offline, and starts instantly. The job here is everything around it -- deciding what is prose and what is a
 * figure, splitting long text into utterances the browser will not truncate, highlighting what is being read,
 * and surviving the fact that speechSynthesis is one of the buggiest APIs in the browser.
 *
 * Exported helpers are pure so they can be tested in Node; nothing touches the DOM until init() runs.
 */

/** Parts of the article that are not prose: figures, the maths itself, tooltips, widgets, the reading key. */
export const SKIP = ['.pfig', '.fx-eq', '.term-tip', '.reading-legend', '.prereq-strip', '.ladder-island',
  '.dom-player', '.cc-embed', 'script', 'style', 'svg'];

/** Blocks we read, in document order. */
export const BLOCKS = 'h2, h3, p, li, blockquote, .callout-title, figcaption.pfig-note';

/** Speech reads punctuation and symbols badly; these are the ones this curriculum actually uses. */
export function speakable(text) {
  return text
    .replace(/\s+/g, ' ')
    .replace(/(\d)\s*->\s*/g, '$1, then ')      // "delta 0.30 -> 0.60"
    .replace(/\s*->\s*/g, ', then ')            // "price rises -> dealers buy"
    .replace(/(\d)\s*·\s*(\d)/g, '$1 point $2')
    .replace(/\s*·\s*/g, ', ')
    .replace(/\bR:R\b/gi, 'reward to risk')
    .replace(/\bvs\.?\b/gi, 'versus')
    .replace(/\be\.g\.\b/gi, 'for example')
    .replace(/\bi\.e\.\b/gi, 'that is')
    .replace(/\bbps\b/g, 'basis points')
    .replace(/(\d)\s*DTE\b/g, '$1 D T E')   // 0DTE has no word boundary before the D
    .replace(/\bDTE\b/g, 'D T E')
    .replace(/([A-Za-z])\/([A-Za-z])/g, '$1 $2') // "VAH/VAL", "call/put"
    .replace(/[“”"]/g, '')
    .trim();
}

/**
 * Split a block into utterances the browser will finish. Chrome stops speaking long strings, and short
 * utterances also make pausing and skipping feel immediate, so sentences are grouped up to `max` characters.
 */
export function utterances(text, max = 240) {
  const sentences = text.match(/[^.!?]+[.!?]*\s*/g) ?? [text];
  const out = [];
  let buf = '';
  for (const s of sentences) {
    if (buf && (buf + s).length > max) { out.push(buf.trim()); buf = ''; }
    buf += s;
    while (buf.length > max * 1.8) {            // a sentence longer than any sane limit: break on a comma
      const cut = buf.lastIndexOf(', ', max);
      if (cut < 40) break;
      out.push(buf.slice(0, cut + 1).trim());
      buf = buf.slice(cut + 2);
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter(Boolean);
}

/** Prefer a natural-sounding English voice, and keep whatever the reader picked last time. */
export function pickVoice(voices, saved) {
  const english = voices.filter(v => /^en(-|_|$)/i.test(v.lang));
  if (saved) {
    const match = english.find(v => v.voiceURI === saved) || voices.find(v => v.voiceURI === saved);
    if (match) return match;
  }
  const good = /natural|neural|premium|enhanced|google|samantha|aria|jenny|libby/i;
  return english.find(v => good.test(v.name)) || english.find(v => v.default) || english[0] || voices[0] || null;
}

if (typeof document !== 'undefined' && typeof speechSynthesis !== 'undefined') init();

function init() {
  const RATE_KEY = 'ra-rate', VOICE_KEY = 'ra-voice';
  let blocks = [], queue = [], at = 0, playing = false, bar = null, voices = [], spoke = 0, failed = 0;
  const store = {
    get rate() { try { return Number(localStorage.getItem(RATE_KEY)) || 1; } catch { return 1; } },
    set rate(v) { try { localStorage.setItem(RATE_KEY, String(v)); } catch {} },
    get voice() { try { return localStorage.getItem(VOICE_KEY) || ''; } catch { return ''; } },
    set voice(v) { try { localStorage.setItem(VOICE_KEY, v); } catch {} }
  };

  /** Every readable block in the article, with the text we will actually speak. */
  function collect() {
    const article = document.querySelector('.lesson-article');
    if (!article) return [];
    const skip = SKIP.join(',');
    return [...article.querySelectorAll(BLOCKS)]
      .filter(el => !el.closest(skip) && !el.querySelector(BLOCKS))
      .map(el => {
        const clone = el.cloneNode(true);
        clone.querySelectorAll(skip).forEach(n => n.remove());
        return { el, text: speakable(clone.textContent || '') };
      })
      .filter(b => b.text.length > 1);
  }

  function build() {
    blocks = collect();
    queue = [];
    blocks.forEach((b, i) => utterances(b.text).forEach(text => queue.push({ text, block: i })));
  }

  function highlight(i) {
    document.querySelectorAll('.ra-now').forEach(n => n.classList.remove('ra-now'));
    const b = blocks[i];
    if (!b) return;
    b.el.classList.add('ra-now');
    const box = b.el.getBoundingClientRect();
    if (box.top < 90 || box.bottom > innerHeight - 120) {
      b.el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }

  function speak() {
    if (at >= queue.length) return stop();
    const item = queue[at];
    const u = new SpeechSynthesisUtterance(item.text);
    u.rate = store.rate;
    u.pitch = 1;
    const v = pickVoice(voices, store.voice);
    if (v) { u.voice = v; u.lang = v.lang; }
    u.onend = () => { spoke++; failed = 0; if (playing) { at++; progress(); speak(); } };
    u.onerror = () => {
      failed++;
      // Nothing has come out of the speakers and several utterances have failed: say so instead of vanishing.
      if (!spoke && failed >= 3) return trouble();
      if (playing) { at++; speak(); }
    };
    highlight(item.block);
    speechSynthesis.speak(u);
  }

  /** Speech refused to start: keep the bar, explain, and let the reader try another voice. */
  function trouble() {
    playing = false;
    speechSynthesis.cancel();
    if (!bar) return;
    bar.querySelector('.ra-count').textContent = 'no sound';
    if (!bar.querySelector('.ra-note')) {
      const note = document.createElement('span');
      note.className = 'ra-note';
      note.textContent = 'This browser would not speak. Try another voice, or check the system volume.';
      bar.insertBefore(note, bar.querySelector('.ra-stop'));
    }
    setPlayIcon();
  }

  function progress() {
    if (!bar) return;
    const done = queue[at] ? queue[at].block : blocks.length;
    bar.querySelector('.ra-count').textContent = `${Math.min(done + 1, blocks.length)} / ${blocks.length}`;
    bar.querySelector('.ra-fill').style.width = `${(at / Math.max(queue.length, 1)) * 100}%`;
  }

  function start() {
    if (!queue.length) build();
    if (!queue.length) return;
    playing = true;
    speechSynthesis.cancel();
    showBar();
    document.querySelector('[data-read-aloud-toggle]')?.setAttribute('aria-pressed', 'true');
    speak();
    progress();
  }

  function pause() {
    playing = false;
    speechSynthesis.cancel();      // pause() is unreliable across browsers; we restart the current utterance
    setPlayIcon();
  }

  function resume() { playing = true; setPlayIcon(); speak(); }

  function stop() {
    playing = false;
    speechSynthesis.cancel();
    at = 0;
    document.querySelectorAll('.ra-now').forEach(n => n.classList.remove('ra-now'));
    document.querySelector('[data-read-aloud-toggle]')?.setAttribute('aria-pressed', 'false');
    bar?.remove();
    bar = null;
  }

  function step(dir) {
    const here = queue[at] ? queue[at].block : 0;
    const target = Math.max(0, Math.min(blocks.length - 1, here + dir));
    at = queue.findIndex(q => q.block === target);
    if (at < 0) at = 0;
    speechSynthesis.cancel();
    progress();
    if (playing) speak(); else highlight(target);
  }

  function setPlayIcon() {
    if (bar) bar.querySelector('.ra-play').textContent = playing ? '❙❙' : '▶';
  }

  function showBar() {
    if (bar) return;
    bar = document.createElement('div');
    bar.className = 'ra-bar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Read aloud controls');
    bar.innerHTML = `
      <button type="button" class="ra-play" aria-label="Pause">❙❙</button>
      <button type="button" class="ra-prev" aria-label="Previous paragraph">◂</button>
      <button type="button" class="ra-next" aria-label="Next paragraph">▸</button>
      <span class="ra-count mono"></span>
      <label class="ra-speed"><span class="sr-only">Speed</span>
        <select aria-label="Speed">
          ${[0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75].map(r => `<option value="${r}"${r === store.rate ? ' selected' : ''}>${r}×</option>`).join('')}
        </select>
      </label>
      <label class="ra-voice"><span class="sr-only">Voice</span><select aria-label="Voice"></select></label>
      <button type="button" class="ra-stop" aria-label="Stop">✕</button>
      <span class="ra-track"><span class="ra-fill"></span></span>`;
    document.body.appendChild(bar);

    const voiceSelect = bar.querySelector('.ra-voice select');
    const fillVoices = () => {
      voices = speechSynthesis.getVoices();
      const english = voices.filter(v => /^en(-|_|$)/i.test(v.lang));
      const chosen = pickVoice(voices, store.voice);
      voiceSelect.innerHTML = (english.length ? english : voices)
        .map(v => `<option value="${v.voiceURI}"${v === chosen ? ' selected' : ''}>${v.name.replace(/\s*\(.*\)$/, '')}</option>`).join('');
    };
    fillVoices();
    speechSynthesis.onvoiceschanged = fillVoices;

    bar.querySelector('.ra-play').addEventListener('click', () => (playing ? pause() : resume()));
    bar.querySelector('.ra-prev').addEventListener('click', () => step(-1));
    bar.querySelector('.ra-next').addEventListener('click', () => step(1));
    bar.querySelector('.ra-stop').addEventListener('click', stop);
    bar.querySelector('.ra-speed select').addEventListener('change', e => {
      store.rate = Number(e.target.value);
      if (playing) { speechSynthesis.cancel(); speak(); }
    });
    voiceSelect.addEventListener('change', e => {
      store.voice = e.target.value;
      if (playing) { speechSynthesis.cancel(); speak(); }
    });
    setPlayIcon();
  }

  // A marker so a page test can tell the difference between "not wired" and "wired but silent".
  document.documentElement.dataset.readAloud = 'ready';

  document.addEventListener('click', e => {
    const toggle = e.target.closest('[data-read-aloud-toggle]');
    if (!toggle) return;
    e.preventDefault();
    // A broken player must never break the lesson page around it.
    try {
      document.documentElement.dataset.readAloud = 'clicked';
      if (playing) pause(); else if (bar) resume(); else start();
    } catch (err) {
      console.error('read aloud:', err);
      document.documentElement.dataset.readAloud = 'error: ' + (err && err.message);
    }
  });

  // Chrome keeps talking after you navigate away, and drops long utterances after ~15 seconds of silence.
  addEventListener('beforeunload', () => speechSynthesis.cancel());
  addEventListener('pagehide', () => speechSynthesis.cancel());
  setInterval(() => { if (playing && speechSynthesis.speaking && !speechSynthesis.paused) { speechSynthesis.pause(); speechSynthesis.resume(); } }, 10000);
}
