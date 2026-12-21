<p align="right"><strong>English</strong> | <a href="./README.ja.md">日本語</a></p>

<p align="center">
  <img src="./docs/assets/1letterbox-banner.png" alt="1LetterBox" width="100%">
</p>

<h1 align="center">A mailbox for every AI agent.</h1>

<p align="center">
  Give each agent its own address and decide which emails it can read.<br>
  Review messages to new recipients before your agents send them.<br>
  Self-host 1LetterBox on your own Cloudflare account.
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/Takuma-kaho/1letterbox"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>
</p>

> “Please send Newco a quote request. Let me know when they reply.”

Ask Grok to do this and a request for your approval appears on the home screen. These screenshots show the app with sample data.

![Home showing Grok's request to send an email and Muse's request for a verification code](./docs/assets/home-en.png)

<details>
<summary>See Newco’s reply in the inbox</summary>

Newco suggests two meeting times. Just above the message, you can see that Grok is the only agent allowed to read it.

![Newco's reply in the inbox with Grok listed as the only agent that can read it](./docs/assets/mail-en.png)

</details>

## Overview

1LetterBox connects to AI agents through [MCP (Model Context Protocol)](https://modelcontextprotocol.io/).

- **Dedicated agent addresses** on your own domain, plus optional forwarding and sending through your personal Gmail account.
- **Approvals** are required by default for new recipients and agent requests to expand permissions. When the sender is verified and the message raises no warnings, agents can sometimes reply from a dedicated address or retrieve a code sent to their own unshared address without asking first.
- **Security built in**: SPF/DKIM/DMARC & ARC verification, prompt-injection and impersonation warnings, link filtering, sandboxed HTML mail rendering, AES-256-GCM encrypted secrets, and automatic anomaly / 90-day inactivity suspension.
- **Self-hosting** on Cloudflare Workers, Durable Objects (SQLite), R2, KV, and Queues in your own Cloudflare account.

---

## Prerequisites

| Requirement | Notes |
| --- | --- |
| **Cloudflare account** | Enable two-factor authentication (2FA) and [R2](https://developers.cloudflare.com/r2/get-started/) for original messages and attachments. |
| **Local tools** | Git, [Node.js 24+](https://nodejs.org/en/download) with npm, and OpenSSL. |
| **Dedicated apex domain in Cloudflare** | A domain used **only** for 1LetterBox (e.g. `example-agents.com`). **Do not** use a domain that already receives mail, and **do not** use a subdomain. One domain works for any number of agents. |
| **GitHub account** | Enable 2FA. Used both for your cloned repository and for owner dashboard login. |
| **Cloudflare Workers Paid plan** *(optional)* | Required to send from dedicated addresses to arbitrary recipients. The free plan only allows sending to destination addresses verified in your Cloudflare account. See [pricing and limits](https://developers.cloudflare.com/email-service/platform/pricing/). |
| **Google Cloud account** *(optional)* | Only needed if you want agents to send mail from a connected personal Gmail address. |

---

## Quick Setup (~30 minutes)

### Step 1: Deploy to Cloudflare (~5 min)

1. Click the **Deploy to Cloudflare** button at the top of this page.
2. Sign in to Cloudflare and authorize GitHub. Check the name of the copy to create in your GitHub account and the Worker name (default `1letterbox`). We recommend keeping your copy private.
3. Enter the values below. Use `unset` for fields you will configure later or leave unused. Store sensitive values as **Secrets** and keep them out of GitHub.

| Field | Value |
|---|---|
| `ADDRESS_DOMAIN` | Your dedicated apex domain (e.g. `example-agents.com`) |
| `ALLOWED_GITHUB_LOGIN` | Your GitHub username (only this account can sign in) |
| `ENCRYPTION_KEY` | The output of `openssl rand -base64 32` run on your machine |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | `unset` (replaced in Step 4) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | `unset` (replaced in Step 2) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `unset` (replace them only if you send from your personal Gmail address; until then, don't click **Connect sending** in Settings) |

> **Installing multiple copies?** Use a different Worker name and create a separate KV namespace, R2 bucket, and Queue for each copy. Sharing them can mix data and affect other installations during removal.

4. Click **Deploy**. Cloudflare creates your GitHub copy and provisions the Worker, Durable Object (`DataStore`), KV namespace (`OAUTH_KV`), R2 bucket (`1letterbox-files`), and Queue (`1letterbox-mail`). If the build fails, check that the build command is `npm run build` and Node.js is 24 or newer.
5. Save the URL of your copy and the dashboard URL (for example, `https://1letterbox.example.workers.dev`). In the steps below, `<worker-host>` is the hostname without `https://`. Substitute your Worker name throughout if you changed it.

Keep a secure copy of `ENCRYPTION_KEY`. Replacing it later will prevent the app from decrypting previously stored data.

### Step 2: Set the Browser Notification Keys (~2 min)

Clone **your copy** from Step 1. Replace `OWNER` and `REPO` with your GitHub username and the name of the copy.

```bash
git clone https://github.com/OWNER/REPO.git
cd REPO
npm ci
npx wrangler login
npx wrangler whoami
```

Confirm that you are using the Cloudflare account from Step 1, then set the browser notification (Web Push) keys.

```bash
npm run vapid-keys:put
```

This generates the key pair and uploads it straight into Cloudflare Secrets via `wrangler secret bulk`, replacing the `unset` placeholders from Step 1, without printing secret values to your terminal.

> If you renamed the Worker in Step 1, pass its name: `npm run vapid-keys:put -- --name <worker-name>`. Otherwise the keys go to `1letterbox`, the name in `wrangler.jsonc`.

To use the dashboard instead, run `npm run vapid-keys` and paste the two values under **Workers & Pages → `1letterbox` → Settings → Variables and Secrets**.

### Step 3: Enable Email Routing Catch-All (~3 min)

> **Use a dedicated apex domain.** If it already has MX records for another mail service, stop and choose another domain. Removing those records can interrupt existing mail delivery. See [Cloudflare routing setup](https://developers.cloudflare.com/email-service/get-started/route-emails/).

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
   - **Homepage URL**: `https://<worker-host>`
   - **Authorization callback URL** (shown as **Redirect URI** on newer forms): `https://<worker-host>/auth/github/callback`
3. Click **Register application**, then click **Generate a new client secret**.
4. In Cloudflare Dashboard (**Workers & Pages → `1letterbox` → Settings → Variables and Secrets**), replace the `unset` placeholders from Step 1 and click **Deploy** to apply them:
   - `GITHUB_CLIENT_ID`: the OAuth App's Client ID
   - `GITHUB_CLIENT_SECRET`: the client secret you generated (Secret)
5. For future deployments, edit your copy’s `wrangler.jsonc` on GitHub. Under `vars`, set `GITHUB_CLIENT_ID` to the actual **Client ID**, check `ADDRESS_DOMAIN` and `ALLOWED_GITHUB_LOGIN`, then commit the changes to `main`. [Wrangler deploys values from its configuration file](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth). **Keep the client secret out of this file.**

### Step 5: Sign In, Configure Notifications, and Connect an Agent (~10 min)

1. Visit `https://<worker-host>` and sign in with GitHub (`ALLOWED_GITHUB_LOGIN`).
2. Go to **Settings → Notifications** and add at least one notification target so you never miss approval requests:
   - **Browser (Web Push)**: click **Add this browser**. On iPhone / iPad, first tap **Share → Add to Home Screen**, open 1LetterBox from the Home Screen icon, and then click **Add this browser**.
   - **Discord**: paste a channel Webhook URL (**Channel Settings → Integrations → Webhooks**).
   - **Telegram**: follow these steps.
     1. In Telegram, open `@BotFather` (https://t.me/BotFather) and send `/newbot` to make a bot. Put the token it gives you in **Bot token**.
     2. Open your new bot and press **Start**, or send it any message.
     3. Find `message.chat.id` for your message in the bot’s [getUpdates](https://core.telegram.org/bots/api#getupdates) response and enter it in **Chat ID**. Keep URLs containing the bot token out of browser history and shared logs.
   - Click **Try** for the notification target and confirm delivery.
3. Return to **Home** and click **Register agent**:
   - **OAuth (Recommended)**: add `https://<worker-host>/mcp` as an MCP server URL in your agent client (Claude, Cursor, ChatGPT, etc.) and click **Allow** on the consent screen.
   - **API key**: for scripts or clients without OAuth support, issue a dedicated API key and send `Authorization: Bearer <key>` to `https://<worker-host>/mcp`.
4. Ask your agent to “Check my 1LetterBox permissions with `get_my_permissions` and create one test address with `create_address`.” Find it under **Home → agent name → Addresses**. Send a test message from another account and check **Mail → Inbox** for delivery.

<details>
<summary>Find your Telegram chat ID in a terminal (Bash or Zsh)</summary>

Send a direct message to your bot and run the block below. When prompted, paste the bot token and press Enter. Input stays hidden. Match the displayed sender to your account.

```bash
(
  printf 'Bot token: '
  read -rs token
  printf '\n'
  printf '%s' "$token" | node -e '
    const token = require("node:fs").readFileSync(0, "utf8").trim()
    fetch("https://api.telegram.org/bot" + token + "/getUpdates")
      .then(response => response.json())
      .then(data => {
        if (!data.ok) throw new Error()
        for (const {message} of data.result) {
          const chat = message?.chat
          if (chat?.type === "private") console.log(chat.username ?? chat.first_name, chat.id)
        }
      })
      .catch(() => console.error("Could not retrieve updates. Check the bot token."))
  '
)
```

</details>

---

## Optional Configuration

### Connect Personal Gmail (Receiving via Forwarding)

> **Before enabling forwarding** — Connecting Gmail for the first time grants all connected agents read access to forwarded mail. Newly registered agents also receive this permission. After Step 1, review **Home → agent name → Read scope** and remove unwanted access before turning on forwarding. Repeat this check when you add an agent. Sending from Gmail needs separate permission.

1. In 1LetterBox, open **Settings → Integrations**, choose **Add Gmail account** or **+**, enter your Gmail address, and click **Connect** to generate a hard-to-guess forwarding address.
2. In [Gmail](https://support.google.com/mail/answer/10957), open **Settings → Forwarding and POP/IMAP → Add a forwarding address** and enter that forwarding address.
3. 1LetterBox intercepts Gmail's confirmation email (without exposing it to agents) and displays the confirmation link (or confirmation code) under **Integrations**.
4. Click the confirmation link (or enter the code in Gmail), then **select "Forward a copy of incoming mail to ..." in Gmail and click Save Changes** (confirming alone does not turn forwarding on).

> Mail that Gmail classifies as spam is not forwarded. If your forwarding address ever leaks, use **Re-issue forwarding address** in 1LetterBox and update Gmail.

### Send from Your Personal Gmail Address

First connect Gmail as described above. Use the same Google account when authorizing sending.

1. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project and enable the **Gmail API**.
2. Configure the **OAuth consent screen** (External):
   - Add only these scopes: `https://www.googleapis.com/auth/gmail.send`, `openid`, and `https://www.googleapis.com/auth/userinfo.email` (1LetterBox never requests permission to read Gmail).
   - Set **Application home page** to `https://<worker-host>`.
   - Set **Privacy policy link** to `https://<worker-host>/privacy` (1LetterBox serves this page publicly without login).
   - You can skip the logo. For ongoing use, publish the app. [Refresh tokens issued in Testing expire after seven days](https://developers.google.com/identity/protocols/oauth2#expiration) for these scopes, so reconnect after publishing.
3. Create an **OAuth client ID** (**Web application**) with Authorized redirect URI:
   - `https://<worker-host>/auth/google/callback`
4. On GitHub, update `GOOGLE_CLIENT_ID` under `vars` in your copy’s `wrangler.jsonc` and commit to `main`. Set `GOOGLE_CLIENT_SECRET` as a Worker Secret in Cloudflare. Confirm that both changes are deployed.
5. Open **Settings → Integrations → Connect sending**. If Google shows an unverified app warning, continue only if you recognize the app you created and the requested permissions match the scopes above.
6. Open each agent's **Sending** tab to allow sending from your personal address (every send still requires your approval unless you add auto-approved recipients).

### Send from Dedicated Agent Addresses

Follow [Cloudflare Email Service setup](https://developers.cloudflare.com/email-service/get-started/send-emails/) for your dedicated domain (`ADDRESS_DOMAIN`), including SPF, DKIM, and DMARC. The `EMAIL` binding is already in `wrangler.jsonc`. On the free plan you can send only to destination addresses verified in your account.

### Custom Domain & `/mcp` Browser Integrity Rule

Cloudflare’s Browser Integrity Check on `*.workers.dev` can block default library User-Agents (such as Python's `Python-urllib`) with Error 1010 before requests reach the Worker.

- If your agent sends a custom User-Agent (e.g. `my-agent/1.0`), no extra rule is needed.
- Otherwise, attach a **Custom Domain** to your Worker, create a Cloudflare **Configuration Rule** that disables **Browser Integrity Check** for path `/mcp`, and update your GitHub / Google OAuth callback URLs to match the custom domain.

### Cloudflare Access

If you protect the dashboard with Cloudflare Access, test that agents can reach `/mcp`. For OAuth, also test the client's discovery URLs under `/.well-known/`, `/oauth/register`, `/oauth/token`, and the browser sign-in and consent flow. Limit exceptions to the paths you need and keep the dashboard and `/api/` protected.

---

## Updating

1LetterBox checks GitHub Releases once a day at 00:00 UTC. When a newer release is available, a notice appears under **Settings → General**.

### Update from the dashboard

Export your data first and check the [release notes](https://github.com/Takuma-kaho/1letterbox/releases) for migrations and workflow changes. Enable GitHub Actions in your copy and make sure Cloudflare Workers Builds automatically deploys changes to `main`. Save custom changes on a separate branch as well.

1. In **Settings → General**, enter your copy’s name (`OWNER/REPO`) and click **Create the key on GitHub**. Under **Only select repositories**, choose only your copy. Grant only **Actions: read and write** beyond the required permissions. We recommend an expiry of one year or less. Save the key in the dashboard.
2. Click **Update**. The **Update 1LetterBox** workflow checks the official release signature (Sigstore) and verifies the code against the signed manifest before merging into `main`. Your copy’s `.github/workflows/` files are preserved.
3. Once Cloudflare deploys the build, confirm the version under **Settings → General**. If it fails, check GitHub Actions and then Workers Builds. Fix the cause and click **Try again**.

> This key also permits [other Actions operations](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens). If exposed, revoke it immediately on GitHub, review workflow runs and replace the key.

### From v1 (once)

Add the missing update workflow to your v1 copy once.

1. In your repository on GitHub, click **Add file → Create new file**. Name it `.github/workflows/update.yml`, paste the content of [update.yml](https://github.com/Takuma-kaho/1letterbox/blob/main/.github/workflows/update.yml), and commit it to `main`.
2. Delete `.github/workflows/sync-upstream.yml` if present. It takes code in without checking the signature, and the update key could start it.
3. Go to **Actions → Update 1LetterBox → Run workflow**, select `main`, enter a published v2 release tag, and leave `request` empty.

From then on, update from **Settings → General**.

### Update from the command line

Use the [GitHub CLI](https://cli.github.com/manual/gh_workflow_run) to start the same workflow in your copy. Replace `OWNER/REPO` with your copy and `vX.Y.Z` with a published release tag. Check both GitHub Actions and Cloudflare for completion.

```bash
gh workflow run update.yml --repo OWNER/REPO --ref main -f version=vX.Y.Z
```

---

## Backup & Export

1. Open **Settings → Data → Export data**, enter your password twice and click **Export**. Open the ZIP with an AES-256 compatible tool and check `manifest.json`, the messages and the attachments you need. Store the password separately.
2. The archive includes agents, settings, the ledger, activity history, original messages and attachments. It omits credential and verification code tables, but original messages can still contain codes or personal information.

The ZIP is for your records. There is no built-in ZIP restore. [Cloudflare point-in-time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) covers the Durable Object’s SQLite database. It cannot recover original messages or attachments stored in R2.

---

## Uninstalling

> **Deletion is irreversible.** Check the account, resource names and your ability to open any export you need. Do not delete resources shared with another installation.

1. Stop Gmail forwarding and disable the dedicated domain’s catch-all rule. If applicable, revoke sending access in your Google account and revoke the update key on GitHub.
2. Choose **Settings → Data → Delete all data**. You will be signed out. Cloudflare resources still need to be removed.
3. Run `npx wrangler whoami` in your copy to check the account. Substitute your actual resource names for the defaults below. Run one command at a time and stop on any error. Check that the R2 bucket is empty before deleting it.

```bash
npx wrangler queues consumer remove 1letterbox-mail 1letterbox
npx wrangler delete 1letterbox
npx wrangler queues delete 1letterbox-mail
npx wrangler r2 bucket delete 1letterbox-files
```

4. Delete the KV namespace used for `OAUTH_KV` under **Storage & Databases → KV**.
5. Remove the GitHub OAuth App, dedicated Google OAuth client, notification webhooks and bots you no longer need. Delete your GitHub copy only if you no longer need it and have saved any custom changes.

---

## Local Development

Run `npm ci` with Node.js 24 or newer. To preview just the interface, run `npm run dev:web` and append `?mock=1` to the URL it prints. This mode uses sample data and does not send or receive real mail.

For the local Worker, run the following once on first setup. Keep any existing `.dev.vars` file.

```bash
cp -n .dev.vars.example .dev.vars
npm run setup-secrets
```

Fill in the three matching fields in `.dev.vars` with the generated values. For sign-in, create a development GitHub OAuth App with callback `http://localhost:8787/auth/github/callback`. Set `GITHUB_CLIENT_SECRET` in `.dev.vars` and add development values for `GITHUB_CLIENT_ID`, `ALLOWED_GITHUB_LOGIN`, and `ADDRESS_DOMAIN`. Keep `.dev.vars` out of Git.

```bash
npm run build:web
npm run dev             # http://localhost:8787
```

```bash
npm run test            # run Worker + Web test suites
npm run typecheck       # TypeScript checks
npm run lint            # ESLint checks
npm run format:check    # Prettier checks
```

---

## Security

[Report vulnerabilities privately on GitHub](https://github.com/Takuma-kaho/1letterbox/security/advisories/new). Keep details out of public issues and never attach real messages or secrets. See [SECURITY.md](./SECURITY.md) if the form is unavailable or a key has been exposed.

---

## License

The 1LetterBox code is licensed under the [Apache License, Version 2.0](./LICENSE). You may modify it and offer commercial hosting.

You can keep the 1LetterBox name and icons when self-hosting for yourself or your organization. For an independent product or hosting service, use your own branding. See the [brand policy](./TRADEMARK.md) for forks, attribution and other uses.

Third-party libraries and icons retain their own licenses. See the [third-party notices](./THIRD_PARTY_NOTICES.txt). Use of names and logos is subject to the respective owners’ trademark rights.

The app and website builds include these documents at `/licenses.txt`.
