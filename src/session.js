// Stateless signed session cookie — no DB needed. The cookie holds a small
// JSON payload (member identity) signed with HMAC-SHA256 so it can't be forged.
import crypto from "node:crypto";
import { config } from "./config.js";

const COOKIE_NAME = "bc_session";
const MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7 days

function sign(data) {
  return crypto.createHmac("sha256", config.sessionSecret).update(data).digest("base64url");
}

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}

/** Build a Set-Cookie header value for a member payload. */
export function makeSessionCookie(payload) {
  const body = b64url({ ...payload, exp: Math.floor(Date.now() / 1000) + MAX_AGE_SEC });
  const token = `${body}.${sign(body)}`;
  const parts = [
    `${COOKIE_NAME}=${token}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${MAX_AGE_SEC}`,
  ];
  if (config.cookieSecure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

// The static pages read a NON-HttpOnly "dn_tier" cookie to unlock padlocks
// (elements with data-tier-need="member"). Members get "member".
export function makeTierCookie(tier = "member") {
  const parts = [`dn_tier=${tier}`, "Path=/", "SameSite=Lax", `Max-Age=${MAX_AGE_SEC}`];
  if (config.cookieSecure) parts.push("Secure");
  return parts.join("; ");
}

export function clearTierCookie() {
  return `dn_tier=; Path=/; SameSite=Lax; Max-Age=0`;
}

/** Parse + verify the session from a request. Returns payload or null. */
export function readSession(req) {
  const raw = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot < 0) return null;
  const body = raw.slice(0, dot);
  const mac = raw.slice(dot + 1);

  const expected = sign(body);
  if (
    mac.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))
  ) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(header = "") {
  const out = {};
  for (const pair of header.split(";")) {
    const i = pair.indexOf("=");
    if (i < 0) continue;
    out[pair.slice(0, i).trim()] = decodeURIComponent(pair.slice(i + 1).trim());
  }
  return out;
}
