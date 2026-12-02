# Logitech G のキーボードのアイコンが自動ではマウスになるのを直す

fork Issue #24。本家（battery-hub/battery-hub）に PR を出す（HUMAN の決定、2026-12-02）。コードのブランチは `upstream/main` から切る。

## 目的

G913 TKL のカードのアイコンが、自動（`customIcon` なし）ではマウスになる。`src/renderer/icons.js` の `iconFor` が `\b(g|gpro) ?\d{3}\b`（G502 などのマウス向け）を `keyboard` の語より先に見るため。

- レシーバーのカード（製品名 `G913 TKL`）: 名前からは種類が分からない。レシーバーのペアリング情報には種類（`receiver.kind`、1 = keyboard、2 = mouse）があるが、カードに保存されず、アイコンにも使われない。
- ケーブルのカード（`G913 TKL LIGHTSPEED Wireless RGB Mechanical Gaming Keyboard`）: 名前に `Keyboard` があるのに、G + 数字の判定が先に当たる。

## ゴール / 非ゴール / アンチゴール

- ゴール: これから追加する G913 TKL のレシーバーのカード、ケーブルのカード、両方をまとめたカードが、自動でキーボードのアイコンになる（アプリのカード、Add device の一覧、トレイ、フライアウト）。
- ゴール: アイコンを自動にしている既存のケーブルのカード（名前に `Keyboard` がある）は、名前の判定の直しで自動でキーボードになる（保存データは変わらない）。
- 非ゴール: 既存のカードの保存データに種類を書き足すこと（HUMAN の決定、2026-12-02。既存の利用者はすでに手でアイコンを選んでいるはずなので要らない）。既存のレシーバーのカードで自動のままのものはマウスのまま。追加し直せば直る（PR の説明に書く）。
- 非ゴール: `table.js` の `kind` をアイコンに使うこと（別の PR）。HID++ 2.0 の機器の種類（feature 0x0005）を聞くこと。
- アンチゴール: 手で選んだアイコン（`customIcon`）が変わること。今マウスと出ている G502・G903・MX Master などのマウスや、`Keyboard & Mouse` のような名前の機器のアイコンが変わること。

## 検討した案

1. 名前の判定の順だけ直す: ケーブルのカードは直るが、レシーバーのカードはマウスのまま。
2. 1 ＋ レシーバーの種類をカードに保存して使う（HUMAN が選んだ）。保存のしかた:
   - A. 起動時・ポーリングで既存のカードにも書き足す（`reconcile`）: 既存のカードも直るが、ケーブルだけのあいだは直らない限界が残り、保存データを書き換える。
   - B. 追加するときだけ保存する（採用、HUMAN が選んだ）: 小さく、既存のカードのデータに触らない。
   - C. 保存せずその都度使う: オフのときや起動直後にマウスに戻るので採らない。
3. 2 ＋ `table.js` の `kind` も使う: 範囲が Issue を超えるので別にする。

## 設計

### 名前の判定（`src/renderer/icons.js` の `iconFor`）

マウスの判定を 2 つに分け、順を「`kysona`・`mouse` の語・MX Master/Anywhere → mouse」「`keyboard` の語 → keyboard」「G + 数字 → mouse」にする。`mouse` の語は今どおり `keyboard` より先なので、`Keyboard & Mouse` はマウスのまま。

### 機器の種類（`deviceType`）

- `src/main/hid/drivers/lightspeed.js` の `childOf` が、`receiver.kind` から `deviceType`（1 → `'keyboard'`、2 → `'mouse'`、ほかは付けない）を生きている機器に付ける。
- `src/main/main.js` の `devices:list-live` が、HID の機器の `deviceType` を返す（無ければ返さない）。
- `src/renderer/app.js` の Add device の一覧は、アイコンを `deviceType` 優先で決め（`deviceIconName({ product, driverId: suggestedDriver, deviceType })`）、Add のとき `addDevice` に `deviceType` を渡す。
- `devices:add` が `deviceType` をカードに保存する（無ければ保存しない、または null）。
- `src/main/store.js` の `mergeDevices` は `deviceType: keep.deviceType || drop.deviceType` で残す（`moveDevice` は今のままで残る）。
- `src/renderer/icons.js` の `deviceIconName` は、`customIcon` → `deviceType`（`ICON_PATHS` にあるとき）→ `iconFor` の順で決める。
- トレイ: `src/main/main.js` の `broadcast` が `tray.updateDevice` に `deviceType` も渡し、`src/main/tray.js` の `kindOf` が `deviceIconName` に渡す。フライアウトは `tray.list()` の項目で `deviceIconName` を呼ぶので、項目に `deviceType` が入るようにする。

既存のカードの保存データを書き換える処理（`reconcile` などでの書き足し）は作らない。

## テスト

- `iconFor`: `G913 TKL LIGHTSPEED Wireless RGB Mechanical Gaming Keyboard` → keyboard。`G502 X LIGHTSPEED`・`G903` → mouse のまま。`Wireless Keyboard & Mouse` → mouse のまま。
- `deviceIconName`: `{ product: 'G913 TKL', deviceType: 'keyboard' }` → keyboard。`deviceType` が無ければ今どおり。`customIcon` があればそれが勝つ。
- `childOf`: kind 1 → `deviceType: 'keyboard'`、2 → `'mouse'`、それ以外は付かない。
- `mergeDevices`: どちらかのカードの `deviceType` が残る。
- トレイの `kindOf`: `deviceType` が渡ればそれを使う。
- 既存のテストはそのまま通る。

## builder に任せること

- テストを置くファイル（既存の `tray-kinds.test.js`・`lightspeed.test.js` などに足すか）。
- `devices:list-live`・`devices:add` の変更をテストする方法（main.js は Electron に依存するので、手で確かめるか、小さな関数に切り出すか）。

## レビューの記録

- 1 回目: run `20261202-113518-spec`、対象 HEAD 9b0c96f、比較元なし（新しい文書）、verdict CHANGES_REQUESTED、採用（ゲート 0・A〜D 満たす、MCP 起動ログ clean）。
  - F1（D）: 名前が `G913 TKL` だけの追加済みのまとめたカードは、ケーブルの経路だけが生きているあいだ `deviceType` が入らずマウスのまま。→ ゴールに「直る時点」を書き、この場合を受け入れる限界として書いた。テストの項目を足した（da705fb）。
- 2 回目: run `20261202-113822-spec`、対象 HEAD da705fb、比較元 9b0c96f、verdict APPROVE、採用（ゲート 0・A〜D 満たす、MCP 起動ログ clean）。F1 は addressed。
- S / H: なし。
- 残る限界: 実機・アプリの動作は見ていない。HUMAN の決定は Claude Code が列挙したもので、漏れがありうる。
- その後: HUMAN が、既存のカードは変えない案（B、追加するときだけ保存）を選んだ（2026-12-02）。1・2 回目の F1 の限界は B では生じない（既存のカードへの書き足しを作らないため）。B に書き直した版を改めてレビューする。
- 3 回目（B に書き直した版）: run `20261202-121035-spec`、対象 HEAD 003121f、比較元 da705fb、verdict APPROVE、採用（ゲート 0・A〜D 満たす、MCP 起動ログ clean）。指摘なし。S / H なし。
- HUMAN の工程承認: 「承認。」（2026-12-02、HEAD 90a22de）
