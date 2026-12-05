// Loads config from environment. Node 20.6+ auto-loads a .env file when started
// with --env-file; see the dev script. Fail loud if required values are missing.
const REQUIRED = [
  "DISCORD_CLIENT_ID",
  "DISCORD_CLIENT_SECRET",
  "DISCORD_BOT_TOKEN",
  "GUILD_ID",
  "REQUIRED_ROLE_ID",
  "SESSION_SECRET",
];

export const config = {
  clientId: process.env.DISCORD_CLIENT_ID,
  clientSecret: process.env.DISCORD_CLIENT_SECRET,
  botToken: process.env.DISCORD_BOT_TOKEN,
  guildId: process.env.GUILD_ID,
  requiredRoleId: process.env.REQUIRED_ROLE_ID,
  redirectUri: process.env.OAUTH_REDIRECT_URI || "http://localhost:8787/api/auth/callback",
  siteOrigin: process.env.SITE_ORIGIN || "http://localhost:8787",
  port: Number(process.env.PORT || 8787),
  sessionSecret: process.env.SESSION_SECRET,
  cookieSecure: String(process.env.COOKIE_SECURE).toLowerCase() === "true",
};

export function assertConfig() {
  const missing = REQUIRED.filter((k) => !process.env[k]);
  if (missing.length) {
    console.error(
      `\n[config] Missing required env vars: ${missing.join(", ")}\n` +
        `Copy .env.example to .env and fill them in.\n`
    );
    process.exit(1);
  }
}
