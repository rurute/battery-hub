# タスク 2: 診断の版数比較の Rust 版（fork Issue #34）

全体計画（fork の `main` の `docs/superpowers/specs/2026-12-09-rust-port-roadmap-design.md`）のタスク 2。小さな変更なので短い設計にする。

## 目的

診断の「Version」は、今の版を本家の GitHub の最新リリースと比べる。fork の版数は `-fork.N` が付く（`3.0.1-fork.1` など）。本家の Rust 版の `is_newer` は数にならない部分を 0 とみなすので、`3.0.1-fork.1` を `3.0.0` として比べ、本家が `3.0.1` を出していると「新しい版がある、先に更新して」と誤った失敗を出す。fork の Rust 版をリリースする（タスク 3）前に直す。Electron の fork 版の `diagnostics.js` の `isNewer` と同じ直し。

## ゴール / 非ゴール

- ゴール: `rust/hub-core/src/support/diagnostics.rs` の `is_newer` が、`-` から後ろを外してから比べる（`2.0.7-fork.1` を本家の `2.0.7` と同じとみなす）。
- ゴール: Electron の fork 版のテスト `a fork version compares by its base version` の 5 つの例を、同じ期待値で Rust に移す。
- 非ゴール: 比べる相手（本家の最新リリース）を変えること。診断のほかの項目。
- 非ゴール: `docs/fork.md` の更新（タスク 4 で fork の `main` に取り込むときにまとめて書く）。

## 検討した案

- **`is_newer` の中で、版数を `.` で分ける前に最初の `-` から後ろを外す**（採用）。Electron の fork 版の `replace(/-.*$/, '')` と同じ。本家の関数への変更は `// fork:` の目印付きの 1 か所。
- 呼ぶ側（`check_version`）で `current` から `-fork.N` を外す: `latest` の側の `-` は外れず、Electron の fork 版と動きが変わるので採らない。

## 設計

- `is_newer(latest, current)`: それぞれ、先頭の `v` を外したあと、最初の `-` から後ろを外し、`.` で分けて数にする。ほかは本家のまま（数にならない部分は 0、3 つ目まで比べる）。目印 `// fork: compare 3.0.1-fork.1 as 3.0.1 (fork Issue #34)`。
- 副作用: `3.0.1-beta.1` のようなベータの版数も `3.0.1` として比べる（Electron の fork 版と同じ）。
- テスト: `rust/hub-core/src/fork_diagnostics.rs`（新規、テストだけ。`lib.rs` に `#[cfg(test)] mod fork_diagnostics; // fork:`）に置く。本家の `diagnostics_tests.rs` には足さない（本家の取り込みでぶつからないように。タスク 0 の `fork_updates.rs` と同じやり方）。
  - `is_newer("2.0.7", "2.0.7-fork.1") == false`
  - `is_newer("v2.0.7", "2.0.7-fork.3") == false`
  - `is_newer("2.0.8", "2.0.7-fork.1") == true`
  - `is_newer("2.0.6", "2.0.7-fork.1") == false`
  - `is_newer("2.0.7-fork.2", "2.0.7-fork.1") == false`
  - 直す前に落ちる例として、加えて `is_newer("3.0.1", "3.0.1-fork.1") == false`（今の関数では `true` になる）。
- 本家のテスト `versions_compare_as_numbers` はそのまま通ること。

## 確かめ方

- WSL で `cargo test -p hub-core`（タスク 1 の libudev の手順）。CI の `fork-rust.yml` でも通る。
- PC での確認はしない（診断の Version は、fork の Rust 版をリリースするタスク 3 で、実際の版数で確かめる）。

## 承認

HUMAN の承認: 会話で示した短い設計に「承認」（2026-12-09）。

## レビューの記録

- Codex のレビューは省いた。理由: 変更が関数の 1 か所とテスト 6 件で、Electron の fork 版で動いている直しを写すだけ。plan のレビューで設計とも突き合わせる。HUMAN の回答: 「省いてOK」（2026-12-09）。
