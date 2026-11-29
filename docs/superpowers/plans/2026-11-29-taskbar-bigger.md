# タスクバーの残量を一回り大きくする Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** タスクバーに出すアイコンを 16 から 20px、数字を 13 から 15px、稲妻を 12 から 15px にする（96 dpi のとき）。

**Architecture:** `Renderer.cs` の定数だけを変える。レイアウトの計算・置く場所の決め方（`Policy.cs`）・PNG は変えない。

**Tech Stack:** C#（.NET Framework 4 の `csc.exe`、System.Drawing）、`taskbar-battery.exe --self-test`、Node の `node --test`。

**Spec:** `docs/superpowers/specs/2026-11-29-taskbar-bigger-design.md`

## Global Constraints

- `BaseIcon` 20、`BaseFontSize` 15f、`BaseFlash` 15。`BaseHeight` 32 とすき間（`BaseIconGap` 4f、`BaseFlashGap` 2f、`BaseItemGap` 12f、`BasePadding` 1f）は変えない。
- 太字にしない。設定を足さない。`Policy.cs` と `assets/taskbar` を変えない。

## Review Focus

- 125% / 150%（dpi 120 / 144）: アイコンは 25 / 30px になり、24 / 32 の PNG から描く。にじみは 100% より出やすいが、今と同じ作りなので新しいテストは足さない（PC で確かめる）。
- 充電中: 15px の稲妻が 32 の高さの真ん中に収まる。既存の `Render_ChargingWiderThanNotCharging` が幅を見ている。
- 低い残量: アイコンは白のまま、数字だけ橙。`Render_LowHasOrange` のアイコン範囲を 20 列に直して見る（Task 1）。

---

### Task 1: アイコンと文字を大きくする

**Files:**
- Modify: `src/main/batteries/taskbar/Renderer.cs`（`BaseFontSize` / `BaseIcon` / `BaseFlash` の 3 行）
- Test: `src/main/batteries/taskbar/SelfTest.cs`（`Render_LowHasOrange` と、新しい `Render_IconIs20AtDpi96`）

**Interfaces:**
- Consumes: `Renderer.Render(IList<OverlayItem>, bool lightTheme, int dpi, IconSet)`（変えない）
- Produces: なし

- [ ] **Step 1: 失敗するテストを書く**

`SelfTest.cs` に `Render_IconIs20AtDpi96(IconSet icons)` を足し、表（`add("Render_…")` の並び）に登録する。headset・ダーク・96 dpi で描き、列 17〜20（`HasNear(bitmap, Color.White, 128, 17, 21)`）に白があること。いまはアイコンが列 1〜16 で終わり、列 17〜20 はアイコンと数字の間のすき間なので失敗する。

あわせて `Render_LowHasOrange` のアイコンの範囲を `0, 17` から `0, 21` に、コメントを「1 + 20 列」に直す。

- [ ] **Step 2: ビルドして失敗を確かめる**

```bash
node scripts/build-taskbar-battery.js && src/main/taskbar-battery.exe --self-test --assets "$(wslpath -w assets/taskbar)"
```

Expected: `FAIL` で `Render_IconIs20AtDpi96` が出る。

- [ ] **Step 3: `Renderer.cs` の定数を変える**

`BaseFontSize = 15f`、`BaseIcon = 20`、`BaseFlash = 15`。

- [ ] **Step 4: ビルドして通ることを確かめる**

Step 2 と同じコマンド。Expected: `PASS <件数>`。続けて `npm test` が通る（WSL では exe のテストは skip）。

- [ ] **Step 5: Commit**

```bash
git add src/main/batteries/taskbar/Renderer.cs src/main/batteries/taskbar/SelfTest.cs
git commit -m "feat(taskbar): アイコンと数字を一回り大きくする"
```

## レビューの記録

- Codex レビューは省略した。理由: タスク 1 つ・定数 3 つの小さな plan。HUMAN の回答（2026-11-29、HEAD 635a441）: 「省略して実装」。実行は Native（Claude Code が自分で実装する）。
