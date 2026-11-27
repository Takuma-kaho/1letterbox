# データベース一覧表・ER図

状態：たたき台
最終更新：2026-11-27

## 1. 目的・方針

### 1-1. 目的

保存するデータの種類と、データどうしのつながりを決める。

### 1-2. 方針

- ここでは、どんなデータを持つか（論理的な形）だけを決める。型や索引などの細かい形は、内部設計で決める
- 秘密情報は、さらに暗号化して置く（🔒）。接続の鍵は、元に戻せない形（ハッシュ）でだけ持つ
- 中身を残す期間が決まっているデータには、消す日を持たせる
- セルフホスト版はユーザーが1人なので、`users` は1行だけになる
- アドレスの持ち主は、台帳の行（`ledger_entries`）のエージェントだけで決める。専用アドレスは、発行した行のエージェントが持ち主になる。1つの専用アドレスを複数のサービスに使うときは、サービスごとに行を足す。エージェントがメールを読めるかは、見せる範囲（`view_rules`）で決める。ただし、自分が送ったメール（`outgoing_mails`）への返信は、見せる範囲に関わらず読める。この例外は、そのアドレスから今も送れるときだけで、隔離、エージェントに見せないメール、認証メールを見せない設定のほうを優先する
- 普段使いのアドレスから送れるかは、`personal_senders` だけで決める
- `request_keys` には、IDと状態だけを残す。認証コードや本文などの大事な値は残さない

## 2. データベース一覧表

| 分類 | テーブル | 内容 | 残す期間 |
|---|---|---|---|
| 利用者 | `users` | ユーザーと、ユーザーごとの設定（本文を残す期間など） | アカウントを消すまで |
| 利用者 | `sessions` | ログインしている端末 | 最後に使ってから30日 |
| 利用者 | `notification_targets` | 通知先（ブラウザ、Discord、Telegram、端末） | 消すまで |
| エージェント | `agents` | エージェントと、そのエージェントの設定 | 消すまで |
| エージェント | `agent_credentials` | 接続の鍵、ログイン連携の情報 | 取り消すまで |
| エージェント | `request_keys` | 書き込みの操作の `request_key` と、その結果 | 24時間 |
| エージェント | `waits` | 待っている呼び出し（エージェントに返す `request_id`） | 期限まで |
| 台帳 | `addresses` | アドレス（専用、普段使い、外部） | アカウントを消すまで（消した専用アドレスも、状態を変えて残す） |
| 台帳 | `retired_addresses` | 消した専用アドレスのハッシュ。二度と発行しないために残す | ずっと（アカウントを消しても残す） |
| 台帳 | `services` | サービス | 消すまで |
| 台帳 | `service_domains` | サービスの送信元のドメイン | サービスを消すまで |
| 台帳 | `ledger_entries` | 台帳。どのエージェントが、どのアドレスで、どのサービスに登録したか | 消すまで |
| 台帳 | `mail_connections` | 普段使いのメールとのつなぎ方（受け取りと送信） | 消すまで（外しても、状態を変えて残す。送るための鍵は、外したら消す） |
| 権限 | `view_rules` | 見せる範囲 | 消すまで |
| 権限 | `confirm_settings` | 認証コードの確認の設定（エージェント×サービス） | 消すまで |
| 権限 | `attachment_rules` | 受け取った添付ファイルの渡し方（エージェント×送信元） | 消すまで |
| 権限 | `send_rules` | 送れる範囲（専用アドレスと普段使いのアドレスで分ける） | 消すまで |
| 権限 | `personal_senders` | 普段使いのアドレスから送れるエージェント（エージェント×普段使いのアドレス） | 消すまで |
| メール | `sender_kinds` | 送信元ごとに、ユーザーが直したメールの種類 | 消すまで |
| メール | `mails` | 受け取ったメール | ユーザーが決めた期間。隔離したもの（止めたアドレスに届いたものも含む）は30日 |
| メール | `held_mails` | 台帳のサービスに当てはまらなかった、普段使いのメール | 15分 |
| メール | `attachments` | 受け取った添付ファイル | メールと同じ |
| メール | `codes` | 取り出した認証コードとログイン用のリンク | 渡したらすぐ。承認されなければ、承認の依頼を作ってから10分。承認された後に取りに来なければ、承認してから10分。誰にも求められなければ、届いてから5分 |
| 承認と送信 | `approval_requests` | 承認の依頼 | 記録と同じ（90日） |
| 承認と送信 | `outgoing_mails` | 送るメール | 受け取ったメールと同じ期間 |
| 承認と送信 | `outgoing_attachments` | 送るメールの添付ファイル | 送るメールと同じ |
| 記録 | `audit_logs` | エージェントの操作、承認、ログイン、設定の変更の記録 | 90日 |
| ホスティング版だけ | `devices` | ユーザーの端末と、通知の宛先 | 取り消すまで |
| ホスティング版だけ | `relay_queue` | 端末に届ける前の、暗号化したメール | 端末が受け取るまで（オフラインのときだけ預かる） |
| ホスティング版だけ | `waitlist` | 順番待ちの人 | 招くまで |

## 3. テーブルの主な項目

| テーブル | 主な項目 |
|---|---|
| `users` | ID、ログインのアカウント、使う言葉、本文を残す期間、メールを暗号化するための情報（ホスティング版） |
| `sessions` | ID、ユーザー、端末の名前、最後に使った日時 |
| `notification_targets` | ID、ユーザー、種類、宛先🔒（WebhookのURL、トークン） |
| `agents` | ID、ユーザー、名前、状態（使える／止まっている／取り消した）、止まった理由、最後に使った日時、リンクの渡し方、認証メールを見せるか、1日に送れる数（宛先の人数）、送るメールの添付ファイルの承認 |
| `agent_credentials` | ID、エージェント、方式（ログイン連携／鍵）、鍵やトークンのハッシュ、有効期限 |
| `request_keys` | エージェント、`request_key`、操作、結果（IDと状態だけ）、作った日時 |
| `waits` | ID、エージェント、呼んだツール、入力、状態、承認の依頼、結果（IDと状態だけ）、最初に呼んだ日時、期限 |
| `addresses` | ID、ユーザー、アドレス、種類（専用／普段使い／外部）、状態（使える／止めた／消した）、止めた日時、止めた人（エージェント／ユーザー）、消した日時、つなぎ方 |
| `retired_addresses` | アドレスのハッシュ、消した日時 |
| `services` | ID、ユーザー、名前、サーバーでの処理を許すか（ホスティング版） |
| `service_domains` | サービス、送信元のドメイン、足した日時 |
| `ledger_entries` | ID、エージェント、アドレス、サービス（発行した行では空でもいい）、載せ方（発行／エージェントが登録）、登録した日時 |
| `mail_connections` | ID、ユーザー、普段使いのアドレス、メールのサービス、転送用のアドレス、確認コード🔒（確認待ちの間だけ）、最後に受け取った日時、状態（確認待ち／つながっている／外した）、送り方、送るための鍵🔒（中身は送り方ごとに違う）、送るためにつないだアカウントのアドレス、送信のつながりの状態（つないでいない／つながっている／切れた） |
| `view_rules` | ID、エージェント、条件（アドレス、送信元、サービス、種類。1つの決まりに複数の条件を入れられる）、できた元（手で足した／発行／登録／共有）と、元の行 |
| `confirm_settings` | エージェント、サービス、確認なし／毎回確認 |
| `attachment_rules` | エージェント、送信元、渡さない／毎回確認／渡す |
| `send_rules` | ID、エージェント、使えるアドレス（専用アドレス、またはどの普段使いのアドレスか）、宛先の条件 |
| `personal_senders` | ID、エージェント、普段使いのアドレス、許した日時 |
| `sender_kinds` | ID、ユーザー、送信元、メールの種類 |
| `mails` | ID、アドレス、送信元、送信元を確かめられたか、件名、エージェントに渡す本文（整理して、認証コードとログイン用のリンクを伏せたもの）、元のメールの置き場所（ファイル置き場の中の場所）、Message-ID、返信先（In-Reply-To、References）、返信した送るメール（本プロダクトから送ったメールへの返信のとき）、種類、受け取った日時、状態（通常／隔離／捨てた）、隔離の理由、エージェントに見せないか、消す日 |
| `held_mails` | ID、ユーザー、普段使いのメールの接続、普段使いのアドレス、送信元、件名、受け取った日時、元のメールの置き場所（ファイル置き場の中の場所）、消す日 |
| `attachments` | ID、メール、ファイル名、種類、大きさ、中身の置き場所（ファイル置き場の中の場所） |
| `codes` | ID、メール、種類（コード／リンク）、値🔒、状態、期限 |
| `approval_requests` | ID、エージェント、種類（コード／添付ファイル／送信／操作）、対象、操作の中身（操作のとき）、状態（待ち／承認／拒否／期限切れ／取り消し）、作った日時、期限、決めた日時 |
| `outgoing_mails` | ID、エージェント、送信元のアドレス、宛先（to、cc。複数）、件名、本文、Message-ID（本プロダクトが付けたもの。メールのサービスに書き換えられることがある）、返信先のメール、状態（待ち／送った／拒否／期限切れ／失敗／取り消し）、送った日時、消す日 |
| `outgoing_attachments` | ID、送るメール、受け取った添付ファイル（転送のとき）、ファイル名、種類、大きさ、中身の置き場所（ファイル置き場の中の場所） |
| `audit_logs` | ID、ユーザー、日時、誰が（エージェント／ユーザー／自動）、エージェント（エージェントのとき）、何をしたか、結果、対象のID（中身は載せない） |
| `devices` | ID、ユーザー、名前、通知の宛先 |
| `relay_queue` | ID、ユーザー、暗号化したメール、預かる期限 |
| `waitlist` | ID、Appleのアカウント、使う言葉、登録した日時、状態（待ち／招いた） |

## 4. ER図

```mermaid
erDiagram
  users ||--o{ sessions : ""
  users ||--o{ notification_targets : ""
  users ||--o{ agents : ""
  users ||--o{ services : ""
  users ||--o{ mail_connections : ""
  users ||--o{ addresses : ""
  users ||--o{ audit_logs : ""
  users ||--o{ sender_kinds : ""
  users ||--o{ devices : "ホスティング版"
  users ||--o{ relay_queue : "ホスティング版"
  users ||--o{ held_mails : ""

  agents ||--o{ agent_credentials : ""
  agents ||--o{ request_keys : ""
  agents ||--o{ waits : ""
  approval_requests |o--o{ waits : ""
  services ||--o{ service_domains : ""
  agents ||--o{ ledger_entries : ""
  addresses ||--o{ ledger_entries : ""
  services ||--o{ ledger_entries : ""
  mail_connections ||--o| addresses : "普段使い"
  mail_connections ||--o{ held_mails : ""

  agents ||--o{ view_rules : ""
  agents ||--o{ confirm_settings : ""
  services ||--o{ confirm_settings : ""
  agents ||--o{ attachment_rules : ""
  agents ||--o{ send_rules : ""
  addresses |o--o{ send_rules : "普段使い"
  agents ||--o{ personal_senders : ""
  addresses ||--o{ personal_senders : "普段使い"
  agents ||--o{ audit_logs : ""

  addresses ||--o{ mails : ""
  mails ||--o{ attachments : ""
  mails ||--o{ codes : ""

  agents ||--o{ approval_requests : ""
  codes |o--o{ approval_requests : ""
  attachments |o--o{ approval_requests : ""
  outgoing_mails |o--o{ approval_requests : ""

  agents ||--o{ outgoing_mails : ""
  addresses ||--o{ outgoing_mails : "送信元"
  outgoing_mails ||--o{ outgoing_attachments : ""
  attachments |o--o{ outgoing_attachments : "転送"
  mails |o--o{ outgoing_mails : "返信先"
  outgoing_mails |o--o{ mails : "届いた返信"
```

## 5. 版ごとの置き場所

| 版 | 置き場所 |
|---|---|
| セルフホスト版 | テーブルはすべて、ユーザーのCloudflare（Durable Objects）。元のメールのデータと添付ファイルの中身は、ファイル置き場（Cloudflare R2）に置く |
| ホスティング版 | 端末とサーバーに分けて置く。台帳と権限は、サーバーで範囲をチェックするためにサーバーに置く。メールの中身は端末に置く。ほかの分け方は、端末とサーバーの分担とあわせて内部設計で決める |

- 元のメールと添付ファイルの中身をDurable Objectsに置かないのは、1件あたりに置ける大きさが小さく、入らないため
- `retired_addresses` は、ユーザーとつなげない。アカウントを消しても、消した専用アドレスを他のユーザーに発行しないようにするため
