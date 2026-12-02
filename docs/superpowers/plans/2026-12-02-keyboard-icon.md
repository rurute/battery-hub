# Logitech G キーボードのアイコン Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** G913 TKL などの Logitech G キーボードのカードが、自動でキーボードのアイコンになる（fork Issue #24、本家への PR）。

**Architecture:** 名前の判定の順を直し（`keyboard` の語を G + 数字より先に）、レシーバーのペアリング情報の種類を `deviceType` として生きている機器に付け、Add device で追加するときだけカードに保存する。アイコンは `customIcon` → `deviceType` → 名前の順で決める。既存のカードの保存データは書き換えない。

**Tech Stack:** Electron、Node.js（CommonJS）、`node --test`。

**Spec:** `docs/superpowers/specs/2026-12-02-keyboard-icon-design.md`（fork の branch `docs/issue-24-keyboard-icon`、承認時 HEAD 90a22de）

## Global Constraints

- コードの branch は `upstream/main` から切る: `git fetch upstream && git checkout -b fix/logitech-keyboard-icon upstream/main`。fork の `main` や docs の branch から切らない（本家の PR に fork だけの commit や spec/plan を入れない）。
- spec / plan は本家の PR に入れない。
- `deviceType` の値は `'keyboard'`（`receiver.kind` 1）と `'mouse'`（`receiver.kind` 2）だけ。それ以外の kind では付けない。
- 手で選んだアイコン（`customIcon`、古い絵文字を含む）は常に最優先。
- 既存のカードの保存データに `deviceType` を書き足す処理（`reconcile` などでの書き足し）は作らない。
- 今マウスと出ている G502・G903・MX Master など、名前に `Keyboard & Mouse` を含む機器のアイコンは変えない。
- commit メッセージは英語、本家の流儀（`fix(...)`/`feat(...)` など）に合わせる。claude.ai のセッション URL を commit や PR に書かない。
- テスト: `npm test`（`node --test "test/*.test.js"`）が全部通る。

## Review Focus

- Add device の一覧に出るレシーバーの子（`G913 TKL`、`G502 X LS`）のアイコン: キーボードはキーボード、マウスはマウス。Task 3 の手での確認で見る。
- `deviceType` の無い既存のカード: 名前の判定で決まる（保存データは変わらない）。名前が `G913 TKL` だけのレシーバーのカードはマウスのまま、名前に `Keyboard` があるケーブルのカードはキーボードになる。Task 1 のテスト（`iconFor` の長い名前と `G913 TKL`）で固定する。
- `customIcon` と `deviceType` が両方あるカード: `customIcon` が勝つ。Task 1 のテストで固定する。
- まとめたカード（ケーブルのカードを残し、レシーバーのカードを畳む）: `deviceType` が残る。Task 2 のテストで固定する。
- トレイの絵がカードのアイコンと同じ種類になる（`deviceType` だけで決まる `G913 TKL`）。Task 3 のテストで固定する。

---

### Task 1: アイコンの決め方（`icons.js`）

**Files:**
- Modify: `src/renderer/icons.js`（`iconFor`、`deviceIconName`）
- Test: `test/tray-kinds.test.js`

**Interfaces:**
- Produces: `deviceIconName(dev: { product, driverId, customIcon?, deviceType? }) -> string`。`customIcon`（`SAVED_EMOJI` の読み替え後）が `ICON_PATHS` にあればそれ、なければ `deviceType` が `ICON_PATHS` にあればそれ、なければ `iconFor(product, driverId)`。`iconFor` の引数は今のまま。

- [ ] **Step 1: Write the failing tests** — `test/tray-kinds.test.js` に足す:

```js
test('a Logitech G keyboard named "Keyboard" is a keyboard, mice stay mice', () => {
  assert.strictEqual(iconFor('G913 TKL LIGHTSPEED Wireless RGB Mechanical Gaming Keyboard', 'hidpp'), 'keyboard');
  assert.strictEqual(iconFor('G502 X LIGHTSPEED', 'hidpp'), 'mouse');
  assert.strictEqual(iconFor('G903', 'hidpp'), 'mouse');
  assert.strictEqual(iconFor('MX Master 3S', 'hidpp'), 'mouse');
  assert.strictEqual(iconFor('Wireless Keyboard & Mouse', null), 'mouse');
  assert.strictEqual(iconFor('G913 TKL', 'hidpp'), 'mouse'); // the name alone can't tell
});

test('the device type from the receiver picks the icon, a chosen icon still wins', () => {
  assert.strictEqual(deviceIconName({ product: 'G913 TKL', driverId: 'hidpp', deviceType: 'keyboard' }), 'keyboard');
  assert.strictEqual(deviceIconName({ product: 'G502 X LS', driverId: 'hidpp', deviceType: 'mouse' }), 'mouse');
  assert.strictEqual(deviceIconName({ product: 'G913 TKL', driverId: 'hidpp', deviceType: 'keyboard', customIcon: 'headset' }), 'headset');
  assert.strictEqual(deviceIconName({ product: 'G913 TKL', driverId: 'hidpp', deviceType: 'keyboard', customIcon: '🖱️' }), 'mouse');
  assert.strictEqual(deviceIconName({ product: 'G913 TKL', driverId: 'hidpp', deviceType: 'nonsense' }), 'mouse');
});
```

（`iconFor` を require に足す: `const { TRAY_KINDS, iconFor, deviceIconName } = require('../src/renderer/icons');`）

- [ ] **Step 2: Run to verify they fail** — `node --test test/tray-kinds.test.js`。期待: 新しい 2 つが FAIL（G913 の長い名前が `mouse`、`deviceType` が無視される）。

- [ ] **Step 3: Implement** — `iconFor` のマウスの行を 2 つに分ける: 1 行目 `kysona`・`mouse` の語・`\bmx (master|anywhere)\b` → `'mouse'`、次に今の `keyboard` の行、その次に `\b(g|gpro) ?\d{3}\b` → `'mouse'`。headset・controller の行の位置は変えない。`deviceIconName` に `deviceType` の段を足す。

- [ ] **Step 4: Run** — `npm test`。期待: 全部 PASS（`inzone.test.js` の `iconFor` の確認も含む）。

- [ ] **Step 5: Commit**

```bash
git add src/renderer/icons.js test/tray-kinds.test.js
git commit -m "fix(icons): a Logitech G keyboard is a keyboard, and a device type picks the icon"
```

### Task 2: 種類を機器に付け、まとめても残す（`lightspeed.js`、`store.js`）

**Files:**
- Modify: `src/main/hid/drivers/lightspeed.js`（`childOf`、`KINDS` の近く）
- Modify: `src/main/store.js`（`mergeDevices`）
- Test: `test/lightspeed.test.js`、`test/store.test.js`

**Interfaces:**
- Produces: `childOf(parent, { slot, wpid, kind, name })` の戻り値に、kind 1 なら `deviceType: 'keyboard'`、2 なら `deviceType: 'mouse'`。それ以外ではプロパティ自体を付けない（`undefined` を入れない）。`receiver` は今のまま `{ slot, wpid, kind }`。
- Produces: `mergeDevices(keepId, dropId)` の結果のカードは `deviceType: keep.deviceType || drop.deviceType`（どちらにも無ければプロパティを付けない、または null。既存のテストを壊さない方を選ぶ）。

- [ ] **Step 1: Write the failing tests**

`test/lightspeed.test.js`:

```js
test('a child carries the device type from the pairing info', () => {
  const parent = { id: 'R', vendorId: 0x046d, productId: 0xc547, channels: [] };
  assert.equal(lightspeed.childOf(parent, { slot: 1, wpid: 0x408e, kind: 1, name: 'G913 TKL' }).deviceType, 'keyboard');
  assert.equal(lightspeed.childOf(parent, { slot: 2, wpid: 0x409f, kind: 2, name: 'G502 X LS' }).deviceType, 'mouse');
  assert.ok(!('deviceType' in lightspeed.childOf(parent, { slot: 3, wpid: 0x4001, kind: 4, name: null })));
});
```

`test/store.test.js`（既存の FakeStore の作りを使う。id は他のテストと重ならないものにする）:

```js
test('store: merging keeps the device type of either card', () => {
  store.upsertDevice('cable-kb', { product: 'G913 TKL LIGHTSPEED Wireless RGB Mechanical Gaming Keyboard', lastReadingAt: 2 });
  store.upsertDevice('recv-kb', { product: 'G913 TKL', deviceType: 'keyboard', lastReadingAt: 1 });
  store.mergeDevices('cable-kb', 'recv-kb');
  assert.equal(store.getDevices()['cable-kb'].deviceType, 'keyboard');
});
```

- [ ] **Step 2: Run to verify they fail** — `node --test test/lightspeed.test.js test/store.test.js`。期待: 新しい 2 つが FAIL。

- [ ] **Step 3: Implement** — `childOf` で kind から種類を引く表（例 `TYPES = { 1: 'keyboard', 2: 'mouse' }`）を `KINDS` の隣に置き、あるときだけ `deviceType` を付ける。`mergeDevices` に `deviceType` の行を足す。

- [ ] **Step 4: Run** — `npm test`。期待: 全部 PASS（`a child keeps its id…` の `deepEqual(a.receiver, …)` も今のまま通る）。

- [ ] **Step 5: Commit**

```bash
git add src/main/hid/drivers/lightspeed.js src/main/store.js test/lightspeed.test.js test/store.test.js
git commit -m "feat(lightspeed): tell a keyboard from a mouse by the receiver's pairing info"
```

### Task 3: 追加・トレイ・一覧へつなぐ（`main.js`、`app.js`、`tray.js`）

**Files:**
- Modify: `src/main/tray.js`（`kindOf`）
- Modify: `src/main/main.js`（`broadcast` の `tray.updateDevice`、`devices:list-live`、`devices:add`）
- Modify: `src/renderer/app.js`（Add device の一覧のアイコンと `addDevice` の引数）
- Test: `test/tray.test.js`

**Interfaces:**
- Consumes: Task 1 の `deviceIconName`（`deviceType` を受ける）、Task 2 の生きている機器の `deviceType`。
- Produces: `tray.updateDevice(id, info)` の `info.deviceType`（任意）。`tray.list()` の項目にも入るので、フライアウト（`src/renderer/flyout.js` の `deviceIconName(d)`）は変更なしで使える。`devices:list-live` の HID の項目に `deviceType`（無ければ付けない）。`devices:add` の引数 `{ id, driverId, profile, product, manufacturer, deviceType }`。保存は `deviceType` があるときだけ（無いときは patch に入れない。既存のカードを Add で上書きしないため、`undefined` で消さない）。

- [ ] **Step 1: Write the failing test** — `test/tray.test.js` に足す。perDevice モード・`setShowType(true)` で、`nativeImage.createFromPath` に渡されたパスを記録する（今の fake を、パスを `calls` などに残すよう広げる）:

```js
test('the tray picture follows the device type from the receiver', () => {
  tray.setMode('perDevice');
  tray.setShowType(true);
  tray.updateDevice('kb', { name: 'G913 TKL', capacity: 80, charging: false, offline: false, product: 'G913 TKL', driverId: 'hidpp', deviceType: 'keyboard' });
  assert.ok(paths.some((p) => /tray-keyboard-80\.png$/.test(p)));
});
```

（`paths` は fake の `createFromPath` が受けたパスの配列。画像はファイル名でキャッシュされるので、このテストより前に `tray-keyboard-80.png` を読んでいないこと。）

- [ ] **Step 2: Run to verify it fails** — `node --test test/tray.test.js`。期待: FAIL（`tray-mouse-80.png` が選ばれる）。

- [ ] **Step 3: Implement**
  - `tray.js` の `kindOf`: `deviceIconName` に `deviceType: info.deviceType` も渡す。`updateDevice` の上のコメント（`info: {…}`）に `deviceType` を足す。
  - `main.js` の `broadcast`: `tray.updateDevice` の引数に `deviceType: deviceState.deviceType`。
  - `main.js` の `devices:list-live`: HID の項目に `deviceType: d.deviceType`（無ければ付けない）。
  - `main.js` の `devices:add`: 引数に `deviceType` を受け、あるときだけ patch に入れる。
  - `app.js` の Add device の一覧: アイコンを `deviceIconName({ product: d.product, driverId: d.suggestedDriver, deviceType: d.deviceType })` にし、`addDevice` に `deviceType: d.deviceType` を渡す。

- [ ] **Step 4: Run** — `npm test`。期待: 全部 PASS（`syntax.test.js` を含む）。

- [ ] **Step 5: Commit**

```bash
git add src/main/tray.js src/main/main.js src/renderer/app.js test/tray.test.js
git commit -m "feat: save the receiver's device type when a card is added and use it for the icon"
```

- [ ] **Step 6: 手での確認（HUMAN、実機）** — fork の build（`personal-build-workflow` の手順、fork の main に入れた後でよい）で G913 TKL と G502 X を使い、次を見る。結果は PR の説明に書く。
  - Add device の一覧で、レシーバーの `G913 TKL` がキーボード、`G502 X LS` がマウスのアイコン。
  - 追加した `G913 TKL` のカード、トレイ、フライアウトがキーボード。
  - 手でアイコンを選んだ既存のカードは変わらない。

### 仕上げ（Task ではない）

- 1 本の commit に squash するかは PR 作成時に HUMAN と決める（前回の本家 PR は 1 commit だった）。
- PR の説明に: 原因、直し方、既存のレシーバーのカードで自動のままのものは追加し直すと直ること、確認は G913 TKL / G502 X だけであること。

## レビューの記録

- 1 回目: run `20261202-121612-plan`、対象 HEAD 7f8ed28、比較元なし（新しい文書）、要求源 spec @ 90a22de、verdict CHANGES_REQUESTED、採用（ゲート 0・A〜D 満たす、MCP 起動ログ clean）。
  - F1（D）: Review Focus の「既存のカードは今どおり」が、spec の「既存のケーブルのカードは名前の判定でキーボードになる」と Task 1 に反する。→ レシーバーのカードとケーブルのカードを分けて書いた（f79cd2d）。
- 2 回目: run `20261202-121816-plan`、対象 HEAD f79cd2d、比較元 7f8ed28、verdict APPROVE、採用（ゲート 0・A〜D 満たす、MCP 起動ログ clean）。F1 は addressed。
- S / H: なし。
- 残る限界: 実機・アプリの動作、`npm test` の実行は見ていない（レビュアはテストの断片を手元のメモリ上で動かし、今のコードで失敗することだけ確かめた）。
