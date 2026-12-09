# CLAUDE.md

1LetterBox。エージェント（AI）のためのメールボックス。セルフホスト版をCloudflare Workersで作っている。v1は閉じた（2026-12-09）。次はv2（docs/05_development/00_test_plan.md「2-1. 版の分け方」）。v1で後に回したテストは、同じ文書の8-3と9-1。

## 文書の地図

- docs/01〜03：コンセプト、要求整理、要件定義
- docs/04_design/01_external/：外部設計（機能、画面、コード定義、DB、CRUD、データ交換、セキュリティ、導入・運用、メッセージ、操作一覧、UIデザイン）
- docs/04_design/02_internal/：内部設計（骨組み、データ構造、外とのつながり、処理ロジック、画面の動き）
- docs/05_development/：テスト計画書、コーディング規約、GitHubの運用

## 決まり

- 作業の前に、その作業に関係する文書の章だけを探して読む。文書を全部は読まない
- コードを書く前に docs/05_development/01_coding_rules.md、コミットやPRの前に 02_github_rules.md、テストを書く前に 00_test_plan.md の該当する章を読む
- 設計と違うことをするときは、同じPRで文書も直す
- ユーザーとは日本語で話す。コードの中の言葉（名前、コメント、テストの名前）、コミット、PR、Issueは英語
