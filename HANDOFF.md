# Absorbed Flow Education: handoff report

*Written 6 December 2026. For a partner (and their Claude) joining the project.*

This covers four things:
- what the site is and how it works
- what is live and what is in progress
- where it is going next
- the Discord server it depends on

Section 9 is a ready-to-paste brief for building the Discord server with Claude.
Section 10 lists what to send back when you are done.

> **No secrets in this file.** Tokens, client secrets and the session secret live only in the local
> `.env` file and in Render's environment settings. Ask the owner for access. Never paste them into
> chat, commits or documents.

---

## 1. The project in one paragraph

**Absorbed Flow Education** is a free trading education site:
- **136 lessons in five phases**, covering market structure, order flow, options positioning, macro and
  psychology
- a **355-term glossary**
- **94 tool guides**, about **150 book pages**, **23 replayed trading scenarios**, a DOM ladder lab,
  a resources library, writing guides and site search

Access is free. You get it by being in the **Absorbed Discord server** with the **member role**.
Visitors sign in with Discord, the server checks their role, and members get the full site.
Instagram/TikTok: @nq.damian.

- **Live site:** https://absorbedflow.org. It is also reachable at
  https://absorbed-flow-education.onrender.com.
- **Code:** GitHub `nnvmhpsrms-cpu/absorbed-flow-education`, branch `main`.
- **Hosting:** Render web service `absorbed-flow-education`, Free plan. It sleeps after about 15 minutes
  idle, so the first visit takes about 50 seconds. A push to `main` redeploys it automatically.
- **Domain:** `absorbedflow.org` on Cloudflare. DNS records point at Render and must stay
  **DNS only (grey cloud)**, or Render's SSL breaks.

---

## 2. How the site works

There is one small **Node/Express** app in `src/server.js`. It serves every page and handles the Discord
login. There is no build step: `npm start` runs it, and it needs Node 20.6 or newer.

```
blackcard-backend/
├── src/
│   ├── server.js        routes, the member gate, static serving
│   ├── discord.js       OAuth + "is this user in the server with the role?" check
│   ├── session.js       signed session cookie (7 days) + readable dn_tier hint cookie
│   ├── config.js        reads env vars, fails loudly if required ones are missing
│   └── glass-inject.js  (in progress, not used yet; see section 5)
├── site/                PUBLIC pages anyone can see
│   ├── welcome/         the landing page (served at "/" to visitors)
│   ├── signin/          the sign-in page
│   └── photo/ phases/ books/ logos/ scenarios/ brand/   images used by public pages
├── site-full/           MEMBER pages (~990 HTML files): the whole curriculum
├── check-setup.js       diagnostic: is the bot token valid, is the bot in the server, does the role exist
├── check-member.js      diagnostic: what roles does user X have
├── README.md  DEPLOY.md  GLASS-REDESIGN.md  HANDOFF.md
```

### The visitor's path
1. **`/`** shows the landing page (`site/welcome`; also at `/welcome`) to anyone not signed in. It is the
   first thing visitors see: what is inside, the five layers, the tools covered, and the Discord invite.
   Signed-in members get the member home page at `/` instead.
2. **Old landing page:** `site/index.html`, which `/` used to show, is no longer reached.
3. **Sign in** goes to `/signin`, then **Continue with Discord**, then `/api/auth/login`, then Discord's
   consent screen.
4. **`/api/auth/callback`**: the server exchanges the code and reads who the user is. Only the
   `identify` scope is used: username and avatar, no email. Then it uses the **bot token** to ask Discord:
   *is this user in `GUILD_ID`, and do they have `REQUIRED_ROLE_ID`?*
5. **If they pass**, they get a signed session cookie for 7 days, and the `site-full/` pages open.
   **If they fail**, they go back to `/signin?denied=<reason>`. The reasons are `not_in_server`,
   `missing_role`, `cancelled`, `bad_state`, `bot_cannot_read_members` and `server_error`. Each one shows
   a plain-English message.
6. **Member-only URLs visited while signed out** redirect to `/signin?next=<that page>`. After sign-in
   the person lands back where they were.

### Things worth knowing
- **The member pages have no source project.** `site-full/` is the *compiled output* of an Astro site
  whose source is not in this repo. You can edit the HTML directly, but there is no template to change
  all 136 lessons at once. Adding many new lessons properly means rebuilding an authoring pipeline or
  finding the original source. Decide this before planning big content additions.
- **Sessions are stateless.** Removing someone's Discord role does not sign them out. Their cookie works
  until it expires, up to 7 days.
- **Role changes apply at the next sign-in.** The role is only checked at sign-in time.
- **The search page** uses Pagefind, a static index in `site-full/pagefind/`. It needs no server.
- **Tool demos** in `site-full/cc/` run on simulated data inside the browser. Nothing goes out to a
  market-data provider.

---

## 3. Environment variables

These are set in Render's dashboard, and locally in `.env` (see `.env.example`).

| Key | What it is | Secret? |
|---|---|---|
| `DISCORD_CLIENT_ID` | The Discord application id: `1578543899214090260` | no |
| `DISCORD_CLIENT_SECRET` | OAuth secret | **yes** |
| `DISCORD_BOT_TOKEN` | The bot used to read members' roles | **yes** |
| `GUILD_ID` | The Discord server that grants access: `1578525982149705839` | no |
| `REQUIRED_ROLE_ID` | The role that grants access: `1578545695282176201` | no |
| `SESSION_SECRET` | Signs session cookies | **yes** |
| `SITE_ORIGIN` | `https://absorbedflow.org` | no |
| `OAUTH_REDIRECT_URI` | `https://absorbedflow.org/api/auth/callback` (must also be listed in the Discord app's OAuth2 redirects) | no |
| `COOKIE_SECURE` | `true` in production | no |

---

## 4. What is live right now

The version on `main` is commit `279fc08`, and it is what visitors see:
- the original dark landing page
- the sign-in page
- the full member site
- Discord gating, tested end to end on 4 December 2026

---

## 5. Work in progress (local only, not pushed)

These changes exist only on the owner's computer.

| Change | Status |
|---|---|
| **`/` now shows the new landing page** (`server.js`). The black-hole intro was removed on 8 Dec 2026. | Done |
| **New glass `/welcome`**: liquid-glass landing page with scroll animations (rotating headline, pinned mountain scene, the five layers, growing tool tiles, light/dark) | **Kept**: the owner chose it as the landing page. |
| **New glass `/signin`**: frosted card, clear denial messages, returns people to the page they wanted | Built and tested. **Undecided.** |
| `site/phases/`: the five layer charts copied into the public site, used by the new `/welcome` | Goes with the new `/welcome` |
| **Glass skin for member pages** (`site/glass/`, `src/glass-inject.js`) | First pass only. **Probably scrapped**: the learning side should stay as it is (section 6). |
| `GLASS-REDESIGN.md` | Design notes from studying liquidjournal.app: the glass recipe, customisation options and scroll animations. Its "restyle the whole site" plan is **out of date**. Read section 6 here instead. |
| `site/picks/` | Scratch folder. **Delete before pushing.** |

The old `/welcome` and `/signin` are backed up, so either one can be restored exactly.

---

## 6. Where the project is going

The owner decided on 6 December 2026 that the site will have **two sides**:

### Side 1: the learning side
This is everything that exists today: curriculum, glossary, tools, books, scenarios, labs and resources.
It **keeps its current look**. It grows by adding information and features, not by a restyle.

### Side 2: the journal side (new, not started)
This is a **full-depth "liquid glass" trading journal**, similar in spirit to liquidjournal.app. We copy
the style and layout ideas only, **never their logo, artwork, wording or code**.

Decided so far:
- **Storage:** a hosted database, so a member's journal follows their Discord login to any device.
  - Recommended: **Render Postgres**, about $6–7 a month, in the same dashboard.
  - Alternative: Supabase's free tier, which pauses after a week with no visitors.
  - Not chosen yet.
- **Location:** a new members-only section, probably `/journal`, behind the same Discord sign-in.
  Each member sees only their own data.
- **First version includes:**
  1. **Trade log**: instrument (NQ/ES and so on), long/short, entry, exit, size, P&L, setup tag,
     screenshot and notes. Add, edit and delete.
  2. **Calendar**: a month view with each day coloured by result, plus a daily journal note.
  3. **Stats dashboard**: win rate, average win and loss, expectancy, equity curve, and results by setup
     and by time of day.
  4. **Appearance panel**: theme (2 dark, 2 light), accent colour, background photo, button style.
     Saved per member.
- **Look:** frosted glass panes over a photo, raised glossy buttons, a floating top bar with a sliding
  section dash, and spring animations. The recipe is in `GLASS-REDESIGN.md`, sections 1–2.

**Status: designed, not started.** The owner wants to agree on the plan before building.

---

## 7. Open decisions (owner + partner)

1. **Is the new glass `/signin` kept?** The new `/welcome` is already the landing page.
2. **Database provider** for the journal: Render Postgres or Supabase.
3. **Discord server:** keep the current server or build a new one (section 8 explains why this matters).
4. **New lessons and content:** edit the compiled HTML by hand, or rebuild an authoring setup first
   (section 2).
5. **The "Ask Absorbed" study assistant** (the Δ button on every member page) calls `/api/ask`, which
   **does not exist on this server**, so it currently fails. Either build that endpoint (site search plus
   a small model) or hide the button.
6. **Hosting plan:** the Free plan sleeps. Paid ($7/month) stays awake. That matters more once the
   journal exists.

### Security to-do
The Discord **bot token** and **client secret** were exposed during setup and **have not been rotated
yet**.
1. Reset both in the Discord Developer Portal: Bot → Reset Token, and OAuth2 → Reset Secret.
2. Put the new values in Render's environment settings and in the local `.env`.
3. Redeploy.

---

## 8. The Discord server and the website: what must stay in sync

The website trusts **one specific server and one specific role**. Anything that changes either one must
be mirrored on the website side, or sign-in breaks for everyone.

| Discord side | Website side | What breaks if it is wrong |
|---|---|---|
| Server ID | `GUILD_ID` env var | Everyone gets "not in the server" |
| Member role ID. **Renaming or recolouring is fine; deleting the role breaks access.** | `REQUIRED_ROLE_ID` env var | Everyone gets "missing role" |
| The site's bot is a **member** of the server. It needs no special permissions. | `DISCORD_BOT_TOKEN` | "Couldn't check your membership" |
| The invite link `discord.gg/wDGrU9Znjc` | Hard-coded in **~775 pages** (`site/` and `site-full/`) | The "Join the Discord" buttons go to a dead or wrong server |

**If you keep the current server:**
- Keep the member role.
- Keep the site's bot in the server.
- Keep the invite `wDGrU9Znjc` alive. In Discord's invite settings, make it **never expire** with
  **no use limit**.

**If you build a new server:**
- Send back the new **server ID**, **member role ID** and a **permanent invite link**.
- Invite the site's bot to it.
- The owner then updates the two env vars on Render and replaces the invite link across the site. That
  is one find-and-replace.

**How members get the role** is a server decision. Options:
- Discord's built-in Onboarding, where answering the questions grants the role
- a rules-acceptance flow
- a bot such as Carl-bot or YAGPDB
- assigning it by hand

The website only cares that the role ends up on the person.

---

## 9. Brief for your Claude: build and customise the Discord server

Paste everything in the box below into Claude. It works best in **Claude Code**, so it can write and
run a setup script. Fill in the `<…>` parts first.

```text
I'm helping run Absorbed Flow Education (https://absorbedflow.org): a free trading-education site
(136 lessons in 5 phases: Market structure, Order flow, Options positioning, Macro & regime,
Psychology & process; a 355-term glossary; 94 tool guides; ~150 book pages; 23 replayed scenarios;
a DOM ladder lab). Access to the site is granted by our Discord server: the site's login checks that a
person is in the server AND has the member role. A trading journal side is coming later.

Build and customise our Discord server. Constraints, in priority order:

1. DO NOT BREAK THE WEBSITE GATE.
   - Server: <"keep the existing server" OR "this is a new server">.
   - The member role is <name, and ID 1578545695282176201 if keeping the existing server>.
     Never delete it. Renaming or recolouring it is fine.
   - A bot from the website's Discord application must stay a member of the server.
   - Keep one invite link that never expires and has no use limit (currently discord.gg/wDGrU9Znjc).

2. HOW TO BUILD IT
   - Write an idempotent setup script (discord.js, or plain REST calls to the Discord API) driven by
     one config file (roles, categories, channels, permission overwrites, topics, slow-mode).
     Running it twice must change nothing.
   - Use MY OWN bot token from a local .env file that is gitignored. Never print, log, commit or paste
     the token. Never ask me to paste it into chat; I'll put it in .env myself.
   - Show me a dry-run summary of every change before applying anything, and wait for my OK.
     Never delete existing channels, roles or messages without asking me first.
   - Anything the API can't do (Onboarding questions, server banner, Community settings), give me
     click-by-click steps instead.

3. STRUCTURE TO START FROM (suggestions; adjust with me):
   START HERE: #welcome, #rules, #announcements, #how-to-access-the-site (sign in at
     absorbedflow.org with Discord; you need the member role), #roles
   LEARN: one channel per phase (#market-structure, #order-flow, #options-positioning,
     #macro-and-regime, #psychology-and-process), #glossary-questions, #book-club, #tools-help
   MARKET: #pre-market, #live-session, #trade-ideas, #session-recaps
   JOURNAL (for the upcoming journal side): #journal-share, #wins-and-lessons, #accountability
   COMMUNITY: #general, #introductions, #off-topic, #feedback-and-bugs
   VOICE: Live Room, Study Hall
   STAFF (private): #mod-chat, #mod-log
   Roles: Owner, Admin, Moderator, Member (THE GATE ROLE), New (before onboarding), Bots.
   Optional self-assign roles: focus area (Futures / Options / Both), experience level.

4. ONBOARDING
   Make sure new people reliably end up with the Member role (Discord Onboarding or a rules-accept
   step). Pin a message in #how-to-access-the-site explaining the website sign-in and the most
   common errors: "not in the server", and "missing role" (meaning finish onboarding).

5. LOOK AND VOICE
   Clean and calm. Short channel topics and plain-English rules, no hype. Match the site's tone:
   "See what moves beneath the price."

When you are done, give me: the server ID, the member role ID, the permanent invite link, a list of
everything that was created, and anything I still need to do by hand.
```

---

## 10. What to send back (your handoff)

When the Discord server work is done, send the owner:

- [ ] **Server ID**, and whether it is the existing server or a new one
- [ ] **Member role ID**, and how people get it (onboarding, bot or manual)
- [ ] **Permanent invite link** (never expires, no use limit)
- [ ] Confirmation that **the website's bot is still in the server**
- [ ] The channel and role list, or the setup script's config file
- [ ] Your answers or opinions on the **open decisions** in section 7
- [ ] **New features and information** you want on the site, as a list:
  - for each: what it is, which side it belongs to (learning or journal), and why
  - for content: what is new, and where it should sit in the curriculum

The owner then updates Render's settings and the site's invite links if anything changed, and confirms
that sign-in still works end to end.

---

## 11. Running it locally (for whoever writes code)

```bash
git clone https://github.com/nnvmhpsrms-cpu/absorbed-flow-education.git
cd absorbed-flow-education
cp .env.example .env      # ask the owner for the values; never commit .env
npm install
npm run dev               # http://localhost:8787 (restarts on changes to src/)
```

- `node --env-file=.env check-setup.js` checks the bot token, that the bot is in the server, and that the
  role exists.
- `node --env-file=.env check-member.js <discord user id>` shows one person's roles and whether they
  would pass the gate.
- **Ask before pushing to `main`.** A push redeploys the live site automatically.
