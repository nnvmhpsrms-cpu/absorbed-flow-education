/* Liquid glass skin for the member pages: theme memory + pop-ins.
   Injected by src/glass-inject.js (deferred). The pages' own light/dark switch is a checkbox
   (#light-theme); here its state is remembered under the same key /welcome and /signin use. */
(function () {
  var root = document.documentElement;
  var box = document.getElementById('light-theme');

  function apply(light) {
    root.dataset.theme = light ? 'light' : 'dark';
    var meta = document.querySelector('meta[name=theme-color]');
    if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta); }
    meta.content = light ? '#e9eef4' : '#07090c';
  }
  if (box) {
    apply(box.checked);
    box.addEventListener('change', function () {
      apply(box.checked);
      try { localStorage.setItem('afe-theme', box.checked ? 'light' : 'dark'); } catch (e) {}
    });
  }

  /* cards spring in as they reach the screen */
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var sel = '.lesson-card,.glossary-card,.tool-card,.rx-card,.vid-card,.bk-card,.eco-card,.page-card,.figure-panel,.pfig,.callout,.completion-card';
  var vh = innerHeight;
  var els = [].slice.call(document.querySelectorAll(sel)).filter(function (el) {
    return el.getBoundingClientRect().top > vh * 0.92; // leave anything already on screen alone
  });
  var io = new IntersectionObserver(function (entries) {
    var i = 0;
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      var el = e.target;
      el.style.transitionDelay = Math.min(i++ * 40, 240) + 'ms';
      el.classList.add('gl-in');
      io.unobserve(el);
      setTimeout(function () { el.classList.remove('gl-pop', 'gl-in'); el.style.transitionDelay = ''; }, 1400);
    });
  }, { rootMargin: '0px 0px -6% 0px' });
  els.forEach(function (el) { el.classList.add('gl-pop'); io.observe(el); });
})();
