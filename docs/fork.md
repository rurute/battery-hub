# この fork の運用

`rurute/battery-hub` は、本家 [`battery-hub/battery-hub`](https://github.com/battery-hub/battery-hub) に入らない変更も持つ、自分用の配布版。`main` は「本家 + fork の変更」で、本家は merge で取り込む（rebase や force push はしない）。fork 版のアプリは fork の Releases から自動更新する。

リリースは Rust 版に移すところ（fork Issue #34 のタスク 3）。Rust 版は `fork/rust` ブランチから出す。

決めた経緯は `docs/superpowers/specs/2026-11-26-fork-release-design.md`（fork Issue #7）と、Rust 版は `fork/rust` にある `docs/superpowers/specs/2026-12-31-rust-task3-release-design.md`。

## ブランチ

| 種類 | 切る元 | PR 先 | 決まりごと |
|---|---|---|---|
| 本家に出す変更 | `upstream/main` | 本家に PR し、fork の `main` にも入れる | 本家に入ったあと、取り込みで衝突したら本家の版を採る |
| fork だけの変更 | fork の `main` | fork（`gh pr create -R rurute/battery-hub`） | 新しいファイルに置く。本家のファイルへの変更は数行のつなぎだけにし、`// fork:`（言語に合わせたコメント）の目印を付ける |
| 本家の取り込み | fork の `main` | fork | `chore/merge-upstream-X.Y.Z`。下の手順 |
| fork の Rust 版 | `fork/rust` | fork の `fork/rust`（`--base fork/rust`、squash） | 本家の Rust 版に合わせる fork の変更。下の「`fork/rust`（本家の Rust 版）」と全体計画 `docs/superpowers/specs/2026-12-09-rust-port-roadmap-design.md` |

`gh pr create` は何も付けないと本家を向くので、fork への PR には必ず `-R rurute/battery-hub` を付ける。

## fork だけの変更の一覧

本家との差分は `git diff --stat upstream/main...main` で見られる。取り込みで衝突したら、ここに載っているものが自分の変更。

### 本家に入ったもの

取り込みで本家の版にそろえたので、fork と本家に差はない。

- SONY INZONE Buds（本家 PR #199）
- Logitech Lightspeed の 1 レシーバー複数台（本家 PR #230、本家 2.0.8）
- ELECOM BlueLED Mouse の Bluetooth 読み取り（本家 PR #239、本家 2.0.8）
- Logitech の機器をケーブルとレシーバーで 1 枚のカードにする（fork PR #19 #23 #26、本家 PR #283、本家 2.0.10）

### 本家に PR 中のもの

いまはない。本家に入ったら、取り込みのときに本家の版を採り、この節から「本家に入ったもの」に移す。

### fork だけのもの

| もの | 目的 | 確かめ方 |
|---|---|---|
| `.github/workflows/build.yml` | ブランチを指定して自分用インストーラーを作る（バージョン `X.Y.Z-fork.0.<run>`） | `gh workflow run build.yml -R rurute/battery-hub --ref <branch>` が通る |
| `scripts/download-build.sh` | `build.yml` の成果物を速く落とす | 実行してインストーラーが `dist/ci` に来る |
| `.github/workflows/fork-release.yml` | タグ `v*-fork.*` で fork の Release を出す | 下の「fork のリリース」 |
| `scripts/fork-version.js`（`test/fork-version.test.js`） | CI の中だけで `package.json` の `version` と `build.publish` を fork 向けに書き換える | `npm test` |
| `src/main/diagnostics.js` の `isNewer`（`// fork:`） | 診断の版数比較で `-fork.N` を無視する（`2.0.7-fork.1` を本家 `2.0.7` と同じとみなす） | `npm test`。fork 版の診断で Version が通る |
| タスクバーの残量表示（fork Issue #16）: `src/main/taskbar.js` `src/main/taskbar-model.js` `src/main/batteries/taskbar/` `scripts/build-taskbar-battery.js` `scripts/make-taskbar-icons.js` `assets/taskbar/` `src/renderer/i18n-fork.js`（テスト `test/taskbar.test.js` `test/taskbar-model.test.js` `test/taskbar-icons.test.js` `test/taskbar-wiring.test.js` `test/taskbar-exe.test.js`）。本家のファイルへのつなぎ（`fork:`）は `src/main/main.js` 2 行、`scripts/build-batteries.js` 1 行、`src/renderer/index.html` 2 か所、`src/renderer/i18n-strings.js` 1 行、`.gitignore` 1 か所（`# fork:` の行と exe の行） | 設定で ON にすると、Windows 11 のタスクバーのトレイのすぐ左に、接続中のデバイスごとに絵と残量を並べて出す（既定は OFF） | `npm test`。Windows では `src\main\taskbar-battery.exe --self-test --assets assets\taskbar`（CI の `build.yml` と `fork-release.yml` でも走る） |
| `docs/superpowers/` の spec と plan、この `docs/fork.md` | 設計と運用の記録 | — |
| `fork/rust` だけ: `scripts/fork-rust-version.js` `scripts/fork-check-signature.js`（テスト `test/fork-rust-version.test.js` `test/fork-check-signature.test.js`）、`.github/actions/fork-rust-build/`、`.github/workflows/fork-release.yml` と `build.yml` の Rust 版 | Rust 版のリリースと手動ビルド。版数、更新の確認先、公開鍵、同梱するタスクバーのファイルを CI の中だけで書き換える | `npm test`、下の「fork のリリース（Rust 版）」 |
| `fork/rust` だけ: `rust/scripts/release.ps1` の `$prerelease` の行、`.github/workflows/rust-release.yml` の `if:` の行（どちらも `fork:`） | `-fork.N` の版数を正式版として扱う。本家のリリースのワークフローを fork で動かさない | リリースのとき、`Rust release` が skip になる |
| `fork/rust` だけ: `rust/app/src/updater.rs` の `installed()`（`// fork:`）、`rust/app/src/fork_updates.rs`、`rust/app/src/main.rs` の `mod fork_updates;`（`// fork:`）、`.github/workflows/fork-rust.yml` | Rust のテストを Windows で回し、本家の更新を確認しないテスト用インストーラーを作る（下の「`fork/rust`（本家の Rust 版）」） | `fork/rust` の CI（`fork-rust.yml`） |

### タスクバーの残量表示を本家に出すときの宿題

いまは出す予定はないが、いつか本家に PR を出せるようにしておく。fork のうちは本家のファイルをなるべく書き換えない（取り込みで衝突しないように）。次のことは、本家に出すときにまとめてやる。

- **並べ方を 1 つにまとめる。** カード（`src/renderer/app.js` の `orderedIds`）、トレイとフライアウト（`src/main/tray.js` の `ordered`）、タスクバー（`src/main/taskbar-model.js` の `visibleDevices`）が、それぞれ「急ぎ具合か手動の順、同じなら ID の順」で並べている（タスクバーの ID の段は fork PR #31）。`src/renderer/estimate.js` に比較関数を 1 つ置き、3 か所ともそれを使う。
- **出すデバイスの条件をトレイと比べる。** タスクバーは「この起動で読めた」「読めない状態（3 回続けて失敗）でない」デバイスだけを出し、store から自分で選んでいる。トレイの一覧（`tray.list()`）を使えないか考える。
- **`fork:` のつなぎをなくす。** `src/renderer/i18n-fork.js` の文字列は `i18n-strings.js` に入れる。`main.js`、`index.html`、`scripts/build-batteries.js`、`.gitignore` の `fork:` の行は、本家の書き方にそろえる。
- **設定の名前を見直す。** 本家にはトレイのアイコンをデバイスごとに出す設定（「Show a taskbar icon per device with its level」）がすでにあり、名前が紛らわしい。

## 止めているワークフロー

fork のリポジトリの設定で止めている。設定なので、本家を取り込んでも戻らない。ファイルは消さない（消すと本家がそのファイルを変えるたびに衝突する）。

- `triage.yml`: 本家の Issue ボット。fork の Issue にラベルやコメントを付けないように止めている（`gh workflow disable triage.yml -R rurute/battery-hub`）。2.0.9 の取り込みのあと、手で止めるまで有効になっていた。
- `release.yml`: 本家のリリース。トリガーの `v*` が fork のタグにも当たり、本家の Releases に出そうとするので止めている（`gh workflow disable release.yml -R rurute/battery-hub`）。

本家の取り込みでワークフローが増えたら、fork で動いてよいかを見て、だめなら止める。取り込みのあと、`gh workflow list -R rurute/battery-hub --all` で、止めたものが `disabled_manually` のままかも確かめる。

## `fork/rust`（本家の Rust 版）

本家は Electron 版を Rust（Tauri）版に置き換える（3.0.0 で切り替え）。fork の機能を Rust 版でも使えるようにする作業は `fork/rust` で行う。全体計画は `docs/superpowers/specs/2026-12-09-rust-port-roadmap-design.md`、影響の調査は fork Issue #34。fork の Rust 版がそろうまで、PC は Electron の fork 版のまま。

- `fork/rust` は本家のタグ `v3.0.0-beta.1` から切った。fork の `main` の変更（タスクバーの残量表示など）は入っていない。Rust 版に要るものは、各タスクで `fork/rust` に持ってくる。`fork/rust` に `main` は入れない。
- 作業は `fork/rust` から feature ブランチを切り、`gh pr create -R rurute/battery-hub --base fork/rust` で PR にして squash で merge する。
- 本家の Rust 版の新しい版（新しいベータ、v3 のタグ、Rust 版が入ったあとの本家の `main`）は `fork/rust` に取り込む。`fork/rust` から `chore/merge-upstream-<版>` を切って merge し、merge commit の PR にする。**本家の `main` に Rust 版が入ったら、その本家の `main` は fork の `main` には取り込まない**（fork の Rust 版がそろう前に fork の `main` が Rust 版になる）。fork の `main` への合流は、全体計画のタスク 4 で行う。
- CI `fork-rust.yml`（`fork/rust` とそこから切ったブランチへの push、`fork/rust` 向けの PR で動く）: Windows で `cargo test`、印ありの `installed()` のテスト、テスト用インストーラーのビルド。インストーラーは成果物 `battery-hub-rust-fork-<短い SHA>` に入る（`gh run download -R rurute/battery-hub <run id> -D <フォルダ>`）。
- テスト用インストーラーはビルドのときに印 `BATTERY_HUB_FORK_NO_UPDATES` を付けてあり、インストールしても本家の更新を確認しない。**手元で印を付けずにビルドしたものは、本家のベータや 3.0.0 に自動で更新されるので PC に入れない**（本家の 3.0.0 のインストーラーは Electron 版を消すので、fork 版まで置き換わる）。
- インストーラーの使い分け: Electron 版と並べて試すなら `fork-rust.yml` の成果物（「Battery Hub (Rust)」、更新を確認しない）。ふだん使う版として入れるなら `build.yml` を `fork/rust` 側のブランチで動かしたもの（`gh workflow run build.yml -R rurute/battery-hub --ref <branch>`、版数 `X.Y.Z-fork.0.<run>`）。**`build.yml` のほうは、入れると Electron 版と入れ替わる。** 更新は fork の Releases から受ける。`build.yml` は、指定したブランチにあるファイルが使われるので、`main` 側のブランチで動かすと Electron 版ができる。
- `fork-rust.yml` の成果物の PC での確かめ方: Electron の fork 版を閉じてから起動する（2 つのアプリが同じデバイスを読むと止まることがある）。設定画面の「更新を確認」が開発版（dev）の扱いになることを見る。Rust 版は最初の起動で Electron 版の設定をコピーし、「Windows の起動時に開く」もコピーされるので、確かめ終わったらアンインストールする（起動時の登録もアンインストーラーが消す）。
- 本家の `rust-release.yml` も `fork/rust` にあり、`v3*` のタグで動く。fork で打つ v3 のタグは、fork のリリースの `v3.x.y-fork.N` だけ。**本家の v3 のタグも fork に push しない**（`git fetch upstream` で本家のタグが手元に来るので、`git push --tags` や `--follow-tags` を使わず、タグは名前を指定して push する）。`fork/rust` では、ジョブに「本家のリポジトリでだけ動く」条件（`if:`、`fork:` の行）を付けて止めている。効くのは `fork/rust` のコミットに付けたタグだけで、本家のコミットに付いた v3 のタグには効かない。上の push しない決まりは続ける。
- 手元（WSL）の Rust のテスト: `cargo test -p hub-core` は、hidapi のビルドに `libudev-dev` が要り、入っていないと失敗する（2026-12-09 に確認）。`sudo apt install libudev-dev pkg-config` で入れれば通る見込みだが、まだ確かめていない。確かめは CI で行う。

## 本家の取り込み

1. `git fetch upstream && git checkout main && git pull && git checkout -b chore/merge-upstream-X.Y.Z`
2. `git merge upstream/main`。衝突を解く。本家に入った変更は本家の版を採る。`// fork:` の所は fork の変更を残す。
3. `npm test`
4. `gh workflow run build.yml -R rurute/battery-hub --ref chore/merge-upstream-X.Y.Z` で作ったインストーラーで、上の一覧の fork だけの変更を確かめる。
5. fork に PR（`gh pr create -R rurute/battery-hub --base main`）して merge。
6. `main` で fork のリリース `vX.Y.Z-fork.1` を出す（下）。

本家の新しいリリースは、取り込んで fork のリリースを出すまで届かない。

## fork のリリース（Rust 版）

`fork/rust` のコミットにタグを付ける。`X.Y.Z` は `rust/app/Cargo.toml` の `version`（取り込んだ本家の版数）、`N` は 1 から数え、`X.Y.Z` が変わったら 1 に戻る。

```sh
git fetch origin
git tag vX.Y.Z-fork.N origin/fork/rust && git push origin vX.Y.Z-fork.N
gh run watch -R rurute/battery-hub
gh release view vX.Y.Z-fork.N -R rurute/battery-hub
```

- インストーラー 2 つ、`latest.json`、`latest.yml`、`SHA256SUMS.txt` が付いていることを確かめる。
- **Rust 版の最初のリリースは下書きで止まる。** 公開すると、Electron の fork 版が自動更新で Rust 版に入れ替わるため（`latest.yml` を読む）、先に PC で確かめる。`latest.json` の付いた Release が 1 つ公開されたあとは、確認待ちにせず公開される。
- 一度出した番号は消して使い直さない。
- 失敗したら、下書きなら同じタグの実行をやり直せる。公開済みのタグでは、ファイルを差し替えずに失敗する。

### Electron 版からの切り替え（最初の 1 回）

1. 下書きの `Battery-Hub-Installer-X.Y.Z-fork.N.exe` を落として入れる。Electron 版は閉じられてアンインストールされ、設定はコピーされる（元の `%APPDATA%\battery-hub` は残る）。
2. 確かめる: 「Battery Hub」が 1 つだけになっている。デバイス、名前、設定、「Windows の起動時に開く」が前のとおり。タスクバーの残量表示が出る。「問題を確認」の Version が通る。「更新を確認」は、公開するまではエラーになる。
3. よければ公開する: `gh release edit vX.Y.Z-fork.N -R rurute/battery-hub --draft=false --prerelease=false --latest`。「更新を確認」で「最新」と出ることを見る。
4. よくなければ公開せず、Rust 版をアンインストールして `Battery-Hub-Installer-2.1.4-fork.1.exe` を入れ直す。直したら次の番号で出す。

**公開したあとは、Electron 版（2.x）のリリースを出さない。** Rust 版は「最新のリリース」の `latest.json` を見るので、2.x が最新になると更新が止まる。公開したあとに Electron 版へ戻しても、自動更新でまた Rust 版になる。

### 更新の署名の鍵

- Rust 版のアプリは、`scripts/fork-rust-version.js` の `FORK_PUBKEY` と組になる秘密鍵で署名され、署名に同じ版数が入った更新だけを受け取る。
- 秘密鍵は、GitHub の Secret `FORK_UPDATER_PRIVATE_KEY` と、手元のパスワード管理ツールなどの控えだけに置く。Secret からは取り出せない。
- なくしたとき、漏れたとき: 鍵を作り直して替える。前の鍵の版には自動更新が届かないので、PC に 1 度手で入れる。
  1. **リポジトリの外**に作る: `npx --yes @tauri-apps/cli@2.13.0 signer generate --ci -w ~/battery-hub-fork-updater.key`（前の鍵のファイルが残っていれば、先に片付ける）
  2. Secret を替える: `gh secret set FORK_UPDATER_PRIVATE_KEY -R rurute/battery-hub < ~/battery-hub-fork-updater.key`
  3. `~/battery-hub-fork-updater.key.pub` の中身（公開鍵）を `FORK_PUBKEY` に入れて PR にする
  4. 秘密鍵をパスワード管理ツールなどの控えに入れ、控えを開けることを確かめてから、`~/battery-hub-fork-updater.key` を消す
  5. 次の番号で新しいリリースを出し、PC に手で入れる

## fork のリリース（Electron 版、Rust 版を公開するまで）

バージョンは `X.Y.Z-fork.N`。`X.Y.Z` は取り込んだ本家のバージョン（`package.json` の `version`）、`N` はその上での fork のリリースの番号で 1 から数える。`X.Y.Z` が変わったら 1 に戻る。

```sh
git checkout main && git pull
git tag vX.Y.Z-fork.N && git push origin vX.Y.Z-fork.N
gh run watch -R rurute/battery-hub
gh release view vX.Y.Z-fork.N -R rurute/battery-hub
```

- タグの `X.Y.Z` が `package.json` と違うと、`fork-release.yml` は失敗する。
- リリースは確認待ちにせず、そのまま公開される。インストーラー、`latest.yml`、blockmap、`SHA256SUMS.txt` が付いていることを確かめる。
- 一度出した番号は消して使い直さない。上の番号を入れた PC が、使い直した番号に更新されなくなるため。

## 最初の 1 回は手でインストールする

これまでの版（本家版や、これまでの手動ビルド）は本家の Releases を見ている。最初の fork のリリースだけは、その Release の `Battery-Hub-Installer-X.Y.Z-fork.N.exe` を手でインストールする。それより前に本家の新しいリリースで置き換わっても、fork のリリースを入れ直せば戻る。

インストール後、`%LOCALAPPDATA%\Programs\battery-hub\resources\app-update.yml` の `owner` が `rurute` なら、fork から更新される。
