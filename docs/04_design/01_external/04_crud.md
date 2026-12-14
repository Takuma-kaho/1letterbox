# CRUD図

状態：たたき台
最終更新：2026-12-14

## 1. 目的・方針

### 1-1. 目的

どの操作が、どのデータを作り（C）、読み（R）、変え（U）、消すか（D）を決める。作る処理や消す処理がないデータを見つける。

### 1-2. 方針

- 行は、操作一覧の操作と、裏で動く処理に分ける。画面とエージェントは同じ操作を呼ぶので、分けない
- 「段階」は、エージェントが呼ぶときの許可（1：そのまま／2：承認つき／3：人間だけ）。人間は、どの段階の操作もできる
- どの操作も、共通して次のことをする。下の表には書かない
  - `audit_logs` を作る
  - エージェントが呼んだときは、`agent_credentials` を読み、`agents` の「最後に使った日時」を変える
  - 書き込みの操作では、`request_keys` を読んで、同じ呼び出しかを確かめる。初めてなら作る
  - 待つ結果（`waiting_arrival`、`waiting_approval`）を返すときは、`waits` を作る。`request_id` を付けた呼び直しでは、`waits` を読んで変える
  - 段階2の操作をエージェントが呼んだときは、実行する前に `approval_requests` を作る
- ホスティング版ではログイン・接続・添付リンクの照合値から `access_routes` を引き、`accounts` の利用状態と個人の保管庫の権限を確認する。利用枠を使う操作は実行時にプランと利用量を読み、必要な枠を確保してから実行する。以下の公式サービス専用の表・処理は設計案

## 2. CRUD表

### 2-1. アドレスと台帳

| 操作 | 段階 | C | R | U | D |
|---|---|---|---|---|---|
| アドレスを発行する | 1 | `addresses`、`address_routes`（ホスティング版）、`services`（サービスを伝えたとき。なければ）、`ledger_entries`（発行した行。サービスは伝えたときだけ）、`view_rules`（持ち主が読める決まり） | `addresses`（発行できる数の上限）、`retired_addresses`（消したアドレスと重ならないか） | | |
| 台帳に登録する（自分の専用アドレス） | 1（すでに送信元のドメインがあるサービスか、ほかのエージェントが使っているサービスに、送信元のドメインを増やすときと、ほかのサービスのドメインと重なるドメインを足すときは2） | `services`（なければ）、`ledger_entries`（その組の行がなければ）、`service_domains`（送信元のドメインを増やすとき） | `addresses`、`ledger_entries`（持ち主か、その組の行がもうあるか。ほかのエージェントが使っているか）、`services`、`service_domains`、`view_rules`・`confirm_settings`（ほかのエージェントが使っているか） |  | |
| 台帳に登録する（普段使いのアドレス） | 2 | `services`（なければ）、`ledger_entries`、`service_domains`（送信元のドメインを増やすとき） | `addresses`、`services` |  | |
| 届いたメールの送信元のドメインを、台帳のサービスに足す | 3 | `service_domains` | `mails`、`ledger_entries`（そのアドレスの台帳のサービス）、`services` | `codes`（そのドメインからそのアドレスに届いた、渡す前のコードを、そのサービスのものにする） | |
| 台帳に登録したものを外す | 1 | | `ledger_entries`（登録した行か。発行した行は外せない）、`addresses`、`services` | | `ledger_entries`、`services`・`service_domains`（`ledger_entries`、`view_rules`、`confirm_settings`、`codes` のどれからも使われていなければ）、`confirm_settings`（そのエージェントの、そのサービスの分。そのエージェントが、他のアドレスでそのサービスを使っていなければ） |
| 台帳を見る | 1 | | `ledger_entries`、`view_rules`（共有されたアドレス）、`addresses`、`services`、`agents` | | |
| すべてのアドレスを見る（`list_addresses`） | 3 | | `addresses`、`ledger_entries`、`services`、`service_domains`、`view_rules`、`agents` | | |
| アドレスを止める／再開する（エージェントが止めたものを再開する：1。人間が止めたものを再開する：2） | 1／2 | | `addresses`、`ledger_entries`（持ち主か） | `addresses`（状態、止めた人） | |
| アドレスを消す | 1／2（ほかのエージェントが読んでいるもの） | `retired_addresses` | `addresses`、`ledger_entries` | `addresses`（状態を「消した」にする）、`mails`（エージェントに見せないようにする）、`approval_requests`（そのアドレスの待っているものを取り消す）、`outgoing_mails`（そのアドレスから送る、承認待ちのものを取り消す） | `address_routes`（ホスティング版）、`ledger_entries`、`services`（使う行が他になければ）、`confirm_settings`（持ち主のエージェントの、そのアドレスで使ったサービスの分。そのエージェントが、他のアドレスでそのサービスを使っていなければ）、`view_rules`（そのアドレスの分）、`codes`（そのアドレスの分） |
| 引き継ぐ | 2 | | `ledger_entries` | `ledger_entries`、`view_rules`（持ち主が読める決まりを、新しいエージェントに移す）、`approval_requests`・`outgoing_mails`（前のエージェントの、そのアドレスの承認待ちを取り消す） | `view_rules`（前のエージェントの、そのアドレスの分の残り。ほかのエージェントへの共有は残す） |
| 共有する | 2 | `view_rules` | `ledger_entries` | | |
| 共有をやめる | 1 | | `view_rules`、`ledger_entries` | | `view_rules` |
| 画面から共有をやめる（`unshare_agent_address`） | 3 | | `view_rules`、`addresses` | | `view_rules` |

### 2-2. メール

| 操作 | 段階 | C | R | U | D |
|---|---|---|---|---|---|
| メールの一覧を見る、読む | 1 | | `mails`、`attachments`、`view_rules`、`outgoing_mails`（自分が送ったメールへの返信か）、`personal_senders`・`ledger_entries`（今もそのアドレスから送れるか）、`attachment_rules`、`agents` | | |
| 受け取った添付ファイルを受け取る | 1 | `approval_requests`（渡し方が毎回確認のとき。1通のメールにつき1つ） | `mails`、`attachments`、`view_rules`、`attachment_rules`、`agents` | | |
| すべてのメールを読む | 3 | | `mails`、`attachments`、`outgoing_mails`、`outgoing_attachments`、`view_rules`・`agents`・`addresses`・`services`（読めるエージェントを出すため） | | |
| 認証コードを受け取る | 1 | `approval_requests`（毎回確認のとき。送信元を確かめられなかったメールのコード、怪しい印が付いたメールのコード、共有された専用アドレスに届いた台帳にないサービスのコードのとき） | `codes`、`mails`（送信元を確かめられたか、怪しい印）、`addresses`、`ledger_entries`、`services`、`confirm_settings`、`view_rules` | `approval_requests`、`codes`（承認の依頼を作ったとき、期限を延ばす）、`waits` | `codes`（渡したら） |
| メールを送る | 1 | `outgoing_mails`、`outgoing_attachments`、`approval_requests`（承認が要るとき） | `send_rules`（送るアドレスの分）、`personal_senders`（普段使いのアドレスから送れるか）、`agents`、`addresses`（送信元がそのエージェントの専用アドレスか、普段使いのアドレスか）、`mail_connections`（普段使いのアドレスから送るとき。送信がつながっているか）、`ledger_entries`、`outgoing_mails`（今日送った宛先の人数）、`attachments`・`attachment_rules`（転送のとき。読んでいいものか） | `outgoing_mails` | |
| 送信元のメールの種類を直す | 2 | `sender_kinds` | `sender_kinds` | `sender_kinds` | `sender_kinds`（直しをやめるとき） |
| 隔離したメールを渡す／捨てる／捨てたものを隔離に戻す | 3 | `codes`（渡すとき、認証コードとリンクを取り出す） | `mails`、`attachments` | `mails` | |

### 2-3. 権限と設定

| 操作 | 段階 | C | R | U | D |
|---|---|---|---|---|---|
| 自分の権限を見る | 1 | | `view_rules`、`confirm_settings`、`attachment_rules`、`send_rules`、`personal_senders`、`addresses`（送れる普段使いのアドレス）、`agents` | | |
| 自分の権限を変える（決まりを外す、値を厳しくする：1。決まりを足す、値を緩める：2。普段使いのアドレスの送れる範囲を足すのは除く） | 1／2 | `view_rules`、`send_rules`、`confirm_settings`、`attachment_rules` | 左と同じ | `confirm_settings`、`attachment_rules`、`agents`（リンク、認証メールを見せるか、送れる数、送るメールの添付ファイル） | `view_rules`、`send_rules` |
| 自分の接続を止める | 1 | | `agents` | `agents` | |
| 普段使いのアドレスから送れるようにする（3）／やめる（1） | 3／1 | `personal_senders`（アドレスごと） | `personal_senders`、`agents`、`addresses`、`mail_connections` | | `personal_senders`、`send_rules`（やめたとき、そのアドレスの分） |
| 普段使いのアドレスの送れる範囲を足す | 3 | `send_rules` | `send_rules`、`personal_senders` | | |
| 自分の記録を見る | 1 | | `audit_logs` | | |
| 自分の待ち中の依頼を見る | 1 | | `waits`、`approval_requests` | | |
| 保持期間を変える | 2 | | `users` | `users` | |
| 言語を変える | 3 | | `users` | `users` | |
| 自分の名前とアイコンを変える | 3 | | `users` | `users` | |
| 普段使いのメールとの接続を外す | 2 | | `mail_connections` | `mail_connections`（外した。送るための鍵を消し、送信のつながりも外す） | `address_routes`（ホスティング版）、`personal_senders`、`send_rules`（そのアドレスの分） |
| 普段使いのメールをつなぐ | 3 | `mail_connections`、`addresses`（普段使い）、`address_routes`（ホスティング版）、`view_rules`（初めてつなぐアドレスのとき。取り消していないすべてのエージェントが、そのアドレスのメールを読める決まり） | `mail_connections`（前に外したもの）、`agents` | `mail_connections`（つなぎ直すとき） | |
| 送信をつなぐ／つなぎ直す／外す（普段使いのアドレス） | 3 | | `mail_connections` | `mail_connections`（送り方、送るための鍵、つないだアカウントのアドレス、送信のつながりの状態。外すときは、鍵を消す） | `personal_senders`・`send_rules`（外すとき、そのアドレスの分） |
| 転送用のアドレスを作り直す | 3 | `address_routes`（ホスティング版） | `mail_connections` | `mail_connections` | `address_routes`（ホスティング版。古いアドレス） |
| 通知の設定 | 3 | `notification_targets` | `notification_targets` | `notification_targets` | `notification_targets` |
| 通知先を試す | 3 | | `notification_targets` | | |
| ホームのまとめを見る | 3 | | `approval_requests`、`mails`、`agents`、`notification_targets`、`mail_connections`（警告を出すか） | | |
| 記録を見る（すべてのエージェントの分） | 3 | | `audit_logs`、`agents` | | |
| エージェントを登録する（鍵） | 3 | `agents`、`agent_credentials`、`view_rules`（普段使いのアドレスごとに、そのアドレスのメールを読める決まり。つないでいるかに関わらない） | `addresses` | | |
| エージェントの接続を許す（ログイン連携。新しく登録する） | 3 | `agents`、`agent_credentials`（1回許すごとに1行。アプリの名前と見分ける値も入れる）、`view_rules`（鍵のときと同じ）、`audit_logs` | `sessions`、`agent_credentials`（同じアプリのエージェントを上に並べるため）、`agents` | `agent_credentials`（アプリが分からない前の接続に、アプリを埋める） | |
| エージェントの接続を許す（ログイン連携。前のエージェントとしてつなぎ直す） | 3 | `agent_credentials`（この接続を、選んだエージェントに付ける）、`audit_logs` | `sessions`、`agents`（取り消していないか） | | `agent_credentials`（選んだエージェントの前のログイン連携の接続。新しい接続が初めて使われたときに消す。鍵と、ほかのエージェントの接続は残す） |
| エージェントの1体ごとの設定を見る（`get_agent`） | 3 | | `agents`、`agent_credentials`、`view_rules`、`confirm_settings`、`addresses`、`services` | | |
| 画面からエージェントの権限を変える（`change_agent_permission`） | 3 | `view_rules`、`send_rules`、`confirm_settings`、`attachment_rules` | 左と同じ | `confirm_settings`、`attachment_rules`、`agents`（リンク、認証メールを見せるか、送れる数、送るメールの添付ファイル） | `view_rules`、`send_rules`、`attachment_rules` |
| エージェントの名前を変える | 3 | | `agents` | `agents` | |
| 取り消したエージェントを一覧から消す／戻す | 3 | | `agents` | `agents` | |
| エージェントを一時停止する | 3 | | `agents` | `agents` | |
| 止まったエージェントを再開する | 3 | | `agents` | `agents` | |
| エージェントを取り消す | 3 | | `agents` | `agents`、`approval_requests`（待っているものを取り消す）、`outgoing_mails`（承認待ちを取り消す） | `agent_credentials` |
| 待っている承認を見る | 3 | | `approval_requests`、`agents`、`codes`・`mails`（送信元と、確かめられたか。値は読まない）、`addresses`、`services`、`send_rules` | | |
| 承認する／拒否する | 3 | `send_rules`（専用アドレスの送信承認で、次回から承認なしにする指定のとき） | `approval_requests`、`codes`、`attachments`、`outgoing_mails`、`outgoing_attachments`、`send_rules` | `approval_requests`、`outgoing_mails`（もう一度確かめて駄目なら、取り消した）、`codes`（承認したとき、期限を承認から10分にする）、`waits` | `codes`（拒否したとき） |
| ログインする | 3 | `sessions`、初回は `users`、ホスティング版は `accounts` と確認済みの `devices` | `users`、公式では `accounts`、`devices` | `sessions` | |
| ログイン中の端末を取り消す | 3 | | `sessions`、公式では `devices` | | 該当するログイン。公式ではその端末の登録、関連するログインとブラウザ通知先も削除 |
| ログアウトする（ホスティング版） | 3 | | `sessions`、`notification_targets` | | 今のログインとそれに関連するブラウザ通知先。`devices` は残す |
| データの書き出し | 3 | | ファイル仕様4-2の対象のみ | | |
| 新しい版に更新する（セルフホスト版） | 3 | | `users` | | |
| プランを確認・管理する（ホスティング版） | 3 | | `accounts`、`plan_usage`、現在の登録件数、契約処理から本人向けの表示項目（データ交換仕様5章） | | |
| メールを完全削除する（ホスティング版） | 3 | | 本人のゴミ箱の対象 | 保留中の処理を無効化 | 対象のメール・添付・抽出値・検索用データとファイル |
| 退会する（ホスティング版） | 3 | `retired_addresses`、削除の進み具合 | `accounts`、本人のデータ | 利用を停止、課金停止と削除を別々に追跡 | 宛先・接続・端末・個人データと鍵。例外はセキュリティ設計10章 |
| すべてのデータを消す（セルフホスト版） | 3 | `retired_addresses`（消していない専用アドレスの分も） | | | すべて（`retired_addresses` は残す） |

人間が画面で全体を見るときは、すべてのテーブルを読む。メールは、認証メールも含めて、元のメールから見せる。秘密情報（🔒）は見せない。

### 2-4. 裏で動く処理

| 処理 | C | R | U | D |
|---|---|---|---|---|
| 専用アドレスのメールを受け取る | `mails`、`attachments`、`codes`（隔離しないとき）、`audit_logs` | `address_routes`（ホスティング版）、`users`（保持期間、言葉）、`addresses`（止めたか、誰が止めたか）、`retired_addresses`（消したアドレスか）、`services`・`service_domains`（送信元のドメイン、怪しい印）、`outgoing_mails`（送ったメールへの返信か）、`sender_kinds`、`notification_targets` | | |
| 普段使いのメールの転送を受け取る | `mails`、`attachments`、`codes`、`audit_logs` | `address_routes`（ホスティング版）、`users`、`mail_connections`（外した接続には受け取らない）、`addresses`、`services`・`service_domains`（送信元のドメイン）、`outgoing_mails`・`mails`（送ったメールへの返信か。Message-IDで分からなければ、宛先、件名、送った日時で見分ける）、`sender_kinds`、`notification_targets` | `mail_connections`（確認のメールなら、確認コードを置く。確認のメール以外の転送が初めて届き、ARCの署名を確かめられたら、確認待ち→つながっているにして、確認コードを消す。最後に受け取った日時（ARCの署名を確かめられたときだけ）） | |
| メールを送る（承認の後も含む） | `audit_logs` | `outgoing_mails`、`outgoing_attachments`、`mail_connections`（普段使いのアドレスから送るとき） | `outgoing_mails`（送った／失敗、Message-ID）、`mail_connections`（送信のつながりが切れていると分かったとき） | |
| 承認された操作を実行する | `audit_logs`。ほかは操作ごとに、2-1〜2-3と同じ | `approval_requests` | 操作ごとに、2-1〜2-3と同じ | 操作ごとに、2-1〜2-3と同じ |
| 通知を送る | | `notification_targets`、公式では端末の有効性も確認 | | |
| ログイン・接続・添付リンクの発行と失効（ホスティング版） | 発行時に `access_routes` | `accounts` と本人のログイン・接続・リンクの記録 | 本人の記録を先に無効化 | 失効した対応、退会時は本人の対応すべて |
| 契約変更を反映する（ホスティング版） | 運営側で通知の処理記録 | 契約の最新状態、`accounts` | `accounts` のプラン・上限・適用時点 | |
| 利用量を確定する（ホスティング版） | `plan_usage`（期間の初回） | 予約、実行結果 | `plan_usage` | 不要になった予約 |
| おかしな動きを見つける | `audit_logs` | `audit_logs` | `agents`（止める） | |
| 期限の処理（定期） | | すべての期限 | `approval_requests`（期限切れ）、`outgoing_mails`（期限切れ）、`codes`（期限切れ）、`waits`（期限切れ）、`agents`（90日使っていなければ止める） | `mails`、`attachments`、`codes`、`approval_requests`、`outgoing_mails`、`outgoing_attachments`、`audit_logs`、`sessions`、`request_keys`、`waits` |

- 隔離したメールからは、受け取ったときに認証コードを取り出さない。人間が渡すと決めたときに取り出す
- 止めたアドレスに届いたメールも、送信元の確認を通し、怪しい印を付ける
- メールを受け取ったときに、認証コードとログイン用のリンクを伏せた本文を作って `mails` に置く。メールを読む操作では、伏せるために `codes` を読まない。`codes` を渡して消した後も、伏せたままにするため

## 3. テーブルごとの確認

| テーブル | 作る操作・処理 | 消す操作・処理 |
|---|---|---|
| `users` | 導入、ログインする | アカウントを消す |
| `sessions` | ログインする | ログアウト、ログイン中の端末を取り消す、期限の処理 |
| `notification_targets` | 通知の設定 | 通知の設定。公式のブラウザ通知はログアウト・失効・端末解除・退会でも削除 |
| `agents` | エージェントを登録する | アカウントを消す（取り消しは、状態を変えるだけ） |
| `agent_credentials` | エージェントを登録する | エージェントを取り消す |
| `request_keys` | 書き込みの操作すべて | 期限の処理 |
| `waits` | 待つ結果を返す操作（認証コードを受け取る、承認が要る操作） | 期限の処理 |
| `addresses` | アドレスを発行する、普段使いのメールをつなぐ | アカウントを消す（専用アドレスを消すのは、状態を変えるだけ。普段使いの接続は、外しても残す） |
| `retired_addresses` | アドレスを消す、アカウントを消す | 消さない |
| `services` | アドレスを発行する、台帳に登録する | アドレスを消す、台帳に登録したものを外す（使う行が他になければ） |
| `service_domains` | 台帳に登録する、届いたメールの送信元のドメインを、台帳のサービスに足す | サービスを消すとき、一緒に消す |
| `ledger_entries` | アドレスを発行する、台帳に登録する | アドレスを消す、台帳に登録したものを外す |
| `mail_connections` | 普段使いのメールをつなぐ | アカウントを消す（外すのは、状態を変えるだけ） |
| `view_rules` | アドレスを発行する、自分の権限を変える、共有する、普段使いのメールをつなぐ、エージェントを登録する | 自分の権限を変える、共有をやめる、引き継ぐ、アドレスを消す |
| `send_rules` | 自分の権限を変える、普段使いのアドレスの送れる範囲を足す | 自分の権限を変える、普段使いのアドレスから送るのをやめる |
| `personal_senders` | 普段使いのアドレスから送れるようにする | 普段使いのアドレスから送るのをやめる、接続を外す、送信を外す、アカウントを消す |
| `send_rules`（普段使いのアドレスの分） | 普段使いのアドレスの送れる範囲を足す | 普段使いのアドレスから送るのをやめる、接続を外す、送信を外す（再びつないだときに、前の範囲が戻らないようにするため） |
| `confirm_settings`、`attachment_rules` | 自分の権限を変える | アドレスを消す（`confirm_settings`、持ち主のエージェントの分だけ）、アカウントを消す |
| `sender_kinds` | 種類を直す | 種類を直す（直しをやめる） |
| `mails`、`attachments` | 受け取る、転送を受け取る | 期限の処理 |
| `codes` | 受け取る、転送を受け取る、隔離したメールを渡す | 認証コードを受け取る、拒否する、アドレスを消す、期限の処理 |
| `approval_requests` | 段階2の操作、承認が要るツール | 期限の処理 |
| `outgoing_mails`、`outgoing_attachments` | メールを送る | 期限の処理 |
| `audit_logs` | すべての操作、裏の処理 | 期限の処理 |
| `devices` | 新端末で本人を確認する | 端末の取り消し、退会 |
| `address_routes` | アドレスを発行する、普段使いのメールをつなぐ、転送用のアドレスを作り直す | アドレスを消す、普段使いのメールとの接続を外す、転送用のアドレスを作り直す、アカウントを消す |
| `access_routes` | ログイン・エージェント接続・添付リンクの発行 | ログアウト、解除、期限切れ、退会 |
| `accounts` | 初回登録 | 退会処理の完了 |
| `plan_usage` | 利用量の集計・予約 | 対象期間の終了後に照合が済んだとき、退会 |

## 4. 専用アドレスの片付け方

| 状態 | 届いたメール | 台帳 | 次にできること |
|---|---|---|---|
| 使える | 受け取る | 載っている | 止める、消す |
| 止めた | 送り返さずに、隔離に置く（30日）。エージェントには見せない | 「止めた」と表示して残る | 再開する、消す |
| 消した | 送り返す | 消える（`addresses` には「消した」として残す） | なし |

- 消した専用アドレスは、二度と発行しない。自分にも他のユーザーにも発行しない。アドレスを受け継いだ人が、前の持ち主のアカウントを乗っ取れないようにするため
- そのため、消した専用アドレスは、ハッシュにして `retired_addresses` に残す。アカウントを消しても残す
- 止めたアドレスに届いたメールを送り返さないのは、送った側に「このアドレスは使われていた」と知らせないため
- 止めていた間に届いたメールは、アドレスを再開しても、エージェントには見せない。人間が1通ずつ選べば、エージェントに渡せる。操られたエージェントが、アドレスを止めて、不正なログインの知らせなどを隠せないようにするため
- 使っている途中のアドレスを消したとき、届いていたメールは、保持期間まで残して、エージェントには見せないようにする。見せる範囲の決まり、渡す前の認証コード、待っている承認の依頼、承認待ちの送るメールは、そのアドレスの分を消すか取り消す
- `addresses` の行は、「消した」という状態にして残す。残ったメールに、どのアドレスに届いたか、どのアドレスから送ったかを出すため

## 5. 引き継ぎと共有

| 操作 | すること |
|---|---|
| 引き継ぐ | そのアドレスの台帳の行のエージェントを、すべて別のエージェントに替える。持ち主が読める決まりも、新しいエージェントに移す。前のエージェントは、そのアドレスのメールを読めなくなる。前のエージェントの、そのアドレスの承認待ちは取り消す。ほかのエージェントへの共有は残す |
| 共有する | 別のエージェントの見せる範囲に、そのアドレスを足す |
| 共有をやめる | 持ち主が呼んだら、共有をすべてやめる。共有を受けている側が呼んだら、自分だけ外れる |

- 引き継ぐ先と共有する先は、ユーザーが承認の画面で選ぶ。エージェントは、相手の希望を伝えることだけができる
