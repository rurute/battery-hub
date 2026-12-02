# Logitech G のキーボードのアイコンが自動ではマウスになるのを直す

fork Issue #24。本家（battery-hub/battery-hub）に PR を出す（HUMAN の決定、2026-12-02）。コードのブランチは `upstream/main` から切る。

## 目的

G913 TKL のカードのアイコンが、自動（`customIcon` なし）ではマウスになる。`src/renderer/icons.js` の `iconFor` が `\b(g|gpro) ?\d{3}\b`（G502 などのマウス向け）を `keyboard` の語より先に見るため。

- レシーバーのカード（製品名 `G913 TKL`）: 名前からは種類が分からない。レシーバーのペアリング情報には種類（`receiver.kind`、1 = keyboard、2 = mouse）があるが、カードに保存されず、アイコンにも使われない。
- ケーブルのカード（`G913 TKL LIGHTSPEED Wireless RGB Mechanical Gaming Keyboard`）: 名前に `Keyboard` があるのに、G + 数字の判定が先に当たる。

## ゴール / 非ゴール / アンチゴール

- ゴール: G913 TKL のレシーバーのカード、ケーブルのカード、両方をまとめたカードが、自動でキーボードのアイコンになる（アプリのカード、Add device の一覧、トレイ、フライアウト）。
- ゴール: すでに追加済みのカードも、ユーザの操作なしに直る。直るのは、そのカードの経路のうちレシーバーの子（ペアリング情報）が生きている機器として見えたとき（起動時やポーリング）。
- 限界（受け入れる）: 名前が `G913 TKL` だけの追加済みのカード（レシーバーのカード、またはそれを残してまとめたカード）は、レシーバーの子が一度も見えないあいだ（レシーバーを抜いてケーブルだけで使う、起動時にキーボードがケーブルにつながっていてスロットが答えない、など）はマウスのまま。名前だけからは種類が分からないため。レシーバーで一度つながれば直り、保存した `deviceType` はその後も残る。
- 非ゴール: `table.js` の `kind` をアイコンに使うこと（Logitech 以外の機器のアイコンが変わるので、別の PR にする）。HID++ 2.0 の機器の種類（feature 0x0005）を聞くこと。
- アンチゴール: 手で選んだアイコン（`customIcon`）が上書きされること。今マウスと出ている G502・G903・MX Master などのマウスや、`Keyboard & Mouse` のような名前の機器のアイコンが変わること。

## 検討した案

1. 名前の判定の順だけ直す: ケーブルのカードは直るが、レシーバーのカードはマウスのまま。
2. 1 ＋ レシーバーの種類をカードに保存して使う（採用、HUMAN が選んだ）。
3. 2 ＋ `table.js` の `kind` も使う: 範囲が Issue を超えるので別にする。

## 設計

### 名前の判定（`src/renderer/icons.js` の `iconFor`）

マウスの判定を 2 つに分け、順を「`mouse` の語・MX Master/Anywhere・`kysona` → mouse」「`keyboard` の語 → keyboard」「G + 数字 → mouse」にする。`mouse` の語は今どおり `keyboard` より先なので、`Keyboard & Mouse` はマウスのまま。

### 機器の種類（`deviceType`）

- `src/main/hid/drivers/lightspeed.js` の `childOf` が、`receiver.kind` から `deviceType`（1 → `'keyboard'`、2 → `'mouse'`、ほかは付けない）を生きている機器に付ける。
- `src/main/poller.js` の `reconcile` が、`deviceType` を持つ生きている機器について、その経路（`routesOf`、links を含む）を持つカードに `deviceType` を保存する（値が違うときだけ）。`identity` を保存しているのと同じ場所。これで追加済みのカード・まとめたカードにも入る。
- `src/renderer/icons.js` の `deviceIconName` は、`customIcon` → `deviceType`（`ICON_PATHS` にあるとき）→ `iconFor` の順で決める。
- トレイ: `src/main/main.js` の `broadcast` が `tray.updateDevice` に `deviceType` も渡し、`src/main/tray.js` の `kindOf` が `deviceIconName` に渡す。
- Add device の一覧: `devices:list-live` が `deviceType` を返し、`src/renderer/app.js` が一覧のアイコンを `deviceIconName` 相当（`deviceType` 優先）で決める。

## テスト

- `iconFor`: `G913 TKL LIGHTSPEED Wireless RGB Mechanical Gaming Keyboard` → keyboard。`G502 X LIGHTSPEED`・`G903` → mouse のまま。`Wireless Keyboard & Mouse` → mouse のまま。
- `deviceIconName`: `{ product: 'G913 TKL', deviceType: 'keyboard' }` → keyboard。`customIcon` があればそれが勝つ。
- `childOf`: kind 1 → `deviceType: 'keyboard'`、2 → `'mouse'`、それ以外は付かない。
- `reconcile`: `deviceType` の無い保存済みのカードに、生きているレシーバーの子から `deviceType` が入る。links 経由（まとめたカード）でも入る。
- `reconcile`: `deviceType` の無い、名前が `G913 TKL` だけのまとめたカードで、ケーブルの経路だけが生きているときは `deviceType` が入らない（上の限界どおり。ケーブルの経路は `deviceType` を作らない）。`deviceType` を保存済みなら、レシーバーの子が見えなくても消えない。
- 既存のテストはそのまま通る。

## builder に任せること

- テストを置くファイル（既存の `tray-kinds.test.js`・`lightspeed.test.js`・`poller.test.js` に足すか）。
- `reconcile` で保存したとき `changed` を立てるか（アイコンが変わるので、カードの再描画が要るかで決める）。

## レビューの記録

- 1 回目: run `20261202-113518-spec`、対象 HEAD 9b0c96f、比較元なし（新しい文書）、verdict CHANGES_REQUESTED、採用（ゲート 0・A〜D 満たす、MCP 起動ログ clean）。
  - F1（D）: 名前が `G913 TKL` だけの追加済みのまとめたカードは、ケーブルの経路だけが生きているあいだ `deviceType` が入らずマウスのまま。→ ゴールに「直る時点」を書き、この場合を受け入れる限界として書いた。テストの項目を足した（da705fb）。
- 2 回目: run `20261202-113822-spec`、対象 HEAD da705fb、比較元 9b0c96f、verdict APPROVE、採用（ゲート 0・A〜D 満たす、MCP 起動ログ clean）。F1 は addressed。
- S / H: なし。
- 残る限界: 実機・アプリの動作は見ていない。HUMAN の決定は Claude Code が列挙したもので、漏れがありうる。上の限界（ケーブルだけのあいだはマウスのまま）は HUMAN の承認が要る。
