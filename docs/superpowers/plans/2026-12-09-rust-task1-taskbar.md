# タスク 1: タスクバーの残量表示の Rust 版 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** fork の Electron 版のタスクバーの残量表示（fork Issue #16）を、`fork/rust` の Rust 版でも同じに動かす。

**Architecture:** 表示のロジック（どれを、どの順で、どんな 1 行で送るか）と、exe の起動・やり直し・あきらめの状態機械は `hub-core` に置き、Tauri なしでテストする。`rust/app` には、本物の exe を起動する薄い部分と、1 秒ごとに store を読んで状態機械を回すスレッドだけを置く。exe・アイコン・設定画面のスイッチと訳は fork の `main` から持ってきて、CI の追加設定ファイルで同梱する。

**Tech Stack:** Rust（`hub-core`、Tauri 2 の `rust/app`）、serde / serde_json、C#（既存の exe、変えない）、Node（ビルドスクリプトと画面のテスト）、GitHub Actions（windows-latest）。

**Spec:** `docs/superpowers/specs/2026-12-09-rust-task1-taskbar-design.md`（承認済み、`7b1e141`）

## Global Constraints

- ブランチ `feat/rust-task1`（`fork/rust` から）。PR は `--base fork/rust`。
- 本家のファイルへの変更は `// fork:`（HTML は `<!-- fork: -->`）の目印を付けた数行だけ: `rust/hub-core/src/lib.rs` に 2 行、`rust/app/src/main.rs` に 2 行、`src/renderer/index.html` と `src/renderer/i18n-strings.js` は fork の `main` と同じ行、`.gitignore` は fork の `main` と同じ行。fork のコードは新しいファイルに置く。
- 移植の決まり: 使う人が実際に出会う動きは Electron 版と同じ。起こらない入力では本家の Rust 版の関数に従う（アイコン名は `hub_core::icons::device_icon_name`、スイッチは `Store::setting_bool("taskbarBattery")`）。
- 値: `LOW_AT = 20`、`READS_BEFORE_REPORT = 3`、読む間隔 1 秒（`TICK_MS = 1000`）、やり直しの待ち 1, 2, 4, 8 秒、5 回目であきらめ（`GIVE_UP_AFTER = 5`）、60 秒以上動けば数え直し（`STEADY_RUN_MS = 60000`）。
- 1 行の形: `{"devices":[{"icon":"mouse","level":82,"charging":false,"low":false}]}`（キーの順もこの順）。
- exe の起動: `taskbar-battery.exe --parent <pid> --assets <アイコンのフォルダ>`、`CREATE_NO_WINDOW`（`0x0800_0000`）、標準入力・出力・エラーはパイプ。
- 同梱の並び: resource フォルダの中の `src/main/taskbar-battery.exe` と `assets/taskbar/`（PNG 80 枚）。exe の場所から `../../assets/taskbar` がアイコンのフォルダになる。
- ログ: `applog::line(レベル, "taskbar: …")`。exe の出力の改行と制御文字（C0、DEL、C1、U+2028、U+2029）は空白にする。
- 失敗はログに書いて飲み込む。タスクバー表示の失敗で、読み取り・トレイ・通知を止めない。
- コミットの末尾は `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` だけ（claude.ai のセッションの URL は書かない）。
- `hub-core` のテストは WSL で走らせる。libudev の開発用ファイルが無いので、sudo なしで作業用フォルダに用意する（下の「ローカルの hub-core テスト」）。`rust/app` のテストとビルドは Linux では走らないので、CI（`fork-rust.yml`）で確かめる。

### ローカルの hub-core テスト

作業用フォルダ `S=/tmp/claude-1000/s/416753929381/scratchpad`（消えていたら作り直す）:

```bash
S=/tmp/claude-1000/s/416753929381/scratchpad; U=$S/udev/root
if [ ! -f $U/usr/include/libudev.h ]; then
  mkdir -p $S/udev/bin && (cd $S/udev && apt-get download libudev-dev && dpkg -x libudev-dev*.deb root)
  ln -sf /usr/lib/x86_64-linux-gnu/libudev.so.1 $U/usr/lib/x86_64-linux-gnu/libudev.so
  printf '#!/bin/sh\ncase "$*" in\n  *--modversion*) echo 255 ;;\n  *--exists*|*--atleast*) exit 0 ;;\n  *) echo "-L%s -ludev" ;;\nesac\n' "$U/usr/lib/x86_64-linux-gnu" > $S/udev/bin/pkg-config
  chmod +x $S/udev/bin/pkg-config
fi
# テストを走らせる（<filter> はテスト名の一部）
cd /home/rurute/workspaces/battery-hub/rust && PATH=$S/udev/bin:$PATH CFLAGS="-I$U/usr/include" ~/.cargo/bin/cargo test -p hub-core --release <filter> > $S/test.log 2>&1; echo exit=$?; grep -E '^test result|FAILED|panicked' $S/test.log | head
```

以下、この塊を「`hubtest <filter>`」と書く。

## plan で決めたこと（設計の補い）

- **状態機械を `hub-core` に置く。** 設計の 2 は exe の管理を `rust/app/src/fork_taskbar.rs` に置くとしていた（理由は「ロジックは Tauri に頼らずテストできる」）。調べると、`rust/app` は Tauri（Linux では webkit2gtk など）を要するので WSL ではテストを走らせられず、CI でしか確かめられない。一方 `hub-core` は上の手順で WSL で走る。そこで、やり直し・あきらめ・送る・ログの整形など、テストで確かめたい部分はすべて `hub-core/src/fork_taskbar_runner.rs`（新規）に置き、`rust/app/src/fork_taskbar.rs` には本物の exe の起動とスレッドだけを置く。設計の理由（Tauri なしでテストする）をそのまま広げたもので、本家のファイルへの変更は `lib.rs` の 1 行増えるだけ。
- **exe が終わったことは、1 秒ごとの回で気づく（HUMAN の決定、案 B）。** Electron 版は終わった瞬間に気づき、そこから 1 秒後に起動し直し、「60 秒以上動いたか」も終わった瞬間で測っていた。Rust 版は 1 秒ごとの回で気づき、気づいた時刻から 1, 2, 4, 8 秒待ち、60 秒も気づいた時刻で測る。起動し直しは最大 1 秒遅れ、60 秒の境目も最大 1 秒ずれる。exe が落ちること自体がまれで、この差は使う人が気づかないので、「移植の決まり」の範囲とする（plan のレビューで、終わった時刻を正確に取る案 A も検討したが、プロセスの終わりを待つ仕組みと、読む間隔とやり直しの時刻を分ける仕組みが要るので、HUMAN が B を選んだ）。こうすると、すべての出来事が 1 秒ごとの回の上で起き、store も必ず 1 秒に 1 回だけ読む。Electron 版のテストの時刻は、1 秒ごとの回に読み替える（例: 59999 ミリ秒の境目は「59 秒動いた」）。
- **「1 秒に 1 回読む」「OFF のあいだはデバイスを読まない」** を確かめられるように、1 回ぶんの動き（store を 1 回読み、状態機械を 1 回回す）を `hub-core` の `step` にし、アプリのスレッドは `step` と `sleep(TICK_MS)` を繰り返すだけにする。store を読む関数 `store_line` は、`Store` が満たす小さな trait（`StoreView`）を受け取り、テストでは読んだ回数を数える偽物を渡す。
- **exe の self-test** は、Electron 版の CI と同じく fork の `main` の `test/taskbar-exe.test.js` を持ってきて、CI で `CI=true` を付けて走らせる。
- **設定画面のテスト**: fork の `main` の `test/taskbar-wiring.test.js` のうち、画面と訳の 3 つを `test/fork-taskbar-renderer.test.js` として持ってくる（`main.js` に関する残りは Rust 版に当てはまらない）。

## Review Focus

1. exe が UTF-8 でないバイトを出す → 置き換え文字にして 1 行のログにし、読み取りのスレッドは止まらない。
2. store のロックが毒されている（どこかで panic）→ その回は何もせず、次の回でまた読む。スレッドは止まらない。
3. スイッチを OFF にして止めた exe が、そのあと終わったと分かっても、落ちた扱いにしない（やり直さず、ログに書かない）。
4. 開発中のビルド（`cargo run`、resource フォルダに exe が無い）→ `INFO` を 1 回書き、スレッドを作らず、アプリは普通に動く。
5. アプリを閉じたとき → exe は `--parent` で親が消えたことに気づいて自分で終わる（タスクバーに残らない）。PC で確かめる。

2 はタスク 2 のテスト `step_skips_the_tick_when_the_store_cannot_be_read`、3 は `off_then_exit_is_not_a_crash` で確かめる。1 と 4 はタスク 3 のコードで扱い、CI のビルドと PC で確かめる。5 はタスク 6 で確かめる。

---

### Task 1: 表示のロジック（`hub-core`）

**Files:**
- Create: `rust/hub-core/src/fork_taskbar.rs`
- Modify: `rust/hub-core/src/lib.rs`（`pub mod estimate;` などの並びの最後、`pub mod win;` の次に `pub mod fork_taskbar; // fork: taskbar battery levels (fork Issue #34)`）
- Test: 同じファイルの `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: `hub_core::card::Card`（`id`、`online: Option<bool>`、`hidden: bool`、`last_reading: Option<Reading>`、`last_reading_at: Option<f64>`、`failed_reads: u32`、`order: Option<f64>`、`product`、`driver_id`、`custom_icon`、`device_type`、`alert_threshold`）、`hub_core::Reading { capacity: u8, charging: Option<bool>, .. }` と `Reading::new(u8, bool)`、`hub_core::estimate::urgency_compare(&Card, &Card) -> Ordering`、`hub_core::icons::device_icon_name(&str, &str, Option<&str>, Option<&str>) -> String`。
- Produces:
  - `pub const LOW_AT: u8 = 20;` `pub const READS_BEFORE_REPORT: u32 = 3;`
  - `#[derive(Debug, Clone, PartialEq, Serialize)] pub struct Item { pub icon: String, pub level: u8, pub charging: bool, pub low: bool }`（フィールドはこの順。1 行のキーの順になる）
  - `pub fn visible_devices(cards: &[Card], sort_mode: &str, since_ms: f64) -> Vec<Card>`
  - `pub fn items_for(cards: &[Card], sort_mode: &str, since_ms: f64) -> Vec<Item>`
  - `pub fn line_for(items: &[Item]) -> String`

- [ ] **Step 1: 失敗するテストを書く**

テスト用の手伝い（Electron 版の `dev()` と同じ既定値）:

```rust
const SINCE: f64 = 1000.0;
fn dev(id: &str, capacity: u8, at: f64) -> Card {
    Card { id: id.into(), product: Some("Thing".into()), online: Some(true),
           last_reading: Some(Reading::new(capacity, false)), last_reading_at: Some(at), ..Card::default() }
}
fn ids(cards: Vec<Card>) -> Vec<String> { cards.into_iter().map(|c| c.id).collect() }
```

テストと期待値（Electron 版 `test/taskbar-model.test.js` の値そのまま）:

- `constants`: `LOW_AT == 20`、`READS_BEFORE_REPORT == 3`。
- `shows_only_devices_read_since_start_online_not_hidden_readable`: `ok`（50, 2000）、`before`（50, 999）、`off`（`online: Some(false)`）、`hidden`（`hidden: true`）、`failing`（`failed_reads: 3`）、`once`（`failed_reads: 2`）、`none`（`last_reading: None`、2000）。`visible_devices(.., "urgent", SINCE)` の id を並べ替えると `["ok", "once"]`。
- `no_reading_or_no_read_time_is_not_shown`: `last_reading: None` のものと `last_reading_at: None` のもの → 空。カード無し → 空。
- `read_exactly_at_start_is_shown`: `dev("a", 50, SINCE)` → `["a"]`。
- `urgent_order_draining_first_then_charging`: `c10`（10、充電中）、`d80`（80）→ `"urgent"` で `["d80", "c10"]`。
- `urgent_is_the_default_order`: 同じカードで `sort_mode` が `""` でも `["d80", "c10"]`。
- `manual_order_follows_order`: `a`（10, `order: Some(2.0)`）、`b`（90, `order: Some(1.0)`）→ `"manual"` で `["b", "a"]`。
- `ties_are_broken_by_id`: 入れる順 `zz`（100）、`aa`（100）、`zc`（50、充電中）、`ac`（50、充電中）→ `"urgent"` で `["aa", "zz", "ac", "zc"]`、`"manual"` で `["aa", "ac", "zc", "zz"]`。
- `low_is_20_or_below_also_while_charging`: 20 → `true`、21 → `false`、0 → `true`、15 で充電中 → `true`。
- `low_ignores_the_alert_threshold`: (15, なし) → `true`、(25, なし) → `false`、(25, `alert_threshold: Some(40.0)`) → `false`、(20, `Some(5.0)`) → `true`。
- `levels_are_clamped_to_0_100`: `capacity` 101 → `level` 100、0 → 0、100 → 100（`Reading { capacity: 101, .. }` は作れる）。
- `charging_unknown_is_not_charging`: `charging: None` → `charging: false`。
- `items_carry_the_icon_name_and_charging_flag`: `m`（82、`product: "G502 Mouse"`）、`h`（45、充電中、`custom_icon: "🎧"`）、`"urgent"` → `[Item{icon:"mouse",level:82,charging:false,low:false}, Item{icon:"headset",level:45,charging:true,low:false}]`。
- `icon_names_match_the_window`: `items_for` を通した 1 件の `icon` が、`custom_icon: "keyboard"` → `"keyboard"`、`custom_icon: "🎧"` → `"headset"`、`product: "G502 Mouse"` → `"mouse"`、`custom_icon: "nonsense"` と `product: "X"` → `"plug"`。
- `line_format`: `line_for(&[mouse 82 false false, headset 18 true true])` が `{"devices":[{"icon":"mouse","level":82,"charging":false,"low":false},{"icon":"headset","level":18,"charging":true,"low":true}]}`、`line_for(&[])` が `{"devices":[]}`。

- [ ] **Step 2: 失敗を確かめる**

Run: `hubtest fork_taskbar::`
Expected: コンパイルエラー（`visible_devices` などが無い）。

- [ ] **Step 3: 実装する**

`visible_devices`: 設計 1 の 5 条件で絞り、`sort_mode == "manual"` なら `order.unwrap_or(1e9)` の `partial_cmp`、それ以外は `urgency_compare`。同じなら `id` の文字列順。`items_for`: `level = capacity.min(100)`、`charging = charging == Some(true)`、`low = level <= LOW_AT`、`icon = device_icon_name(product か "", driver_id か "", custom_icon, device_type)`。`line_for`: `serde_json::to_string(&json!({"devices": items}))` 相当（`hub-core` の serde_json は `preserve_order` なので、`Item` のフィールド順がキーの順になる）。

- [ ] **Step 4: 通ることを確かめる**

Run: `hubtest fork_taskbar::`
Expected: 15 passed、0 failed。続けて `hubtest`（全体）で `test result: ok.`、failed 0。

- [ ] **Step 5: コミット**

```bash
git add rust/hub-core/src/fork_taskbar.rs rust/hub-core/src/lib.rs
git commit -m "タスク 1: タスクバーに出すデバイスと 1 行を作るロジック (#34)"
```

---

### Task 2: exe の管理の状態機械（`hub-core`）

**Files:**
- Create: `rust/hub-core/src/fork_taskbar_runner.rs`
- Modify: `rust/hub-core/src/lib.rs`（Task 1 の行の次に `pub mod fork_taskbar_runner; // fork: taskbar battery levels (fork Issue #34)`）
- Test: 同じファイルの `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: Task 1 の `items_for`、`line_for`。`hub_core::store::Store`（`setting_bool`、`setting_str`、`devices`、テストでは `Store::in_memory(json!({...}))`。`devices` は id をキーにしたオブジェクト）。
- Produces（Task 3 が使う）:
  - `pub const TICK_MS: u64 = 1000; pub const GIVE_UP_AFTER: u32 = 5; pub const STEADY_RUN_MS: u64 = 60_000;`
  - `pub trait Exe { fn write_line(&mut self, line: &str) -> Result<(), String>; fn exited(&mut self) -> Option<String>; fn kill(&mut self); }` — `exited` は終わっていれば理由（例 `exited (exit code: 3)`）を返す。
  - `pub trait Host { type Exe: Exe; fn spawn(&mut self) -> Result<Self::Exe, String>; fn log(&mut self, level: &'static str, msg: &str); }` — `msg` は `taskbar: ` 付きで渡される。
  - `pub struct Runner<H: Host>`、`pub fn new(host: H) -> Self`、`pub fn tick(&mut self, now_ms: u64, line: Option<String>)`（`None` は OFF）、`pub fn host(&self) -> &H`、`pub fn host_mut(&mut self) -> &mut H`。
  - `pub fn step<H: Host>(runner: &mut Runner<H>, now_ms: u64, read: impl FnOnce() -> Option<Option<String>>)` — `read` を 1 回だけ呼ぶ。`None`（store が読めない）ならその回は回さない。`Some(line)` なら `runner.tick(now_ms, line)`。
  - `pub trait StoreView { fn setting_bool(&self, key: &str) -> bool; fn setting_str(&self, key: &str) -> String; fn devices(&self) -> Vec<Card>; }` と、`Store` への実装（`Store` の同じ名前の関数を呼ぶだけ）。
  - `pub fn store_line<S: StoreView + ?Sized>(store: &S, since_ms: f64) -> Option<String>` — `setting_bool("taskbarBattery")` が偽なら `devices()` を呼ばずに `None`、真なら `Some(line_for(&items_for(&store.devices(), &store.setting_str("sortMode"), since_ms)))`。
  - `pub fn exe_log_line(raw: &str) -> Option<(&'static str, String)>` — exe の 1 行（`\n` を除いたもの）から、レベルとログの文（`taskbar: …`）。空白だけなら `None`。
  - `pub fn exe_paths(resource_dir: &Path) -> (PathBuf, PathBuf)` — `(resource_dir/src/main/taskbar-battery.exe, resource_dir/assets/taskbar)`。
  - `pub fn exe_args(pid: u32, assets: &str) -> Vec<String>` — `["--parent", pid, "--assets", assets]`。
  - `pub fn unavailable(exe: &Path, windows: bool) -> Option<String>` — Windows でないか exe が無ければ、`INFO` で書く文 `taskbar: <exe> is not there (not Windows); taskbar battery levels are off`（exe が無いときは `(missing)`）。

- [ ] **Step 1: 失敗するテストを書く**

偽物: `FakeExe` は `Rc<RefCell<ExeState>>`（`writes: Vec<String>`、`exit: Option<String>`、`killed: bool`、`fail_write: bool`）を持ち、`exited()` は `exit` を 1 回だけ返す（`take()`）。「終わらせる」は `exit = Some("exited (exit code: 1)")` のこと。時刻はすべて 1 秒ごとの回（1000 の倍数）。`FakeHost` は `spawned: Vec<Rc<RefCell<ExeState>>>`、`logs: Vec<(String, String)>`、`spawn_fails: bool`、`fail_next_write: bool`（次に起動した exe の `fail_write` にする）。`L1`、`L2` は別々の 1 行。`w(l)` は `format!("{l}\n")`。

状態機械のテスト（Electron 版 `test/taskbar.test.js` から。時刻は 1 秒ごとの回）:

- `off_by_default_no_exe_is_started`: `tick(0, None)`、`tick(1000, None)` → 起動 0。
- `on_starts_the_exe_and_sends_the_line`: `tick(0, Some(L1))` → 起動 1、writes `[w(L1)]`。
- `the_same_line_is_not_sent_twice`: `tick(0, L1)`、`tick(1000, L1)` → writes `[w(L1)]`。`tick(2000, L2)` → `[w(L1), w(L2)]`。`tick(3000, E)`、`tick(4000, E)`（`E` は `{"devices":[]}`）→ `E` は 1 回だけ足される。起動は 1 のまま。
- `turning_it_off_stops_the_exe`: `tick(0, L1)`、`tick(1000, None)` → `killed`。`tick(2000, L1)` → 起動 2、新しい exe の writes `[w(L1)]`。
- `off_then_exit_is_not_a_crash`: `tick(0, L1)`、`tick(1000, None)`、そのあと最初の exe を終わらせる、`tick(2000, None)`、`tick(3000, None)` → 起動 1、`INFO` も `ERROR` も増えない。
- `exe_exits_restarts_1s_after_it_is_noticed_and_resends_the_last_line`: `tick(0, L1)`、exe を終わらせる（理由 `exited (exit code: 3)`）。`tick(1000, L1)` → 起動 1 のまま、`taskbar: ` で始まり `3` と `starting again in 1s` を含む `INFO` が 1 つ。`tick(2000, L1)` → 起動 2、writes `[w(L1)]`。
- `a_change_while_the_exe_is_down_is_sent_on_restart`: 上と同じく 1000 で気づき、`tick(2000, Some(L2))` → 起動 2、writes `[w(L2)]`。
- `quick_exits_back_off_1_2_4_8_then_give_up_once_off_on_tries_again`: `tick(0, L1)`。待ち `[1000, 2000, 4000, 8000]` のそれぞれで: 最後の exe を終わらせ、次の回 `t` で気づかせる。`t + 待ち - 1000` まで 1 秒ごとに回しても起動数は変わらず（待ちが 1000 なら気づいた回そのもの）、`t + 待ち` で 1 増える。起動 5 のあと、5 回目を終わらせて次の回で気づかせる → `ERROR` が 1 つ（`gave up after 5 tries in a row` を含む）。そこから 10 分ぶん 1 秒ごとに `Some(L1)` で回しても起動 5、`ERROR` は 1 つのまま。`tick(None)` のあと `tick(Some(L2))` → 起動 6、writes `[w(L2)]`。それを終わらせ、気づいた回の 1 秒後に起動 7。
- `turning_it_off_during_the_back_off_cancels_the_restart`: `tick(0, L1)`、終わらせ、`tick(1000, L1)` で気づく、そのあと 60 秒ぶん `None` で回す → 起動 1。
- `a_run_of_60s_or_more_resets_the_crash_count`（Electron 版の 60000 / 59999 を 1 秒ごとの回に読み替えたもの）: 0 で起動 1、終わらせて 1000 で気づく（1 回目、待ち 1 秒）、2000 で起動 2、終わらせて 3000 で気づく（2 回目、待ち 2 秒）、5000 で起動 3。65000（起動から 60 秒）で気づかせる → 1 回目に戻り、66000 で起動 4。125000（起動から 59 秒）で気づかせる → 2 回目、126000 では起動 4 のまま、127000 で起動 5。
- `a_write_that_fails_is_treated_like_an_exit`: `fail_next_write = true` で `tick(0, L1)` → 最初の exe が `killed`、`INFO` に `starting again in 1s`。`tick(1000, L1)` → 起動 2、writes `[w(L1)]`。
- `a_spawn_that_fails_is_treated_like_an_exit`: `spawn_fails = true` で `tick(0, L1)` → 起動 0、`INFO` に `could not start` と `starting again in 1s`。`spawn_fails = false` にして `tick(1000, L1)` → 起動 1。
- `every_log_line_starts_with_taskbar`: 上のいくつかの流れのあと、`logs` のすべての文が `taskbar: ` で始まる。

`step` のテスト:

- `step_reads_the_store_once_per_second`: 0 から 1000 ずつ 10 回 `step(&mut runner, now, || { reads += 1; Some(Some(L1)) })`。途中（3000 の回のあと）で exe を終わらせても、`reads == 10`（やり直しのために余分に読まない）。起動は 2。
- `step_skips_the_tick_when_the_store_cannot_be_read`: `read` が `None` を返す → 起動 0。

ほかの関数のテスト:

- `exe_output_levels_and_prefix`（Electron 版の値）: `"WARN no room left of the tray\r"` → `("WARN", "taskbar: no room left of the tray")`、`"INFO showing again"` → `("INFO", "taskbar: showing again")`、`"ERROR boom"` → `("ERROR", "taskbar: boom")`、`"something else"` → `("INFO", "taskbar: something else")`。
- `exe_output_cannot_forge_log_lines`: `"INFO harmless\r[2000-01-01T00:00:00.000Z] ERROR forged"` → `("INFO", "taskbar: harmless [2000-01-01T00:00:00.000Z] ERROR forged")`。`"WARN a\u{2028}[2000-01-01T00:00:00.000Z] ERROR b\u{2029}[2000-01-01T00:00:00.000Z] ERROR c\r"` → `("WARN", "taskbar: a [2000-01-01T00:00:00.000Z] ERROR b [2000-01-01T00:00:00.000Z] ERROR c")`。`"x\u{85}y\u{1b}[2Jz\u{0}"` → `("INFO", "taskbar: x y [2Jz ")`。`""`、`"\r"`、`" \r "` → `None`。返った文に `\r` `\n` U+0085 U+2028 U+2029 と C0 が無い。
- `exe_args_has_parent_and_assets`: `exe_args(1234, "C:\\x\\assets\\taskbar")` → `["--parent", "1234", "--assets", "C:\\x\\assets\\taskbar"]`。
- `exe_paths_keep_the_repository_layout`: `exe_paths(Path::new("/r"))` → `/r/src/main/taskbar-battery.exe` と `/r/assets/taskbar`。exe のフォルダ（`/r/src/main`）の親の親に `assets/taskbar` を足すとアイコンのフォルダになる（`../../assets/taskbar` の決まり）。
- `unavailable_when_not_windows_or_missing`: 実在するファイル（テストの中で一時ファイルを作る）と `windows: true` → `None`。同じファイルで `windows: false` → `Some`（`taskbar battery levels are off` を含む）。無いパスで `windows: true` → `Some`。
- `store_line_reads_no_devices_while_off`: `devices()` を呼んだ回数を数える偽の `StoreView`。`setting_bool("taskbarBattery")` が偽 → `None`、`devices()` は 0 回。真 → `Some`、`devices()` は 1 回。
- `store_line_is_none_by_default`: `Store::in_memory(json!({"uiV2": true, "devices": {"m": <読めたマウス>}}))`（`taskbarBattery` が無い）→ `None`。
- `sort_mode_change_resorts_and_resends`（Electron 版の `sortMode change re-sorts and resends`）: `Store::in_memory` に `"settings": {"taskbarBattery": true}` と、`a`（`product: "K2 Keyboard"`、10、充電なし、`order: 2`）、`b`（`product: "G502 Mouse"`、90、充電なし、`order: 1`）。どちらも `online: true`、`lastReadingAt` は `since + 1`。`step(0, || Some(store_line(&store, since)))` のあと `store.set_settings` で `sortMode` を `"manual"` にし、`step(1000, ..)`。exe の writes が次の 2 つ:
  `{"devices":[{"icon":"keyboard","level":10,"charging":false,"low":true},{"icon":"mouse","level":90,"charging":false,"low":false}]}\n` と
  `{"devices":[{"icon":"mouse","level":90,"charging":false,"low":false},{"icon":"keyboard","level":10,"charging":false,"low":true}]}\n`。

- [ ] **Step 2: 失敗を確かめる**

Run: `hubtest fork_taskbar_runner::`
Expected: コンパイルエラー（`Runner` などが無い）。

- [ ] **Step 3: 実装する**

`tick` の流れ（Electron 版の `update`・`launch`・`crashed`・`send`・`turnOff` を 1 秒ごとの回に置き換えたもの。テストが決めない順番がここにある）:

```
tick(now, line):
  line が None → exe があれば kill して捨てる。やり直しの時刻を消し、落ちた回数 0、あきらめを解く。終わり。
  self.line = line
  exe があり exited() が Some(why) → exe を捨て、crashed(now, why)
  exe がある → send(now)
  あきらめている → 何もしない
  やり直しの時刻がある → now >= その時刻なら launch(now)
  どれでもない → launch(now)

launch(now): やり直しの時刻を消す。started_at = now。spawn が Ok → exe を持ち、送った 1 行を消し、send(now)。Err(e) → crashed(now, "could not start: {e}")
send(now): self.line が送った 1 行と違えば write_line。Err(e) → exe を kill して捨て、crashed(now, "stdin: {e}")
crashed(now, why): now - started_at >= STEADY_RUN_MS なら落ちた回数 0。回数 += 1。
  回数 >= GIVE_UP_AFTER → あきらめ、ERROR "taskbar: {why}; gave up after {n} tries in a row (turn the setting off and on to try again)"
  それ以外 → 待ち = 1000 << (回数 - 1)、やり直しの時刻 = now + 待ち、INFO "taskbar: {why}; starting again in {待ち/1000}s"
```

`exe_log_line`: 末尾の `\r` を 1 つ除き、`\u{0}`〜`\u{1f}`、`\u{7f}`〜`\u{9f}`、`\u{2028}`、`\u{2029}` を空白にする。`trim()` が空なら `None`。`^(WARN|INFO|ERROR) (.*)$` に合えばそのレベルと残り、合わなければ `INFO` と行全体。文は `taskbar: ` を前に付ける（正規表現を使わず `split_once(' ')` で書いてよい）。

- [ ] **Step 4: 通ることを確かめる**

Run: `hubtest fork_taskbar_runner::`
Expected: 23 passed、0 failed。続けて `hubtest` で failed 0。

- [ ] **Step 5: コミット**

```bash
git add rust/hub-core/src/fork_taskbar_runner.rs rust/hub-core/src/lib.rs
git commit -m "タスク 1: exe の起動、やり直し、あきらめ、ログの整形 (#34)"
```

---

### Task 3: アプリへのつなぎ（`rust/app`）

**Files:**
- Create: `rust/app/src/fork_taskbar.rs`
- Modify: `rust/app/src/main.rs`（`mod fork_updates; // fork: fork Issue #34` の次に `mod fork_taskbar; // fork: fork Issue #34`。`setup` の `updater::schedule(&handle);` の次に `fork_taskbar::start(&handle); // fork: taskbar battery levels (fork Issue #34)`）

**Interfaces:**
- Consumes: Task 2 の `Runner`、`Host`、`Exe`、`step`、`TICK_MS`、`store_line`、`exe_log_line`、`exe_paths`、`exe_args`、`unavailable`。`crate::Shared`（`store: Arc<Mutex<Store>>`）、`crate::applog::line(&str, &str)`、`tauri::Manager`（`app.path().resource_dir()`、`app.state::<Shared>()`）。
- Produces: `pub fn start(app: &tauri::AppHandle)`。

- [ ] **Step 1: 実装する**

- `start`: `resource_dir()` が取れなければ `INFO` `taskbar: no resource folder (<e>); taskbar battery levels are off` を書いて戻る。`exe_paths` から exe とアイコンの場所。`unavailable(&exe, cfg!(windows))` が `Some(msg)` なら `applog::line("INFO", &msg)` を 1 回書いて戻る（スレッドを作らない）。起動の時刻 `since_ms` は今の時刻（`SystemTime::now()` の UNIX ミリ秒、`f64`。カードの `last_reading_at` と同じ時計）。名前 `fork-taskbar` のスレッドを作り、その中で `Instant::now()`（状態機械の時計の 0）と `Runner::new(RealHost { .. })` を持ち、ずっと: `step(&mut runner, 経過ミリ秒, || store.lock().ok().map(|s| store_line(&*s, since_ms)));`（ロックは閉包の中だけで持つ）、`sleep(TICK_MS)`。
- `RealHost::spawn`: `Command::new(exe).args(exe_args(std::process::id(), &assets.to_string_lossy()))`、標準入力・出力・エラーをパイプ、`#[cfg(windows)]` で `CommandExt::creation_flags(0x0800_0000)`。起動したら標準出力と標準エラーをそれぞれ別のスレッドで `BufReader::read_until(b'\n')` で読み、`String::from_utf8_lossy` で文字にし、末尾の `\n` を除いて `exe_log_line`、`Some((lv, msg))` なら `applog::line(lv, &msg)`。EOF か読めなければスレッドを終える。
- `RealHost::log`: `applog::line(level, msg)`。
- `RealExe`: `write_line` は `stdin` に `"{line}\n"` を書いて `flush`、失敗は `Err(e.to_string())`。`exited` は `try_wait()` が `Ok(Some(st))` なら `Some(format!("exited ({st})"))`、`Err(e)` なら `Some(format!("error: {e}"))`。`kill` は `stdin` を捨て（閉じる）、`kill()` と `wait()`、どちらの失敗も無視。
- スレッドの中で `unwrap` しない。失敗はすべて `Err` / `None` で扱う。

このタスクは Tauri と本物のプロセスをつなぐだけで、確かめたい動きは Task 2 のテストにある。ここの確かめは CI のビルドと PC（Task 6）で行う。

- [ ] **Step 2: コミット**

```bash
git add rust/app/src/fork_taskbar.rs rust/app/src/main.rs
git commit -m "タスク 1: アプリから 1 秒ごとに store を読んで exe を動かす (#34)"
```

- [ ] **Step 3: CI で確かめる**

`git push -u origin feat/rust-task1`（`fork/rust` には push しない）。`gh run watch` で `fork-rust.yml` の run を待つ。

Expected: `Test` の手順で `hub-core` と `battery-hub` のテストがすべて通り（Task 1・2 の 38 件を含む）、`Build the installer` まで成功。失敗したら、ログの該当部分を読んで直し、もう一度 push する。


---

### Task 4: exe・アイコン・設定画面を fork の `main` から持ってくる

**Files:**
- Create（fork の `main` からそのまま）: `src/main/batteries/taskbar/*.cs`（9 個）、`scripts/build-taskbar-battery.js`、`assets/taskbar/*.png`（80 枚）、`src/renderer/i18n-fork.js`、`test/taskbar-exe.test.js`
- Modify（fork の `main` と同じ行を足す）: `src/renderer/index.html`、`src/renderer/i18n-strings.js`、`.gitignore`（`# fork: taskbar battery levels` と `src/main/taskbar-battery.exe` の 2 行。`usb-watch.exe` の行は足さない）
- Create: `test/fork-taskbar-renderer.test.js`

- [ ] **Step 1: 失敗するテストを書く**

`test/fork-taskbar-renderer.test.js` に、fork の `main` の `test/taskbar-wiring.test.js` の先頭の 3 つのテスト（`the settings screen has the taskbarBattery toggle with its title and hint`、`the window loads the fork translations right after i18n-strings.js`、`the title and the hint are translated in every language, in Node too`）と、その前の定数と `read` を、中身を変えずに写す。1 行目のコメントは `// fork: the settings switch and translations for the taskbar battery levels (fork Issue #34)`。

- [ ] **Step 2: 失敗を確かめる**

Run: `node --test test/fork-taskbar-renderer.test.js`
Expected: 3 つとも fail（スイッチも `i18n-fork.js` も無い）。

- [ ] **Step 3: 持ってくる**

```bash
git checkout origin/main -- src/main/batteries/taskbar scripts/build-taskbar-battery.js assets/taskbar src/renderer/i18n-fork.js test/taskbar-exe.test.js
git diff HEAD origin/main -- src/renderer/index.html src/renderer/i18n-strings.js | git apply
```

`.gitignore` には、fork の `main` の `# fork: taskbar battery levels` と `src/main/taskbar-battery.exe` の 2 行を同じ場所に足す（`.git/info/exclude` の exe の行はそのままでよい）。

- [ ] **Step 4: 通ることと、写しが同じことを確かめる**

Run:
```bash
node --test test/fork-taskbar-renderer.test.js test/taskbar-exe.test.js
git diff origin/main -- src/main/batteries/taskbar scripts/build-taskbar-battery.js assets/taskbar src/renderer/i18n-fork.js src/renderer/index.html src/renderer/i18n-strings.js test/taskbar-exe.test.js | wc -l
ls assets/taskbar/*.png | wc -l
npm test > /tmp/claude-1000/s/416753929381/scratchpad/npm-test.log 2>&1; grep -E '^# (pass|fail)' /tmp/claude-1000/s/416753929381/scratchpad/npm-test.log
```
Expected: 画面のテスト 3 pass、exe のテストは skip（Linux）。差分の行数 0。PNG 80。`npm test` の fail は、もとからある Russian の 2 件（`fork/rust` の元の本家のタグでも落ちる）だけ。

- [ ] **Step 5: コミット**

```bash
git add src/main/batteries/taskbar scripts/build-taskbar-battery.js assets/taskbar src/renderer test/taskbar-exe.test.js test/fork-taskbar-renderer.test.js .gitignore
git commit -m "タスク 1: exe、アイコン、設定画面のスイッチと訳を fork の main から持ってくる (#34)"
```

---

### Task 5: CI で exe を作り、同梱する

**Files:**
- Modify: `.github/workflows/fork-rust.yml`

- [ ] **Step 1: ワークフローを直す**

- `Test the no-updates flag` の次に、手順 `Build taskbar-battery.exe`（`run: node scripts/build-taskbar-battery.js`）と、手順 `Self-test taskbar-battery.exe`（`env: CI: 'true'`、`run: node --test test/taskbar-exe.test.js`）を足す。
- `Build the installer` の追加設定を次にする（1 行の JSON のまま）:
  `{"bundle":{"createUpdaterArtifacts":false,"resources":{"../../src/main/taskbar-battery.exe":"src/main/taskbar-battery.exe","../../assets/taskbar/":"assets/taskbar/"}}}`
  コメントに、exe が `../../assets/taskbar` のアイコンしか受け付けないので、リポジトリと同じ並びで入れることを書く。
- `Build the installer` の次に、手順 `Check the taskbar files in the build` を足す（`shell: pwsh`）: `rust/target/release/src/main/taskbar-battery.exe` があり、`rust/target/release/assets/taskbar` の `*.png` が 80 枚で、exe のフォルダから `..\..\assets\taskbar` を `Resolve-Path` したものがそのフォルダと同じ。どれかが違えば `Write-Error` して `exit 1`。

- [ ] **Step 2: コミット**

```bash
git add .github/workflows/fork-rust.yml
git commit -m "タスク 1: CI で taskbar-battery.exe を作って確かめ、インストーラーに入れる (#34)"
```

- [ ] **Step 3: CI で確かめる**

`git push`、`gh run watch`。

Expected: すべての手順が成功。`Self-test taskbar-battery.exe` が `pass 1`、`Check the taskbar files in the build` が成功。成果物 `battery-hub-rust-fork-<sha7>` がある。tauri が resource を `rust/target/release` の下の別の場所に置いていたら、手順のログで場所を確かめ、確かめる手順のパスを直す（並びそのものが違えば、`resources` の書き方を直す）。

---

### Task 6: PC で確かめる

PC にインストールするので、始める前に HUMAN に聞く。Electron の fork 版を閉じてもらい、`docs/fork.md` の `fork/rust` の節の注意（ログイン時の起動の設定が写る、終わったらアンインストールする）を伝える。

- [ ] **Step 1: テスト用インストーラーを入れる**

Task 5 の run の成果物を `gh run download` で取り、Windows 側でインストーラーを起動する（HUMAN に操作してもらってもよい）。

- [ ] **Step 2: 確かめる**（設計の「確かめ方」の PC の 1〜5）

1. 設定画面に「Taskbar battery levels」が出る（本家の `design.js` の並びでも出る）。
2. ON にすると、Electron 版と同じ所に、同じデバイスが同じ並びで出る。
3. OFF にすると消える。
4. 残量の変化、デバイスの抜き差し、並べ替えが 1 秒ほどで出る。
5. `%APPDATA%\battery-hub-rust\battery-hub.log` に `taskbar: ` の行が出る。
6. アプリを終えると、タスクバーの表示も消える（Review Focus の 5）。

Expected: 6 つとも HUMAN が見て OK。結果を PR の説明に書く。

- [ ] **Step 3: 元に戻す**

アンインストールし、Electron の fork 版を起動し直す（ログイン時の起動の設定を確かめる）。

## レビューの記録

Codex（`codex exec`、read-only、MCP サーバなし、起動ログの確認は 3 回とも clean）による独立レビュー。要求源は承認済みの設計（`7b1e141`）。採用ゲート（対象 HEAD と作業ツリーの確認、A〜D）は 3 回とも満たした。

- 1 回目: run `20261209-142843-plan`、対象 `8ad2122`、比較元なし（新規）、CHANGES_REQUESTED。D 3 件。
  - F1: やり直しの待ちと 60 秒を、exe が終わった時刻ではなく気づいた回から数えていて、Electron 版の境目（59999 ミリ秒）がずれる。→ 終わった時刻で数える形に直した。
  - F2: 「1 秒に 1 回読む」「OFF のあいだはデバイスを読まない」をテストで示せない。→ `step` と `StoreView` を足し、読んだ回数を数えるテストにした。
  - F3: 並び順のテストの期待値が、作る側の関数から作られていた。→ Electron 版の入力と、書き下した 1 行にした。
- 2 回目: run `20261209-143343-plan`、対象 `269216c`、比較元 `8ad2122`、CHANGES_REQUESTED。F3 は解消。F1 の直しに、本物の exe で終わった時刻が取れないことがある穴があり、やり直しのために早く起きると store を 1 秒に 2 回読む（F2）。同じ箇所の直しが続けて D を生んだので HUMAN に相談した。
- HUMAN の決定（「Bで」）: exe の終わりには 1 秒ごとの回で気づき、待ちと 60 秒は気づいた回から数える（起動し直しは最大 1 秒遅れ、境目は最大 1 秒ずれる）。移植の決まりの範囲。案 A（終わりを待つ仕組みと、読む間隔を分ける仕組みを足す）は採らなかった。plan をこの形に戻した。
- 3 回目: run `20261209-143841-plan`、対象 `0c3211c`、比較元 `269216c`、APPROVE。F1 は HUMAN の決定で withdrawn、F2 と F3 は解消。
- S と H: なし（2 回目のあとの相談は、手順に従って HUMAN に戻したもの）。
- 残る限界: レビュアは Rust のテストとビルド、C# のビルド、インストーラー、PC での確認をしていない。APPROVE は設計との整合の判定であり、HUMAN の承認ではない。

## 実装の記録

- Task 1〜5: 済み。`hub-core` の新しいテスト 39 件（ロジック 15、exe の管理 24）を含め、WSL と CI（`fork-rust.yml`）で通った。CI で exe のビルドと self-test、インストーラーへの同梱の並び（exe とアイコン 80 枚、`../../assets/taskbar`）も確かめた。
- 全体のレビュー（別のエージェント、1 回）: Critical / Important なし。Minor 3 件は直さずに記録した（起動直後の数ミリ秒に読めたデバイスが次の読み取りまで出ないことがある、exe が完全に止まると書き込みで待ち続ける、本物のインストール先は CI で見ていない）。
- PC での確認（2026-12-09）: 最初のビルドでは、アイコンが出ずに残量だけが出た。Tauri の `resource_dir()` が Windows で `\\?\C:\...` を返し、exe（`Program.cs` の `AssetsPath`）がそれをデバイスのパスとして断っていた。`exe_paths` で `\\?\` を外すように直した（テスト `exe_paths_drop_the_extended_length_prefix`、直す前に落ちることを確かめた）。直したビルドを上から入れ直し、HUMAN がアイコンの表示を確かめた。スイッチ、ON / OFF、並び、1 秒ほどでの反映、アプリを終えると消えること、ログの `taskbar: ` の行も確かめた。最後にアンインストールし、Electron の fork 版に戻した（ログイン時の起動の登録は、どちらの版にも無かった）。
