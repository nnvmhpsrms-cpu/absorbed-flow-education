# Absorbed Flow Education — site + auth backend

A small Node/Express app that serves the whole site and gates the member area
behind Discord. It serves the public pages (`site/`), the member pages
(`site-full/`), the sign-in page, and the Discord login + role check. There is
**no build step** — `npm start` runs it.

Access rule: a visitor must be a member of your Discord server **and** hold a
specific role. Everything behind the gate (curriculum, glossary, tools) is only
served to those users.

## How the gate works

1. User clicks "Sign in with Discord" → browser hits `/api/auth/login`.
2. We send them to Discord to authorize (scope: `identify`).
3. Discord redirects back to `/api/auth/callback` with a code.
4. We exchange the code, learn who they are, then — using a **bot token** —
   ask Discord: *is this user in `GUILD_ID`, and do they have
   `REQUIRED_ROLE_ID`?* (`GET /guilds/{id}/members/{user}`).
5. Pass → signed session cookie + access to the member pages.
   Fail → back to the landing page with a reason (`not_in_server`,
   `missing_role`, …).

Changing which server gates access = change `GUILD_ID` + `REQUIRED_ROLE_ID`.

## One-time Discord setup

1. **Application + OAuth2** — at <https://discord.com/developers/applications>,
   create an app. Copy the **Client ID** and **Client Secret** (OAuth2 page).
   Under OAuth2 → Redirects, add exactly: `http://localhost:8787/api/auth/callback`
   (and your production URL — see `DEPLOY.md`).
2. **Bot** — in the Bot tab, add a bot and copy its **token**. Invite it to
   your server with an invite URL that includes `scope=bot`
   (no special permissions needed to read members via REST, but the bot must be
   a member of the server).
3. **IDs** — enable Developer Mode (Discord Settings → Advanced). Right-click
   your **server** → Copy Server ID (`GUILD_ID`); right-click the **role** →
   Copy Role ID (`REQUIRED_ROLE_ID`).

## Run locally

```bash
cp .env.example .env     # then fill in the values above
npm install
npm run dev              # http://localhost:8787
```

The app serves the public pages, the member pages, and the login flow all from
that one origin. No separate frontend to run.

## Deploy

See `DEPLOY.md` for the full production walkthrough (GitHub → Render → custom
domain → Discord redirect).

## Notes

- Sessions are stateless signed cookies (HMAC) — no database. Swap in a store
  if you want server-side revocation.
- In production set `COOKIE_SECURE=true` and real https `SITE_ORIGIN` /
  `OAUTH_REDIRECT_URI` values.
