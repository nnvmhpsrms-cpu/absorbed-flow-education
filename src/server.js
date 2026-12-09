import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, assertConfig } from "./config.js";
import {
  makeSessionCookie,
  clearSessionCookie,
  readSession,
  makeTierCookie,
  clearTierCookie,
} from "./session.js";
import { authorizeUrl, exchangeCode, fetchUser, checkGuildRole, avatarUrl } from "./discord.js";

assertConfig();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SITE = path.join(ROOT, "site"); // public pages (teasers, /signin, /welcome)
const SITE_FULL = path.join(ROOT, "site-full"); // full member content

const app = express();
app.disable("x-powered-by");
app.use(express.urlencoded({ extended: false })); // for the /__gate password form

// ---------- signed OAuth "state" (CSRF + where to return) ----------
function signState(next) {
  const body = Buffer.from(JSON.stringify({ next, exp: Date.now() + 10 * 60 * 1000 })).toString("base64url");
  const sig = crypto.createHmac("sha256", config.sessionSecret).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifyState(state) {
  if (!state || !state.includes(".")) return null;
  const [body, sig] = state.split(".");
  const expected = crypto.createHmac("sha256", config.sessionSecret).update(body).digest("base64url");
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    return p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}

// Only allow returning to a path on this site (never an attacker URL).
function safeNext(next) {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//")) return "/";
  return next;
}

function grantSession(res, user) {
  res.setHeader("Set-Cookie", [
    makeSessionCookie({ id: user.id, name: user.global_name || user.username, avatar: avatarUrl(user), tier: "member" }),
    makeTierCookie("member"),
  ]);
}

// ---------- auth routes (paths the site pages expect) ----------
app.get("/api/auth/login", (req, res) => {
  res.redirect(authorizeUrl(signState(safeNext(req.query.next))));
});

app.get("/api/auth/callback", async (req, res) => {
  const { code, state, error } = req.query;
  const toSignin = (reason) => res.redirect(`/signin?denied=${encodeURIComponent(reason)}`);

  if (error) return toSignin("cancelled");
  const st = verifyState(state);
  if (!code || !st) return toSignin("bad_state");

  try {
    const token = await exchangeCode(code);
    const user = await fetchUser(token.access_token);
    const who = `${user.global_name || user.username} (${user.id})`;

    const check = await checkGuildRole(user.id);
    if (!check.ok) {
      console.log(`[auth] DENIED  ${who} — reason: ${check.reason}`);
      return toSignin(check.reason);
    }
    console.log(`[auth] ALLOWED ${who} — in guild + has role`);

    grantSession(res, user);
    res.redirect(safeNext(st.next));
  } catch (e) {
    console.error("[auth/callback]", e);
    toSignin("server_error");
  }
});

// Sign-out: the member pages submit this as a POST form; also allow GET.
app.all("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", [clearSessionCookie(), clearTierCookie()]);
  res.redirect("/signin");
});

// current member (handy for debugging / future use)
app.get("/api/me/card", (req, res) => {
  const s = readSession(req);
  if (!s) return res.status(401).json({ error: "unauthorized" });
  res.json({ id: s.id, name: s.name, avatar: s.avatar, tier: s.tier });
});

app.get("/api/health", (req, res) => res.json({ ok: true }));

// ---------- static serving with member overlay + gate ----------
// Resolve a URL path to a real file inside `base`, or null. Handles "/",
// directory -> index.html, and blocks path traversal.
function resolveFile(base, urlPath) {
  let rel = urlPath;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {}
  const abs = path.resolve(base, "." + (rel.startsWith("/") ? rel : "/" + rel));
  if (abs !== base && !abs.startsWith(base + path.sep)) return null; // traversal guard
  try {
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      const idx = path.join(abs, "index.html");
      return fs.existsSync(idx) ? idx : null;
    }
    return st.isFile() ? abs : null;
  } catch {
    // no exact file — try implicit directory index (e.g. /glossary -> /glossary/index.html)
    const idx = path.join(abs, "index.html");
    try {
      return fs.statSync(idx).isFile() ? idx : null;
    } catch {
      return null;
    }
  }
}

app.get(/.*/, (req, res) => {
  if (req.method !== "GET") return res.status(405).end();
  const member = !!readSession(req);
  const urlPath = req.path;

  // "/" is the members' glass menu (site-full/menu) for signed-in members,
  // and the public landing page (site/welcome) for everyone else.
  if (urlPath === "/") {
    const landing = member ? resolveFile(SITE_FULL, "/menu/") : resolveFile(SITE, "/welcome/");
    if (landing) return res.sendFile(landing);
  }

  if (member) {
    const f = resolveFile(SITE_FULL, urlPath) || resolveFile(SITE, urlPath);
    // the menu's 3D libraries (three.js is 1.3 MB) rarely change: let the browser keep them for a day
    if (f && urlPath.startsWith("/menu/vendor/")) return res.sendFile(f, { maxAge: "1d" });
    if (f) return res.sendFile(f);
    return send404(res, member);
  }

  // Public pages are allowed; member-only pages bounce to /signin.
  const pub = resolveFile(SITE, urlPath);
  if (pub) return res.sendFile(pub);
  if (resolveFile(SITE_FULL, urlPath)) {
    return res.redirect(`/signin?next=${encodeURIComponent(req.originalUrl)}`);
  }
  return send404(res, member);
});

function send404(res, member) {
  const base = member ? SITE_FULL : SITE;
  const f = resolveFile(base, "/404.html") || resolveFile(SITE, "/404.html");
  if (f) return res.status(404).sendFile(f);
  res.status(404).type("text/plain").send("Not found");
}

app.listen(config.port, () => {
  console.log(`[absorbed-flow-education] listening on http://localhost:${config.port}`);
  console.log(`[absorbed-flow-education] serving: public=${path.basename(SITE)}  member=${path.basename(SITE_FULL)}`);
  console.log(`[absorbed-flow-education] gate: guild ${config.guildId}, role ${config.requiredRoleId}`);
});
