# タスク 1: タスクバーの残量表示の Rust 版（fork Issue #34）

全体計画（fork の `main` の `docs/superpowers/specs/2026-12-09-rust-port-roadmap-design.md`）のタスク 1。タスク 0（`fork/rust`、CI `fork-rust.yml`、本家の更新を受け取らないテスト用ビルド）は済んでいる。

## 目的

fork の Electron 版にあるタスクバーの残量表示（fork Issue #16。設定で ON にすると、Windows 11 のタスクバーのトレイのすぐ左に、接続中のデバイスごとに絵と残量を並べて出す）を、fork の Rust 版でも使えるようにする。本家が Rust 版に移っても、この機能を使い続けるため。

## ゴール / 非ゴール / アンチゴール

- ゴール: Rust 版でも、Electron 版と同じものが同じ並びで出る（HUMAN の決定: 現状維持で移す）。出すデバイス、並び順、アイコン、残量、充電中、20% 以下の「少ない」の判定がすべて同じ。「同じ」の範囲は下の「移植の決まり」による。
- ゴール: 設定画面の「Taskbar battery levels」スイッチで ON / OFF でき、既定は OFF。訳も Electron 版と同じ。
- ゴール: exe が落ちたときのやり直しとあきらめ方、exe のログの取り込みが Electron 版と同じ。
- ゴール: Electron 版のテスト（`test/taskbar-model.test.js`、`test/taskbar.test.js`）のうち、Rust 版にも当てはまるものを Rust に移し、同じ結果になる。
- ゴール: CI のテスト用インストーラーに exe とアイコンが入っていて、PC に入れると動く。
- 非ゴール: 見た目や動きを変えること（変えたいことは別の Issue にする）。
- 非ゴール: C# の exe（`taskbar-battery.exe`）の中身を変えること。そのまま使う。
- 非ゴール: fork のリリースと更新（タスク 3）。診断の版数比較（タスク 2）。
- 非ゴール: Electron 版（fork の `main`）を変えること。
- アンチゴール: タスクバー表示の失敗（exe が無い、落ちる、送れない）で、残量の読み取り、トレイ、通知が止まること。失敗はログに書いて飲み込む（Electron 版と同じ）。
- アンチゴール: 本家の Rust 版のファイルへの変更が増えること。fork のコードは新しいファイルに置き、本家のファイルは `// fork:` の目印を付けた数行のつなぎだけにする。
- アンチゴール: スイッチが OFF のときに、目に見える負担がかかること。

## 移植の決まり（HUMAN の決定）

使う人が実際に出会う動きは Electron 版と同じにする。ふつうに使っていて起こらない入力（設定ファイルを手で書き換えたときなど）では、Electron 版に合わせず、本家の Rust 版のやり方と関数に従う。fork に写すコードを減らし、Rust 版の中（トレイとタスクバーなど）で決め方が二重にならないようにするため。このあとのタスクの移植にも使う。

この決まりで、次の 2 つは本家の Rust 版に従う。

- アイコン名: 本家の `hub_core::icons::device_icon_name` を使う。Electron 版の `deviceIconName` は `icons.js` の絵の名前ならなんでも受け付け（画面のボタン用の `flash`、`grid`、`settings` なども）、本家の関数はデバイスに付けられる 9 個（`mouse` `keyboard` `headset` `mic` `speaker` `camera` `controller` `pen` `plug`）に絞っている。デバイスのアイコンになる値は、アプリで選べる 8 個（`src/renderer/app.js` の `ICON_CHOICES`）と、Windows やレシーバーが教えるデバイスの種類だけなので、違いが出るのは設定ファイルを手で書き換えたときだけ。
- スイッチの判定: 本家の `Store::setting_bool("taskbarBattery")` を使う。fork の Electron 版は `=== true` で判定していたが、設定画面のスイッチは必ず `true` か `false` を保存するので、違いが出るのは手で書き換えたときだけ。本家は Electron 版のときから、ほかの設定（`trayEnabled` など）を「真とみなせる値なら ON」で判定していて、`setting_bool` はそれを写したもの。

## 検討した案

### 変化に気づく方法（HUMAN の決定: 案 A、間隔 1 秒）

Electron 版は store の書き込み関数を包み、書き込みのたびに 50 ミリ秒後に更新していた。Rust 版の store（`hub_core::store::Store`、`Arc<Mutex<Store>>` で共有）には包める入口が無い。

- **A. 1 秒ごとに store を読む**（採用）。送る 1 行を作り直し、変わったときだけ exe に送る。本家の `main.rs` へのつなぎは `mod` と起動の 2 行。変化が表示に出るまで最大 1 秒（Electron 版はほぼ即時）。残量は既定で 60 秒ごとにしか変わらず、操作への反応も 1 秒以内なら「すぐ」に感じるので、現状維持の範囲とする。0.5 秒は、減る遅れのわりに回数が倍になるので採らない（HUMAN と相談して 1 秒に決めた）。
- B. 本家のコードの store が変わる所（`broadcast`、`cards_changed`、`settings_set` など）に更新の呼び出しを差し込む。即時だが、差し込む所が 4〜6 か所になり、並べ替えや隠すなどの道に漏れが出やすく、本家の変更と衝突しやすい。
- （調べて外した案）本家のアプリ内のイベント（`battery-update`、`devices-changed`）を聞く。設定の変更ではイベントが出ないので、スイッチの ON / OFF に気づけない。

### exe とアイコンの同梱（Claude の判断）

- **タスク 0 の CI 用の追加設定ファイルに `bundle.resources` を足す**（採用）。本家の `tauri.conf.json` を書き換えない。追加設定なしでビルドしたもの（本家のやり方）には exe が入らず、そのときはタスクバー表示が OFF のまま動く（Electron 版で exe が無いときと同じ）。
- 本家の `tauri.conf.json` に足す: 本家のファイルの変更が増えるので採らない。

### ロジックの置き場所（Claude の判断）

- **表示のロジック（どれを出すか、並び順、1 行の形）は `hub-core`、exe の管理は `rust/app`**（採用）。ロジックが使う部品（`Card`、`estimate::urgency_compare`、`icons::device_icon_name`）は `hub-core` にあり、ロジックは Tauri に頼らずテストできる。

## 設計

### 1. 表示のロジック（`rust/hub-core/src/fork_taskbar.rs`、新規）

Electron 版の `src/main/taskbar-model.js` を移す。`hub-core/src/lib.rs` に `pub mod fork_taskbar; // fork:` を足す。

- 定数: `LOW_AT = 20`、`READS_BEFORE_REPORT = 3`（Electron 版と同じ値。後者は本家の `src/renderer/app.js` の値の写し）。
- 出すデバイス（`visible_devices`）: 次のすべてを満たすカード。
  - `online` が `Some(false)` でない
  - `hidden` でない
  - `last_reading` がある
  - `last_reading_at` があり、起動の時刻（ミリ秒）以上
  - `failed_reads < READS_BEFORE_REPORT`
  
  Electron 版の「`capacity` が数で有限」は、Rust では `capacity: u8` なので、`last_reading` があれば満たす。
- 並び順: 設定 `sortMode` が `"manual"` なら `order` の小さい順（無いものは `1e9` 扱い）、それ以外は `urgency_compare`。同じなら id の文字列順。
- 1 件の中身: `icon`、`level`、`charging`、`low`。
  - `icon`: `hub_core::icons::device_icon_name(product, driver_id, custom_icon, device_type)`（「移植の決まり」）。
  - `level`: `capacity` を 0..100 に収めた整数。`charging`: `charging == Some(true)`。`low`: `level <= LOW_AT`（充電中も）。
- 1 行の形: `{"devices":[{"icon":"mouse","level":82,"charging":false,"low":false}]}`。キーの順もこの順（exe の `Protocol.cs` は順に頼らないが、Electron 版と同じ文字列にする）。
- 公開する関数（名前は実装で決めてよい）: カードの一覧、`sortMode`、起動の時刻から 1 行を作る関数。純粋な関数にする。

### 2. exe の管理（`rust/app/src/fork_taskbar.rs`、新規）

Electron 版の `src/main/taskbar.js` を移す。`main.rs` に `mod fork_taskbar; // fork:` と、`setup` の中で store と exe の場所を渡して起動する 1 行（`// fork:`）を足す。起動は、`Shared` が `manage` されたあと、`updater::schedule` の近く。

- 起動の時刻を覚え、専用のスレッドで 1 秒ごとに回る。
- 毎回: store の `setting_bool("taskbarBattery")` を見る（「移植の決まり」）。
  - **OFF**: exe が動いていれば止め、やり直しの待ちを消し、落ちた回数とあきらめを戻す。デバイスは読まない。
  - **ON**: カードの一覧と `sortMode` から 1 行を作る。exe が動いていて、前に送った 1 行と違えば送る。exe が動いておらず、やり直しを待っておらず、あきらめてもいなければ起動する。
- exe の場所: `taskbar-battery.exe` とアイコンのフォルダは Tauri の resource フォルダの中（下の「CI」）。exe は、自分の場所から見て `../../assets/taskbar` にあるアイコンのフォルダしか受け付けない（`Program.cs` の `AssetsPath.Expected`。ほかの場所だと警告を出し、絵なしで残量だけ出す）。そこで resource フォルダの中に、リポジトリと同じ並び（exe は `src/main/taskbar-battery.exe`、アイコンは `assets/taskbar/`）で置き、`--assets` にはその `assets/taskbar` を渡す。exe が無いか Windows でなければ、`INFO` で 1 回ログに書き、何もしない（スレッドも回さない）。
- 起動: `taskbar-battery.exe --parent <自分の pid> --assets <アイコンのフォルダ>`、ウィンドウを出さない（`CREATE_NO_WINDOW`）、標準入力・出力・エラーをパイプ。起動したら、まだ送っていない扱いにして、今の 1 行を送る。
- 送る: 1 行 + `\n` を標準入力に書く。書けなければ、exe が落ちたのと同じ扱い。
- 落ちた（終わった、書けない、起動できない）とき: 動いていた時間が 60 秒以上なら落ちた回数を 0 に戻してから 1 足す。5 回目であきらめ、`ERROR` で「あきらめた（スイッチを OFF / ON すればもう一度試す）」とログに書く。それまでは `INFO` で理由と待ち時間を書き、1 秒、2 秒、4 秒、8 秒待って起動し直す。起動し直したら最後の 1 行を送り直す。落ちているあいだに変わった 1 行は、起動し直したときに送られる。
- exe の出力: 標準出力と標準エラーを 1 行ずつ読む。`WARN`、`INFO`、`ERROR` で始まる行はその重さで、それ以外は `INFO` で、`taskbar: ` を前に付けてアプリのログに書く。改行と、ログで改行や制御に見える文字（C0 / C1 の制御文字、U+2028、U+2029、単独の CR）は空白にして、exe の 1 行がログの 1 行になるようにする。書くのは本家の `applog::line(レベル, 文)`（`main.rs` も `applog::line("FATAL", …)` で使っている公開の関数）で、`[時刻] WARN taskbar: …` のように Electron 版と同じ形の行になる（Claude の判断。作る人の確認で、`applog` に `line` があるとわかったため）。
- アプリの終わり: exe は標準入力が閉じるか `--parent` のプロセスが無くなると自分で終わるので、止める処理は足さない。
- 失敗の扱い: スレッドの中の失敗はすべてログに書いて飲み込み、アプリの他の部分に伝えない。store のロックが毒されていた（panic）ら、その回は何もしない。
- テストのために、時計、exe の起動、待ちを差し替えられる形にする（Electron 版のテストが `spawn` や `setTimer` を差し替えていたのと同じ）。差し替え方は実装で決める。

### 3. 設定画面（`src/renderer`、fork の `main` から持ってくる）

fork の `main` の次の変更を `fork/rust` に持ってくる。中身は同じ。

- `src/renderer/index.html`: 「Tray battery icons」の組の最後の `<!-- fork: taskbar battery levels -->` の行（「Taskbar battery levels」とスイッチ `data-setting="taskbarBattery"`）と、`<script src="i18n-fork.js"></script><!-- fork: -->`。
- `src/renderer/i18n-fork.js`（新規、そのまま）。
- `src/renderer/i18n-strings.js` の最後の `fork:` の 1 行。
- 本家の Rust 版が画面に足す `design.js` が、設定画面の並びを変えていても、このスイッチが出て、押すと `taskbarBattery` が保存されることを確かめる（PC で）。

### 4. exe とアイコン（fork の `main` から持ってくる）

- `src/main/batteries/taskbar/*.cs`、`scripts/build-taskbar-battery.js`、`assets/taskbar/`（80 枚）、`.gitignore` の `# fork:` の行と exe の行を、fork の `main` からそのまま持ってくる。アイコンを作り直すスクリプト（`scripts/make-taskbar-icons.js`）は持ってこない（Electron 版の `taskbar-model.js` を読むので `fork/rust` では動かない。アイコンは fork の `main` で作り直して持ってくる）。
- `scripts/build-batteries.js` の `fork:` の行は持ってこない（Rust 版のビルドは `build-batteries.js` を使わない）。exe は CI で `node scripts/build-taskbar-battery.js` を直接走らせて作る。

### 5. CI（`.github/workflows/fork-rust.yml`）

- インストーラーのビルドの前に、`node scripts/build-taskbar-battery.js` で exe を作り、`src\main\taskbar-battery.exe --self-test --assets assets\taskbar` を走らせる（Electron 版の `build.yml` と同じ確かめ）。
- 追加設定ファイルに `bundle.resources` を足し、resource フォルダの中の `src/main/taskbar-battery.exe` と `assets/taskbar/`（80 枚）に入れる（2 の「exe の場所」の並び）。
- 同梱を確かめる: ビルドのあと、インストーラーの元になったフォルダ（`rust/target/release` の下）で、exe とアイコンがこの並びにあり、exe の場所から `../../assets/taskbar` がアイコンのフォルダになっていることを確かめる。

## 確かめ方

- ロジック: Electron 版の `test/taskbar-model.test.js` のうち次を Rust のテストに移し、同じ期待値で通る。
  - 定数
  - 出すデバイスの条件（起動のあとに読めた、オンライン、隠していない、読める状態。読み取りや時刻が無いもの。起動ちょうどの時刻）
  - 並び順（急ぎ具合で、放電中が先、充電中が後。既定は急ぎ具合。手動の順。同じなら id の順）
  - 「少ない」は 20 以下、充電中も、通知のしきい値に関係しない
  - 残量を整数の 0..100 に収める
  - アイコン名と充電中の印
  - 1 行の形
  
  「アイコン名が画面と同じ」のテストは、Electron 版では `icons.js` を読んでいた。Rust 版では `device_icon_name` を使い、Electron 版のテストと同じ 4 つの入力（`customIcon: "keyboard"`、古い絵文字 `🎧`、名前から推す `G502 Mouse`、`customIcon: "nonsense"` で `plug`）で同じ名前になることを確かめる。4 つとも、本家の関数でも Electron 版と同じ名前になる。
  
  残量を収めるテストは、Rust の `capacity: u8` で作れる入力（`101` → `100`、ほかに `0` と `100`）は同じ期待値で移す。`u8` で作れない入力（`-1` → `0`、`49.6` → `50`）は移さない。
- exe の管理: `test/taskbar.test.js` のうち、Rust 版にも当てはまるものを移す。
  - 既定は OFF で起動しない
  - ON で `--parent` と `--assets` を付けて起動し、1 行を送る
  - 同じ 1 行は二度送らない
  - `sortMode` が変われば並べ直して送る
  - OFF で止まる
  - exe が無ければ起動せず 1 回だけ `INFO`
  - 落ちたら 1 秒後に起動し直して最後の 1 行を送る
  - 落ちているあいだの変化が起動し直したときに送られる
  - 1, 2, 4, 8 秒のあと 5 回目であきらめて `ERROR` を 1 回、OFF / ON でもう一度試す
  - 待ちのあいだに OFF にしたら待ちを消す
  - 60 秒以上動けば落ちた回数を戻す
  - 書けないのは落ちたのと同じ
  - 起動できないのも落ちたのと同じ
  - 出力のレベルと `taskbar: `
  - 出力でログの行を偽れない
  
  store を包むことに関するテスト（包んだ関数の戻り値、二度包まない、続けて書いたときに一度だけ読む、`will-quit`）は、Rust 版に当てはまる仕組みが無いので移さない。かわりに「1 秒に 1 回読む」「OFF のあいだはデバイスを読まない」を確かめる。
- CI: `fork-rust.yml` が通り（Rust のテスト、exe のビルドと self-test、印ありのテスト、インストーラー）、インストーラーの元のフォルダに exe とアイコンがある。
- PC（Electron の fork 版を閉じて、CI のテスト用インストーラーを入れて）:
  1. 設定画面に「Taskbar battery levels」が出る。
  2. ON にすると、Electron 版と同じ所に、同じデバイスが同じ並びで出る。
  3. OFF にすると消える。
  4. 残量の変化、デバイスの抜き差し、並べ替えが 1 秒ほどで出る。
  5. アプリのログ（`%APPDATA%\battery-hub-rust\battery-hub.log`）に `taskbar: ` の行が出る。
  
  確かめ終わったらアンインストールし、Electron の fork 版に戻す（`docs/fork.md` の注意どおり）。

## 実装する人に任せること

- 関数や型の名前、差し替えの形（trait か関数を渡すか）。
- 1 秒ごとのスレッドの作り方。終わり方（アプリが終われば一緒に終わればよい）。
- Rust に移すテストの分け方とテストの名前。

## レビューの記録

作る人の確認（別のエージェント、1 回）: 質問 1 件（exe の `WARN` の行の書き方）。本家の `applog::line` で Electron 版と同じ形に書けるとわかったので、Claude の判断で設計に書いた。

Codex（`codex exec`、read-only、MCP サーバなし、起動ログの確認は 3 回とも clean）による独立レビュー。要求源は承認済みの全体計画のタスク 1 と、HUMAN の決定。採用ゲート（対象 HEAD と作業ツリーの確認、A〜D）は 3 回とも満たした。

- 1 回目: run `20261209-140551-spec`、対象 `78bd566`、比較元なし（新規）、CHANGES_REQUESTED。D を 5 件指摘し、直した。
  - F1: exe はアイコンのフォルダを `exe の場所/../../assets/taskbar` しか受け付けない。resource の中の並びをリポジトリと同じにすると決めた。
  - F2: `setting_bool` は文字列や数も真とみなす。JSON の `true` だけで ON にした。
  - F3: `u8` でも 101 は作れる。`101 → 100` のテストを残した。
  - F4: アイコンを作り直すスクリプトは `fork/rust` では動かない。持ってこないことにした。
  - F5: 本家の `device_icon_name` は名前を 9 個に絞っていて、`flash` などで Electron 版と違う。`deviceIconName` を fork のロジックに写すことにした。
- 2 回目: run `20261209-140842-spec`、対象 `b012868`、比較元 `78bd566`、CHANGES_REQUESTED。F1〜F4 は解消。F5 は確かめ方の段落が古いままだったので、直した。
- 3 回目: run `20261209-141030-spec`、対象 `30adc78`、比較元 `b012868`、APPROVE。新しい指摘なし。
- S と H: なし。
- 残る限界: レビュアは Rust と Electron のテスト、C# のビルド、インストーラー、PC での確認をしていない。HUMAN の決定は Claude Code が列挙したもので、漏れがありうる。APPROVE は要求との整合の判定であり、HUMAN の承認ではない。
- HUMAN との相談（3 回目のあと）: F2 と F5 で Electron 版に合わせた 2 点は本家のバグではないかと HUMAN が問い、調べた結果、違いが出るのは手で書き換えた設定ファイルのときだけとわかった。HUMAN が「移植の決まり」（使う人が出会う動きは Electron 版と同じ、出会わない入力は本家の Rust 版に従う）を選び、2 点とも本家の関数に戻した。この改訂をもう一度レビューにかける。
- 4 回目: run `20261209-141829-spec`、対象 `8ff8cec`、比較元 `30adc78`、APPROVE。新しい指摘なし。F2 と F5 は HUMAN の決定で置き換えたので withdrawn、F1、F3、F4 は解消のまま。
- HUMAN の承認: 「承認」（2026-12-09、対象 `7b1e141`）。
