# タスク 0: `fork/rust` の準備 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `fork/rust` で Rust のテストを Windows の CI で回し、本家の更新を受け取らない実機確認用インストーラーを Actions の成果物として作れるようにする。

**Architecture:** 本家の `rust/app/src/updater.rs` の `installed()` に、ビルド時の印 `BATTERY_HUB_FORK_NO_UPDATES`（`option_env!`）を見る 1 行を `// fork:` 付きで足す。fork だけの新しいワークフロー `.github/workflows/fork-rust.yml` が、印なしのテスト、印ありの `installed()` のテスト、印ありのインストーラーのビルドを同じ Windows ジョブで行う。`docs/fork.md`（fork の `main`）に `fork/rust` の運用を書く。

**Tech Stack:** Rust（stable、cargo）、Tauri 2（`@tauri-apps/cli@2.13.0` を npx で）、GitHub Actions（`windows-latest`）、NSIS。

**Spec:** `docs/superpowers/specs/2026-12-09-rust-task0-setup-design.md`（このブランチ）。全体計画は fork の `main` 向け PR #35 の `docs/superpowers/specs/2026-12-09-rust-port-roadmap-design.md`。

## Global Constraints

- 印の名前: `BATTERY_HUB_FORK_NO_UPDATES`（ビルド時の環境変数。`option_env!` で読む）。
- 本家のファイルへの変更は `// fork:` の目印を付けた数行だけ。fork のコードは新しいファイルに置く。
- Tauri の CLI は `@tauri-apps/cli@2.13.0`（本家の `release.ps1` と同じ）。更新ファイルの署名は作らない: `--config '{"bundle":{"createUpdaterArtifacts":false}}'`。
- アプリの名前と識別子はベータのまま（「Battery Hub (Rust)」）。`tauri.conf.json` は書き換えない。
- 印ありの `installed()` のテストは、インストーラーのビルドと同じジョブで、同じ印、同じ `--release` で走らせる。
- fork の `main`（Electron 版）の CI やリリースの動きを変えない。
- コミットと PR に Claude のセッションの URL を付けない。コミットの末尾は `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
- PR は fork に出す: `gh pr create -R rurute/battery-hub --base fork/rust`（Task 1〜2）、`--base main`（Task 3）。

## Review Focus

- テストが置いた `package-manifest.json` が消えずに残ると、同じ `target/release/deps` のほかのテストや次の実行が「インストールされたコピー」とみなされる。テストは失敗したときも消す（Task 2 の Drop で消す）。
- 印ありの回で `cargo test` のフィルタが 0 件に当たると、何も確かめずに通る。0 件なら失敗にする（Task 2 のワークフローで `1 passed` を確かめる）。
- `option_env!` は cargo が変更を追うので、印の有無で再ビルドされるはず。印ありの回で再ビルドされず印なしの成果物が使われると、テストが `true` を見て落ちる（落ちるので気づける。Task 2 の Step 5 で確かめる）。
- インストーラーが 0 個や 2 個以上になると、成果物を取り違える。ちょうど 1 個であることを確かめる（Task 2 のワークフロー）。
- 本家の `rust-release.yml` が `fork/rust` にもあり、`v3*` のタグで動く。fork ではタグを打たないので動かないことを `docs/fork.md` に書く（Task 3）。

---

### Task 1: 手元で Rust のテストを試す

**Files:**
- なし（結果は Task 3 の `docs/fork.md` に書く）

**Interfaces:**
- Produces: 「WSL で `cargo test -p hub-core` が通るか」の結果（通る / 通らない、その理由）。Task 3 が使う。

- [ ] **Step 1: rustup を入れる**

Run: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal && . "$HOME/.cargo/env" && cargo --version`
Expected: `cargo 1.x.x` が出る。

- [ ] **Step 2: hub-core のテストを走らせる**

Run: `cd rust && cargo test -p hub-core 2>&1 | tail -20`
Expected: `test result: ok.` か、ビルドの失敗（hidapi の Linux 用の依存、Windows の API など）。失敗なら、足りないものが apt で入る程度（例: `libudev-dev`）かを見て、入れて通るならそれも記録する。通らなければ理由を記録して先へ進む。

- [ ] **Step 3: 結果を控える**

結果（コマンド、通ったか、要った apt パッケージ、通らなければ最初のエラー）を Task 3 用に控える。コミットはしない。

---

### Task 2: 本家の更新を止める印、そのテスト、CI

**Files:**
- Create: `rust/app/src/fork_updates.rs`（テストだけ）
- Modify: `rust/app/src/main.rs`（`mod` の並び、`mod updater;` の近くに 1 行）
- Modify: `rust/app/src/updater.rs:46-48`（`installed()`）
- Create: `.github/workflows/fork-rust.yml`

**Interfaces:**
- Consumes: `crate::updater::installed() -> bool`、`hub_core::support::package::MANIFEST`（`"package-manifest.json"`）。
- Produces: 印 `BATTERY_HUB_FORK_NO_UPDATES`、テスト名 `fork_updates::tests::installed_follows_fork_flag`、ワークフロー `fork-rust.yml` の成果物 `battery-hub-rust-fork-<短い SHA>`（中身は NSIS のインストーラー 1 個）。

- [ ] **Step 1: テストを書く（`rust/app/src/fork_updates.rs`）**

```rust
//! fork: tests for the fork test build's "never look for updates" flag (fork Issue #34, task 0).
//! BATTERY_HUB_FORK_NO_UPDATES is read at build time (option_env!), so CI runs this test twice:
//! built without the flag (an installed copy is seen as installed) and with it (never).

#[cfg(test)]
mod tests {
    use hub_core::support::package::MANIFEST;

    /// Removes the manifest even when an assertion fails.
    struct Manifest(std::path::PathBuf);
    impl Drop for Manifest {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    #[test]
    fn installed_follows_fork_flag() {
        let dir = std::env::current_exe().unwrap().parent().unwrap().to_path_buf();
        let manifest = Manifest(dir.join(MANIFEST));
        std::fs::write(&manifest.0, "{}").unwrap();
        let flagged = option_env!("BATTERY_HUB_FORK_NO_UPDATES").is_some();
        assert_eq!(crate::updater::installed(), !flagged, "flag set: {flagged}");
    }
}
```

`main.rs` の `mod updater;` の次に `mod fork_updates; // fork: fork Issue #34` を足す（ファイルの中身は `#[cfg(test)]` なので、リリースのビルドには何も入らない）。

- [ ] **Step 2: ワークフローを書く（`.github/workflows/fork-rust.yml`）**

決まっていること:
- `name: Fork Rust`。`on: push`（ブランチの指定なし）と `pull_request: branches: [fork/rust]`。
- 1 つのジョブ `test-and-build`、`runs-on: windows-latest`、`defaults.run.shell: pwsh`。
- 手順: checkout → `rustup toolchain install stable --profile minimal; rustup default stable` → `actions/setup-node@v4`（`node-version: 22`）→
  1. `cargo test --release -p hub-core -p battery-hub`（`working-directory: rust`、印なし）
  2. 印ありのテスト: `working-directory: rust`、`env: BATTERY_HUB_FORK_NO_UPDATES: '1'` で `cargo test --release -p battery-hub -- --exact fork_updates::tests::installed_follows_fork_flag` を走らせ、出力に `1 passed` が無ければ `exit 1`（0 件で通るのを防ぐ）。
  3. 印ありのビルド: `env: BATTERY_HUB_FORK_NO_UPDATES: '1'`、`working-directory: rust/app` で `npx --yes @tauri-apps/cli@2.13.0 build --ci --config '{\"bundle\":{\"createUpdaterArtifacts\":false}}'`（pwsh での JSON の引用は、実際に通る書き方を確かめる）。
  4. `rust/target/release/bundle/nsis/*-setup.exe` がちょうど 1 個であることを確かめ、`actions/upload-artifact@v4` で `battery-hub-rust-fork-<github.sha の先頭 7 文字>` として保存する。
- ファイルの先頭に、何のためのワークフローか（fork Issue #34 タスク 0、印の意味、fork の `main` には無いので動かない）を数行のコメントで書く。

- [ ] **Step 3: commit して push し、印ありのテストが落ちることを確かめる**

```bash
git add rust/app/src/fork_updates.rs rust/app/src/main.rs .github/workflows/fork-rust.yml
git commit -m "fork: 更新を止める印のテストと CI (#34)"
git push -u origin feat/rust-task0
gh run watch -R rurute/battery-hub $(gh run list -R rurute/battery-hub -b feat/rust-task0 -w fork-rust.yml -L 1 --json databaseId --jq '.[0].databaseId')
```

Expected: 手順 1（印なし）は通り、手順 2（印あり）が `installed_follows_fork_flag` の assertion（`left: true, right: false`）で落ちる。手順 1 が別の理由で落ちたら、本家のテストが Windows で通らないということなので、直さずに止まって報告する。

- [ ] **Step 4: `installed()` に印を足す（`rust/app/src/updater.rs`）**

```rust
pub fn installed() -> bool {
    // fork: a fork test build never looks for updates (fork Issue #34, task 0)
    if option_env!("BATTERY_HUB_FORK_NO_UPDATES").is_some() {
        return false;
    }
    crate::support::install_folder().1
}
```

ファイル先頭の説明（`//! Only an installed copy looks ...` の段落）は書き換えない。

- [ ] **Step 5: commit して push し、CI が全部通ることを確かめる**

```bash
git add rust/app/src/updater.rs
git commit -m "fork: fork のテスト用ビルドは本家の更新を確認しない (#34)"
git push
```

Expected: `fork-rust.yml` の手順 1〜4 がすべて通る。手順 2 のログに `1 passed`。成果物 `battery-hub-rust-fork-<短い SHA>` があり、`gh run download -R rurute/battery-hub <run id> -D <scratchpad>/artifact` で落とすと `Battery Hub (Rust)_3.0.0-beta.1_x64-setup.exe` が 1 個入っている。

- [ ] **Step 6: `fork/rust` 向けの PR を作る**

```bash
gh pr create -R rurute/battery-hub --base fork/rust --head feat/rust-task0 --title "タスク 0: fork/rust の CI と本家の更新を受け取らないテスト用ビルド"
```

本文: 何をしたか、CI の結果（印ありのテストが修正前に落ち、修正後に通ったこと）、成果物の名前、PC にはまだ入れていないこと（タスク 1 で入れる）、`Refs #34`。末尾に `🤖 Generated with [Claude Code](https://claude.com/claude-code)`。merge は squash。

---

### Task 3: `docs/fork.md` に `fork/rust` の運用を書く（fork の `main`）

**Files:**
- Modify: `docs/fork.md`（fork の `main`。ブランチは `main` から `docs/fork-rust-branch` を切る）

**Interfaces:**
- Consumes: Task 1 の結果、Task 2 のワークフロー名 `fork-rust.yml`・成果物名・印の名前。

- [ ] **Step 1: ブランチを切る**

Run: `git checkout main && git pull && git checkout -b docs/fork-rust-branch`

- [ ] **Step 2: `docs/fork.md` に書く**

- 「## ブランチ」の表に 1 行: 種類「fork の Rust 版」、切る元 `fork/rust`、PR 先 `fork/rust`（`--base fork/rust`、squash）、決まりごと「本家の Rust 版に合わせる fork の変更。全体計画 `docs/superpowers/specs/2026-12-09-rust-port-roadmap-design.md`」。
- 新しい節「## `fork/rust`（本家の Rust 版）」を「## 本家の取り込み」の前に置き、次を書く:
  - 本家の `v3.0.0-beta.1` から切ったこと。fork の `main` の変更は入っていないこと。
  - 本家の Rust 版の取り込み先は `fork/rust`（新しいベータ、v3 のタグ、Rust 版が入ったあとの本家の `main`）。`chore/merge-upstream-<版>` を切り、merge commit の PR。Rust 版が入った本家の `main` は fork の `main` に取り込まないこと。
  - CI `fork-rust.yml`: 何を走らせるか、インストーラーの落とし方（`gh run download -R rurute/battery-hub <run id>`）。
  - 印 `BATTERY_HUB_FORK_NO_UPDATES`: CI のビルドは本家の更新を確認しない。手元で印なしでビルドしたものは本家の更新を受け取るので PC に入れないこと。
  - 実機確認の注意: Electron の fork 版を閉じてから起動する。最初の起動で Electron 版の設定がコピーされ、「Windows の起動時に開く」もコピーされるので、確認が終わったらアンインストールする。設定画面の「更新を確認」が「dev」の扱いになることを見る。
  - 本家の `rust-release.yml` は `v3*` のタグで動くので、fork では v3 のタグを打たない（止めるのはタスク 3）。
  - 手元のテスト: Task 1 の結果（通るならコマンドと要ったパッケージ、通らなければ CI だけ）。
- 「### fork だけのもの」の表に 1 行: `fork/rust` の `rust/app/src/updater.rs` の `installed()`（`// fork:`）、`rust/app/src/fork_updates.rs`、`.github/workflows/fork-rust.yml`。役目と確かめ方（CI）。

- [ ] **Step 3: Electron 版のテストが通ることを確かめる**

Run: `npm test 2>&1 | tail -5`
Expected: `fail 0`（文書だけの変更なので変わらない）。

- [ ] **Step 4: commit して PR を作る**

```bash
git add docs/fork.md
git commit -m "docs: fork/rust の運用を書く (#34)"
git push -u origin docs/fork-rust-branch
gh pr create -R rurute/battery-hub --base main --head docs/fork-rust-branch --title "docs: fork/rust の運用"
```

本文の末尾に `Refs #34` と `🤖 Generated with [Claude Code](https://claude.com/claude-code)`。

## レビューの記録

Codex（`codex exec`、read-only、MCP サーバなし、起動ログの確認は 2 回とも clean）による独立レビュー。要求源は承認済みの spec（`498aab2` の版）。採用ゲート（対象 HEAD と作業ツリーの確認、A〜D）は 2 回とも満たした。

- 1 回目: run `20261209-131057-plan`、対象 `f5cdc5a`、比較元なし（新規）、CHANGES_REQUESTED。D を 1 件指摘し、直した。
  - F1: 印ありのテストの手順に作業フォルダが無く、`rust/Cargo.toml` に届かなかった。`working-directory: rust` を足した。
- 2 回目: run `20261209-131236-plan`、対象 `4de6b12`、比較元 `f5cdc5a`、APPROVE。新しい指摘なし。
- S と H: なし。
- 残る限界: レビュアは CI、ビルド、PowerShell での JSON の引用を実行していない（引用は実装のときに確かめる）。APPROVE は spec との整合の判定であり、HUMAN の承認ではない。
