# タスク 3: fork のリリースと自動更新を Rust（Tauri）版にする（fork Issue #34）

全体計画は `main` の `docs/superpowers/specs/2026-12-09-rust-port-roadmap-design.md`。本家 3.0.0 は `fork/rust` に取り込み済み（PR #52、`d7bc0c7`）。

## 目的

PC の fork 版を Electron 版から fork の Rust 版に移し、そのあとも fork の Releases から自動で更新されるようにする。タスクバーの残量表示と設定は引き継ぎ、本家版には置き換わらない。

## ゴール / 非ゴール / アンチゴール

- ゴール: タグ `v3.0.0-fork.1` の push で、fork の Rust 版のインストーラーと更新用のファイルを持つ Release ができる。
- ゴール: それを PC に入れると、Electron の fork 版と入れ替わり、設定とタスクバーの残量表示が続けて使える。
- ゴール: 入れた Rust 版が、次の fork のリリース（`-fork.2` や `3.0.1-fork.1`）に自動で更新される。
- 非ゴール: `fork/rust` を fork の `main` に合流させること（タスク 4）。本家への PR。Microsoft Store 版。コード署名（SmartScreen の警告は今と同じく出る）。
- アンチゴール: 本家のリリースや本家の鍵で署名された更新が、fork 版に入ること。
- アンチゴール: PC で試す前に、公開によって PC が Rust 版に切り替わること。
- アンチゴール: 本家のファイルへの変更が増え、取り込みで衝突しやすくなること。
- アンチゴール: 署名の秘密鍵が、リポジトリ、ログ、成果物に出ること。

## いまの状態（調べたこと）

- Electron の fork 版は electron-updater が fork の Releases の feed を新しい順に見て、`-fork.N` の付いた最初の版の `latest.yml` を読む。`latest.yml` 付きの `v3.0.0-fork.1` を**公開すると、その時点で PC に Rust 版が入る**。下書き（draft）は見えない。
- 本家のインストーラー（final の識別子）は `--migrate` で Electron 版と preview 版を閉じ、設定をコピーし、アンインストールする。fork の Electron 版は `appId` も名前も本家と同じなので、同じ動きになる。元の設定 `%APPDATA%\battery-hub` は残る。
- 更新の確認先は `tauri.conf.json` の `plugins.updater.endpoints`、final の公開鍵は `tauri.final.conf.json` の `plugins.updater.pubkey`。final 版の `updater.rs` は設定の確認先だけを使うので、`updater.rs` の変更は要らない。
- `requireSignedVersion` が true なので、版数の入っていない署名の更新は拒否される。本家の `release.ps1 -Sign` は `tauri signer sign` に `--app-version` を渡しておらず、できた署名に版数が入らない（使い捨ての鍵で確認。渡すと入る）。
- `release.ps1 -Channel final` は、`-` の付いた版数（`3.0.0-fork.1`）を拒否する。
- 本家の `rust-release.yml` は `v3*` のタグで動き、fork のタグにも当たる。

## 検討した案（HUMAN の決定: 案 A）

- **A. 下書きで試してから公開**（採用）。最初のリリースは下書きで止め、そのインストーラーを PC に手で入れて確かめ、よければ公開する。最初の 1 回だけ手作業が要る。
- B. すぐ公開（Electron の fork 版と同じ）。試す前に PC が切り替わる。
- C. 別名のアプリにする。本家版と混ざらないが、差分が増え、設定の引き継ぎを自作することになる。

ビルドと梱包は、本家の `release.ps1` を使い、fork の値は CI の中だけで書き換える（Electron の fork 版の `fork-version.js` と同じ考え方。作り手の判断）。

## 設計

### 版数とタグ

- `X.Y.Z-fork.N`。`X.Y.Z` は `rust/app/Cargo.toml` の `version`、`N` は 1 から。`X.Y.Z` が変わったら 1 に戻る。出した番号は使い直さない。
- タグ `vX.Y.Z-fork.N` は、タスク 4 までは `fork/rust` のコミットに付ける。

### 書き換えのスクリプト（新規 `scripts/fork-rust-version.js`、テスト `test/fork-rust-version.test.js`）

`node scripts/fork-rust-version.js --tag vX.Y.Z-fork.N`、または手動ビルド用の `--dev <run_number>`（版数は `X.Y.Z-fork.0.<run_number>`）。CI の中だけで動かし、結果はコミットしない。

- `--tag` では、タグの形と、`X.Y.Z` が `Cargo.toml` と同じことを確かめる。違えば失敗する。
- `rust/app/Cargo.toml` と `rust/Cargo.lock` の `battery-hub` の版数を fork の版数にする（`--locked` でビルドするので両方要る）。
- `rust/app/tauri.final.conf.json` に、次を書く。
  - `plugins.updater.endpoints`: `https://github.com/rurute/battery-hub/releases/latest/download/latest.json` だけ
  - `plugins.updater.pubkey`: fork の公開鍵（スクリプトの中の定数）
  - `bundle.resources`: `taskbar-battery.exe` と `assets/taskbar/`。置き場所は `fork-rust.yml` と同じ
- 書いたあとに読み直し、版数・確認先・公開鍵が fork のものであることを確かめる。違えば失敗する。

### 本家のファイルへの変更（`fork:` の目印を付ける）

- `rust/scripts/release.ps1`: final の版数の検査で、`-fork.N` と `-fork.0.<数字>` の形だけを通す。1 行。
- `.github/workflows/rust-release.yml`: ジョブに `if: github.repository == 'battery-hub/battery-hub'` を足す。1 行。`fork/rust` のコミットに付けた fork のタグでは、ジョブが動かなくなる。**本家のコミットに付いた v3 のタグには効かない**（タグのコミットにある、この行の無いワークフローが動く）ので、本家の v3 のタグを fork に push しない決まり（`docs/fork.md`）は残す。誤って push しても、Secret の名前が本家の `TAURI_SIGNING_PRIVATE_KEY` と違うので、署名の手順で失敗し、Release はできない。

### リリースのワークフロー（新規 `.github/workflows/fork-release.yml`、`fork/rust` に置く）

fork の `main` にある Electron 用と同じ名前にする。タグの push ではタグのコミットにあるワークフローが使われるので、混ざらない。タスク 4 の合流では、こちらを採る。

トリガーはタグ `v*-fork.*`。`windows-latest` で次をする。

1. 書き換えのスクリプトを動かす。
2. Rust のテスト（`fork-rust.yml` と同じ範囲）。
3. `taskbar-battery.exe` をビルドし、self-test をする。
4. `release.ps1 -Channel final -Tag <タグ> -BuildOnly` でインストーラーを作る。**鍵は渡さない。`BATTERY_HUB_FORK_NO_UPDATES` も付けない。**
5. `taskbar-battery.exe` と 80 個のアイコンがビルドの出力にあることを確かめる（`fork-rust.yml` と同じ）。
6. `tauri signer sign --app-version X.Y.Z-fork.N` で署名する。鍵は GitHub の Secret `FORK_UPDATER_PRIVATE_KEY` から、署名と次の手順にだけ環境変数で渡す。
7. 署名の trusted comment に `version:X.Y.Z-fork.N` があることを確かめる。無ければ失敗する。
8. `release.ps1 -Channel final -Tag <タグ> -NoBuild -Repo rurute/battery-hub` で、`Battery-Hub-Update-*.exe`、`Battery-Hub-Installer-*.exe`、`latest.yml`、`latest.json`、`SHA256SUMS.txt` を作る。署名の鍵が設定の公開鍵と合うかは、このスクリプトが確かめる（final の設定は fork の公開鍵に書き換え済み。ただし `3.0.0` ちょうどのときだけ preview の鍵を見る分岐には、`3.0.0-fork.N` は当たらない）。
9. 下書きの Release を作り、5 つのファイルを付ける。同じタグの下書きがあれば付け直し、公開済みなら失敗する。
10. **公開**: fork に、`latest.json` の付いた公開済みの Release がすでにあれば、公開して latest にする（pre-release の印は付けない）。無ければ下書きのまま止め、そのことをジョブのまとめに書く。確認に失敗したときも下書きのままにする。

10 の決まりで、`fork.1` に問題があって `fork.2` を作り直したときも、PC で確かめて手で公開するまでは下書きになる。1 度公開したあとは、いまと同じくすぐ公開される。

### 手動ビルド（`build.yml` を `fork/rust` に置き、Rust 版にする）

- 役目は Electron の fork 版の `build.yml` と同じ。ブランチを指定して手で起動し（`gh workflow run build.yml -R rurute/battery-hub --ref <branch>`）、自分用のインストーラーを成果物として作る。Release は作らない。
- 書き換えのスクリプトを `--dev <run_number>` で動かし、上のリリースの手順 2〜5 と同じことをする。final の識別子なので、入れると Electron の fork 版と入れ替わる。更新は fork の Releases から受ける。`fork.0.*` は `fork.1` より小さいので、次の fork のリリースに更新される。
- 署名はしない。署名が要るのは更新として配るファイルだけで、鍵をこのワークフローに渡さずに済む。
- Electron 版と並べて試すだけなら、いまの `fork-rust.yml` のテスト用インストーラー（preview の識別子、更新なし）を使う。この使い分けを `docs/fork.md` に書く。

### 署名の鍵

- fork 専用の鍵を 1 組作る（パスワードなし。秘密鍵と同じ場所に置くことになり、足しても守りが増えないため。作り手の判断）。
- 作るのと Secret への登録は HUMAN がする。秘密鍵は作り手（Claude）に見せない。公開鍵だけを受け取る。
- 控えは HUMAN のパスワード管理ツールなどに置き、手元のファイルは消す。
- 鍵をなくしたら、新しい鍵の版を PC に 1 度手で入れ直す。漏れたら、鍵を作り直して同じようにする。

### PC の切り替え（HUMAN が行う）

1. `v3.0.0-fork.1` の下書きから `Battery-Hub-Installer-3.0.0-fork.1.exe` を落として入れる。
2. 下の「完了の条件」の「PC で、公開の前に確かめること」を確かめる。
3. よければ下書きを公開し（latest にする）、「PC で、公開のあとに確かめること」を確かめる。よくなければ公開せず、Rust 版をアンインストールして `Battery-Hub-Installer-2.1.4-fork.1.exe` を入れ直す。

公開するまでは、fork の最新のリリース（2.1.4-fork.1）に `latest.json` が無いので、Rust 版の更新の確認は失敗する。自動の確認ではログに出て、設定の「更新を確認」を押すと画面にもエラーが出る。アプリの動きには影響しない。

公開したあとは Electron の fork 版（2.x）を出さない。Rust 版が見る「最新のリリース」から `latest.json` が無くなるため。公開したあとに Electron 版へ戻すと、自動更新でまた Rust 版になる。

### 文書

- `docs/fork.md`（fork の `main` にある）を直す: Rust 版のリリースの手順、鍵の扱い、`rust-release.yml` の止め方、公開後は 2.x を出さないこと、手動ビルドの使い分け、fork だけの変更の一覧。`main` 向けの別の PR にする。

## 変えないもの

- `updater.rs`、`hooks.nsh`、`install.rs`、`identity.rs`、`tauri.conf.json`。リポジトリの中の `Cargo.toml`、`Cargo.lock`、`tauri.final.conf.json`。
- `fork-rust.yml` のテスト用インストーラー（preview の識別子で、更新を確認しない）。
- 診断の版数の比べ先と、機器のレポートの送り先（本家のまま）。

## 完了の条件

CI とファイルで確かめること:

- スクリプトのテストが通る（正しいタグ、形の違うタグ、版数の違うタグ、手動ビルドの版数、書き換えの結果）。
- `v3.0.0-fork.1` の Release が下書きでできて、5 つのファイルがある。`latest.json` の URL は `rurute/battery-hub`、版数は `3.0.0-fork.1`、署名に同じ版数が入っている。
- 同じタグで `rust-release.yml` のジョブが動かない（skip になる）。
- `build.yml` を `fork/rust` から切ったブランチで動かすと、版数 `3.0.0-fork.0.<run_number>` のインストーラーが成果物にできて、Release はできない。
- 本家のファイルへの変更が、上の 2 か所だけである。

PC で、公開の前に確かめること（HUMAN）:

- Electron 版が消え、「Battery Hub」が 1 つだけになる。デバイス、名前、設定が残っている。「Windows の起動時に開く」が前のとおりである。
- タスクバーの残量表示が出る。
- 設定の版数が `3.0.0-fork.1` で、「問題を確認」の Version が通る。

PC で、公開のあとに確かめること（HUMAN）:

- 「更新を確認」で「最新」と出る（確認先が fork で、`latest.json` を読めている）。

次の fork のリリースで確かめること:

- `3.0.0-fork.1` から自動で更新される。タスクバーの残量表示を ON にしたまま更新でき、更新後も出る。これが確かめられるまで、Issue #34 のタスク 3 は「自動更新の確認待ち」とする。テスト用のリリースは作らない。

## 進め方

- 実装は、このセッションでテストを先に書きながら行う。変更が小さく、互いにつながっているので、作業を分けない。
- PR の前に、ブランチ全体を Codex に 1 回レビューさせる（skill `cross-model-final-review`）。直したら再レビューする。
- PR は 2 つ: `fork/rust` 向け（本体）と `main` 向け（`docs/fork.md`）。
- HUMAN に聞く区切り: この spec の承認、鍵の作成と登録、PR の merge、タグ `v3.0.0-fork.1` の push、PC の切り替えと公開。

## レビューの受け入れ基準

- 潰す類型:
  - 本家の更新が fork 版に入る、または本家の Releases に何かを出す。
  - PC で確かめる前に Release が公開される。
  - 秘密鍵がリポジトリ、ログ、成果物に出る。鍵が要らない手順に渡る。
  - 作った更新が、入れたアプリに拒否される（版数、署名、URL、版数の順番の誤り）。
  - Electron 版からの切り替えで、設定が消える、またはタスクバーの表示が入らない。
  - 失敗したのに成功と報告する。
- 許容する類型:
  - 表示やログの言葉づかい、ビルド時間、手順の重複。
  - 個人の fork で起こらない使い方（同時に 2 つのタグを push するなど）。
  - 本家のコードにもとからある問題。
- セキュリティの基準: 秘密鍵は GitHub の Secret と HUMAN の控えだけにあり、署名と梱包の手順だけが読む。ワークフローの権限は、Release を作るのに要る `contents: write` だけにする。
- 脅威モデル: 守る相手は、本家のリリースの取り違え、更新ファイルの差し替え、公開リポジトリへの外からの PR。リポジトリの管理権限を取られた場合と、ビルドに使う依存パッケージが悪意あるものに変わった場合は、扱わない。

## 作り手に任せること

- ワークフローの手順の分け方と名前、テストを書き換えの前と後のどちらで回すか。
- `latest.json` の付いた公開済みの Release を調べる方法。
- Release の本文。

## レビューの記録

計画を立てる側の目での確認（別のエージェント、対象 `ed060f0`）: 残る疑問なし。

Codex（`codex exec`、read-only、MCP サーバは 0 件、起動ログの確認は 2 回とも clean）による独立レビュー。採用ゲート（対象 HEAD と作業ツリーの確認、A〜D）は 2 回とも満たした。

- 1 回目: run `20261231-101811-spec`、対象 `ed060f0`、比較元なし（新規）、CHANGES_REQUESTED。D を 3 件指摘し、すべて直した。
  - F1: 全体計画にある `build.yml` の Tauri 対応が抜けていた。手動ビルドの節と完了の条件を足した。
  - F2: `rust-release.yml` の 1 行は、本家のコミットに付いた v3 のタグには効かない。効く範囲を直し、本家の v3 のタグを push しない決まりを残した。
  - F3: 公開の前の確認に、公開のあとでしかできない項目が入っていた。前と後に分け、更新の確認が失敗したときの見え方も直した。
- 2 回目: 対象 `201d9ea`、比較元 `ed060f0`、APPROVE。新しい指摘なし、F1〜F3 は解消。
- S と H: なし。
- レビュアが見られなかったもののうち、作り手が確かめたもの: fork のリポジトリに Actions の Secret は登録されていない。`v2.1.4-fork.1` は公開済みで、戻すときに使うインストーラーが付いている。
- 残る限界: レビュアはビルド、署名、実機での確認をしていない。HUMAN の決定は Claude Code が列挙したもので、漏れがありうる。APPROVE は要求との整合の判定であり、HUMAN の承認ではない。
- HUMAN の承認: 「承認」（2026-12-31、対象 `34eb1c0`）。
