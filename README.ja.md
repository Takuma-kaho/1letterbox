<p align="right"><a href="./README.md">English</a> | <strong>日本語</strong></p>

<p align="center">
  <img src="./docs/assets/1letterbox-banner.png" alt="1LetterBox" width="100%">
</p>

<h1 align="center">すべてのAIエージェントに、メールボックスを。</h1>

<p align="center">
  エージェントごとにアドレスを分けて、読めるメールを決める。<br>
  新しい相手に送るときは、あなたが内容を確認して承認できます。<br>
  1LetterBox は自分の Cloudflare アカウントでセルフホストできます。
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/Takuma-kaho/1letterbox"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>
</p>

> 「Newco さんに、お見積りの相談メールを送っておいて。返事が来たら教えて。」

Grok にこう頼むと、ホームに送信の承認リクエストが届きます。画面は実際のアプリにサンプルデータを表示したものです。

![ホームで Grok の見積もり依頼と Muse の認証コードの承認を待っている様子](./docs/assets/home-ja.png)

<details>
<summary>送信後、Newco から届いた返信を受信トレイで見る</summary>

Newco から打ち合わせの候補日時が届きました。本文の上の「読めるエージェント」欄には Grok だけが表示されています。

![受信トレイに表示された Newco からの返信と、読めるエージェントの欄に表示された Grok](./docs/assets/mail-ja.png)

</details>

## 概要

1LetterBox と AI エージェントは [MCP（Model Context Protocol）](https://modelcontextprotocol.io/) で接続します。

- **専用アドレス＋普段使いの Gmail 連携**：自分のドメインでエージェント専用アドレスを発行できます。必要に応じて普段使いの Gmail の転送受信・送信もつなげられます。
- **承認が必要な操作** — 既定では、新しい相手への送信や、エージェントからの権限拡大の依頼はあなたが承認します。専用アドレスでは、送信元を確認できて不審な点がないメールへの返信や、共有していない自分のアドレスに届いた認証コードの取得は、承認なしで進むことがあります。
- **多層防御のセキュリティ**：SPF / DKIM / DMARC・ARC 検証、プロンプトインジェクションやなりすまし警告、リンク制限、サンドボックス化された HTML メール表示、秘密情報の AES-256-GCM 暗号化、異常検知・90 日未使用時の自動停止を備えています。
- **セルフホスト環境**：自分の Cloudflare アカウントで Workers / Durable Objects（SQLite）/ R2 / KV / Queues を使います。

---

## 先に用意するもの

| 用意するもの | 注意点 |
| --- | --- |
| **Cloudflare アカウント** | 2 段階認証（2FA）と、メール原本・添付ファイルの保存に使う [R2](https://developers.cloudflare.com/r2/get-started/) を有効にします。 |
| **手元のパソコン** | Git、[Node.js 24 以上](https://nodejs.org/en/download)（npm を含む）、OpenSSL を使います。 |
| **Cloudflare で管理している専用ドメイン** | 1LetterBox **専用**のドメイン（例：`example-agents.com`）。**現在メールを受け取っているドメインは使わないでください。** また**サブドメインではなくルートドメイン（Apex ドメイン）**を用意してください。ドメインはエージェントの数にかかわらず 1 つで足ります。 |
| **GitHub アカウント** | 2 段階認証（2FA）を有効にしてください。コピー先リポジトリと管理画面のログインに使います。 |
| **Cloudflare Workers 有料プラン** *(任意)* | 専用アドレスから任意の宛先へ送信する場合に必要です。無料プランで送れるのは自分の Cloudflare アカウントで確認済みの宛先だけです。[料金と送信条件](https://developers.cloudflare.com/email-service/platform/pricing/) |
| **Google Cloud アカウント** *(任意)* | 普段使いの Gmail アドレスからエージェントが送信できるようにする場合にのみ必要です。 |

---

## かんたん導入手順（目安：約 30 分）

### 手順 1：Cloudflare にデプロイする（約 5 分）

1. このページ上部の **Deploy to Cloudflare** ボタンを押します。
2. Cloudflare にログインして GitHub 連携を許可し、自分の GitHub に作るコピーの名前と Worker 名（既定は `1letterbox`）を確認します。コピーは非公開を推奨します。
3. 次の値を入力します。あとで決まる値や未使用の欄には `unset` を入れます。秘密値は **Secret** として登録し、GitHub には保存しないでください。

| 欄 | 入れるもの |
|---|---|
| `ADDRESS_DOMAIN` | 専用ドメイン（例：`example-agents.com`） |
| `ALLOWED_GITHUB_LOGIN` | 管理画面にログインを許す、あなたの GitHub ユーザー名 |
| `ENCRYPTION_KEY` | 手元で `openssl rand -base64 32` を実行して出た値 |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET` | `unset`（手順 4 で上書きします） |
| `VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY` | `unset`（手順 2 で上書きします） |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | `unset`（普段使いの Gmail から送るときだけ、あとで上書きします。それまでは、設定画面の「送信を許可」を押さないでください） |

> **同じアカウントに複数入れる場合**は、Worker 名を変え、KV・R2・Queue もすべて別名で新規作成します。既存のものを選ぶとデータが混ざり、削除時に別の環境にも影響します。

4. **デプロイ** を押します。Cloudflare が GitHub にコピーを作り、Worker、Durable Object（`DataStore`）、KV（`OAUTH_KV`）、R2（`1letterbox-files`）、Queue（`1letterbox-mail`）を用意します。ビルドに失敗したら、ビルドコマンドが `npm run build`、Node.js が 24 以上か確認します。
5. 自分のコピーの URL と、発行された管理画面の URL（例 `https://1letterbox.example.workers.dev`）を控えます。以下の `<Worker のホスト名>` は `https://` を除いた部分です。Worker 名を変更した場合は以下でも読み替えてください。

`ENCRYPTION_KEY` は安全な場所にも保管してください。運用開始後に別の値で上書きすると、保存済みの暗号化データを読み出せなくなります。

### 手順 2：ブラウザ通知の鍵を設定する（約 2 分）

手順 1 で作った**自分のコピー**を取得します。以下の `OWNER` と `REPO` は、自分の GitHub ユーザー名とコピーの名前に置き換えてください。

```bash
git clone https://github.com/OWNER/REPO.git
cd REPO
npm ci
npx wrangler login
npx wrangler whoami
```

手順 1 と同じ Cloudflare アカウントであることを確認してから、ブラウザ通知（Web Push）用の鍵を登録します。

```bash
npm run vapid-keys:put
```

鍵ペアを作り、画面に秘密値を表示せずに `wrangler secret bulk` で Cloudflare の Secrets へ直接登録します（手順 1 の `unset` を上書きします）。

> 手順 1 で Worker の名前を変えた場合は、`npm run vapid-keys:put -- --name <Worker の名前>` のように名前を付けてください。付けないと、`wrangler.jsonc` に書かれた `1letterbox` に登録されます。

ダッシュボードで入れる場合は、`npm run vapid-keys` で出た 2 つの値を、**Workers & Pages → `1letterbox` → Settings → Variables and Secrets** で上書きします。

### 手順 3：Email Routing のキャッチオールを有効にする（約 3 分）

> **専用のルートドメインを使ってください。** 既存のメールサービスの MX レコードがある場合は作業を止め、別のドメインを選びます。既存の MX を削除するとメールが届かなくなるおそれがあります。[Cloudflare の受信設定](https://developers.cloudflare.com/email-service/get-started/route-emails/)

1. Cloudflare ダッシュボードで専用ドメイン（`ADDRESS_DOMAIN`）を開き、**Email → Email Routing** へ進みます。
2. Email Routing を有効にします（必要な MX / TXT レコードは Cloudflare が自動で設定します）。
3. **Routing rules → Catch-all address** を開きます：
   - **Action** を **Send to a Worker** に設定
   - 対象 Worker に **`1letterbox`** を選択
   - Catch-all ルールを有効にして **Save** を押します。

### 手順 4：GitHub OAuth App を作成する（約 10 分）

1. [GitHub Developer Settings → New OAuth App](https://github.com/settings/applications/new) を開きます。
2. 手順 1 で決まった管理画面 URL を使って以下を入力します：
   - **Application name**：`1LetterBox`
   - **Homepage URL**：`https://<Worker のホスト名>`
   - **Authorization callback URL**（画面によっては **Redirect URI**）：`https://<Worker のホスト名>/auth/github/callback`
3. **Register application** を押し、続けて **Generate a new client secret** を押してシークレットを発行します。
4. Cloudflare ダッシュボード（**Workers & Pages → `1letterbox` → Settings → Variables and Secrets**）で、手順 1 で `unset` にした次の 2 つを上書きし、**デプロイ** を押して反映します：
   - `GITHUB_CLIENT_ID`：OAuth App の Client ID
   - `GITHUB_CLIENT_SECRET`：発行したシークレット（Secret）
5. 次回以降のデプロイに備え、GitHub 上で自分のコピーの `wrangler.jsonc` を開き、`vars` の `GITHUB_CLIENT_ID` を実際の **Client ID** に変更します。`ADDRESS_DOMAIN` と `ALLOWED_GITHUB_LOGIN` も確認し、変更を `main` に保存します。[Wrangler は再デプロイ時に設定ファイルの値を優先します](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth)。**Client Secret はファイルに書きません。**

### 手順 5：ログイン・通知設定・最初のエージェント登録（約 10 分）

1. `https://<Worker のホスト名>` を開き、GitHub（`ALLOWED_GITHUB_LOGIN`）でログインします。
2. **設定 → 通知** を開き、承認リクエストに気づけるように通知先を 1 つ以上追加します：
   - **ブラウザ通知（Web Push）**：「このブラウザを足す」を押します。**iPhone / iPad では、先に共有メニューから「ホーム画面に追加」を行い、ホーム画面のアイコンから開いた状態で追加してください。**
   - **Discord**：チャンネルの **設定 → 連携サービス → ウェブフック** で作った Webhook URL を貼ります。
   - **Telegram**：次の順に進めます。
     1. Telegram で `@BotFather`（https://t.me/BotFather ）を開き、`/newbot` と送ってボットを作ります。返ってきたトークンを「ボットのトークン」に入れます。
     2. 作ったボットを開き、「開始」を押すか、何か一言送ります。
     3. ボットの [getUpdates](https://core.telegram.org/bots/api#getupdates) の応答で、自分のメッセージの `message.chat.id` を「送り先のチャットID」に入れます。トークン入りの URL をブラウザの履歴や共有ログに残さないでください。
   - 通知先の「試す」を押して通知が届くことを確認します。
3. **ホーム** に戻り **エージェントを登録** を押します：
   - **OAuth 連携（推奨）**：Claude・Cursor・ChatGPT などの MCP クライアントに `https://<Worker のホスト名>/mcp` を設定し、開いた認可画面で「許可する」を押します。
   - **API キー**：OAuth 非対応のクライアントや独自スクリプトの場合は専用キーを発行し、`Authorization: Bearer <キー>` ヘッダーで `https://<Worker のホスト名>/mcp` に接続します。
4. 接続したエージェントに「1LetterBox の `get_my_permissions` で権限を確認して、`create_address` でテスト用アドレスを 1 つ作って」と頼みます。**ホーム → エージェント名 → アドレス** に表示された宛先に別のメールアカウントからテストメールを送り、**メール → 受信トレイ** に届けば受信の確認は完了です。

<details>
<summary>Telegram のチャット ID をターミナルで確認する（Bash / Zsh）</summary>

自分のボットに個別メッセージを送り、次のブロックを実行します。入力待ちになったらボットのトークンを貼り付けて Enter を押します。トークンは表示されません。送信したアカウントの名前と ID を照合します。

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

## 任意の設定（導入後にいつでも追加できます）

### 普段使いの Gmail をつなぐ（受信・転送）

> **転送を始める前に** — Gmail を初めてつなぐと、接続中の全エージェントに転送メールの閲覧権限が付きます。新しく登録するエージェントにも付きます。手順 1 の後、転送を有効にする前と、エージェントを追加したときに **ホーム → エージェント名 → 見せる範囲** を確認し、不要な権限を外してください。Gmail からの送信は別途許可が必要です。

1. 管理画面の **設定 → 外部連携** で「Gmail を追加」または「＋」を押し、Gmail アドレスを入力して「転送先を確認」を押すと推測されにくい転送用アドレスが発行されます。
2. [Gmail の転送設定](https://support.google.com/mail/answer/10957)を開き、**転送先アドレスを追加** でそのアドレスを指定します。
3. Gmail から届く確認メールは 1LetterBox が自動で受け止め（エージェントには渡しません）、**外部連携** 画面に確認リンク（または確認コード）を表示します。
4. 確認リンクを開いて確認（またはコードを Gmail に入力）したら、**Gmail 側で「受信メールのコピーを ... に転送する」に切り替えて「変更を保存」を押します**（確認しただけでは転送は有効になりません）。

> Gmail が迷惑メールと判断したメールは転送されません。転送用アドレスが漏れた場合は、1LetterBox 側で「転送用のアドレスを作り直す」を押し、Gmail の転送先を変更してください。

### 普段使いの Gmail アドレスから送信できるようにする

先に上の手順で Gmail をつなぎます。送信の許可には同じ Google アカウントを使います。

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを作成または選択し、**Gmail API** を有効にします。
2. **OAuth 同意画面**（外部）を設定します：
   - スコープは `https://www.googleapis.com/auth/gmail.send`、`openid`、`https://www.googleapis.com/auth/userinfo.email` のみを追加します（Gmail の閲覧権限は一切求めません）。
   - **アプリケーションのホームページ** に `https://<Worker のホスト名>` を設定します。
   - **プライバシーポリシーのリンク** に `https://<Worker のホスト名>/privacy` を設定します（1LetterBox がログイン不要で返します）。
   - ロゴは省略できます。継続的に使う場合は「公開」にします。「テスト中」に発行された [更新トークンは 7 日で期限切れ](https://developers.google.com/identity/protocols/oauth2#expiration)になるため、公開後につなぎ直します。
3. **OAuth クライアント ID**（ウェブ アプリケーション）を作成し、承認済みのリダイレクト URI に次を追加します：
   - `https://<Worker のホスト名>/auth/google/callback`
4. GitHub 上で自分のコピーの `wrangler.jsonc` にある `vars` の `GOOGLE_CLIENT_ID` を更新して `main` に保存し、Cloudflare の Worker に `GOOGLE_CLIENT_SECRET` を Secret として登録します。両方が反映されたことを確認します。
5. **設定 → 外部連携 → 送信を許可** を押します。Google で未確認のアプリと表示された場合は、自分で作成したアプリと権限の内容が一致することを確認できる場合だけ進みます。
6. 各エージェント詳細の **送信** タブで、連携アカウントからの送信を許可します（既定では送信ごとに承認が必要です）。

### 専用アドレスから送信できるようにする

専用ドメイン（`ADDRESS_DOMAIN`）の [Cloudflare Email Service の送信設定](https://developers.cloudflare.com/email-service/get-started/send-emails/)で、案内に従って SPF・DKIM・DMARC を設定します。`EMAIL` は `wrangler.jsonc` に設定済みです。無料プランでは自分のアカウントで確認済みの宛先に限り送信できます。

### 独自ドメインと `/mcp` の Browser Integrity Check 例外設定

Python の標準ライブラリ（`Python-urllib`）など既定の User-Agent のまま `/mcp` を呼ぶエージェントを使う場合、`*.workers.dev` では Cloudflare 入口の Browser Integrity Check により Worker に届く前に Error 1010 で止められることがあります。

- エージェント側で独自の User-Agent（例：`my-agent/1.0`）を送れるなら追加設定は不要です。
- 既定の User-Agent のまま使う場合は、Worker に **独自ドメイン（Custom Domain）** を紐づけ、Cloudflare の **Configuration Rule** でパス `/mcp` だけ **Browser Integrity Check** を無効にしてください（URL が変わる場合は GitHub / Google のコールバック URL も合わせて更新してください）。

### Cloudflare Access（任意）

管理画面を Cloudflare Access で保護する場合は、エージェントから `/mcp` に接続できるか確認します。OAuth 連携では、クライアントが使う `/.well-known/` 配下の検出用 URL、`/oauth/register`、`/oauth/token` への接続と、ブラウザでのログイン・認可も確認します。例外は必要なパスだけに絞り、管理画面と `/api/` は保護します。

---

## 更新のしかた

1LetterBox は毎日 00:00 UTC に GitHub Releases を確認し、新しい版が出ると **設定 → 一般** に通知を表示します。

### 管理画面から更新する

事前にデータを書き出し、[リリースノート](https://github.com/Takuma-kaho/1letterbox/releases)で移行手順とワークフローの変更を確認します。自分のコピーで GitHub Actions が有効で、Cloudflare Workers Builds が `main` への変更を自動デプロイすることが前提です。独自の変更は別のブランチにも保存してください。

1. **設定 → 一般** にコピーの名前（`OWNER/REPO`）を入力し、**GitHub で鍵を作る** を押します。**Only select repositories** でコピー 1 つだけを選び、追加の権限は **Actions の読み書き** だけ、期限は最長 1 年を目安にします。発行した鍵を管理画面に保存します。
2. **更新する** を押すと、コピーの **Update 1LetterBox** が公式版の署名（Sigstore）と対象のコードを照合し、`main` に取り込みます。コピーの `.github/workflows/` は自動更新されません。
3. Cloudflare のデプロイ後に **設定 → 一般** で版を確認します。失敗時は GitHub Actions と Workers Builds のログを順に確認し、原因を直してから **もう一度試す** を押します。

> 鍵には[更新以外の Actions 操作](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)も許可されています。漏れたらすぐに GitHub で失効させ、実行履歴を確認してから新しい鍵に入れ替えます。

### v1 から上げるとき（1 回だけ）

v1 のコピーには更新用のワークフローがありません。初回だけ次の作業が必要です。

1. GitHub で自分のリポジトリを開き、**Add file → Create new file** を押します。名前を `.github/workflows/update.yml` にして、[update.yml](https://github.com/Takuma-kaho/1letterbox/blob/main/.github/workflows/update.yml) の中身を貼り、`main` にコミットします。
2. `.github/workflows/sync-upstream.yml` が残っていたら消します。署名を確かめずに取り込むうえ、更新の鍵で動かせてしまうためです。
3. **Actions → Update 1LetterBox → Run workflow** で `main` を選び、公開済みの v2 のタグを入れて実行します。`request` は空のままにします。

これ以降は、**設定 → 一般** から更新できます。

### コマンドから更新する場合

[GitHub CLI](https://cli.github.com/manual/gh_workflow_run) で自分のコピーの同じワークフローを起動できます。`OWNER/REPO` と `vX.Y.Z` はコピーの名前と公開済みのリリースタグに置き換えます。実行後に GitHub Actions と Cloudflare の両方で完了を確認します。

```bash
gh workflow run update.yml --repo OWNER/REPO --ref main -f version=vX.Y.Z
```

---

## バックアップとデータ書き出し

1. **設定 → データ管理 → データの書き出し** でパスワードを 2 回入力し、**書き出す** を押します。AES-256 対応の解凍ソフトで ZIP を開き、`manifest.json` と必要なメール・添付ファイルを確認します。パスワードは ZIP と別に保管します。
2. ZIP にはエージェント、設定、台帳、履歴、メール原本、添付ファイルなどが入ります。接続キーや認証コードの管理テーブルは対象外ですが、メール原本にはコードや個人情報が残ることがあります。

ZIP は記録用で、アプリに一括で戻す機能はありません。[Cloudflare の時点復元](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)は Durable Objects の SQLite が対象です。R2 のメール原本や添付ファイルは戻りません。

---

## 使うのをやめるとき

> **削除は取り消せません。** 対象のアカウントと各リソースの名前を照合し、必要な ZIP が開けることを先に確認します。ほかの環境と共有しているリソースは削除しないでください。

1. Gmail の転送と専用ドメインのキャッチオールを止めます。Gmail 送信を使っていたら Google アカウントで許可を取り消し、更新用の鍵は GitHub で失効させます。
2. **設定 → データ管理 → すべてのデータを消す** を実行します。ログアウト後も Cloudflare のリソースは残ります。
3. 自分のコピーのフォルダで `npx wrangler whoami` を実行し、アカウントを確認します。以下は既定名の例です。実際の名前に置き換え、1 行ずつ実行します。エラーが出たらそこで止めます。R2 バケットは空であることを確認してから削除します。

```bash
npx wrangler queues consumer remove 1letterbox-mail 1letterbox
npx wrangler delete 1letterbox
npx wrangler queues delete 1letterbox-mail
npx wrangler r2 bucket delete 1letterbox-files
```

4. KV（`OAUTH_KV` に使った名前空間）を、**Storage & Databases → KV** から消します。
5. 不要になった GitHub OAuth App、Google Cloud の専用 OAuth クライアント、通知用 Webhook やボットを削除します。GitHub のコピーは独自の変更を保管してから、不要な場合だけ削除します。

---

## ローカル開発

Node.js 24 以上で `npm ci` を実行します。画面だけ試す場合は `npm run dev:web` を起動し、表示された URL の末尾に `?mock=1` を付けます。サンプルデータで動作し、実際のメールは送受信しません。

Worker を動かす場合は、初回だけ次を実行します。すでに `.dev.vars` がある場合は上書きしないでください。

```bash
cp -n .dev.vars.example .dev.vars
npm run setup-secrets
```

出力された 3 つの値を `.dev.vars` の対応する欄に入れます。ログインには開発用 GitHub OAuth App を用意し、コールバックを `http://localhost:8787/auth/github/callback` にします。`.dev.vars` に `GITHUB_CLIENT_SECRET` を設定し、`GITHUB_CLIENT_ID`、`ALLOWED_GITHUB_LOGIN`、`ADDRESS_DOMAIN` も開発用の値で追加します。`.dev.vars` はコミットしないでください。

```bash
npm run build:web
npm run dev             # http://localhost:8787
```

```bash
npm run test            # Worker + Web テスト実行
npm run typecheck       # TypeScript 型チェック
npm run lint            # ESLint チェック
npm run format:check    # Prettier 書式チェック
```

---

## セキュリティ

脆弱性の詳細は公開 Issue に書かず、[GitHub の非公開報告窓口](https://github.com/Takuma-kaho/1letterbox/security/advisories/new)からご連絡ください。実際のメールや鍵は添付しないでください。窓口が開けない場合や、鍵が漏れた場合の対応は [SECURITY.md](./SECURITY.md) にまとめています。

---

## ライセンス

1LetterBox のコードには [Apache License 2.0](./LICENSE) を適用しています。改変や有料ホスティングも可能です。

個人や組織内でセルフホストする場合は、1LetterBox の名称・ロゴ・アプリアイコンをそのまま使えます。独自の製品や第三者向けのホスティングサービスを提供する場合は、無料・有料を問わず独自の名称とロゴをお使いください。ソースのフォークや導入記事での紹介については[ブランド利用方針](./TRADEMARK.md)をご覧ください。

第三者のライブラリやアイコンには、それぞれのライセンスが適用されます。詳しくは[第三者のライセンス表記](./THIRD_PARTY_NOTICES.txt)をご覧ください。名称やロゴを使用する際は、各権利者の商標権にご注意ください。

ビルドしたアプリと公式サイトでは、これらの文書を `/licenses.txt` で確認できます。
