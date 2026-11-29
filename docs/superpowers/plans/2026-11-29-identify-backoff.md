# 答えない機器に印を毎回聞き直さない Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `identify` が時間切れになった経路には 5 分聞き直さず、機器が断った経路には再起動まで聞き直さない（fork Issue #25）。

**Architecture:** `src/main/poller.js` の `identityOfLive` に、経路ごとの「時間切れになった時刻」の Map を足す。断ったエラーは今の `identities` に null として入れる。手動の Refresh（`invalidateLiveCache`）で時間切れの記録を消す。

**Tech Stack:** Node.js、`node:test`（`npm test`）。

**Spec:** docs/superpowers/specs/2026-11-29-identify-backoff-design.md（c30d71e で承認）

## Global Constraints

- 変えるのは `src/main/poller.js` だけ（テストは `test/poller.test.js`）。`hidpp.js`・`identity.js`・`store.js` は変えない。
- 待つ長さは 5 分。`LIVE_TTL_MS`（`5 * 60 * 1000`）と同じ値を使う。
- 「断った」は、エラーのメッセージが `device refused` で始まるもの。ほかのエラーはすべて「時間切れ」。
- 答えた機器、新しくつながった経路（キーが新しい）の動きは変えない。

## Review Focus

1. 時計が戻った（失敗した時刻より `Date.now()` が小さい）とき — ずっと待ち続けず、すぐ聞き直すのが自然。Task 1 のテスト 4 で押さえる。
2. 時間切れのあと答えた経路 — 答えは `identities` に入り、それ以後は待ちの記録に関係なくその答えを使う。Task 1 のテスト 1 の後半（5 分たって答え、1 枚にまとまる）で押さえる。成功したときに時間切れの記録を消すのは、外からは見えない後片付けなので、テストでは確かめない。
3. 断った経路は、手動の Refresh でも聞き直さない（答えとして覚えたので、今の答えと同じ扱い）。Task 1 のテスト 2 で押さえる。
4. 待っている間も、その経路の電池の読み取りは今までどおり行われる（印が分からないだけ）。Task 1 のテスト 1 の、+4 分 59 秒のポーリングで押さえる（子のカードの `lastReadingAt` がその時刻になる）。
5. ワーカーが落ちた・`identify timed out` も時間切れとして扱う — メッセージの見分けは `device refused` だけなので自動で満たす。個別のテストは足さない。

---

### Task 1: identityOfLive の待ちと、断った答えの記憶

**Files:**
- Modify: `src/main/poller.js:159-172`（`LIVE_TTL_MS`・`invalidateLiveCache`）、`src/main/poller.js:199-211`（`identities`・`identityOfLive`）
- Test: `test/poller.test.js`（`withG913` の後ろ）

**Interfaces:**
- Consumes: 既存の `withG913(tag, identifyChild, fn)`（最初に `poller.pollOnce(() => {}, { force: true })` を 1 回行う）、`poller.pollOnce(onUpdate, { force })`。
- Produces: なし（poller の内部の変更）。

- [ ] **Step 1: 失敗するテストを書く**

`test/poller.test.js` に、`Date.now` を差し替える小さな道具と 4 つのテストを足す。各テストは `withG913` の tag を別にする（`backoff-*`）。カードは既存のテストと同じく `devices[CABLE]` と `devices[CHILD]` の 2 枚を置く。`identifyChild` は、呼ばれた回数で答えを変える関数にする。`asked` の中の `${tag}-child` の数で、子に聞いた回数を数える。

```js
// Date.now を base + offset にする。fn のあとで戻す。
async function atTime(offsetMs, fn) { /* Date.now を差し替え、finally で戻す */ }
const childAsks = (asked, tag) => asked.filter((p) => p === `${tag}-child`).length;
```

テスト（名前と assert）:

1. `'a device that timed out is not asked again for five minutes'` — tag `backoff-timeout`。1 回目は `throw new Error('timeout waiting for battery response')`、2 回目からは `G913` を返す。
   - `withG913` の最初の Refresh のあと: `childAsks === 1`、`merges` は空。
   - `poller.pollOnce(() => {})`（Refresh でないポーリング）を、`Date.now` を +4 分 59 秒にして行う: `childAsks === 1`、`merges` は空。子のカードは読まれている: `devices[CHILD].lastReadingAt` が、差し替えた `Date.now()` の値（+4 分 59 秒）と等しい（`withG913` の `readBattery` は 95% を返し、`commitReading` が `Date.now()` を入れる）。
   - +5 分 1 秒で、もう一度行う: `childAsks === 2`、2 枚が 1 枚になる（`devices[CABLE]` か `devices[CHILD]` のどちらかが消え、残ったカードの `routesOf` に両方の id がある）。
2. `'a device that refused identify is not asked again'` — tag `backoff-refused`。常に `throw new Error('device refused the request (error 2)')`。
   - 最初の Refresh のあと `childAsks === 1`。+5 分 1 秒のポーリングで `childAsks === 1`。そのあと `poller.pollOnce(() => {}, { force: true })` でも `childAsks === 1`。両方のカードが残る。
3. `'a manual Refresh asks a timed-out device again at once'` — tag `backoff-refresh`。1 回目は時間切れ、2 回目からは `G913`。
   - 最初の Refresh のあと `childAsks === 1`。同じ時刻のまま `poller.pollOnce(() => {}, { force: true })`: `childAsks === 2`、1 枚になる。
4. `'a clock set back does not stop identify for longer'` — tag `backoff-clock`。1 回目は時間切れ、2 回目からは `G913`。
   - 最初の Refresh のあと、`Date.now` を −1 時間にしてポーリング: `childAsks === 2`、1 枚になる。

- [ ] **Step 2: テストが落ちることを確かめる**

Run: `node --test test/poller.test.js`
Expected: テスト 1 は「+4 分 59 秒で `childAsks` が 2」で落ちる。テスト 2 は「+5 分 1 秒で 2」で落ちる。テスト 3 と 4 は今の動きでも通りうる（毎回聞くため）。通った場合は、Step 4 のあとも通ることを確かめる回帰のテストとして残す。既存のテストは通る。

- [ ] **Step 3: `src/main/poller.js` を直す**

- `identities` の隣に `const identifyFailedAt = new Map(); // live device -> when identify last timed out`。
- `identityOfLive(device, driver)`（戻り値は今と同じ: 印の文字列か null）:
  - `identities` にキーがあれば、それを返す（今と同じ）。
  - `identifyFailedAt` に時刻があり、`0 <= Date.now() - 時刻 < LIVE_TTL_MS` なら、聞かずに null を返す。
  - 聞いて答えれば `identities` に入れ、`identifyFailedAt` から消す。
  - エラーのメッセージが `/^device refused/` なら `identities` に null を入れる。それ以外のエラーは `identifyFailedAt` に `Date.now()` を入れる。どちらも null を返す。
- `invalidateLiveCache()` で `identifyFailedAt.clear()` も行う。`identities` は消さない。
- `LIVE_TTL_MS` が `identityOfLive` より前で定義されていることを確かめる（今は 159 行目で、先にある）。

- [ ] **Step 4: テストが通ることを確かめる**

Run: `node --test test/poller.test.js`
Expected: PASS（新しい 4 件を含めて fail 0）。

Run: `npm test`
Expected: fail 0（変更前は 545 件・skip 1。新しいテストの分だけ増える）。

- [ ] **Step 5: Commit**

```bash
git add src/main/poller.js test/poller.test.js
git commit -m "fix(poller): 答えない機器に印を 5 分聞き直さない（#25）"
```

### Task 2: 実機での確認（作者と）

テスト用のビルド（`build.yml`）を作者の PC に入れ、次を見る。コードは変えない。

1. 起動直後に G502 X・G913 TKL の残量が正しく出る。
2. G913 TKL のケーブルを挿すと、同じカードに経路が入って充電中になる。USB の一覧は最大 5 分ためるので、すぐ出なければ Refresh を押す。見るのは、見つかったケーブルの経路に、前の時間切れの待ちが引き継がれないこと（新しい経路なので、見つかったらすぐ聞く）。
3. 眠らせたマウスで起動しても、カードが読めるようになり、遅くとも 5 分（または Refresh）でまとまりが正しい。

## レビューの記録

- 1 回目: run `20261129-093718-plan`、対象 1df73de、比較元なし、CHANGES_REQUESTED。採用ゲート 0・A〜D を満たす（exit 0、HEAD 一致、MCP の起動ログ clean）。D: F1（成功したときの記録の後片付けをテストで確かめると書いていた）、F2（待ちの間の電池の読み取りを、それを確かめない既存のテストで押さえると書いていた）、F3（実機の確認で、spec に無い「1〜2 分で」という期限を置いていた）。25ac74c で直した。
- 2 回目: 対象 25ac74c、比較元 1df73de、APPROVE。F1〜F3 は addressed。採用ゲートを満たす。S・H は無い。
- 残る限界: レビュアは実装もテストの実行もしていない。APPROVE は plan が spec と整合しているという判定で、実装済み・テスト成功・HUMAN の承認のどれでもない。
