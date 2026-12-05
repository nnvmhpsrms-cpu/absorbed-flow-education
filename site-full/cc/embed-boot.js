// Runs before the app: fake demo user, dark theme, popups dismissed, and a workspace of one or more widgets.
//
// `w` describes the workspace:
//   `,` separates tabs inside one panel group
//   `|` starts a new group beside it
//   `;` starts a new row under it
//   `@n` binds that widget to expiry n of the `expiries` list instead of the linked one
// so `w=gex-bars,greek-surface|oi-volume-bars;exposure-heatmap@0,exposure-heatmap@1`
// gives two side-by-side groups with a row of two heatmaps under them, each on its own expiry.
//
// The app already has the mechanism for that last part: every panel reads an `expiryLinkColor` setting and looks
// its ticker and expiry up in a per-link binding, which is how a trader puts two expiries on screen at once. We
// seed the bindings and write each panel's link setting, rather than reimplementing the widget.
//
// `desk=<id>` puts the demo backend in scenario mode: it stops generating its own market and serves the
// frames the parent page posts in (see demo-backend.mjs and src/lib/desk/feed.mjs).
(function () {
  var q = new URLSearchParams(location.search);

  // ───────── Clerk, stubbed out before the app can reach for it ─────────
  //
  // THE ERROR THIS REMOVES. The vendored bundle wraps itself in a ClerkProvider, which injects
  // <script src="https://clerk.coreconvexity.app/npm/@clerk/clerk-js@5/dist/clerk.browser.js">. The CSP
  // on this embed allows script-src 'self' and nothing else, so the browser refuses it, Clerk retries,
  // and the console fills with "failed_to_load_clerk_js". Five of them per page load.
  //
  // THE CSP IS NOT THE BUG AND IS NOT BEING RELAXED. It is the thing keeping a sandboxed demo from
  // talking to anyone, and loosening it to silence a log line would trade a real protection for a
  // tidier console. The attempt is what should not be happening: this iframe runs a demo backend with
  // a hard-coded demo user, so there is no session for Clerk to manage and nothing for it to do.
  //
  // THIS CANNOT WEAKEN AUTHENTICATION ON THIS SITE. Absorbed's own auth is Discord OAuth in
  // src/lib/auth/, enforced by middleware.js on the Edge in front of the build. Clerk is the vendor's
  // auth for the vendor's product, and it is not reachable from here, used by anything here, or
  // consulted for any gate. The stub exists only inside this iframe.
  //
  // The loader's own test is `typeof window.Clerk === 'object' && typeof window.Clerk.load === 'function'`
  // — if that passes it uses what it finds instead of injecting the script. So this provides exactly
  // that, reporting a loaded-but-signed-out Clerk, and the app falls through to the demo user the
  // page data already gives it.
  try {
    if (!window.Clerk) {
      var noop = function () {};
      var resolved = function () { return Promise.resolve(); };
      window.Clerk = {
        loaded: true, version: 'demo', user: null, session: null, organization: null,
        client: { sessions: [], signIn: null, signUp: null },
        load: function () { this.loaded = true; return Promise.resolve(); },
        // The provider subscribes and waits to be told the auth state. Tell it immediately, or it
        // renders its loading branch for ever.
        addListener: function (cb) { try { cb({ user: null, session: null, client: this.client, organization: null }); } catch (e) {} return noop; },
        on: noop, off: noop, addOnLoaded: function (cb) { try { cb(); } catch (e) {} },
        signOut: resolved, redirectToSignIn: noop, redirectToSignUp: noop,
        openSignIn: noop, closeSignIn: noop, openSignUp: noop, closeSignUp: noop,
        openUserProfile: noop, closeUserProfile: noop,
        mountSignIn: noop, unmountSignIn: noop, mountSignUp: noop, unmountSignUp: noop,
        mountUserButton: noop, unmountUserButton: noop,
        mountUserProfile: noop, unmountUserProfile: noop,
        setActive: resolved, getToken: function () { return Promise.resolve(null); },
        buildSignInUrl: function () { return '#'; }, buildSignUpUrl: function () { return '#'; },
        buildUserProfileUrl: function () { return '#'; }, buildHomeUrl: function () { return '#'; }
      };
    }
  } catch (e) {}

  // 'default' is the link every UNPINNED widget follows, so it belongs to the expiry the desk has
  // selected and nothing else may write to it. PINNED widgets (`@n`) take a colour link instead.
  //
  // THE BUG THIS FIXES. These used to be one list, with `@n` indexing straight into it — so
  // `exposure-heatmap@0` resolved to the link named 'default' and overwrote the default binding with
  // expiry 0. The desk's top row follows 'default', so selecting 1DTE reloaded the embed with
  // expiry=20260911, the boot seeded default→20260911, and then the @0 heatmap immediately clobbered
  // it back to 20260910. The result was a terminal where the expiry buttons visibly changed, the
  // heatmaps below changed, and the two widgets at the top stayed on 0DTE for ever.
  var DEFAULT_LINK = 'default';
  var PIN_LINKS = ['blue', 'green', 'purple', 'orange'];
  var rows = (q.get('w') || 'gex-bars').split(';').map(function (row) {
    return row.split('|').map(function (g) { return g.split(',').filter(Boolean); }).filter(function (g) { return g.length; });
  }).filter(function (row) { return row.length; });
  var page = q.get('page') === 'macro' ? 'MacroDashboard' : 'Dashboard';
  var prefix = page === 'MacroDashboard' ? 'macro' : 'main';
  // QQQ, not SPX, because QQQ is the ticker with a real recorded session behind it (see demo-data.mjs
  // and public/cc/flow-qqq.json) and it is the index this whole site teaches against. A widget opening
  // on SPX would be showing a modelled tape by default while a real one sat unused next to it.
  var ticker = q.get('ticker') || 'QQQ';
  window.__ccDebug = q.has('debug');
  window.__ccWidget = rows[0][0][0].split('@')[0];
  window.__ccDesk = q.get('desk') || null;
  // The parent's per-load token, echoed back so it can tell this document from the one it replaced.
  window.__ccBoot = q.get('boot') || null;
  if (window.__ccDesk) document.documentElement.classList.add('cc-desk');
  var expiries = (q.get('expiries') || '').split(',').filter(Boolean);
  window.__ccDeskExpiries = expiries;
  try {
    // Reset only the app's own state.
    //
    // This used to clear every key that did NOT begin with 'delta-neutral', on the theory that
    // anything else must belong to the widgets. It does not: the desk's own keys are
    // desk-chart-prefs-v4, desk-drawings-v1 and desk-record-v2, and this runs on every boot --
    // including the reboot an expiry change causes, because the app reads its linked expiry once at
    // startup. So switching 0DTE to 1DTE silently destroyed the reader's chart settings, every
    // drawing they had placed, and their whole cross-scenario attempt history. Measured, not
    // theorised: plant the three keys, click 1DTE, and all three are gone.
    //
    // An allow-list of the app's own prefixes replaces the deny-list of one foreign prefix. A
    // deny-list has to be right about every key that will ever exist on this origin; an allow-list
    // only has to be right about ours.
    var MINE = ['main-', 'macro-', 'widget-settings:', 'dashboard-', 'cc_', 'ui-'];
    Object.keys(localStorage).forEach(function (k) {
      for (var i = 0; i < MINE.length; i++) {
        if (k.indexOf(MINE[i]) === 0) { localStorage.removeItem(k); return; }
      }
    });
    localStorage.setItem('cc_announce_v3', '1');
    localStorage.setItem('cc_cookie_consent_v1', 'rejected');
    localStorage.setItem('ui-active-theme', 'dark');
    var d = new Date(Date.now() - 4 * 3600e3), today = String(d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate());
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) { var add = d.getUTCDay() === 6 ? 2 : 1; d = new Date(d.getTime() + add * 864e5); today = String(d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate()); }
    var linked = q.get('expiry') || today;

    var titles = (q.get('titles') || '').split('|');
    var bindings = {};
    bindings[DEFAULT_LINK] = { ticker: ticker, expiry: linked };
    var panels = {}, body = [], n = 0;
    rows.forEach(function (groups, ri) {
      var leaves = [];
      groups.forEach(function (widgets, gi) {
        var views = widgets.map(function (spec, wi) {
          var parts = spec.split('@'), widget = parts[0];
          var pid = widget + '-' + ri + gi + wi;
          panels[pid] = { id: pid, contentComponent: 'widget', tabComponent: 'floatingTab', params: { widgetId: widget }, title: titles[n++] || widget };
          if (parts.length > 1) {
            // A pinned expiry: give the panel its own link group and bind that group to the expiry asked
            // for. The slot indexes the EXPIRY list; the link it gets is a colour, never 'default'.
            var slot = Math.max(0, parseInt(parts[1], 10) || 0);
            var link = PIN_LINKS[Math.min(slot, PIN_LINKS.length - 1)];
            bindings[link] = { ticker: ticker, expiry: expiries[slot] || linked };
            try { localStorage.setItem('widget-settings:' + pid + ':expiryLinkColor', JSON.stringify(link)); } catch (e) {}
          } else {
            // Unpinned: follow the desk's selected expiry explicitly rather than inheriting whatever the
            // app's own default happens to be. Written per panel so it cannot be reassigned by a later
            // pinned widget sharing a link name.
            try { localStorage.setItem('widget-settings:' + pid + ':expiryLinkColor', JSON.stringify(DEFAULT_LINK)); } catch (e) {}
          }
          return pid;
        });
        leaves.push({ type: 'leaf', data: { views: views, activeView: views[0], id: String(ri + 1) + String(gi + 1) }, size: Math.round(1000 / groups.length) });
      });
      body.push(groups.length === 1
        ? leaves[0]
        : { type: 'branch', data: leaves, size: Math.round(1000 / rows.length) });
    });
    localStorage.setItem('cc-expiry-links-v1', JSON.stringify({ state: { bindingByLink: bindings }, version: 0 }));
    var root = rows.length === 1
      ? { type: 'branch', data: body, size: 700 }
      : { type: 'branch', data: body.map(function (b) { b.size = Math.round(700 / rows.length); return b; }), size: 1000 };
    var layout = { grid: { root: root, width: 1000, height: 700, orientation: rows.length === 1 ? 'HORIZONTAL' : 'VERTICAL' }, panels: panels, activeGroup: '11' };
    localStorage.setItem(prefix + '-dashboard-spaces-v2', JSON.stringify([{ id: 'default', name: 'Demo', layout: JSON.stringify(layout), ticker: ticker }]));
    localStorage.setItem(prefix + '-dashboard-active-space-v2', 'default');
  } catch (e) {}
  // A 1x1 transparent PNG for the demo user's avatar. With avatar_url null the app falls back to
  // cdn.discordapp.com/embed/avatars/1.png, which this embed's CSP (img-src 'self' data: blob:)
  // correctly refuses — so the console collected two blocked-image errors per load for a picture
  // nobody was going to look at. A data: URI is allowed, costs nothing and leaves the CSP alone.
  var BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  var data = { component: page, props: { errors: {}, auth: { user: { id: 1, username: 'demo', avatar_url: BLANK, has_stripe: true, stripe_id: null, access_tier: 'pro', has_ltf: true, signup_promo_code: null } }, signal: null, flash: { error: null }, clerkEnabled: false },
    url: page === 'MacroDashboard' ? '/macro' : '/terminal', version: 'demo', clearHistory: false, encryptHistory: false };
  document.write('<div id="app" data-page="' + JSON.stringify(data).replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"></div>');
})();
