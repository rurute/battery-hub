# タスク 2: 診断の版数比較 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 診断の「Version」が、fork の版数（`3.0.1-fork.1`）を本家の `3.0.1` と同じとみなすようにする。

**Architecture:** 本家の `is_newer` の中で、版数を `.` で分ける前に最初の `-` から後ろを外す（`// fork:` の 1 か所）。テストは fork 専用のテストだけのファイルに置く。

**Tech Stack:** Rust（`hub-core`）

**Spec:** `docs/superpowers/specs/2026-12-09-rust-task2-is-newer-design.md`（承認済み）

## Global Constraints

- ブランチ `feat/rust-task2`（`fork/rust` から）。PR は `--base fork/rust`。
- 本家のファイルの変更は `// fork:` の目印付きの行だけ: `diagnostics.rs` の `is_newer` の中、`lib.rs` に 1 行（`#[cfg(test)] mod fork_diagnostics; // fork: …` を 1 行で書く）。
- コミットの末尾は `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` だけ。
- テストは WSL で走らせる: タスク 1 の plan の「ローカルの hub-core テスト」の手順（作業用フォルダの libudev と `pkg-config` の代わり。消えていたら作り直す）。以下「`hubtest <filter>`」（`/tmp/claude-1000/s/416753929381/scratchpad/hubtest.sh <filter>`）。

## Review Focus

1. 本家の版数のまま（`-` の無い `1.3.10` など）→ 今までと同じ結果。本家のテスト `versions_compare_as_numbers` がそのまま通ることで確かめる。
2. `latest` の側に `-` が付く（本家がベータを最新として出す、`3.0.1-beta.1`）→ `3.0.1` として比べる（Electron の fork 版と同じ）。テスト `fork_version_compares_by_its_base_version` の `2.0.7-fork.2` の例と同じ扱い。
3. `-` が先頭や途中に複数ある変な文字列 → 最初の `-` から後ろを外すだけで、パニックしない（`str::split_once` などを使い、添字で切らない）。

---

### Task 1: `is_newer` で `-` から後ろを外す

**Files:**
- Create: `rust/hub-core/src/fork_diagnostics.rs`（テストだけ）
- Modify: `rust/hub-core/src/lib.rs`（`pub mod fork_taskbar_runner; …` の次に 1 行: `#[cfg(test)] mod fork_diagnostics; // fork: tests for the fork's version compare (fork Issue #34)`）
- Modify: `rust/hub-core/src/support/diagnostics.rs`（`is_newer` の `parts`）

**Interfaces:**
- Consumes: `hub_core::support::diagnostics::is_newer(latest: &str, current: &str) -> bool`（形は変えない）

- [ ] **Step 1: 失敗するテストを書く**

`fork_diagnostics.rs`（先頭に `//! fork: …` の説明 1 行、`#[cfg(test)]` は `lib.rs` 側）に、テスト `fork_version_compares_by_its_base_version`:

```rust
use crate::support::diagnostics::is_newer;

#[test]
fn fork_version_compares_by_its_base_version() {
    assert!(!is_newer("2.0.7", "2.0.7-fork.1"));
    assert!(!is_newer("v2.0.7", "2.0.7-fork.3"));
    assert!(is_newer("2.0.8", "2.0.7-fork.1"));
    assert!(!is_newer("2.0.6", "2.0.7-fork.1"));
    assert!(!is_newer("2.0.7-fork.2", "2.0.7-fork.1"));
    assert!(!is_newer("3.0.1", "3.0.1-fork.1"));
}
```

- [ ] **Step 2: 失敗を確かめる**

Run: `hubtest fork_diagnostics::`
Expected: 1 failed（`!is_newer("2.0.7", "2.0.7-fork.1")` の assert。今の関数は `2.0.7-fork.1` を `2.0.0` として読む）。

- [ ] **Step 3: 直す**

`is_newer` の `parts` で、`v` を外したあと、最初の `-` から後ろを外してから `.` で分ける（`split_once('-')` の前半、無ければそのまま）。行の上に `// fork: compare 3.0.1-fork.1 as 3.0.1 (fork Issue #34)`。

- [ ] **Step 4: 通ることを確かめる**

Run: `hubtest fork_diagnostics::` → 1 passed。`hubtest versions_compare_as_numbers` → 1 passed。`hubtest`（全体）→ failed 0。

- [ ] **Step 5: コミットと CI**

```bash
git add rust/hub-core/src/fork_diagnostics.rs rust/hub-core/src/lib.rs rust/hub-core/src/support/diagnostics.rs
git commit -m "タスク 2: 診断の版数比較で -fork.N を外す (#34)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -u origin feat/rust-task2
```

Expected: `fork-rust.yml` が通る（`gh run watch`）。

## レビューの記録

Codex（`codex exec`、read-only、MCP サーバなし、起動ログの確認は 2 回とも clean）による独立レビュー。要求源は承認済みの設計（`f87b788`）。採用ゲート（対象 HEAD と作業ツリーの確認、A〜D）は 2 回とも満たした。

- 1 回目: run `20261209-162043-plan`、対象 `85c213b`、比較元なし（新規）、CHANGES_REQUESTED。D 2 件（中身ではなく plan の書き方の食い違い）。
  - F1: `lib.rs` に足す行が、全体の決まりでは 1 行、手順では 2 行だった。→ 1 行にそろえた。
  - F2: コミットの手順に `Co-Authored-By` の行が無かった。→ 足した。
- 2 回目: run `20261209-162221-plan`、対象 `07c9aba`、比較元 `85c213b`、APPROVE。F1、F2 とも解消。
- S と H: なし。
- 残る限界: レビュアはテストを走らせていない。APPROVE は設計との整合の判定であり、HUMAN の承認ではない。
