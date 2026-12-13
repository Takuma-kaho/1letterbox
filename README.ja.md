<p align="right"><a href="./README.md">English</a> | <strong>日本語</strong></p>

# 1LetterBox

自分の Cloudflare アカウント上で動かせる、AI エージェント専用のセルフホスト型メールボックスです。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Takuma-kaho/1letterbox)

## 概要

1LetterBox は [MCP（Model Context Protocol）](https://modelcontextprotocol.io/) を通じて AI エージェントに専用のメールアドレスを与えつつ、重要な操作には人の承認をはさめるメールボックスです。

- **専用アドレス＋普段使いの Gmail 連携**：自分のドメインでエージェント専用アドレスを発行できます。必要に応じて普段使いの Gmail の転送受信・送信もつなげられます。
- **人による承認フロー**：認証コード・ログインリンクの受け渡し、メール送信、権限変更は既定で毎回承認が必要です（サービス別・宛先別の自動承認も設定可能）。
- **多層防御のセキュリティ**：SPF / DKIM / DMARC・ARC 検証、プロンプトインジェクションやなりすまし警告、リンク制限、サンドボックス化された HTML メール表示、秘密情報の AES-256-GCM 暗号化、異常検知・90 日未使用時の自動停止を備えています。
- **データはすべて自分の手元に**：Cloudflare Workers / Durable Objects（SQLite）/ R2 / KV / Queues を使い、自分の Cloudflare アカウントの中だけで動きます。

---

## 先に用意するもの

| 用意するもの | 注意点 |
| --- | --- |
| **Cloudflare アカウント** | 2 段階認証（2FA）を有効にしてください。 |
| **Cloudflare で管理している専用ドメイン** | 1LetterBox **専用**のドメイン（例：`example-agents.com`）。**現在メールを受け取っているドメインは使わないでください。** また**サブドメインではなくルートドメイン（Apex ドメイン）**を用意してください。ドメインはエージェントの数にかかわらず 1 つで足ります。 |
| **GitHub アカウント** | 2 段階認証（2FA）を有効にしてください。コピー先リポジトリと管理画面のログインに使います。 |
| **Cloudflare Workers 有料プラン（月 $5）** *(任意)* | 専用アドレスからメールを送信する（Cloudflare Email Service を使う）場合に必要です。 |
| **Google Cloud アカウント** *(任意)* | 普段使いの Gmail アドレスからエージェントが送信できるようにする場合にのみ必要です。 |

---

## かんたん導入手順（目安：約 30 分）

### 手順 1：Cloudflare にデプロイする（約 5 分）

1. このページ上部の **Deploy to Cloudflare** ボタンを押します。
2. Cloudflare にログインし、GitHub 連携を許可します。Cloudflare が自動で以下を行います：
   - あなたの GitHub アカウントにこのリポジトリを複製
   - Worker（`1letterbox`）、Durable Object（`DataStore`）、KV（`OAUTH_KV`）、R2 バケット（`1letterbox-files`）、Queue（`1letterbox-mail`）の作成と Web 画面のビルド（`npm run build`）
   - 管理画面 URL の発行（`https://1letterbox.<あなたのサブドメイン>.workers.dev`）
3. 設定画面で次のように入力し、**デプロイ** を押します。この画面では、すべての欄が必須です。あとで決まる値や使わない値には、仮の値 `unset` を入れてください：

| 欄 | 入れるもの |
|---|---|
| `ADDRESS_DOMAIN` | 専用ドメイン（例：`example-agents.com`） |
| `ALLOWED_GITHUB_LOGIN` | 管理画面にログインを許す、あなたの GitHub ユーザー名 |
| `ENCRYPTION_KEY` | 手元で `openssl rand -base64 32` を実行して出た値 |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET` | `unset`（手順 4 で上書きします） |
| `VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY` | `unset`（手順 2 で上書きします） |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | `unset`（普段使いの Gmail から送るときだけ、あとで上書きします。それまでは、設定画面の「送信をつなぐ」を押さないでください） |

> 同じ Cloudflare アカウントに 2 つ目を入れるときは、設定画面の KV・R2 バケット・Queue に、1 つ目のもの（`1letterbox-files`、`1letterbox-mail` など）が初めから選ばれています。そのまま進めると 1 つ目と同じ置き場を使うため、Worker の名前を変え、KV・R2・Queue もすべて「新規作成」で別の名前にしてください。

### 手順 2：ブラウザ通知の鍵を設定する（約 2 分）

ブラウザ通知（Web Push）には、VAPID 鍵ペア（`VAPID_PUBLIC_KEY`・`VAPID_PRIVATE_KEY`）が要ります。複製された自分のリポジトリを手元にクローンして、次を実行します（初めて wrangler を使うときは、先に `npx wrangler login`）：

```bash
npm ci
npm run vapid-keys:put
```

鍵ペアを作り、画面に秘密値を表示せずに `wrangler secret bulk` で Cloudflare の Secrets へ直接登録します（手順 1 の `unset` を上書きします）。

> 手順 1 で Worker の名前を変えた場合は、`npm run vapid-keys:put -- --name <Worker の名前>` のように名前を付けてください。付けないと、`wrangler.jsonc` に書かれた `1letterbox` に登録されます。

ダッシュボードで入れる場合は、`npm run vapid-keys` で出た 2 つの値を、**Workers & Pages → `1letterbox` → Settings → Variables and Secrets** で上書きします。

### 手順 3：Email Routing のキャッチオールを有効にする（約 3 分）

> **注意：** 現在メールを受け取っているドメインでは絶対に有効にしないでください。MX レコードが上書きされ、既存のメールが届かなくなります。また、宛先を問わないキャッチオール設定（Catch-all）は **ルートドメイン（Apex ドメイン）のみ** 対応しています。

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
   - **Homepage URL**：`https://<あなたのWorkerのURL>`
   - **Authorization callback URL**（画面によっては **Redirect URI**）：`https://<あなたのWorkerのURL>/auth/github/callback`
3. **Register application** を押し、続けて **Generate a new client secret** を押してシークレットを発行します。
4. Cloudflare ダッシュボード（**Workers & Pages → `1letterbox` → Settings → Variables and Secrets**）で、手順 1 で `unset` にした次の 2 つを上書きし、**デプロイ** を押して反映します：
   - `GITHUB_CLIENT_ID`：OAuth App の Client ID
   - `GITHUB_CLIENT_SECRET`：発行したシークレット

### 手順 5：ログイン・通知設定・最初のエージェント登録（約 10 分）

1. `https://<あなたのWorkerのURL>` を開き、GitHub（`ALLOWED_GITHUB_LOGIN`）でログインします。
2. **設定 → 通知** を開き、承認リクエストに気づけるように通知先を 1 つ以上追加します：
   - **ブラウザ通知（Web Push）**：「このブラウザを足す」を押します。**iPhone / iPad では、先に共有メニューから「ホーム画面に追加」を行い、ホーム画面のアイコンから開いた状態で追加してください。**
   - **Discord**：チャンネルの **設定 → 連携サービス → ウェブフック** で作った Webhook URL を貼ります。
   - **Telegram**：次の順に進めます。
     1. Telegram で `@BotFather`（https://t.me/BotFather ）を開き、`/newbot` と送ってボットを作ります。返ってきたトークンを「ボットのトークン」に入れます。
     2. 作ったボットを開き、「開始」を押すか、何か一言送ります。
     3. ブラウザで `https://api.telegram.org/bot<トークン>/getUpdates` を開き、`"chat":{"id":` の後の数字を「送り先のチャットID」に入れます。
   - 「試す」を押して通知が届くことを確認します。
3. **ホーム** に戻り **エージェントを登録** を押します：
   - **OAuth 連携（推奨）**：Claude・Cursor・ChatGPT などの MCP クライアントに `https://<あなたのWorkerのURL>/mcp` を設定し、開いた認可画面で「許可する」を押します。
   - **API キー**：OAuth 非対応のクライアントや独自スクリプトの場合は専用キーを発行し、`Authorization: Bearer <キー>` ヘッダーで `https://<あなたのWorkerのURL>/mcp` に接続します。

---

## 任意の設定（導入後にいつでも追加できます）

### 普段使いの Gmail をつなぐ（受信・転送）

1. 管理画面の **設定 → メール連携** で普段使いの Gmail アドレスを入力し、「つなぐ」を押すと推測されにくい転送用アドレスが発行されます。
2. Gmail の **設定 → メール転送と POP/IMAP → 転送先アドレスを追加** でそのアドレスを追加します。
3. Gmail から届く確認メールは 1LetterBox が自動で受け止め（エージェントには渡しません）、**メール連携** 画面に確認リンク（または確認コード）を表示します。
4. 確認リンクを開いて確認（またはコードを Gmail に入力）したら、**Gmail 側で「受信メールのコピーを ... に転送する」に切り替えて「変更を保存」を押します**（確認しただけでは転送は有効になりません）。

> Gmail が迷惑メールと判断したメールは転送されません。転送用アドレスが漏れた場合は、1LetterBox 側で「転送用のアドレスを作り直す」を押し、Gmail の転送先を変更してください。

### 普段使いの Gmail アドレスから送信できるようにする

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを作成または選択し、**Gmail API** を有効にします。
2. **OAuth 同意画面**（外部）を設定します：
   - スコープは `https://www.googleapis.com/auth/gmail.send`、`openid`、`https://www.googleapis.com/auth/userinfo.email` のみを追加します（Gmail の閲覧権限は一切求めません）。
   - **アプリケーションのホームページ** に `https://<あなたのWorkerのURL>` を設定します。
   - **プライバシーポリシーのリンク** に `https://<あなたのWorkerのURL>/privacy` を設定します（1LetterBox がログイン不要で返します）。
   - **アプリのロゴは登録しないでください**（ロゴを入れると Google の審査を受けないと公開できなくなります）。
   - ステータスを **「公開」** にします（「テスト中」のままだと 7 日で認証が切れます。テスト中に連携した場合は公開後につなぎ直してください）。
3. **OAuth クライアント ID**（ウェブ アプリケーション）を作成し、承認済みのリダイレクト URI に次を追加します：
   - `https://<あなたのWorkerのURL>/auth/google/callback`
4. Cloudflare ダッシュボードに `GOOGLE_CLIENT_ID`（Variable）と `GOOGLE_CLIENT_SECRET`（Secret）を設定します。
5. 管理画面の **設定 → メール連携** で「送信をつなぐ」を押し、Google で許可します（自分で作成したアプリのため「Google がこのアプリを確認していません」と出ますが、「詳細 → ... に移動」で進めて問題ありません）。
6. 各エージェント詳細の **送信** タブで、連携アカウントからの送信を許可します（既定では送信ごとに承認が必要です）。

### 専用アドレスから送信できるようにする

専用ドメイン（`ADDRESS_DOMAIN`）で **Cloudflare Email Service** を有効にし（Workers 有料プランが必要）、Cloudflare の案内に従って **SPF・DKIM・DMARC** を設定します。`wrangler.jsonc` の `EMAIL` バインディングはあらかじめ組み込まれています。

### 独自ドメインと `/mcp` の Browser Integrity Check 例外設定

Python の標準ライブラリ（`Python-urllib`）など既定の User-Agent のまま `/mcp` を呼ぶエージェントを使う場合、`*.workers.dev` では Cloudflare 入口の Browser Integrity Check により Worker に届く前に Error 1010 で止められることがあります。

- エージェント側で独自の User-Agent（例：`my-agent/1.0`）を送れるなら追加設定は不要です。
- 既定の User-Agent のまま使う場合は、Worker に **独自ドメイン（Custom Domain）** を紐づけ、Cloudflare の **Configuration Rule** でパス `/mcp` だけ **Browser Integrity Check** を無効にしてください（URL が変わる場合は GitHub / Google のコールバック URL も合わせて更新してください）。

### Cloudflare Access（任意）

管理画面の前に **Cloudflare Access** を置いて保護を強化することもできます。エージェントが Access ヘッダーなしで接続する場合は、`/mcp` と `/oauth/*` を除外対象にしてください。

---

## 更新のしかた

1LetterBox は毎日 00:00 UTC に GitHub Releases を確認し、新しい版が出ると **設定 → 一般** に通知を表示します。

### ［更新する］1 回で更新する

1. **設定 → 一般** の **GitHub で鍵を作る** を押します。期限 1 年、権限は Actions の読み書きだけを入れた GitHub の画面が開きます。**Only select repositories** で自分のリポジトリを選んで鍵を作り、リポジトリ名と一緒に入れます。
2. **更新する** を押します。自分のリポジトリの **Update 1LetterBox** ワークフローが動き、公式の版の署名（Sigstore）を確かめてから取り込みます。そのあと Cloudflare Workers Builds が組み立てて入れ替えます。データベースの移行も起動時に自動で行われます。
3. 途中で止まったときは、今の版のまま動き続け、通知で知らせます。**もう一度試す** でやり直せます。

この鍵でできるのは、そのリポジトリのワークフローを始めることだけです。コードは書き換えられないので、鍵が漏れても、署名された公式の版に更新されるだけです。

### v1 から上げるとき（1 回だけ）

v2 より前のコピーには更新のワークフローがありません。また、GitHub はワークフローからワークフローのファイルを足させません。そのため、1 回だけ手で足します。

1. GitHub で自分のリポジトリを開き、**Add file → Create new file** を押します。名前を `.github/workflows/update.yml` にして、[update.yml](https://github.com/Takuma-kaho/1letterbox/blob/main/.github/workflows/update.yml) の中身を貼り、`main` にコミットします。
2. `.github/workflows/sync-upstream.yml` を消します。署名を確かめずに取り込むうえ、更新の鍵で動かせてしまうためです。
3. **Actions → Update 1LetterBox → Run workflow** で、版（`v2.0.0` など）を入れて実行します。`request` は空のままにします。

これ以降は、**設定 → 一般** から更新できます。

### Git CLI から更新する場合

```bash
git remote add upstream https://github.com/Takuma-kaho/1letterbox.git
git fetch upstream
git merge upstream/main
git push origin main
```

---

## バックアップとデータ書き出し

- **暗号化エクスポート**：**設定 → データ管理** から、エージェント・アドレス・台帳・メール・添付ファイル・履歴をまとめた AES-256 パスワード付き zip ファイルを書き出せます（認証コード・接続キー・OAuth トークンなどの秘密情報は含まれません）。AES 暗号化対応の解凍アプリで開いてください。
- **データベース復旧**：Cloudflare Durable Objects（SQLite）の時点復元機能も利用できます。

---

## 使うのをやめるとき

1. 必要なら **設定 → データ管理** で書き出してから、**すべてのデータを消す** を押します。
2. Cloudflare の Worker・Queue・R2 を、次の順に消します。Worker は Queue の受け手のままでは消せず、Queue は Worker が使っているあいだは消せません。R2 バケットは、1 で中身を消してあれば消せます：

```bash
npx wrangler queues consumer remove 1letterbox-mail 1letterbox
npx wrangler delete --name 1letterbox
npx wrangler queues delete 1letterbox-mail
npx wrangler r2 bucket delete 1letterbox-files
```

3. KV（`OAUTH_KV` に使った名前空間）を、**Storage & Databases → KV** から消します。
4. 専用ドメインの **Email → Email Routing** で、Worker に回していたキャッチオールのルールを外します。
5. GitHub の OAuth App と、複製されたリポジトリを消します。普段使いの Gmail をつないでいた場合は、Gmail の転送を止め、送信もつないでいたら Google アカウントの許可も取り消します。

---

## ローカル開発

**Node.js 24 以上**が必要です。

```bash
npm ci
cp .dev.vars.example .dev.vars
npm run setup-secrets   # 出力された値を .dev.vars に貼り付け
```

```bash
npm run dev             # Cloudflare Worker をローカル起動
npm run dev:web         # React フロントエンド開発サーバーを起動
npm run test            # Worker + Web テスト実行
npm run typecheck       # TypeScript 型チェック
npm run lint            # ESLint チェック
npm run format:check    # Prettier 書式チェック
```

---

## セキュリティ

脆弱性を発見した場合は公開 Issue にせず、非公開の報告窓口からご連絡ください。詳しくは [SECURITY.md](./SECURITY.md) を参照してください。
