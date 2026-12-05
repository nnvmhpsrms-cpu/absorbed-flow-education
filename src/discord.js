// Discord OAuth + guild/role verification.
import { config } from "./config.js";

const API = "https://discord.com/api/v10";

/** The URL we send the browser to in order to start login. */
export function authorizeUrl(state) {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "identify",
    state,
    prompt: "consent",
  });
  return `${API}/oauth2/authorize?${params}`;
}

/** Exchange the OAuth code for an access token. */
export async function exchangeCode(code) {
  const res = await fetch(`${API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: config.redirectUri,
    }),
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status} ${await res.text()}`);
  return res.json();
}

/** Who is this user? Uses the user's own access token. */
export async function fetchUser(accessToken) {
  const res = await fetch(`${API}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`fetch user failed: ${res.status}`);
  return res.json();
}

/**
 * Check membership + role in the configured guild, using the BOT token.
 * Returns { ok, reason, member } where member includes the user's roles.
 * - 404 from Discord => the user is not in the server.
 */
export async function checkGuildRole(userId) {
  const res = await fetch(`${API}/guilds/${config.guildId}/members/${userId}`, {
    headers: { Authorization: `Bot ${config.botToken}` },
  });

  if (res.status === 404) return { ok: false, reason: "not_in_server" };
  if (res.status === 403)
    return { ok: false, reason: "bot_cannot_read_members" }; // bot not in guild / lacks access
  if (!res.ok) return { ok: false, reason: `discord_error_${res.status}` };

  const member = await res.json();
  const roles = Array.isArray(member.roles) ? member.roles : [];
  if (!roles.includes(config.requiredRoleId)) return { ok: false, reason: "missing_role", member };

  return { ok: true, member };
}

/** Discord CDN avatar URL (or null). */
export function avatarUrl(user) {
  if (!user?.avatar) return null;
  const ext = user.avatar.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=128`;
}
