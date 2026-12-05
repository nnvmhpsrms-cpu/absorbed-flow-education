# Deploying Absorbed Flow Education

This folder is a self-contained web service: a small Node/Express app (`src/`) that
serves the public pages (`site/`), the member pages (`site-full/`), the sign-in page,
and the Discord login/role check. There is **no build step** — `npm start` runs it.

Access rule it enforces: a visitor must be a member of your Discord server **and** hold
the required role. Everything else (the curriculum, glossary, tools, etc.) sits behind
that gate.

---

## What you need before deploying

- A **GitHub account** (to host the code).
- A **host that runs Node** — Render, Railway, or Fly.io. A static-only host (plain
  GitHub Pages, Netlify drop) will **not** work, because the login runs on the server.
- Your **Discord app credentials** — the same values in your local `.env`
  (client id, client secret, bot token, server id, role id). See `.env.example` for the
  full list.

> ⚠️ Never commit `.env`. It is already listed in `.gitignore`. Secrets go in the host's
> dashboard instead (Step 2).

---

## Step 1 — Push to GitHub

From inside this folder:

```bash
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

(Create the empty repo first at github.com → New repository. The initial commit is
already made for you.)

Set your own identity if you want commits under your GitHub account:

```bash
git config user.name "Your Name"
git config user.email "you@example.com"
```

---

## Step 2 — Create the web service (Render shown; others are the same idea)

1. render.com → **New → Web Service** → connect your GitHub repo.
2. **Root Directory:** leave blank (this folder *is* the repo root).
3. **Build Command:** `npm install`
4. **Start Command:** `npm start`
5. **Environment:** Node (version 20 or newer — the app uses built-in `fetch` and
   `--env-file`, which need Node 20.6+).
6. Add these **environment variables** (values from your local `.env`):

   | Key                    | Value                                             |
   | ---------------------- | ------------------------------------------------- |
   | `DISCORD_CLIENT_ID`    | your application id                               |
   | `DISCORD_CLIENT_SECRET`| your OAuth2 client secret                         |
   | `DISCORD_BOT_TOKEN`    | your bot token                                    |
   | `GUILD_ID`             | your server id                                    |
   | `REQUIRED_ROLE_ID`     | the role members must have                        |
   | `SESSION_SECRET`       | a long random hex string (`openssl rand -hex 32`) |
   | `COOKIE_SECURE`        | `true`                                            |

   **Do not set `PORT`** — the host assigns it and the app reads it automatically.

7. Deploy. You'll get a URL like `https://absorbed.onrender.com`.

---

## Step 3 — Point the app and Discord at that URL

Login will fail until the redirect URL matches on both sides.

1. Add two more environment variables on the host and redeploy
   (replace with your real URL):

   | Key                  | Value                                               |
   | -------------------- | --------------------------------------------------- |
   | `SITE_ORIGIN`        | `https://absorbed.onrender.com`                     |
   | `OAUTH_REDIRECT_URI` | `https://absorbed.onrender.com/api/auth/callback`   |

2. In the **Discord Developer Portal → your app → OAuth2 → Redirects**, add that exact
   callback URL (`https://absorbed.onrender.com/api/auth/callback`) and **save**. It must
   match `OAUTH_REDIRECT_URI` character-for-character.

---

## Step 4 — Test

Open your live URL and click **Continue with Discord**. You should be bounced to Discord,
then back, and let in only if you're in the server with the required role. Watch the host
logs for `[auth] ALLOWED` / `[auth] DENIED` lines.

---

## Adding a custom domain later

1. Add the domain in your host's dashboard and follow its DNS instructions.
2. Change `SITE_ORIGIN` and `OAUTH_REDIRECT_URI` to the new `https://yourdomain` values and
   redeploy.
3. Add the new `https://yourdomain/api/auth/callback` to the Discord redirect list.

---

## Running it locally (for reference)

```bash
npm install
cp .env.example .env   # then fill in your real values
npm run dev            # http://localhost:8787
```
