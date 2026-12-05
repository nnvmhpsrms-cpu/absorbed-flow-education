# Black Card — auth backend

Discord login that grants access **only to members of your server who hold a
specific role**. Pairs with the `blackcard/` frontend.

## How the gate works

1. User clicks "Continue with Discord" → frontend hits `/auth/login`.
2. We send them to Discord to authorize (scope: `identify`).
3. Discord redirects back to `/auth/callback` with a code.
4. We exchange the code, learn who they are, then — using a **bot token** —
   ask Discord: *is this user in `GUILD_ID`, and do they have
   `REQUIRED_ROLE_ID`?* (`GET /guilds/{id}/members/{user}`).
5. Pass → signed session cookie + redirect into the app.
   Fail → back to the landing page with a reason (`not_in_server`,
   `missing_role`, …).

Changing which server gates access = change `GUILD_ID` + `REQUIRED_ROLE_ID`.

## One-time Discord setup

1. **Application + OAuth2** — at <https://discord.com/developers/applications>,
   create an app. Copy the **Client ID** and **Client Secret** (OAuth2 page).
   Under OAuth2 → Redirects, add exactly: `http://localhost:5173/auth/callback`
   (and your production URL later).
2. **Bot** — in the Bot tab, add a bot and copy its **token**. Invite it to
   your server with an invite URL that includes `scope=bot`
   (no special permissions needed to read members via REST, but the bot must be
   a member of the server).
3. **IDs** — enable Developer Mode (Discord Settings → Advanced). Right-click
   your **server** → Copy Server ID (`GUILD_ID`); right-click the **role** →
   Copy Role ID (`REQUIRED_ROLE_ID`).

## Run

```bash
cp .env.example .env     # then fill in the values above
npm install
npm run dev              # http://localhost:8787
```

Run the frontend (`cd ../blackcard && npm run dev`) at the same time — it
proxies `/api` and `/auth` here, so visit **http://localhost:5173** and log in.

## Notes

- Sessions are stateless signed cookies (HMAC) — no database. Swap in a store
  if you want server-side revocation.
- Set `COOKIE_SECURE=true` and real `FRONTEND_ORIGIN` / `OAUTH_REDIRECT_URI`
  (https) in production.
- This covers auth only. The old app's other ~200 endpoints still need
  rebuilding; add them to this service or a separate one.
