# Performia

A performance-sharing site. Users upload videos, which get published to a
YouTube channel, plus a real login/signup system backed by Supabase.

This project has **no npm dependencies** — it's a single Node.js server
(`server.js`) using only built-in modules, serving plain HTML/CSS/JS pages.

## 1. Requirements

- [Node.js](https://nodejs.org) 18 or newer (check with `node -v`)
- A code editor (VS Code, etc.)
- No `npm install` needed — there's nothing to install

## 2. Get the code

```
git clone <this-repo-url>
cd dance-rhythm
```

## 3. Create your `.env` file

Copy the example file:

```
copy .env.example .env        (Windows)
cp .env.example .env          (Mac/Linux)
```

Then fill in every value inside `.env` using the steps below. **Never commit
`.env` or share it in a public channel** — it holds live secrets. `.gitignore`
already excludes it from git.

---

### A. YouTube API key (read-only — powers the Explore feed)

1. Go to [Google Cloud Console](https://console.cloud.google.com).
2. Create a new project (top bar → project dropdown → **New Project**).
   Name it anything, e.g. `performia`.
3. **APIs & Services → Library** → search `YouTube Data API v3` → **Enable**.
4. **APIs & Services → Credentials → Create Credentials → API key**.
   Copy the key.
5. Click the key to edit it → under **API restrictions**, choose
   *Restrict key* → select **YouTube Data API v3** → Save.
   Leave **Application restrictions** as *None* (this key is called from the
   server, which sends no HTTP referrer — a referrer restriction would block it).

Put it in `.env`:

```
YOUTUBE_API_KEY=your_key_here
```

---

### B. YouTube OAuth (powers uploading videos to your channel)

Every video uploaded on the site goes to **one YouTube channel that you own**
— not each user's own channel. Use the Google account that owns that channel
for all of the steps below.

1. In the same Google Cloud project, go to
   **APIs & Services → OAuth consent screen**.
   - User type: **External** → Create
   - Fill in app name, your email as support/developer contact
   - **Scopes** → Add → find and add
     `https://www.googleapis.com/auth/youtube.upload`
   - **Test users** → add your own Google account email here.
     (Skip this and you'll get an "Access blocked" error later.)
2. **Credentials → Create Credentials → OAuth client ID**
   - Application type: **Web application**
   - **Authorized redirect URIs** → Add URI:
     ```
     http://localhost:3000/api/auth/callback/google
     ```
     Must match exactly — no trailing slash.
   - Leave "Authorized JavaScript origins" empty or put
     `http://localhost:3000` in it (not used by this flow, but Google
     requires the field to be non-empty if you touch it).
   - Copy the **Client ID** and **Client secret**.

Put them in `.env`:

```
YOUTUBE_CLIENT_ID=your_client_id
YOUTUBE_CLIENT_SECRET=your_client_secret
YOUTUBE_REDIRECT_URI=http://localhost:3000/api/auth/callback/google
```

3. **Get your refresh token (one-time, requires a running server — see
   section 5 first, then come back here):**
   - Start the server (`node server.js`).
   - Open `http://localhost:3000/api/auth/google` in your browser.
   - Sign in with the Google account added as a test user above.
   - Click through "Google hasn't verified this app" → **Advanced** →
     **Go to Performia (unsafe)** → **Continue**.
   - The page that loads shows a line like:
     ```
     YOUTUBE_REFRESH_TOKEN=1//0g...
     ```
   - Copy that whole line into `.env`, then restart the server.

**Known limits of this OAuth setup:**
- While the OAuth consent screen is in "Testing" mode, this refresh token
  expires every 7 days. Repeat step 3 to get a new one.
- Daily upload quota is shared across everyone using these keys — about
  6 uploads/day by default. Google can raise this after an API audit.

---

### C. Supabase (powers login/signup)

1. Go to [supabase.com](https://supabase.com) → sign in → **New project**.
   Name it, set a database password (save it somewhere), pick a region
   close to your users, and create the project (~2 minutes to provision).
2. In the project, go to **Project Settings → API**. Copy:
   - **Project URL**
   - **anon / public** key
3. Put them in `.env`:
   ```
   SUPABASE_URL=https://xxxxx.supabase.co
   SUPABASE_ANON_KEY=eyJhbGci...
   ```
4. **For local testing**, turn off email confirmation so accounts work
   immediately after signup: **Authentication → Providers → Email** →
   toggle **Confirm email** off → Save.
   (Turn this back on before a real public launch.)

---

### D. Full `.env` example

```
YOUTUBE_API_KEY=AIzaSy...
YOUTUBE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
YOUTUBE_CLIENT_SECRET=GOCSPX-...
YOUTUBE_REDIRECT_URI=http://localhost:3000/api/auth/callback/google
YOUTUBE_REFRESH_TOKEN=1//0g...

SUPABASE_URL=https://xxxxx.supabase.co
SUPABASE_ANON_KEY=eyJhbGci...

PORT=3000
```

## 4. Run the project

```
node server.js
```

You should see:

```
Performia is running at http://localhost:3000
```

Open `http://localhost:3000` in your browser.

If you get `EADDRINUSE: address already in use`, another process is already
using port 3000 — stop it first (or find and close the earlier `node
server.js` window), then run it again.

## 5. What works without every key filled in

| Feature | Needs |
|---|---|
| Static pages (home, tutorials, etc.) | nothing |
| Explore feed | `YOUTUBE_API_KEY` |
| Login / signup | `SUPABASE_URL`, `SUPABASE_ANON_KEY` |
| Upload → publish to YouTube | all four `YOUTUBE_*` values |

Missing a key doesn't crash the server — the specific feature that needs it
will show an error explaining what's missing.

## 6. Sharing this project with a teammate

Send them this repo (git) **plus your `.env` file contents separately** —
by DM/private chat, never through git or a public channel. `.env` is
gitignored on purpose since it holds live secrets; cloning the repo alone
will not include it.

If you want their uploads to land on the same YouTube channel as yours,
give them your actual `YOUTUBE_REFRESH_TOKEN` too — they don't need to
repeat the OAuth consent step in section B.3 themselves.
