# データ構造設計

状態：たたき台
最終更新：2026-12-14

## 1. 目的・方針

### 1-1. 目的

データの置き場の表の形（型、キー、索引）と、プログラムの中で受け渡す主な型を決める。

### 1-2. 方針

- 3〜4章は既存のセルフホスト版の表と索引。ホスティング版で追加・変更する部分は2-1の案で示す
- 個人の表はDurable ObjectsのSQLiteに置く。ホスティング版の全体台帳は個人の表から分ける
- 型は4つだけ使う：`TEXT`（文字）、`INTEGER`（整数）、`BLOB`（暗号化したもの）、JSON（`TEXT` にJSONで入れる）
- はい／いいえは `INTEGER` の1／0で持つ
- 日時は、1970年からのミリ秒（UTC）を `INTEGER` で持つ
- 主キーは、どの表も `id`（コード定義の頭の文字＋ランダムな文字列）。組で主キーにする表は、その表のところに書く
- 表どうしのつながりは書いておく。ただし、消すときに中身がずれないようにするのは、データベースの仕組みに頼らず、操作の中で守る（CRUD図の決まりどおり）
- 🔒の項目は、暗号化してから `BLOB` で置く
- 「（空可）」と書いた項目以外は、空にしない
- 表を作り替えた版（どこまで作り替えたか）は、表には入れず、置き場のキーと値の置き場に持つ。作り替えは番号の順に足していき、一度出したものは書き換えない

## 2. 表の一覧

| 表 | 中身 |
|---|---|
| `users` | ユーザーと設定（1行だけ） |
| `sessions` | 画面のログイン |
| `notification_targets` | 通知先 |
| `agents` | エージェントと、そのエージェントの設定 |
| `agent_credentials` | 接続の鍵と、ログイン連携の接続 |
| `request_keys` | 同じ呼び出しを見分ける番号 |
| `waits` | 待っている呼び出し |
| `addresses` | アドレス |
| `retired_addresses` | 消した専用アドレスのハッシュ |
| `services` | サービス |
| `service_domains` | サービスの送信元のドメイン |
| `ledger_entries` | 台帳 |
| `mail_connections` | 普段使いのメールとのつなぎ方 |
| `view_rules` | 見せる範囲 |
| `confirm_settings` | 確認の設定 |
| `send_rules` | 送れる範囲 |
| `personal_senders` | 普段使いのアドレスから送れるエージェント |
| `sender_kinds` | 送信元ごとに直したメールの種類 |
| `mails` | 受け取ったメール |
| `attachments` | 受け取った添付ファイル |
| `codes` | 取り出した認証コードとリンク |
| `approval_requests` | 承認の依頼 |
| `outgoing_mails` | 送るメール |
| `outgoing_attachments` | 送るメールの添付ファイル |
| `audit_logs` | 記録 |
| `app_state` | 運用の小さな状態（新しい版の確認結果など。FL2書き出しの対象外） |

- `attachment_rules`（受け取った添付ファイルの渡し方）は、v2で足した
### 2-1. ホスティング版での追加・変更（案）

| 保管場所 | 識別と整合性 |
|---|---|
| 全体の `accounts` | ログイン先の種類と識別番号の組を一意にする。ユーザーID、利用状態、適用プラン・上限と適用時点を持つ。再登録は別のID。連絡先や表示名で照合しない |
| 全体の `address_routes` と `retired_addresses` | 宛先の照合値を一意にする。前者は持ち主と受付番号、予約中・有効の状態を持つ。後者は持ち主への対応を残さない |
| 全体の `access_routes` | 種類（ログイン、接続の鍵、OAuth接続、添付リンク）と照合値の組を一意にし、内部ユーザーIDを引く。添付リンクなどの固定の期限は記録する。照合値は種類と対象の値からサーバー側の専用鍵で作るHMAC。クッキー、鍵、トークンやリンクそのものは置かない |
| 個人の `users`、`devices`、`sessions` | GitHub名を必須にしない。連絡先・同意の記録、保護した鍵と版、追加確認用の情報を管理する。ログインは本人確認済みの端末と対応させ、ブラウザの通知先は `notification_targets` に対象のログインIDを持たせる。ログアウトで通知先を外しても端末の登録は残す |
| 個人の `plan_usage` | 集計期間・枠の種類・送信の受付番号で予約と確定を区別。使用量と未確定分を同時に確認し、同じ結果を二重に足さない |
| 個人の処理記録 | 受信の受付番号・処理段階、添付リンクと接続・ファイル・期限の対応を保持。操作履歴と処理中の入力を分ける |

- `access_routes` は保管庫の場所を引くためだけに使う。個人の `sessions`、`agent_credentials`、添付リンクの発行記録を保存してから台帳に対応を登録し、両方がそろってから利用者に返す。重複登録で別人の対応を上書きしない。途中で止まった場合は同じ発行記録で再開し、不要な記録は消す
- ログインの有効期限は個人の `sessions.expires_at` だけで判定する。全体の台帳ではログインの `access_routes.expires_at` を `NULL` にする。利用のたびに個人側で有効なログインを確認して期限を延ばす。台帳の更新は不要で、期限切れや解除済みのログインは台帳に行が残っていても拒否する。
- 解除・期限切れでは個人側の記録を先に無効にし、対応する台帳の行を消す。削除が失敗したら再試行する。退会は `accounts` の利用停止を先に確定し、本人分の対応をすべて外す

- 3章で文字列とした件名・送受信先・本文なども、ホスティング版では保存前に暗号化する。鍵の版、ユーザー、データの種類とIDを照合して開く。4章の平文検索用の索引をそのまま持ち込まない
- 鍵を切り替える間は版ごとに読み分け、古いメールの復号を確認する。ユーザーの鍵を保護する運営側の鍵はデータと別に管理する。退会済みの鍵が復旧用コピーから戻らないことを確認する

## 3. 表ごとの項目

### 3-1. `users`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `usr_` |
| `github_login` | TEXT | ログインできるGitHubのアカウント |
| `locale` | TEXT | 使う言葉（`ja` など） |
| `retention_days` | INTEGER（空可） | 本文を残す日数。空はずっと |
| `display_name` | TEXT（空可） | 画面に出す自分の名前。空のときは `github_login` |
| `avatar` | TEXT（空可） | 自分のアイコンの設定JSON（絵文字＋背景カラー名、またはR2保存画像のMIME・バージョン）。空のときは名前の頭文字 |
| `created_at` | INTEGER | |

### 3-2. `sessions`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `ses_` |
| `token_hash` | TEXT | クッキーの値のハッシュ。重ならない |
| `device_name` | TEXT | ブラウザと端末の名前 |
| `device_id`（公式の案） | TEXT | → `devices`。本人の確認済み端末 |
| `last_used_at` | INTEGER | |
| `expires_at` | INTEGER | セルフホスト版は最後に使ってから30日。公式も最後に使ったときから数える。日数は未決 |

### 3-3. `notification_targets`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `ntf_` |
| `kind` | TEXT | `web_push` / `discord` / `telegram` |
| `session_id`（公式の案） | TEXT（空可） | `web_push` のときは登録時の `sessions` のIDが必須。Discord・Telegramでは空 |
| `label` | TEXT | 画面に出す名前（「Mac Chrome」など） |
| `secret` 🔒 | BLOB | ブラウザの通知の宛先と鍵、WebhookのURL、トークン。通知のリンクに使う画面の場所も一緒に入れる |
| `created_at` | INTEGER | |

### 3-4. `agents`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `agt_` |
| `name` | TEXT | |
| `status` | TEXT | `active` / `suspended` / `revoked` |
| `suspended_reason` | TEXT（空可） | `anomaly` / `inactive` / `self` / `user`（ユーザーが画面で一時停止した） |
| `links` | TEXT | `verified_only` / `all` |
| `auth_mails` | TEXT | `hidden` / `shown` |
| `daily_send_limit` | INTEGER | 1日に送れる宛先の人数 |
| `send_attachment` | TEXT | `always` / `within_range`。作るときは `within_range` |
| `last_used_at` | INTEGER（空可） | |
| `created_at` | INTEGER | |
| `revoked_at` | INTEGER（空可） | |
| `hidden_at` | INTEGER（空可） | 取り消したエージェントを、ユーザーがホームの一覧から消した時刻。行は残し、履歴に名前を出せるようにする（v2.1で足した） |
| `avatar` | TEXT（空可） | カスタムアイコン設定JSON（内蔵プロバイダーID、絵文字＋背景カラー名、またはR2保存画像のMIME・バージョン）。空のときは名前自動一致プロバイダーまたは頭文字モノグラム |

### 3-5. `agent_credentials`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `cred_` |
| `agent_id` | TEXT | → `agents` |
| `method` | TEXT | `oauth` / `key` |
| `key_hash` | TEXT（空可） | 鍵のハッシュ（鍵のとき）。重ならない |
| `oauth_client_id` | TEXT（空可） | ログイン連携の接続のID。v2.1より前のログイン連携の接続だけが持つ（そのトークンは、この値で行を探す） |
| `app_name` | TEXT（空可） | ログイン連携のとき、つないだアプリが名乗った名前。エージェントの詳細に出す（v2.1で足した） |
| `app_key` | TEXT（空可） | ログイン連携のとき、同じアプリかを見分けるための値（外とのつながりの3-1）。許す画面で、同じアプリのエージェントを上に並べるのにだけ使う（v2.1で足した） |
| `consent_hash` | TEXT（空可） | ログイン連携のとき、許した画面の1回きりの番号と、そのときのログインを合わせたハッシュ。重ならない。同じ画面から2回送られても、接続を1つにするため（v2.1で足した） |
| `consent_redirect` | TEXT（空可） | ログイン連携のとき、許した後にブラウザを戻した先（アプリの戻り先と1回きりのコード）。同じ画面から同じログインで1分以内にもう一度送られたら、同じ先に戻す。アプリがトークンを受け取ったら消す（v2.1で足した） |
| `created_at` | INTEGER | |

- ログイン連携のトークンそのものは、ログイン連携の部品が自分の置き場（Workers KV）に持つ。この表は、その接続がどのエージェントのものかだけを持つ
- ログイン連携は、1回許すごとに1行。トークンは、その行の `id` を持つ。同じアプリの接続のIDを、ほかのアカウントと分け合うアプリでも、アカウントごとに別のエージェントにつなげる
- v2.1より前の行の `app_name` と `app_key` は、次に許す画面を開いたときに、ログイン連携の部品が持つ接続の登録から埋める

### 3-6. `request_keys`

| 項目 | 型 | 中身 |
|---|---|---|
| `agent_id` | TEXT | 主キー（`agent_id` と `request_key` の組） |
| `request_key` | TEXT | |
| `operation` | TEXT | 操作の名前 |
| `result` | JSON | 1回目の結果（IDと状態だけ） |
| `created_at` | INTEGER | 24時間で消す |

### 3-7. `waits`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `wt_`。エージェントに返す `request_id` |
| `agent_id` | TEXT | → `agents` |
| `tool` | TEXT | 呼んだツール |
| `input` | JSON | 呼んだときの入力 |
| `status` | TEXT | `waiting_arrival` / `waiting_approval` / `done` / `not_arrived` / `expired` / `rejected` / `cancelled` |
| `approval_id` | TEXT（空可） | → `approval_requests` |
| `result` | JSON（空可） | 済んだときの結果（IDと状態だけ。コードの値は入れない） |
| `started_at` | INTEGER | 最初の呼び出し。5分を数え始める |
| `expires_at` | INTEGER | |

- 認証コードが届くのを待つ間は、まだ承認の依頼がない。そのため、`request_id` を承認の依頼とは別に持つ

### 3-8. `addresses`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `adr_` |
| `address` | TEXT | 小文字にして持つ。重ならない |
| `kind` | TEXT | `dedicated` / `personal` |
| `status` | TEXT | `active` / `paused` / `deleted` |
| `paused_at` | INTEGER（空可） | |
| `paused_by` | TEXT（空可） | `agent` / `user` |
| `deleted_at` | INTEGER（空可） | |
| `mail_connection_id` | TEXT（空可） | → `mail_connections`（普段使いのとき） |
| `created_at` | INTEGER | |

### 3-9. `retired_addresses`

| 項目 | 型 | 中身 |
|---|---|---|
| `address_hash` | TEXT | 主キー。小文字にしたアドレスのSHA-256 |
| `retired_at` | INTEGER | |

### 3-10. `services`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `svc_` |
| `name` | TEXT | 重ならない（大文字と小文字は区別しない） |
| `created_at` | INTEGER | |

### 3-11. `service_domains`

| 項目 | 型 | 中身 |
|---|---|---|
| `service_id` | TEXT | 主キー（`service_id` と `domain` の組） |
| `domain` | TEXT | 小文字にして持つ。サブドメインも当てはまる |
| `added_at` | INTEGER | |

- 届いたメールの送信元のドメインから、サービスを素早く引くため

### 3-12. `ledger_entries`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `led_` |
| `agent_id` | TEXT | → `agents` |
| `address_id` | TEXT | → `addresses` |
| `service_id` | TEXT（空可） | → `services`。発行した行では空でもいい |
| `source` | TEXT | `issued` / `reported` |
| `registered_at` | INTEGER | |

- 1つのアドレスに、`issued` の行は1つだけ
- 1体のエージェント、1つのアドレス、1つのサービスの組は、1行だけ。普段使いのアドレスでは、複数のエージェントが同じサービスを登録できるため。専用アドレスで登録できるのは持ち主だけなので、1つのアドレスと1つのサービスの組は1行になる

### 3-13. `mail_connections`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `con_` |
| `address_id` | TEXT | → `addresses`（普段使い） |
| `mail_service` | TEXT | `gmail` |
| `forward_address` | TEXT | 転送用のアドレス。重ならない |
| `confirm_code` 🔒 | BLOB（空可） | 確認待ちの間だけ。Gmailの確認のリンクか、確認コード。画面に出すときに、Gmailの確認のリンクの形（`https://mail.google.com/mail/vf-` で始まる）ならリンク、それ以外はコードとして出す |
| `status` | TEXT | `waiting_confirm` / `connected` / `disconnected` |
| `last_received_at` | INTEGER（空可） | |
| `send_method` | TEXT（空可） | `gmail_api` |
| `send_secret` 🔒 | BLOB（空可） | 送るための鍵（更新用のトークン） |
| `send_account` | TEXT（空可） | 送るためにつないだアカウントのアドレス |
| `send_status` | TEXT | `not_connected` / `connected` / `expired` |
| `created_at` | INTEGER | |

### 3-14. `view_rules`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `vr_` |
| `agent_id` | TEXT | → `agents` |
| `address_id` | TEXT（空可） | 条件：アドレス |
| `sender` | TEXT（空可） | 条件：送信元 |
| `service_id` | TEXT（空可） | 条件：サービス |
| `mail_kind` | TEXT（空可） | 条件：種類 |
| `origin` | TEXT | `manual` / `issued` / `shared` / `connected` |
| `origin_id` | TEXT（空可） | 自動でできた元（台帳の行、普段使いのメールの接続など） |
| `created_at` | INTEGER | |

- 空でない条件をすべて満たすメールを見せる
- `origin` を持つのは、共有をやめたり引き継いだりしたときに、自動でできた決まりだけを消したり移したりするため

### 3-15. `confirm_settings`

| 項目 | 型 | 中身 |
|---|---|---|
| `agent_id` | TEXT | 主キー（`agent_id` と `service_id` の組） |
| `service_id` | TEXT | |
| `mode` | TEXT | `none` / `always` |

- 行がないときは、そのエージェントが削除されていないアドレス（専用でも普段使いでも）で台帳に載せたサービスは `none`（確認なし）、台帳にないサービスは `always`（毎回確認）

### 3-16. `send_rules`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `sr_` |
| `agent_id` | TEXT | → `agents` |
| `scope` | TEXT | `dedicated` / `personal` |
| `address_id` | TEXT（空可） | どの普段使いのアドレスか（`personal` のとき） |
| `recipient` | TEXT | 宛先の条件（アドレスか、`@` で始まるドメイン） |
| `created_at` | INTEGER | |

### 3-17. `personal_senders`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `ps_` |
| `agent_id` | TEXT | → `agents` |
| `address_id` | TEXT | → `addresses`（普段使い） |
| `allowed_at` | INTEGER | |

- エージェントとアドレスの組は、1行だけ

### 3-18. `sender_kinds`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `snd_` |
| `sender` | TEXT | 送信元のアドレス。重ならない |
| `kind` | TEXT | メールの種類 |

ホスティング版 Web では、利用者がメール詳細から分類を変更する。送信元は利用者別・用途別の鍵付きハッシュで照合し、書き出し用の値は `sender_kind_boxes` に版付きで暗号化する。過去のメールは見出しを128通ずつ開き、一致したIDの種類だけを変更する。設定を解除しても過去の分類は戻さない。エージェント経由の変更は、承認依頼への送信元の平文保存を避けるため、この段階では公開しない。

### 3-19. `mails`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `m_` |
| `address_id` | TEXT | → `addresses`（届いたアドレス） |
| `from_address` | TEXT | 送信元（小文字） |
| `sender_verified` | INTEGER | |
| `subject` | TEXT | 件名（コードとリンクを伏せたもの）。人間の画面の一覧では、伏せた所を短い印（「［コード］」）にして出す。開いたメールでは、R2の元のメールの件名を出す |
| `agent_text` | TEXT | エージェントに渡す本文（伏せたもの） |
| `raw_key` | TEXT | 元のメールの、ファイル置き場の中の場所 |
| `message_id` | TEXT（空可） | |
| `in_reply_to` | TEXT（空可） | |
| `references` | JSON（空可） | Message-IDの並び |
| `reply_to_outgoing_id` | TEXT（空可） | → `outgoing_mails`（返信と見分けたとき） |
| `kind` | TEXT | メールの種類 |
| `risk` | JSON（空可） | 怪しい印の理由の並び。なければ空 |
| `status` | TEXT | `normal` / `quarantined` / `discarded` |
| `quarantine_reason` | TEXT（空可） | |
| `hidden_from_agents` | INTEGER | |
| `received_at` | INTEGER | |
| `delete_at` | INTEGER（空可） | 空はずっと |
| `owner_read_at` | INTEGER（空可） | 画面で最初に開いた日時（空は未読） |

### 3-20. `attachments`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `a_` |
| `mail_id` | TEXT | → `mails` |
| `name` | TEXT | |
| `type` | TEXT | ファイルの種類 |
| `size` | INTEGER | バイト |
| `content_key` | TEXT | ファイル置き場の中の場所 |
| `blocked` | TEXT（空可） | どの設定でも渡さない理由（`executable`：実行ファイル、`mismatch`：拡張子と中身が合わない）。受け取ったときに決める。空は渡してよいか、まだ確かめていない |
| `checked` | INTEGER | 中身を確かめたか（0か1）。v2より前に受け取ったファイルは0で、エージェントが求めたときに確かめて1にする。確かめるまでは渡さない |

#### ホスティング版 Web の保存形式（3-19、3-20）

- `mail_boxes` はメールIDごとに鍵の版、一覧用の暗号文（送信元・件名）、詳細用の暗号文（エージェント用本文・Message-ID・返信の情報）を持つ。`attachment_boxes` は添付IDごとに鍵の版と名前・種類の暗号文を持つ。共通テーブルの対応する列は空にし、親の削除時に暗号文も削除する。再取得の記録には添付IDだけを残し、名前と種類は毎回開き直す。
- 宛先の閲覧範囲を指定時に確かめ、状態・要対応の対象ID・アドレスID・種類・受信日時で候補を絞る。受信日時とメールIDの降順の索引（状態別も用意）を使い、一覧用の暗号文を最大128通ずつ開く。検索と閲覧範囲の判定に使い、必要な件数が揃えば止める。応答前に最新の権限で絞り直す。復号した内容はその呼び出しの中だけで持つ。
- メール用の鍵の初版は利用者別の鍵から導出する。交換時は新しい版を利用者別の鍵で暗号化し、版の切替と一緒に保存する。旧版は過去のメールを開くために維持する。原文と添付はR2に書き込む前に保存先ごとの鍵で暗号化し、部分取得でも全体の改ざんを検査する。鍵や版が不正なら平文として読み直さない。
- この形式はホスティング版 Web 第3段階からの新規受信が対象。以前の検証用データを自動変換しない。セルフホスト版の保存形式は変更しない。

### 3-21. `codes`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `cd_` |
| `mail_id` | TEXT | → `mails` |
| `address_id` | TEXT | 素早く引くため、メールから写しておく |
| `service_id` | TEXT（空可） | 送信元のドメインで、全体から最初に当たったサービス。どれにも当たらなければ空。渡すときは、エージェントの台帳で決め直す（処理ロジック「6-1. 最初の呼び出し」） |
| `kind` | TEXT | `code` / `link` |
| `value` 🔒 | BLOB | |
| `status` | TEXT | `pending` / `expired` |
| `received_at` | INTEGER | |
| `expires_at` | INTEGER | 期限（届いてから5分。承認の依頼を作ったら、今の期限と依頼の期限の遅いほう。承認の後は、承認してから10分） |

### 3-22. `approval_requests`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `req_` |
| `agent_id` | TEXT | → `agents` |
| `kind` | TEXT | `code` / `send` / `operation` / `attachment` |
| `target_id` | TEXT（空可） | コードか、送るメールか、受け取ったメール（`attachment` のとき。1通のメールのファイルをまとめて1つの依頼にする）のID |
| `operation` | TEXT（空可） | 操作の名前（`operation` のとき） |
| `operation_input` | JSON（空可） | 操作の入力（`operation` のとき） |
| `status` | TEXT | `pending` / `approved` / `rejected` / `expired` / `cancelled` |
| `created_at` | INTEGER | |
| `expires_at` | INTEGER | 種類ごとの期限（`code`：10分後、`operation`：1時間後、`send` と `attachment`：24時間後） |
| `decided_at` | INTEGER（空可） | |

### 3-23. `outgoing_mails`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `out_` |
| `agent_id` | TEXT | → `agents` |
| `from_address_id` | TEXT | → `addresses` |
| `to` | JSON | 宛先の並び |
| `cc` | JSON | |
| `recipient_count` | INTEGER | 1日に送れる数を数えるため |
| `subject` | TEXT | |
| `body` | TEXT | |
| `message_id` | TEXT | 本プロダクトが付けたもの |
| `reply_to_mail_id` | TEXT（空可） | → `mails` |
| `status` | TEXT | `waiting` / `sent` / `rejected` / `expired` / `failed` / `cancelled`。ホスティング版では `send_unknown`（結果未確認）も使う案 |
| `created_at` | INTEGER | |
| `sent_at` | INTEGER（空可） | |
| `delete_at` | INTEGER（空可） | |
| `deleted_at` | INTEGER（空可） | 画面からのソフト削除日時（Undo復元用） |

### 3-24. `outgoing_attachments`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `oa_` |
| `outgoing_mail_id` | TEXT | → `outgoing_mails` |
| `name` | TEXT | |
| `type` | TEXT | |
| `size` | INTEGER | |
| `content_key` | TEXT | |

### 3-25. `audit_logs`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `log_` |
| `at` | INTEGER | |
| `actor` | TEXT | `agent` / `user` / `system` |
| `agent_id` | TEXT（空可） | |
| `action` | TEXT | 記録する操作 |
| `operation` | TEXT（空可） | 使ったツールの名前（エージェントがツールを使ったとき） |
| `result` | TEXT | |
| `target_id` | TEXT（空可） | 中身は載せない |

### 3-26. `app_state`

| 項目 | 型 | 中身 |
|---|---|---|
| `key` | TEXT | 主キー（`latest_release`：新しい版の確認結果、`update_key`：更新に使うGitHubの鍵（リポジトリ、暗号化した鍵、期限）、`update_run`：始めた更新（頼んだ版、始めた日時、状態、手順）） |
| `value` | JSON | 値（例：`{ "version": "1.1.0", "url": "https://github.com/..." }`） |
| `updated_at` | INTEGER | 最終更新日時 |

### 3-27. `attachment_rules`

| 項目 | 型 | 中身 |
|---|---|---|
| `id` | TEXT | `ar_` |
| `agent_id` | TEXT | → `agents` |
| `sender` | TEXT | 送信元のアドレスか `@ドメイン`（小文字） |
| `mode` | TEXT | `withhold` / `ask` / `provide` |
| `created_at` | INTEGER | |

- `(agent_id, sender)` で1つ。アドレスの決まりを、ドメインの決まりより先に使う
- 決まりがない送信元は `ask`（毎回確認）
- ホスティング版は送信元の照合用に、利用者とエージェントごとに異なる鍵付きハッシュを使う。表示・書き出し用の送信元は `attachment_rule_boxes` に暗号化して置き、決まりの削除時に一緒に消す。以前の平文の決まりは保管庫の初回利用時に変換する。添付ファイルを渡すときはその時点の決まりを参照する。

## 4. 索引

| 表 | 索引 | 使うところ |
|---|---|---|
| `sessions` | `token_hash` | ログインの確認 |
| `agent_credentials` | `key_hash`、`oauth_client_id` | 接続の確認 |
| `addresses` | `address` | 受け付け |
| `service_domains` | `domain` | 送信元からサービスを引く |
| `ledger_entries` | `address_id`、`agent_id`、`service_id` | 持ち主、台帳、範囲の確認 |
| `view_rules` | `agent_id` | 範囲の確認 |
| `mails` | `(address_id, received_at)`、`message_id`、`from_address`、`delete_at` | 一覧、返信の見分け、期限の処理 |
| `codes` | `(address_id, received_at)`、`expires_at` | コードを渡す、期限の処理 |
| `approval_requests` | `(status, expires_at)`、`agent_id` | 待っている承認、期限の処理 |
| `waits` | `(agent_id, status)`、`expires_at` | 呼び直し、期限の処理 |
| `outgoing_mails` | `(agent_id, sent_at)`、`message_id`、`(from_address_id, sent_at)` | 送れる数、返信の見分け |
| `audit_logs` | `at`、`(agent_id, at)` | 記録の画面、おかしな動きの検知 |

- 3-12の「1行だけ」の決まりは、重ならない索引で守る（`issued` の行はアドレスごとに1つ、エージェントとアドレスとサービスの組は1つ）

## 5. プログラムの中の主な型

### 5-1. 誰が呼んだか（`Actor`）

呼び出し元の種別は共通。公式では、入口で検証したユーザーIDと、その人だけに限った保存先・鍵を別に渡す。`system` の場合も対象ユーザーの範囲を越えない。

```ts
type Actor =
  | { type: "agent"; agent_id: AgentId; credential_id: CredentialId }
  | { type: "user"; session_id: SessionId }
  | { type: "system" }
```

### 5-2. 操作の結果（`OpResult`）

```ts
type OpResult<T> = {
  status: string         // ok、waiting_approval などの結果か、エラー
  data?: T
  request_id?: WaitId    // 待っているとき
  retry_after?: number   // 何秒後に呼び直すか
  message_id: string     // 画面に出す文か、next_step の文のID
  message_params?: Record<string, string | number>  // 文の波かっこに入れる値（A08の {field} など）
}
```

### 5-3. Queuesに入れる形（`MailJob`）

以下はセルフホスト版。ホスティング版ではユーザーID、受付番号、段階だけを渡す案。処理のたびに本人の受付記録を照合し、原文の場所と確認結果を引く。転送の場合は受付時の接続IDと転送設定の版も本人の保管庫に記録する。転送を解除したり転送先を作り直したりしたときに版を変え、同じ接続IDを再利用しても旧設定の受信処理を引き継がない。本文・抽出値・復号鍵をキューに入れない。

```ts
type MailJob = {
  stage: "verify" | "store" | "notify"
  raw_key: string                    // 元のメールの場所
  address_id: AddressId              // 届いたアドレス
  connection_id?: MailConnectionId   // 普段使いのメールの転送のとき
  received_at: number
  mail_id: MailId                    // 受け付けで決める
  sender_verified?: boolean          // 送信元の確認の結果（verify の後）
}
```

- 段階の結果は、次の段階に渡す形に書き足していく。本文は入れず、場所だけを渡す
- メールのIDを受け付けで決めるのは、元のメールを置く場所（`{ユーザー}/{メールのID}/raw`）に使うため

### 5-4. 型の書き方

- 項目の名前は、どの型もsnake_caseにする。表の項目、ツールの入出力と同じ名前にして、名前を直す処理をなくすため（コーディング規約「3-2. 形」）
- IDは、種類ごとに別の型（`AgentId`、`AddressId` など）にする。違う種類のIDを取り違えないようにするため（コーディング規約「4. 型」）

## 6. 確かめること

- [x] Durable ObjectsのSQLiteで、表どうしのつながりの仕組み（外部キー）がどう動くか（確認済み：はじめから効いている。ない行を指す行は、書き込むときに断られる。消すときに中身をずらさないのは、方針どおり操作の中で守る）
- [ ] Durable ObjectsのSQLiteで、1つの置き場に置ける量が、メールの量に足りるか
