# 本家の Rust 版へ fork の機能を移す全体計画（fork Issue #34）

## 目的

本家は Electron 版を Rust（Tauri）版に置き換える。3.0.0 で切り替える計画で、ベータ `v3.0.0-beta.1` は 2026-12-05 に出た（`rust/RELEASE-PLAN.md`）。3.0.0 のあと本家は Electron の 2.x を出さないので、fork が Electron 版のままだと本家のデバイス対応と修正が届かなくなる。

fork が Rust 版に移っても、fork だけの機能（とくにタスクバーの残量表示）を使い続けられるようにする。本家の 3.0.0 はあまり待たずに出そうなので、出るのを待たずに準備を始める。影響の調査結果は fork Issue #34 にある。

この文書は全体の順番と置き場所だけを決める。各タスクの中身は、タスクごとに spec と plan を作って決める。

## ゴール / 非ゴール / アンチゴール

- ゴール: fork の Rust 版で、タスクバーの残量表示が Electron 版と同じように動く（タスク 1）。
- ゴール: 本家の Rust 版が本家の `main` に入ったら、fork の Rust 版の作業を fork の `main` に合流させられる状態にしておく。
- ゴール: fork の Rust 版がそろったら、PC の fork 版を Electron 版から fork の Rust 版に移せる（タスク 3 まで）。
- 非ゴール: 本家の 3.0.0 と同時に fork の Rust 版をリリースすること。fork の Rust 版がそろうまで、PC は Electron の fork 版のままでよい（HUMAN の決定）。
- 非ゴール: 本家のベータを PC に入れること。
- アンチゴール: Rust 版の作業のせいで、fork の `main`（Electron 版）の本家取り込みと fork リリースが止まったり、やりにくくなったりすること。
- アンチゴール: 本家の Rust 版のファイルへの変更が増えて、本家のベータや 3.0.0 を取り込むたびに大きく衝突すること。
- アンチゴール: 本家の Rust 版のインストーラーや更新のせいで、PC の fork 版が本家版に置き換わること。

## 検討した案（HUMAN の決定: 案 A）

- **A. Rust 用の長く続くブランチ `fork/rust` を作る**（採用）。本家の `v3.0.0-beta.1` から切り、fork の Rust 版はそこで作る。fork の `main` は Electron 版のまま。本家の本物のコードの上でビルドとテストができ、本家のファイルへのつなぎは数行で済む。手入れするブランチが 1 本増える。
- B. 本家の Rust 版を fork の `main` にいま取り込む。本家の `main` にまだないベータを fork の `main` に先に入れることになり、Electron 版のリリースの流れと混ざり、本家の取り込みが毎回ややこしくなる。
- C. 本家から切り離した部品として fork の `main` で作る。ブランチは増えないが、本家の store や比較関数を使えず、写しか間をつなぐ仕組みが要る。本物のアプリで動くかは差し込むまで確かめられない。

## ブランチと取り込み

- `fork/rust`: 本家のタグ `v3.0.0-beta.1` から切る。fork の Rust 版の作業はここに集める。
- 作業は `fork/rust` から feature ブランチを切り、`fork/rust` 向けの PR にする（`gh pr create -R rurute/battery-hub --base fork/rust`）。merge は squash。
- 本家の Rust 版の新しい版は `fork/rust` に取り込む: 新しいベータ（`v3.0.0-beta.N`）、`v3.0.0` 以降の v3 のタグ、Rust 版が入ったあとの本家の `main`。`fork/rust` から `chore/merge-upstream-<版>` を切って merge し、merge commit の PR で `fork/rust` に入れる（`main` の本家取り込みと同じ形）。
- fork の `main`: これまでどおり、本家 2.x の取り込みと fork リリース（`docs/fork.md`）。`fork/rust` には `main` を入れない。fork の変更で Electron 版と Rust 版の両方に要るものは、それぞれのブランチで直す。
- 本家の `main` に Rust 版が入ったら、その本家の `main` は fork の `main` には取り込まない（取り込むと、fork の Rust 版がそろう前に fork の `main` が Rust 版になる）。`fork/rust` に取り込む。fork の `main` への合流はタスク 4 で、タスク 1〜3 が終わってから行う。
- `fork/rust` は本家のタグから切るので、fork の `main` にある fork の変更（`src/renderer` の設定スイッチ、`i18n-fork.js` など）は入っていない。Rust 版に要るものは、各タスクで `fork/rust` に持ってくる。

## タスク（順番どおり）

### タスク 0: `fork/rust` の準備

- `fork/rust` を作って push する。
- fork だけの CI を足す: `windows-latest` で `rust/` の `cargo test` を回すワークフローを、`fork/rust` への push と PR で動かす。本家の CI は `npm test` だけで、Rust のテストを回していない。
- 実機確認用のビルドを足す: `fork/rust` の任意のブランチから、手で起動して Windows 用のインストーラー（ベータの名前のまま、Electron 版と並べて入る形）を Actions の成果物として作るワークフロー（今の `build.yml` の Rust 版）。リリースは作らない。本家の `rust-release.yml` は `v3*` のタグでしか動かず、Release の下書きを作るので、これには使わない。署名鍵が無いと更新のファイルに署名できないので、ここでは更新の署名を作らない形にする（詳しくはタスク 0 で決める）。
- このビルドは本家の更新を受け取らないようにする。`v3.0.0-beta.1` のままだと、インストールしたものは本家のリリース（ベータと 3.0.0）を確認し、本家の鍵で署名された更新を入れてしまう（`rust/app/src/updater.rs`、`rust/app/installer/hooks.nsh` の manifest、`tauri.conf.json` の確認先と公開鍵）。本家の 3.0.0 のインストーラーは Electron 版を消すので、PC の fork 版まで本家版に置き換わる。止め方はタスク 0 の spec で決める。止まっていることを確かめるまで、PC には入れない。fork の Releases から更新する仕組みはタスク 3 で作る。
- 手元: WSL に rustup を入れ、`cargo test -p hub-core` が通るかを見る。通らなければ、Rust のテストは CI（Windows）だけにする。
- `docs/fork.md` に `fork/rust` の運用（上の「ブランチと取り込み」）を書く。

### タスク 1: タスクバーの残量表示の Rust 版

- C# の `taskbar-battery.exe` と 1 行 JSON の形はそのまま使う。
- `src/main/taskbar.js`（exe の起動、止まったときのやり直し、ログ）と `src/main/taskbar-model.js`（どのデバイスを出すか、並び順、アイコン、残量が少ないか）を、`rust/app` の新しいファイルに移す。テストも移す。
- つなぎ方の第一案: fork 側で store を 1 秒ごとに読み、送る 1 行が変わったときだけ exe に送る。`main.rs` へのつなぎは起動の 1 行にする（Rust 版の store には Electron 版のような包める書き込み関数の入口がないため）。最終的な決め方はタスク 1 の spec で決める。
- exe のビルドと Tauri のインストーラーへの同梱。
- 設定画面のスイッチ（`taskbarBattery`）と訳（`src/renderer/index.html` の `fork:` の所、`i18n-fork.js`、`i18n-strings.js` のつなぎ）を fork の `main` から `fork/rust` に持ってくる。`v3.0.0-beta.1` にはこれらが無い。Tauri は画面に `src/renderer` を使い、Rust の store は知らない設定キーを残すので、持ってくれば動くはず。タスク 1 で確かめる。
- 実機確認: タスク 0 のビルド（本家の更新を受け取らないもの）で作ったインストーラーを PC に入れ、Electron の fork 版を閉じた状態で動かす（2 つのアプリが同じデバイスを読むと止まることがあるため）。

### タスク 2: 診断の版数比較

- `rust/hub-core/src/support/diagnostics.rs` の `is_newer` で `-fork.N` を外す（Electron 版の `diagnostics.js` の `isNewer` と同じ変更）。テストを付ける。
- 小さいので、タスク 1 の途中や本家ベータの取り込みのついでにやってよい。

### タスク 3: fork のリリースと自動更新を Tauri 向けにする

- 本家の 3.0.0 が出て、それを `fork/rust` に取り込んでから始める。アプリ名、識別子、インストーラーの作り、更新の確認先を本家が 3.0.0 で決めるため。
- 中身（タスク 3 の spec で決める）: fork 専用の更新の署名鍵、更新の確認先を fork の Releases に向ける（`v3.0.0-beta.1` では、確認先の URL と署名の公開鍵が `rust/app/tauri.conf.json` の `plugins.updater` に、ベータが見るリリース一覧の URL が `rust/app/src/updater.rs` にある。3.0.0 で変わっていないかを確かめる）、`fork-release.yml` と `build.yml` を Tauri 向けにする、版数の付け方（`fork-version.js` の役目）。
- 本家の `rust-release.yml` は `v3*` のタグで動くので、fork の `v3.x.y-fork.N` のタグでも動いてしまう。fork では止める（今の `release.yml` と同じ扱い）。
- Electron の fork 版から fork の Rust 版への切り替え（本家の `--migrate` が fork 版にどう効くか）をここで確かめる。
- 署名鍵は先に作っておいてよい（作り直しにならない）。

### タスク 4: fork の `main` への合流

- 始める条件: 本家の Rust 版が本家の `main` に入っていて、かつタスク 1〜3 が終わっていること。本家の `main` に入るのが先なら、それまでは「ブランチと取り込み」のとおり `fork/rust` に取り込んで待つ。
- `fork/rust`（本家の `main` を取り込み済み）を fork の `main` に merge する。
- `docs/fork.md` の「fork だけの変更の一覧」と「本家の取り込み」の手順を Rust 版向けに書き直す。Electron の fork 版（`src/main/taskbar.js` など）の扱いは、本家が Electron の `src/main` を消すかどうかに合わせて決める。

## 本家の動きの見張り

- 本家のリリースを確認するときに、`git fetch upstream --tags` で新しいベータ、`v3.0.0` のタグ、`claude/rust-port-*` ブランチの更新、本家の `main` に `rust/` が入ったかを見る。
- 新しいベータが出たら `fork/rust` に取り込む。`v3.0.0` が出たら `fork/rust` に取り込んでからタスク 3 を始める。本家の `main` に Rust 版が入ったら、fork の `main` には取り込まず `fork/rust` に取り込む。タスク 4 はタスク 1〜3 が終わってから。

## 制約

- Tauri のアプリ全体のビルドは Windows でしかできない。手元の WSL ではロジックのテストまで。アプリのビルドは Actions の Windows 環境、実機確認は PC で行う。
- 本家の Rust 版のファイルへの変更は、`// fork:` の目印を付けた数行のつなぎにとどめる。fork のコードは新しいファイルに置く（`docs/fork.md` の決まりと同じ）。
- コミットと PR に Claude のセッションの URL を付けない。

## 実装する人に任せること

- `fork/rust` に置く CI ワークフローのファイル名と細かい中身。
- 各タスクの spec でのファイルの分け方。

## レビューの記録

Codex（`codex exec`、read-only、MCP サーバなし、起動ログの確認は 3 回とも clean）による独立レビュー。採用ゲート（対象 HEAD と作業ツリーの確認、A〜D）は 3 回とも満たした。

- 1 回目: run `20261209-115921-spec`、対象 `a4b9c85`、比較元なし（新規）、CHANGES_REQUESTED。D を 5 件指摘し、すべて直した。
  - F1: `fork/rust` は本家のタグから切るので、fork の設定スイッチと訳が無い。タスク 1 で `main` から持ってくると書いた。
  - F2: タスク 1 の実機確認に要る Windows ビルドの置き場が無かった。タスク 0 に手で起動するビルドを足した。
  - F3: タスク 4 の始める条件が順番と食い違っていた。本家の `main` の Rust 版は `fork/rust` に取り込み、タスク 4 はタスク 1〜3 のあとにした。
  - F4: 本家の 3.0.0 を `fork/rust` に取り込む段が無かった。v3 のタグは `fork/rust` に取り込み、タスク 3 はその後にした。
  - F5: 更新の確認先と公開鍵の場所の誤り（Issue #34 の記述を引き継いでいた）。`tauri.conf.json` と `updater.rs` に直した。
- 2 回目: run `20261209-120201-spec`、対象 `876692d`、比較元 `a4b9c85`、CHANGES_REQUESTED。F1〜F5 は解消。D を 1 件指摘し、直した。
  - F6: 実機確認のビルドが本家の更新を受け取り、PC の fork 版が本家版に置き換わりうる。タスク 0 で止め、止まったことを確かめてから PC に入れると書いた。
- 3 回目: run `20261209-120355-spec`、対象 `a1c6349`、比較元 `876692d`、APPROVE。新しい指摘なし、F1〜F6 は解消。
- S と H: なし。
- 残る限界: レビュアはビルド、テスト、実機確認をしていない。GitHub 上のリリースや設定は見ていない。HUMAN の決定は Claude Code が列挙したもので、漏れがありうる。APPROVE は要求との整合の判定であり、HUMAN の承認ではない。
- HUMAN の承認: 「承認」（2026-12-09、対象 `aa0703e`）。
