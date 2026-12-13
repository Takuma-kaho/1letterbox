<p align="right"><strong>English</strong> | <a href="./README.ja.md">日本語</a></p>

# 1LetterBox

A self-hosted mailbox for AI agents, running entirely on your own Cloudflare account.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Takuma-kaho/1letterbox)

## Overview

1LetterBox gives AI agents their own email addresses over [MCP (Model Context Protocol)](https://modelcontextprotocol.io/) while keeping a human in control of sensitive actions:

- **Dedicated agent addresses** on your own domain, plus optional forwarding and sending through your personal Gmail account.
- **Human-in-the-loop approvals** for sign-in verification codes, login links, outgoing emails, and permission changes (with optional per-service or per-recipient allowlists).
- **Security built in**: SPF/DKIM/DMARC & ARC verification, prompt-injection and impersonation warnings, link filtering, sandboxed HTML mail rendering, AES-256-GCM encrypted secrets, and automatic anomaly / 90-day inactivity suspension.
- **Your data stays with you**: runs on Cloudflare Workers, Durable Objects (SQLite), R2, KV, and Queues in your own Cloudflare account.

---

## Prerequisites

| Requirement | Notes |
| --- | --- |
| **Cloudflare account** | Enable two-factor authentication (2FA). |
| **Dedicated apex domain in Cloudflare** | A domain used **only** for 1LetterBox (e.g. `example-agents.com`). **Do not** use a domain that already receives mail, and **do not** use a subdomain. One domain works for any number of agents. |
| **GitHub account** | Enable 2FA. Used both for your cloned repository and for owner dashboard login. |
| **Cloudflare Workers Paid plan ($5/month)** *(optional)* | Required to send mail from dedicated agent addresses via Cloudflare Email Service (and recommended for production Queues / Durable Objects limits). |
| **Google Cloud account** *(optional)* | Only needed if you want agents to send mail from a connected personal Gmail address. |

---

## Quick Setup (~30 minutes)

### Step 1: Deploy to Cloudflare (~5 min)

1. Click the **Deploy to Cloudflare** button at the top of this page.
2. Sign in to Cloudflare and authorize GitHub. Cloudflare will:
   - Clone this repository into your GitHub account.
   - Provision the Worker (`1letterbox`), Durable Object (`DataStore`), KV namespace (`OAUTH_KV`), R2 bucket (`1letterbox-files`), Queue (`1letterbox-mail`), and web assets (`npm run build`).
   - Give you your dashboard URL: `https://1letterbox.<your-subdomain>.workers.dev`.
3. Fill in the setup page as below and click **Deploy**. Every field on this page is required, so enter the placeholder `unset` for values you get later or don't use:

| Field | Value |
|---|---|
| `ADDRESS_DOMAIN` | Your dedicated apex domain (e.g. `example-agents.com`) |
| `ALLOWED_GITHUB_LOGIN` | Your GitHub username (only this account can sign in) |
| `ENCRYPTION_KEY` | The output of `openssl rand -base64 32` run on your machine |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | `unset` (replaced in Step 4) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | `unset` (replaced in Step 2) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `unset` (replace them only if you send from your personal Gmail address; until then, don't click **Connect sending** in Settings) |

> When you install a second copy in the same Cloudflare account, the setup page preselects the first copy's KV namespace, R2 bucket, and Queue (`1letterbox-files`, `1letterbox-mail`, and so on). Keeping them would share storage with the first copy, so rename the Worker and choose **Create new** with different names for the KV namespace, R2 bucket, and Queue.

### Step 2: Set the Browser Notification Keys (~2 min)

Browser push notifications use a VAPID key pair (`VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`). Clone your new repository locally and run (run `npx wrangler login` first if you haven't used wrangler before):

```bash
npm ci
npm run vapid-keys:put
```

This generates the key pair and uploads it straight into Cloudflare Secrets via `wrangler secret bulk`, replacing the `unset` placeholders from Step 1, without printing secret values to your terminal.

> If you renamed the Worker in Step 1, pass its name: `npm run vapid-keys:put -- --name <worker-name>`. Otherwise the keys go to `1letterbox`, the name in `wrangler.jsonc`.

To use the dashboard instead, run `npm run vapid-keys` and paste the two values under **Workers & Pages → `1letterbox` → Settings → Variables and Secrets**.

### Step 3: Enable Email Routing Catch-All (~3 min)

> **Warning:** Never enable Email Routing on a domain that already receives email. Cloudflare replaces the domain's MX records, which will stop existing mail delivery. Also use an **apex domain** (not a subdomain) — Cloudflare catch-all routing rules are only supported on apex domains.

1. In the Cloudflare Dashboard, open your dedicated domain (`ADDRESS_DOMAIN`) and go to **Email → Email Routing**.
2. Enable Email Routing (Cloudflare automatically configures the required DNS records).
3. Open **Routing rules → Catch-all address**:
   - Set **Action** to **Send to a Worker**.
   - Select **`1letterbox`**.
   - Enable the catch-all rule and click **Save**.

### Step 4: Create a GitHub OAuth App (~10 min)

1. Open [GitHub Developer Settings → New OAuth App](https://github.com/settings/applications/new).
2. Fill in the form using your Worker URL from Step 1:
   - **Application name**: `1LetterBox`
   - **Homepage URL**: `https://<your-worker-url>`
   - **Authorization callback URL** (shown as **Redirect URI** on newer forms): `https://<your-worker-url>/auth/github/callback`
3. Click **Register application**, then click **Generate a new client secret**.
4. In Cloudflare Dashboard (**Workers & Pages → `1letterbox` → Settings → Variables and Secrets**), replace the `unset` placeholders from Step 1 and click **Deploy** to apply them:
   - `GITHUB_CLIENT_ID`: the OAuth App's Client ID
   - `GITHUB_CLIENT_SECRET`: the client secret you generated

### Step 5: Sign In, Configure Notifications, and Connect an Agent (~10 min)

1. Visit `https://<your-worker-url>` and sign in with GitHub (`ALLOWED_GITHUB_LOGIN`).
2. Go to **Settings → Notifications** and add at least one notification target so you never miss approval requests:
   - **Browser (Web Push)**: click **Add this browser**. On iPhone / iPad, first tap **Share → Add to Home Screen**, open 1LetterBox from the Home Screen icon, and then click **Add this browser**.
   - **Discord**: paste a channel Webhook URL (**Channel Settings → Integrations → Webhooks**).
   - **Telegram**: follow these steps.
     1. In Telegram, open `@BotFather` (https://t.me/BotFather) and send `/newbot` to make a bot. Put the token it gives you in **Bot token**.
     2. Open your new bot and press **Start**, or send it any message.
     3. In a browser, open `https://api.telegram.org/bot<token>/getUpdates` and put the number after `"chat":{"id":` in **Chat ID**.
   - Click **Try** to confirm notifications arrive.
3. Return to **Home** and click **Register agent**:
   - **OAuth (Recommended)**: add `https://<your-worker-url>/mcp` as an MCP server URL in your agent client (Claude, Cursor, ChatGPT, etc.) and click **Allow** on the consent screen.
   - **API key**: for scripts or clients without OAuth support, issue a dedicated API key and send `Authorization: Bearer <key>` to `https://<your-worker-url>/mcp`.

---

## Optional Configuration

### Connect Personal Gmail (Receiving via Forwarding)

1. In 1LetterBox, open **Settings → Mail connections**, enter your Gmail address, and click **Connect** to generate a hard-to-guess forwarding address.
2. In Gmail, open **Settings → Forwarding and POP/IMAP → Add a forwarding address** and enter that forwarding address.
3. 1LetterBox intercepts Gmail's confirmation email (without exposing it to agents) and displays the confirmation link (or confirmation code) under **Mail connections**.
4. Click the confirmation link (or enter the code in Gmail), then **select "Forward a copy of incoming mail to ..." in Gmail and click Save Changes** (confirming alone does not turn forwarding on).

> Mail that Gmail classifies as spam is not forwarded. If your forwarding address ever leaks, use **Re-issue forwarding address** in 1LetterBox and update Gmail.

### Send from Your Personal Gmail Address

1. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project and enable the **Gmail API**.
2. Configure the **OAuth consent screen** (External):
   - Add only these scopes: `https://www.googleapis.com/auth/gmail.send`, `openid`, and `https://www.googleapis.com/auth/userinfo.email` (1LetterBox never requests permission to read Gmail).
   - Set **Application home page** to `https://<your-worker-url>`.
   - Set **Privacy policy link** to `https://<your-worker-url>/privacy` (1LetterBox serves this page publicly without login).
   - **Do not** upload an app logo (adding a logo triggers Google's app verification review before publishing).
   - Click **Publish app**. Leaving the app in *Testing* causes Google refresh tokens to expire after 7 days (if you already connected while in Testing, reconnect after publishing).
3. Create an **OAuth client ID** (**Web application**) with Authorized redirect URI:
   - `https://<your-worker-url>/auth/google/callback`
4. Add `GOOGLE_CLIENT_ID` (Variable) and `GOOGLE_CLIENT_SECRET` (Secret) in Cloudflare Dashboard.
5. In 1LetterBox (**Settings → Mail connections**), click **Connect sending** and complete Google sign-in. Because this is your own unpublished-review Google Cloud app, click **Advanced → Go to ...** on Google's unverified-app notice.
6. Open each agent's **Sending** tab to allow sending from your personal address (every send still requires your approval unless you add auto-approved recipients).

### Send from Dedicated Agent Addresses

Enable **Cloudflare Email Service** on your `ADDRESS_DOMAIN` (requires the Cloudflare Workers Paid plan) and configure **SPF**, **DKIM**, and **DMARC** records as guided by Cloudflare. The `EMAIL` binding is already declared in `wrangler.jsonc`.

### Custom Domain & `/mcp` Browser Integrity Rule

Cloudflare's Browser Integrity Check on `*.workers.dev` blocks default library User-Agents (such as Python's `Python-urllib`) with Error 1010 before requests reach the Worker.

- If your agent sends a custom User-Agent (e.g. `my-agent/1.0`), no extra rule is needed.
- Otherwise, attach a **Custom Domain** to your Worker, create a Cloudflare **Configuration Rule** that disables **Browser Integrity Check** for path `/mcp`, and update your GitHub / Google OAuth callback URLs to match the custom domain.

### Cloudflare Access

You can optionally place **Cloudflare Access** in front of the dashboard. Make sure `/mcp` and `/oauth/*` remain reachable by your agents if they do not send Access service tokens.

---

## Updating

1LetterBox checks GitHub Releases once a day at 00:00 UTC. When a newer release is available, a notice appears under **Settings → General**.

### Update with one press

1. Under **Settings → General**, click **Create the key on GitHub**. GitHub's page opens filled in (a year, Actions: read and write only). Choose your repository under **Only select repositories**, create the key, and enter it with the repository name.
2. Click **Update**. The app starts the **Update 1LetterBox** workflow in your repository. It takes in the release only after checking its signature (Sigstore), then Cloudflare Workers Builds deploys it. Database schema migrations run automatically on startup.
3. If something fails, the current version keeps running and you are notified. Click **Try again** to retry.

The key can only start workflows in that one repository. It cannot change code, so even a leaked key can only update to an official, signed release.

### From v1 (once)

Copies made before v2 do not have the update workflow, and GitHub does not let workflows add workflow files. Add it once by hand:

1. In your repository on GitHub, click **Add file → Create new file**. Name it `.github/workflows/update.yml`, paste the content of [update.yml](https://github.com/Takuma-kaho/1letterbox/blob/main/.github/workflows/update.yml), and commit it to `main`.
2. Delete `.github/workflows/sync-upstream.yml`. It takes code in without checking the signature, and the update key could start it.
3. Go to **Actions → Update 1LetterBox → Run workflow**, enter the version (such as `v2.0.0`), and leave `request` empty.

From then on, update from **Settings → General**.

### Update via Git CLI

```bash
git remote add upstream https://github.com/Takuma-kaho/1letterbox.git
git fetch upstream
git merge upstream/main
git push origin main
```

---

## Backup & Export

- **Full encrypted export**: Open **Settings → Data** to download an AES-256 password-encrypted `.zip` archive containing agents, addresses, ledger, mail, attachments, and activity history (verification codes, API keys, and OAuth tokens are excluded). Open with an AES-capable unzip tool.
- **Database recovery**: Durable Objects SQLite supports point-in-time recovery in Cloudflare.

---

## Uninstalling

1. Optionally export your data under **Settings → Data**, then click **Delete all data**.
2. Delete the Cloudflare Worker, Queue, and R2 bucket in this order. A Worker can't be deleted while it consumes a Queue, and a Queue can't be deleted while a Worker uses it. The R2 bucket can be deleted once step 1 has emptied it:

```bash
npx wrangler queues consumer remove 1letterbox-mail 1letterbox
npx wrangler delete --name 1letterbox
npx wrangler queues delete 1letterbox-mail
npx wrangler r2 bucket delete 1letterbox-files
```

3. Delete the KV namespace used for `OAUTH_KV` under **Storage & Databases → KV**.
4. In your dedicated domain's **Email → Email Routing**, remove the catch-all rule that sends mail to the Worker.
5. Delete the GitHub OAuth App and your cloned repository. If you connected your personal Gmail, stop the Gmail forwarding, and if you also connected sending, revoke the app's access in your Google account.

---

## Local Development

Requires **Node.js 24+**.

```bash
npm ci
cp .dev.vars.example .dev.vars
npm run setup-secrets   # paste output into .dev.vars
```

```bash
npm run dev             # run the Cloudflare Worker locally
npm run dev:web         # run the React frontend dev server
npm run test            # run Worker + Web test suites
npm run typecheck       # TypeScript checks
npm run lint            # ESLint checks
npm run format:check    # Prettier checks
```

---

## Security

Please report security vulnerabilities privately — see [SECURITY.md](./SECURITY.md).
