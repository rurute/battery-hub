# タスク 0: `fork/rust` の準備（fork Issue #34）

全体計画（fork の `main` の `docs/superpowers/specs/2026-12-09-rust-port-roadmap-design.md`、PR #35 で承認）のタスク 0。

## 目的

fork の Rust 版の作業（タスク 1 から）を `fork/rust` で始められるようにする。具体的には、Rust のテストを CI で回し、PC で確かめるためのインストーラーを作れるようにする。そのインストーラーは、PC に入れても本家の更新を受け取らないものにする。

## ゴール / 非ゴール / アンチゴール

- ゴール: `fork/rust` と、そこから切ったブランチへの push、`fork/rust` 向けの PR のたびに、Windows で `rust/` の `cargo test` が走る。
- ゴール: 同じ CI で、PC に入れられるインストーラー（ベータの名前「Battery Hub (Rust)」のまま、Electron 版と並べて入るもの）ができ、Actions の成果物として落とせる。
- ゴール: そのインストーラーで入れたアプリは、本家の更新を確認しない（ダウンロードも入れることもしない）。
- ゴール: `fork/rust` の運用が fork の `main` の `docs/fork.md` に書かれている。
- 非ゴール: fork の Releases に Rust 版を出すこと、fork の Releases から更新すること（タスク 3）。
- 非ゴール: タスクバー表示の移植（タスク 1）。
- 非ゴール: アプリの名前や識別子をベータのものから変えること。
- アンチゴール: このインストーラーで入れたアプリが、本家のベータや 3.0.0 に更新されること。
- アンチゴール: 本家の Rust 版のファイルへの変更が増えること（`// fork:` の目印を付けた数行にとどめる）。
- アンチゴール: fork の `main`（Electron 版）の CI やリリースの動きが変わること。

## 検討した案

### 本家の更新を止める方法（HUMAN の決定: 案 A）

本家の Rust 版は、exe の横に `package-manifest.json` があれば「インストールされたコピー」とみなし（`rust/app/src/support.rs` の `install_folder`、`rust/app/src/updater.rs` の `installed()`）、起動の 60 秒後と 6 時間ごとに更新を確認する（`updater::schedule`）。ベータの名前のアプリは `tauri.conf.json` の確認先ではなく、本家のリリース一覧（`updater.rs` の `RELEASES`）を直接見るので、設定ファイルだけでは止まらない。

- **A. fork のビルドでは `installed()` を常に `false` にする**（採用）。ビルドのときに環境変数で印を付け、`installed()` が印を見て `false` を返す（`option_env!` でビルド時に読む）。`installed()` は `schedule`（自動の確認）と `check_now`（設定画面の「更新を確認」）の両方の入口なので、両方が止まり、開発中のコピーと同じ「dev」の扱いになる。本家のファイルへの変更は `updater.rs` の数行。
- B. 公開鍵を fork のものに差し替える。本家の更新はダウンロードされてから署名の確認で落ちる。コードは変えないが、毎回ダウンロードして失敗し、今回のためだけに fork の鍵が要る。
- C. インストーラーに `package-manifest.json` を書かせない。この印は更新以外（アンインストールなど）にも使われていて、影響が読みにくい。

### インストーラーのビルドの起動（Claude の提案を HUMAN が了承）

全体計画は「`fork/rust` の任意のブランチから、手で起動して」作るとしていた。手で起動する形は採らず、push のたびに作る形に置き換える。どのブランチでも作れることは保つ。

- **push と PR のたびに CI で作る**（採用）。ワークフローのファイルは `fork/rust` とそこから切ったブランチにしか無いので、`on: push` をすべてのブランチにしても、fork の `main`（Electron 版）では動かない。`fork/rust` から切ったブランチなら、PR を作らなくても push だけでインストーラーができる。fork のリポジトリは公開なので、Actions の Windows 環境は無料。
- 手で起動するワークフロー（`workflow_dispatch`）: GitHub の決まりで、ワークフローのファイルがデフォルトブランチ（`main`）にも無いと起動できない。`main` に Rust 用のファイルを置くことになるので採らない。
- この置き換えは、会話で Claude が理由とともに示し、HUMAN が「A で進めて」と了承した（2026-12-09）。

## 設計

### 1. 更新を止める（`rust/app/src/updater.rs`）

- `installed()` を次のようにする。印の名前は `BATTERY_HUB_FORK_NO_UPDATES`。

  ```rust
  pub fn installed() -> bool {
      // fork: a fork test build never looks for updates (fork Issue #34, task 0)
      if option_env!("BATTERY_HUB_FORK_NO_UPDATES").is_some() { return false; }
      crate::support::install_folder().1
  }
  ```

- 印はビルドのときだけ付ける（CI の環境変数）。手元で印なしにビルドしたものは本家と同じ動きになる。
- `installed()` を使うのは `schedule` と `check_now` だけ（`v3.0.0-beta.1` で確認）。更新を入れる `install_now` と `install_on_quit` は、確認でダウンロード済みの更新が無ければ何もしないので、確認が止まれば入ることもない。`support.rs` の診断は `install_folder()` を直接読むので変わらない。
- テスト（`rust/app` の、fork のテスト用の新しいファイルに置く）: exe（テストの実行ファイル）の横に `package-manifest.json` を置いた「インストールされたコピー」の状態で `installed()` を呼び、印が付いたビルドなら `false`、付いていないビルドなら `true` であることを確かめる。終わったら置いたファイルを消す。印は `option_env!` でビルド時に決まるので、このテストは印の有無で別々にビルドして 2 回走らせる。
  - 印なしの回が `true` になることで、「manifest があればインストールされたコピーとみなす」という前提がテストの中で成り立っていることを確かめる。
  - 印ありの回が `false` になることで、fork の変更が効いていることを確かめる。fork の変更が無ければ、この回は `true` になって落ちる。

### 2. CI（fork だけのワークフロー、`.github/workflows/fork-rust.yml`）

- 起動: すべてのブランチへの push（ファイルがあるのは `fork/rust` とそこから切ったブランチだけ）、`fork/rust` 向けの PR。
- `windows-latest` で:
  1. `rustup` で stable を入れる。
  2. `rust/` で `cargo test --release -p hub-core -p battery-hub`（本家の `rust-release.yml` と同じ範囲。印なし）。
  3. 環境変数 `BATTERY_HUB_FORK_NO_UPDATES=1` を付けて、上のテストのうち `installed()` のテストを `--release` で走らせる。インストーラーのビルドと同じジョブ、同じ印、同じ `--release` で行う。
  4. `rust/app` で、環境変数 `BATTERY_HUB_FORK_NO_UPDATES=1` を付けて `npx --yes @tauri-apps/cli@2.13.0 build --ci --config '{"bundle":{"createUpdaterArtifacts":false}}'`（本家の `release.ps1` と同じ CLI の版。更新ファイルの署名は作らないので、署名鍵は要らない）。
  5. できた NSIS のインストーラー（`rust/target/release/bundle/nsis/*-setup.exe`）を成果物として保存する。名前にコミットの短い SHA を入れ、どのビルドかわかるようにする。
- 本家の `rust-release.yml`（`v3*` のタグで動く）は `fork/rust` にもあるが、fork では v3 のタグを打たないので、タスク 0 では何もしない。止めるのはタスク 3。

### 3. 手元のテスト

- WSL に rustup を入れ、`cargo test -p hub-core` を試す。通れば、手元でもロジックのテストができると `docs/fork.md` に書く。Linux で通らなければ（Windows の API や hidapi のため）、テストは CI だけにすると書く。

### 4. `docs/fork.md`（fork の `main`、別の PR）

全体計画の「ブランチと取り込み」の要点を書く:

- `fork/rust` は何のためのブランチか、どこから切ったか。
- 作業の流れ（`fork/rust` から feature ブランチ、`--base fork/rust` の PR、squash）。
- 本家の Rust 版の取り込み（新しいベータ、v3 のタグ、Rust 版が入ったあとの本家の `main` は `fork/rust` へ。merge commit の PR）。
- CI とインストーラーの落とし方（`gh run download`）。
- 実機確認の注意（下の「確かめ方」の PC の所）。
- 「fork だけの変更の一覧」に `fork/rust` の変更（`updater.rs` の `fork:`、`fork-rust.yml`）を足す。

## 確かめ方

- CI: タスク 0 の PR で `fork-rust.yml` が通り、成果物にインストーラーがある。
- 更新が止まっていること（PC に入れる前に必ず確かめる）: CI の 2〜3 のテストが、印なしで `true`、印ありで `false` になって通っている。印ありの回は、インストーラーと同じジョブで同じ印を付けてビルドしたもの。
- PC（タスク 1 で行う。タスク 0 では入れなくてよい）: インストーラーを入れ、Electron の fork 版を閉じて起動する。設定画面の「更新を確認」が「dev」の扱いになることを見る（確認は `check_now` が `installed()` を見て返す）。ログに更新の確認が出ないことは補助の確かめにとどめる（確認して更新が無かったときは、ログに何も書かれないため）。Rust 版は最初の起動で Electron 版の設定をコピーするので、「Windows の起動時に開く」もコピーされ、Rust 版も起動時に立ち上がる。確認が終わったらアンインストールする（本家のアンインストーラーが起動時の登録も消す）。

## 実装する人に任せること

- ワークフローのジョブの分け方とキャッシュ。ただし、印ありの `installed()` のテストは、インストーラーのビルドと同じジョブに置く（印なしのテストは別のジョブにしてよい）。
- 成果物の名前の細部。

## レビューの記録

Codex（`codex exec`、read-only、MCP サーバなし、起動ログの確認は 3 回とも clean）による独立レビュー。要求源は承認済みの全体計画（PR #35）のタスク 0 と、HUMAN の決定。採用ゲート（対象 HEAD と作業ツリーの確認、A〜D）は 3 回とも満たした。

- 1 回目: run `20261209-121204-spec`、対象 `60b875b`、比較元なし（新規）、CHANGES_REQUESTED。D を 2 件指摘し、直した。
  - F1: 全体計画の「任意のブランチから手で起動してビルド」を、記録のない判断で狭めていた。すべてのブランチへの push で動く形にして、どのブランチでも作れるようにした。手で起動しない理由と、HUMAN が会話で了承したことを書いた。
  - F2: 更新が止まっていることの確かめ方が、fork の変更が無くても通る形だった。manifest を置いた状態で、印なしは `true`、印ありは `false` を確かめる 2 回のテストにした。
- 2 回目: run `20261209-121430-spec`、対象 `6adf473`、比較元 `60b875b`、CHANGES_REQUESTED。F1、F2 は解消。D を 1 件指摘し、直した。
  - F3: 「任せること」でジョブの分け方を自由にしていて、印ありのテストをビルドと同じジョブに置く決まりと食い違っていた。印ありのテストはビルドのジョブに置くと書き足した。
- 3 回目: run `20261209-121602-spec`、対象 `3ad9c03`、比較元 `6adf473`、APPROVE。新しい指摘なし。レビュアは、案 A で本家の更新に至る道がすべて止まることを、ソースを読んで確かめた（実行はしていない）。
- S と H: なし。
- 残る限界: レビュアはビルド、テスト、実行をしていない。GitHub 上の設定や実行結果は見ていない。HUMAN の決定は Claude Code が列挙したもので、漏れがありうる。APPROVE は要求との整合の判定であり、HUMAN の承認ではない。
- HUMAN の承認: 「承認」（2026-12-09、対象 `ac24161`）。
