# タスク 3: fork の Rust 版のリリースと自動更新 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. The approved spec keeps the implementation in one session (「進め方」); don't split it over subagents. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** タグ `vX.Y.Z-fork.N` の push で、fork の鍵で署名した Rust 版のリリースが fork にでき、入れたアプリがそこから自動更新される。

**Architecture:** 本家の `release.ps1` をそのまま使い、版数・確認先・公開鍵・同梱ファイルは CI の中だけで `scripts/fork-rust-version.js` が書き換える。ビルドまで（鍵なし）は手動ビルドとリリースで同じ composite action を使い、署名と公開は `fork-release.yml` だけが行う。

**Tech Stack:** Node 22（`node:test`、依存なし）、GitHub Actions（windows-latest、PowerShell 7）、Tauri CLI 2.13.0

**Spec:** `docs/superpowers/specs/2026-12-31-rust-task3-release-design.md`

## Global Constraints

- 版数は `X.Y.Z-fork.N`（`N` は 1 以上）、手動ビルドは `X.Y.Z-fork.0.<run_number>`。`X.Y.Z` は `rust/app/Cargo.toml` の `version`。
- 確認先は `https://github.com/rurute/battery-hub/releases/latest/download/latest.json` だけ。
- 本家のファイルの変更は `rust/scripts/release.ps1` 1 行と `.github/workflows/rust-release.yml` 1 行だけ。`fork:` の目印を付ける。書き換えの結果はコミットしない。
- 秘密鍵の Secret は `FORK_UPDATER_PRIVATE_KEY`。署名と梱包の手順にだけ環境変数で渡す。
- `gh` の `pr`・`issue`・`run`・`workflow`・`release`・`secret` は必ず `-R rurute/battery-hub`。`-R` の無い `gh api` は、パスに `repos/rurute/battery-hub/` を書く（ワークフローの中では `repos/$env:GITHUB_REPOSITORY/`）。タグの push、merge、リリースの公開は HUMAN に聞く。
- コードのコメントは英語、文書は日本語。コミットと PR に Claude のセッションの URL を付けない。

## Review Focus

1. 公開鍵を入れ忘れたままビルドする → 書き換えのスクリプトが失敗する（Task 1 のテスト）。
2. 本家の版数が上がったのに、書き換える行が見つからない（`Cargo.lock` の形が変わったなど） → 黙って通らず失敗する（Task 1 のテスト）。
3. 版数の無い署名、別の版数の署名 → 公開の前に失敗する（Task 2 のテスト）。
4. 公開済みの Release を調べる `gh api` が失敗する → 下書きのまま、ジョブは失敗になる（Task 4 の手順）。
5. 公開済みのタグでワークフローを再実行する → ファイルを差し替えずに失敗する（Task 4 の手順）。

---

### Task 1: 書き換えのスクリプト

**Files:** Create `scripts/fork-rust-version.js`、Test `test/fork-rust-version.test.js`

**Interfaces（Produces）:**
- `versionFromTag(tag: string, base: string): string`、`devVersion(base: string, run: string): string`（どちらも形が違えば throw）
- `appVersion(cargoToml: string): string`
- `setCargoVersion(cargoToml: string, version: string): string`、`setLockVersion(cargoLock: string, version: string): string`（書き換える所がちょうど 1 つでなければ throw）
- `forkConfig(config: object, pubkey: string): object`（元を変えない。`pubkey` が minisign の公開鍵でなければ throw）
- 定数 `FORK_PUBKEY`、`FORK_ENDPOINT`
- CLI `--tag <tag>` / `--dev <run>`。最後に版数を標準出力に出す。失敗は exit 1

- [ ] **Step 1: 失敗するテストを書く**

```js
const TOML = '[package]\nname = "battery-hub"\nversion = "3.0.0"\nedition.workspace = true\n\n[dependencies]\ntauri = { version = "2" }\n';
const LOCK = '[[package]]\nname = "battery-hub"\nversion = "3.0.0"\ndependencies = [\n "hub-core",\n]\n\n[[package]]\nname = "hub-core"\nversion = "0.1.0"\n';
const KEY = Buffer.from('untrusted comment: minisign public key: 1B0CEA9009C0B6B6\nRWS2tsAJkOoMG+mO5CUril0z/RpgRNTN2lEvgxViE4Lq4p505EZCEbRd\n').toString('base64');

test('turns a fork tag into its version', () => assert.equal(versionFromTag('v3.0.0-fork.1', '3.0.0'), '3.0.0-fork.1'));
test('rejects other tags and other base versions', () => {
  for (const tag of ['v3.0.0', 'v3.0.0-fork.0', 'v3.0.0-fork.01', 'v3.0.0-beta.1', '3.0.0-fork.1', 'v3.0.1-fork.1']) assert.throws(() => versionFromTag(tag, '3.0.0'), Error, tag);
});
test('a manual build gets fork.0.<run>', () => {
  assert.equal(devVersion('3.0.0', '12'), '3.0.0-fork.0.12');
  for (const run of ['', '0', 'x']) assert.throws(() => devVersion('3.0.0', run));
});
test('reads the version of the app', () => assert.equal(appVersion(TOML), '3.0.0'));
test('sets the version of the app only', () => {
  assert.equal(setCargoVersion(TOML, '3.0.0-fork.1'), TOML.replace('"3.0.0"', '"3.0.0-fork.1"'));
  assert.equal(setLockVersion(LOCK, '3.0.0-fork.1'), LOCK.replace('"3.0.0"', '"3.0.0-fork.1"'));
});
test('fails when there is no version to set', () => {
  assert.throws(() => setCargoVersion('[package]\n', '3.0.0-fork.1'));
  assert.throws(() => setLockVersion(LOCK.replace('"battery-hub"', '"other"'), '3.0.0-fork.1'));
});
test('points the updater at the fork and bundles the taskbar files', () => {
  const config = { identifier: 'x', bundle: { icon: ['i'] }, plugins: { updater: { pubkey: 'upstream' } } };
  const out = forkConfig(config, KEY);
  assert.deepEqual(out.plugins.updater, { pubkey: KEY, endpoints: ['https://github.com/rurute/battery-hub/releases/latest/download/latest.json'] });
  assert.deepEqual(out.bundle.resources, { '../../src/main/taskbar-battery.exe': 'src/main/taskbar-battery.exe', '../../assets/taskbar/': 'assets/taskbar/' });
  assert.deepEqual(out.bundle.icon, ['i']);
  assert.equal(config.plugins.updater.pubkey, 'upstream');
});
test('fails without a public key', () => { for (const k of ['', 'abc']) assert.throws(() => forkConfig({}, k)); });
test('the committed public key is a real one, and not upstream\'s', () => {
  forkConfig({}, FORK_PUBKEY);
  for (const f of ['tauri.conf.json', 'tauri.final.conf.json']) assert.notEqual(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'rust', 'app', f), 'utf8')).plugins.updater.pubkey, FORK_PUBKEY);
});
test('works on the repository\'s own files', () => {
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', 'rust', ...p), 'utf8');
  // the base version, read here without the code under test
  const base = read('app', 'Cargo.toml').split('\n').find((l) => l.startsWith('version = ')).split('"')[1];
  const v = `${base}-fork.1`;
  assert.equal(appVersion(read('app', 'Cargo.toml')), base);
  assert.ok(setCargoVersion(read('app', 'Cargo.toml'), v).includes(`name = "battery-hub"`) && setCargoVersion(read('app', 'Cargo.toml'), v).includes(`\nversion = "${v}"\n`));
  assert.ok(setLockVersion(read('Cargo.lock'), v).includes(`name = "battery-hub"\nversion = "${v}"`));
});
```

- [ ] **Step 2: 失敗を確かめる** — `node --test test/fork-rust-version.test.js`。Expected: `Cannot find module`
- [ ] **Step 3: 実装する** — CLI は 3 つのファイルを書いたあとに読み直し、版数・確認先・公開鍵が違えば throw する。公開鍵は、HUMAN が作った `battery-hub-fork-updater.key.pub` の中身を `FORK_PUBKEY` に入れる。まだ無ければ空にしておき、テスト `the committed public key…` だけが落ちたままになる（Task 5 までに入れる）。
- [ ] **Step 4: 通ることを確かめる** — 同じコマンド。CLI は `git worktree` か写しの上で `--tag v3.0.0-fork.1` を動かし、差分が 3 ファイルだけであることを見る。
- [ ] **Step 5: Commit**

### Task 2: 署名の版数の確認

**Files:** Create `scripts/fork-check-signature.js`、Test `test/fork-check-signature.test.js`

**Interfaces（Produces）:** `signedVersion(sig: string): string | null`（base64 の `.sig` の中身を受け取り、trusted comment の `version:` を返す）。CLI `node scripts/fork-check-signature.js <file.sig> <version>`、違えば exit 1

- [ ] **Step 1: 失敗するテストを書く**

```js
const sig = (comment) => Buffer.from(`untrusted comment: signature from tauri secret key\nRUS2\ntrusted comment: ${comment}\nJ/iJ\n`).toString('base64');
test('reads the version bound to the signature', () => assert.equal(signedVersion(sig('timestamp:1\tfile:a.exe\tversion:3.0.0-fork.1')), '3.0.0-fork.1'));
test('a signature without a version has none', () => assert.equal(signedVersion(sig('timestamp:1\tfile:a.exe')), null));
test('a version in the file name does not count', () => assert.equal(signedVersion(sig('timestamp:1\tfile:version:9.exe')), null));
test('the command fails on another version', () => {
  // writes sig(... version:3.0.0-fork.1) to a temp file, then with execFileSync(process.execPath, [script, file, v]):
  // v = '3.0.0-fork.1' passes; v = '3.0.0-fork.2' throws
});
```

- [ ] **Step 2: 失敗を確かめる** — `node --test test/fork-check-signature.test.js`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通ることを確かめる**
- [ ] **Step 5: Commit**

### Task 3: 本家のファイルの 2 行と、手動ビルド

**Files:**
- Modify `rust/scripts/release.ps1`（`$prerelease = …` の行）、`.github/workflows/rust-release.yml`（`jobs.release`）
- Create `.github/actions/fork-rust-build/action.yml`、`.github/workflows/build.yml`

**Interfaces（Produces）:** composite action `./.github/actions/fork-rust-build`（入力なし。書き換え済みの作業ツリーで、テストからビルドの確認までを行い、`rust/target/release/bundle/nsis/Battery Hub_<version>_x64-setup.exe` を署名なしで残す）

- [ ] **Step 1: `release.ps1`** — `$prerelease = $version.Contains('-') -and $version -notmatch '^\d+\.\d+\.\d+-fork\.(0\.)?[1-9]\d*$' # fork: a fork version (docs/fork.md on the fork's main) is a final one`
- [ ] **Step 2: `rust-release.yml`** — `release:` の直下に `if: github.repository == 'battery-hub/battery-hub' # fork: fork tags also match v3*`
- [ ] **Step 3: composite action** — `fork-rust.yml` から写す: Rust、`Swatinem/rust-cache@v2`、`cargo test --release --locked -p hub-core -p battery-hub`、`node scripts/build-taskbar-battery.js`、`node --test test/taskbar-exe.test.js`（`CI=true`）、`./rust/scripts/release.ps1 -Channel final -BuildOnly`、`taskbar-battery.exe` と 80 個のアイコンの確認。`BATTERY_HUB_FORK_NO_UPDATES` は付けない。Node の用意と書き換えは、呼ぶ側が先に行う。
- [ ] **Step 4: `build.yml`** — `main` にある Electron 用と同じ役目と成果物の名前（`battery-hub-<branch>-<短い SHA>`、14 日、`compression-level: 0`）。`workflow_dispatch`、`contents: read`。`node scripts/fork-rust-version.js --dev ${{ github.run_number }}` → composite action → インストーラーを成果物に。`Battery Hub_…-setup.exe` を `Battery-Hub-Setup-<version>.exe` の名前で入れる。
- [ ] **Step 5: 形を確かめる** — `npx --yes yaml-lint` か `python3 -c 'import yaml…'` で 3 つの YAML が読める。`git diff d7bc0c7 --stat -- rust .github/workflows/rust-release.yml` が 2 ファイル、各 1 行。
- [ ] **Step 6: Commit**

### Task 4: リリースのワークフロー

**Files:** Create `.github/workflows/fork-release.yml`

**Interfaces（Consumes）:** Task 1 の `--tag`、Task 2 の CLI、Task 3 の composite action

- [ ] **Step 1: 書く** — トリガーは `push: tags: ['v*-fork.*']` だけ、権限は `contents: write`。手順は順に:
  1. checkout、Node 22、`fork-rust-version.js --tag $env:GITHUB_REF_NAME`
  2. composite action
  3. **Sign**（`env: TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.FORK_UPDATER_PRIVATE_KEY }}`）: 空なら失敗。`npx --yes '@tauri-apps/cli@2.13.0' signer sign --app-version <version> <setup.exe>`。続けて `node scripts/fork-check-signature.js "<setup.exe>.sig" <version>`。どちらも `$LASTEXITCODE` を見る
  4. **Package**（同じ env）: `./rust/scripts/release.ps1 -Channel final -Tag <tag> -NoBuild -Repo rurute/battery-hub`
  5. **Draft**（`env: GH_TOKEN: ${{ github.token }}`）: `gh release view <tag> --json isDraft` があり下書きなら `gh release upload --clobber`、公開済みなら throw、無ければ `gh release create <tag> <files> --draft --title <tag> --notes …`。ファイルは `rust/dist` の `notes.md` 以外。5 つでなければ throw
  6. **Publish**（同じ `GH_TOKEN`）: `gh api "repos/$env:GITHUB_REPOSITORY/releases" --paginate --jq '.[] | select(.draft | not) | select(any(.assets[]; .name == "latest.json")) | .tag_name'`。`$LASTEXITCODE` が 0 でなければ throw（下書きのまま）。1 行でもあれば `gh release edit <tag> --draft=false --prerelease=false --latest`、無ければ「下書きで止めた。PC で確かめてから公開する」と `$env:GITHUB_STEP_SUMMARY` に書く
- [ ] **Step 2: 確かめる** — YAML が読める。6 の `gh api` を手元で動かすと、いまは 0 行（どの Release にも `latest.json` が無い）。同じ jq の式で `battery-hub/battery-hub` を見ると `v3.0.0` が出る。`secrets.` が出る行は Sign と Package だけ。
- [ ] **Step 3: Commit**

### Task 5: CI での確認と PR

- [ ] **Step 1:** `FORK_PUBKEY` に本物の公開鍵が入っていて、`npm test` の失敗が本家にもとからある 1 件（`the old reading alert reads well in Portuguese`）だけであること
- [ ] **Step 2:** 差分に秘密情報が無いことを確かめて push し、`gh workflow run build.yml -R rurute/battery-hub --ref feat/fork-rust-release`。成果物に `Battery-Hub-Setup-3.0.0-fork.0.<run>.exe` があり、Release が増えていない
- [ ] **Step 3:** skill `cross-model-final-review`。直したら再レビュー
- [ ] **Step 4:** `gh pr create -R rurute/battery-hub --base fork/rust`

### Task 6: `docs/fork.md`（`main` 向けの別の PR）

**Files:** Modify `docs/fork.md`（ブランチ `docs/fork-rust-release`、`origin/main` から）

- [ ] **Step 1: 直す** — 次を書く。
  - 「fork のリリース」: Rust 版の手順（`fork/rust` のコミットにタグ `vX.Y.Z-fork.N`）、最初は下書きで止まること、PC の切り替えの手順、公開したあとは 2.x を出さないこと、戻し方
  - 鍵: Secret の名前、控えは HUMAN、なくしたとき・漏れたときの手順
  - 手動ビルドの使い分け: `build.yml`（Electron 版と入れ替わる、fork から更新）と `fork-rust.yml`（並べて入る、更新なし）
  - `rust-release.yml`: 1 行で止めていること、効くのは `fork/rust` のコミットのタグだけなので、本家の v3 のタグを push しない決まりは続けること
  - 「fork だけのもの」の表に、新しいファイルと本家のファイルの 2 行
- [ ] **Step 2:** spec の「文書」の項目と突き合わせ、commit
- [ ] **Step 3:** このブランチも skill `cross-model-final-review` に通す（比較元 `origin/main`）。直したら再レビュー
- [ ] **Step 4:** push、`gh pr create -R rurute/battery-hub --base main`

### HUMAN と行うこと（この計画の外）

PR の merge → タグ `v3.0.0-fork.1` の push → 下書きで止まることと 5 つのファイル、`rust-release.yml` の skip を確かめる → PC の切り替え → 公開。自動更新は次の fork のリリースで確かめる。

## レビューの記録

Codex（`codex exec`、read-only、MCP サーバは 0 件、起動ログの確認は 2 回とも clean）による独立レビュー。採用ゲートは 2 回とも満たした。

- 1 回目: 対象 `9f5f28e`、新規、CHANGES_REQUESTED。D を 5 件指摘し、すべて直した。F1: `gh` の手順に `GH_TOKEN` が無い。F2: 期待値をテスト対象の関数から作っていた。F3: 文書の PR がレビューを通らない。F4: 冒頭の指示が spec の進め方と違う。F5: `gh api` に `-R` は付けられない。
- 2 回目: run `20261231-102645-plan`、対象 `6d39b5b`、比較元 `9f5f28e`、APPROVE。新しい指摘なし、F1〜F5 は解消。
- S と H: なし。
- 残る限界: レビュアはビルド、テスト、GitHub 上の状態を確かめていない。
- 実装への移行は HUMAN の承認ではなく、常設の委任 S1 による（同じ run の `standing-delegation.txt`）。
