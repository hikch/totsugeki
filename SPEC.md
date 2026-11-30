# SPEC: 凸撃（とつげき） — 漢字で遊ぶ固定画面シューティング

状態: **確定**（2026-11-30、ユーザー承認）

画面上のキャラクターはすべて漢字1文字で表す。自機「凸」を左右に動かして弾「丨」を撃ち、隊列を組んで降りてくる「只」を全滅させる。
「只」は「口」と「八」でできている。1発当てると脚（八）が取れて「口」になり、もう1発で消える。これがこのゲーム独自のルール。

## 1. 構成
| ファイル | 内容 | 担当 |
|---|---|---|
| `src/game.js` | ゲームの規則。純粋な関数だけの ES module。DOM、`Math.random`、時刻は使わない | developer-codex |
| `test/game.test.js` | `src/game.js` のテスト（`node:test` と `node:assert/strict`）。`node --test` で実行する | tester-claude |
| `src/render.js` と `index.html` | 画面の描画とキー入力。`src/game.js` の公開 API だけを使う | developer-agy |

追加のパッケージは使わない（Node v22 の標準機能と、ブラウザの標準機能だけ）。

## 2. 盤面と座標
- 盤面は格子。幅 `WIDTH = 13` 列、高さ `HEIGHT = 15` 行。座標は `{x, y}` の整数で、左上が `(0, 0)`、x は右、y は下に増える。
- 行の用途:
  - `y = 0`: 皿（UFO）が横切る行
  - `y = 11`（`SHIELD_ROW`）: 防壁の行
  - `y = 14`（`PLAYER_ROW = HEIGHT - 1`）: 自機の行

## 3. 登場するもの
| もの | 字 | 初期状態 |
|---|---|---|
| 自機 | 凸 | `x = 6`、`y = PLAYER_ROW` |
| 敵 | 只（hp 2）/ 口（hp 1） | 5列 × 3行。x = 2, 4, 6, 8, 10、y = 2, 3, 4。すべて hp 2 |
| 防壁 | 凹（hp 3）/ 凵（hp 2）/ 一（hp 1） | x = 2, 6, 10、y = `SHIELD_ROW`。すべて hp 3 |
| UFO | 皿 | なし |
| 自機の弾 | 丨 | なし（画面に同時に1発まで） |
| 敵の弾 | 丶 | なし（画面に同時に3発まで） |

## 4. 公開 API（`src/game.js`）
```js
export const WIDTH = 13, HEIGHT = 15, SHIELD_ROW = 11, PLAYER_ROW = 14;
export const GLYPHS = {
  player: "凸", enemy2: "只", enemy1: "口", ufo: "皿",
  playerShot: "丨", enemyShot: "丶",
  shield3: "凹", shield2: "凵", shield1: "一", empty: "　",
};
export function createGame(options = {}) // => state
export function step(state, input)       // => 新しい state（引数の state は変更しない）
export function toGrid(state)            // => HEIGHT 行 × WIDTH 列の文字の2次元配列
export function nextRandom(seed)         // => { value, seed }  value は 0 以上 1 未満
```

### 4.1 state の形
```js
{
  status: "playing" | "gameover",
  tick: 0,            // step を呼んだ回数（playing の間だけ増える）
  wave: 1,
  score: 0,
  lives: 3,
  seed: <整数>,       // 乱数の状態
  dir: 1,             // 敵の隊列の向き（1: 右, -1: 左）
  player: { x: 6 },
  enemies: [ { x, y, hp } ...],
  shields: [ { x, hp } ...],    // y は常に SHIELD_ROW
  ufo: null | { x, dir },       // y は常に 0
  playerShot: null | { x, y },
  enemyShots: [ { x, y } ...],
  events: [ ... ],              // その step で起きたこと（下記）。step のたびに作り直す
}
```
- 配列の順番は意味を持たない。テストは順番に依存しないこと。
- state は JSON に変換できる値だけで作る（関数やクラスを入れない）。

### 4.2 `createGame(options)`
- `options.seed`（整数。省略時は `1`）を乱数の初期値にする。
- その他の値は第3節の初期状態。`events` は空配列。
- 不正な seed（整数でない、または 0 以上 2^32 未満でない）は `RangeError` を投げる。

### 4.3 `nextRandom(seed)`
- 32 bit の線形合同法: `next = (1664525 * seed + 1013904223) mod 2^32`、`value = next / 2^32`。戻り値は `{ value, seed: next }`。
- ゲームの乱数はすべてこの関数で作り、`state.seed` を更新する。

### 4.4 `step(state, input)`
`input` は `{ left, right, fire }`（どれも真偽値。省略された項目は false）。`input` が null・undefined のときは、すべて false とみなす。
`status` が `"gameover"` のときは、何もせずに、`events` だけを空にした同じ内容の state を返す（tick も増えない）。

`playing` のときは、次の順番で処理する（順番が結果に影響するので、この順番どおりに実装する）:

1. `tick` を 1 増やす。`events` を空にする。
2. **弾の移動:** 自機の弾を y − 1 に動かし、y < 0 なら消す。敵の弾を y + 1 に動かし、y > PLAYER_ROW なら消す。
3. **自機の移動:** left だけが true なら x − 1、right だけが true なら x + 1（どちらも、盤面の外には出ない）。両方 true なら動かない。
4. **発射:** fire が true で、自機の弾がないとき、弾を `(player.x, PLAYER_ROW − 1)` に置く。
5. **敵の隊列の移動:** `tick % interval === 0` のときだけ動く。`interval = max(2, 8 − (wave − 1) × 2)`。
   - どれか1体でも `x + dir` が盤面の外になるなら、全員 y + 1 して `dir = −dir`。そうでなければ全員 `x + dir`。
6. **UFO:**
   - UFO がいなくて `tick % 50 === 0` なら出現する。`nextRandom` の value < 0.5 なら `{x: 0, dir: 1}`、それ以外は `{x: WIDTH − 1, dir: −1}`。
   - UFO がいるとき（この step で出現したものを除く）、`tick % 2 === 0` なら `x + dir` に動き、盤面の外に出たら消す。
7. **敵の射撃:** `tick % 6 === 0` で、敵が1体以上いて、敵の弾が3発未満のとき撃つ。
   - 撃てる敵は、各列（同じ x）で最も下（y が最大）の敵。x の小さい順に並べ、`nextRandom` の value を使って `floor(value × 候補の数)` 番目を選ぶ。
   - 弾を `(敵の x, 敵の y + 1)` に置く。
8. **当たり判定:** 同じマスにあるもの同士だけが当たる（すれ違いは当たらない）。次の順番で調べる。
   1. 自機の弾と敵の弾が同じマス → 両方消える。
   2. 自機の弾と UFO が同じマス → 両方消え、50 点。イベント `ufo`。
   3. 自機の弾と敵が同じマス → 弾が消え、敵の hp − 1。hp が 2 → 1（只 → 口）なら 10 点でイベント `crack`。hp が 0 になったら敵を消して 20 点でイベント `destroy`。
   4. 自機の弾は防壁を **すり抜ける**（防壁を壊さない）。
   5. 敵の弾と防壁が同じマス → 弾が消え、防壁の hp − 1。0 になったら防壁を消す。イベント `shield`。
   6. 敵の弾と自機が同じマス → 残機 − 1、敵の弾をすべて消す。イベント `hit`。残機が 0 になったら `status = "gameover"`、イベント `gameover`。
   7. 敵と防壁が同じマス → 防壁を消す（敵は消えない）。
9. **終了と次の面:**
   - 敵が1体でも `y >= PLAYER_ROW` なら `status = "gameover"`、イベント `gameover`（すでに gameover なら重ねない）。
   - playing のままで敵が0体なら、`wave + 1`、敵を初期の隊列に戻し、`dir = 1`、自機の弾・敵の弾・UFO を消す。防壁・得点・残機・自機の位置はそのまま。イベント `wave`。

イベントは `{ type: "crack" | "destroy" | "ufo" | "shield" | "hit" | "gameover" | "wave" }` の形。必要なら `x`, `y` を加えてよい（テストは `type` だけを見る）。

### 4.5 `toGrid(state)`
- `HEIGHT` 個の配列。それぞれが `WIDTH` 個の1文字の文字列。何もないマスは `GLYPHS.empty`（全角スペース）。
- 同じマスに複数あるときは、優先順位の高いものを表示する: 自機 > 敵 > UFO > 自機の弾 > 敵の弾 > 防壁。

## 5. 画面（`src/render.js`、`index.html`）
- `index.html` を開くと遊べる（`<script type="module">`。ローカルファイルで動かない場合は `python3 -m http.server` で開く）。
- **favicon:** `index.html` の `<head>` に `<link rel="icon" href="data:image/svg+xml,...">` を1つ置く。中身は SVG（viewBox `0 0 100 100`）で、紙の色の背景に枠線の色で四角い枠を描き、その中央に墨色で「凸」を1文字描く（色は下の「配色」の値）。データ URI は URL エンコードし、外部のファイルや画像は使わない（第8節の配信物を増やさないため）。ブラウザのコンソールに favicon の 404 が出ないこと。
- **配色（原稿用紙）:** ページ全体を、白地に薄いオレンジの罫線が入った原稿用紙のように見せる。暗い配色は残さない。
  - 色の値: 紙 `#ffffff`、罫線 `#f4b183`、外枠 `#ec9a5f`、墨 `#222222`、薄い墨（説明やラベル） `#6b6b6b`。
  - ページ（`html`・`body`）の背景は紙。見出し「凸撃」、得点・面・残機の値は墨、ラベルと操作の説明は薄い墨。
  - 得点などの表示（`.tg-hud`）は背景が紙で、罫線の色の 1px の枠。
  - 盤面（`.tg-stage`）は背景が紙で、外枠は外枠の色の二重線（CSS の `border: 6px double`。角は丸めない）。
  - 縦書きの原稿用紙のように、マスの列と列の間に行間（紙の色の空き、幅は `calc(var(--tg-cell-size) * 0.3)`）を置く。最初の列の左と最後の列の右にも、外枠との間に同じ幅の行間を置く。上下には余白を置かない（列の線は外枠の上から下まで届く）。
  - 各列は、左右を罫線の色の 1px の縦線で囲み、列の中のマスの区切りは罫線の色の 1px の横線（実線）。最初の行の上と最後の行の下には線を引かない（外枠が代わりになる）。各マスの上と左に透明な枠線を残さない（線が途切れて見えないようにするため）。
  - マスの大きさ（`--tg-cell-size`）とマスの並び（`WIDTH × HEIGHT` 個が行優先で同じ親の子として並ぶこと）は変えない。
  - 盤面の文字は、種類（`data-kind`）にかかわらずすべて墨。今の太字の指定は残してよい。`empty` は透明のまま。
  - 一時停止と gameover の表示は、背景が半透明の紙（`rgba(255, 255, 255, 0.85)`）で、見出しと説明は墨と薄い墨。
  - 色の変更は CSS（`index.html` の `<style>`、`src/render.js` の STYLES）と favicon に限る。DOM の構造・クラス名・`data-kind`・`textContent`・キー処理は変えない。
- `src/render.js` は `export function start(rootElement)` を公開する。`toGrid` の結果を等幅の格子として描く（canvas でも DOM でもよい）。
- 100 ms ごとに `step` を1回呼ぶ。キー: ← / A で左、→ / D で右、Space で発射、R でリトライ（`createGame` から始め直す）。
- **キーの判定:** 操作と値の対応は、左: key `ArrowLeft`・`a`・`A` / code `ArrowLeft`・`KeyA`、右: key `ArrowRight`・`d`・`D` / code `ArrowRight`・`KeyD`、発射: key `" "`・`Spacebar` / code `Space`、リトライ: key `r`・`R` / code `KeyR`、一時停止: key `p`・`P` / code `KeyP`。まず `key` で判定し、`key` がどの操作にも当たらないときだけ `code` で判定する（たとえば Dvorak 配列で `{ key: "p", code: "KeyR" }` なら P、`{ key: "Process", code: "KeyR" }` なら R）。Ctrl・Meta・Alt のどれかを押しながらの keydown は無視する（ブラウザのショートカットを優先する）。keyup は修飾キーにかかわらず扱う。
  - keyup では、同じ `code` の keydown で判定した操作の押し続けを解除する（keydown と keyup で `key` の値が変わっても、押しっぱなしの扱いが残らないようにするため。たとえば keydown `{ key: "d", code: "KeyA" }` の後の keyup `{ key: "Unidentified", code: "KeyA" }` は右を解除する）。その `code` の keydown を受け取っていないとき（code が空のときを含む）だけ、keyup そのものを判定し、判定した操作の押し続けを、どのキーによるものかにかかわらずすべて解除する（keydown を受け取り損ねても、押しっぱなしの扱いが残らないことを優先する）。
- 左・右・発射は、押している間 true に加えて、**押した瞬間を次の step まで覚えておく**（keydown で予約し、次の step にその項目を true で渡したら予約を消す。キーリピートの keydown では予約しない）。100 ms の間に押して離しても、1回は動ける・撃てるようにするため。
- 1回の step の間に左と右の両方が押されていた（押し続け・予約のどちらでも）ときは、両方 true で渡す（第3節の規則により自機は動かない）。R でリトライしたときは、予約をすべて消す。ウィンドウがフォーカスを失った（blur）ときは、予約と押し続けの状態をすべて消す（keyup が届かなくても、押しっぱなしの扱いが残らないようにするため）。
- **一時停止:** 「キーの判定」で P と判定された keydown で、一時停止と再開を切り替える。キーリピートの keydown では切り替えない。state.status が `gameover` のときは P を無視する。
  - 一時停止中は `step` を呼ばない（state も盤面の表示も変わらない）。
  - 一時停止中も、左・右・発射の押し続けの状態は keydown・keyup で更新する。ただし予約はしない。一時停止に入るときに、それまでの予約をすべて消す。
  - 一時停止の前と一時停止中の短押しは、再開後の `step` に持ち越さない。再開した後の最初の `step` には、そのとき押し続けているキーと、再開した後に新しく予約されたキーを true で渡す。
  - 一時停止中は、盤面に重ねて `PAUSED` と「P キーで再開」を表示する。一時停止していないときは表示しない。
  - R のリトライは一時停止を解除する（新しいゲームは止まっていない状態で始まる）。blur では一時停止しない。
  - 操作の説明に「P: 一時停止」を加える。
- 得点、残機、面、gameover の表示を出す。seed は `Date.now() % 2**32` を使ってよい（乱数の扱いは render 側だけ）。
- 第三者の画像やフォントは使わない（ブラウザ標準の和文フォントを使う）。
- テストのための約束（`test/render.test.js` が偽の DOM で検査する）:
  - `start` は `rootElement.ownerDocument` の DOM で描く（canvas は使わない）。window として `rootElement.ownerDocument.defaultView` を使い、キーの listener（keydown・keyup・blur）をそこに付け、`step` のタイマーはその `setInterval` で動かす。
  - 盤面のマスは、それぞれ `toGrid` の1文字だけを `textContent` に持つ要素で、`WIDTH × HEIGHT` 個が行優先の順に同じ親の子として並ぶ。
  - 使ってよい DOM の機能は、`createElement`、`getElementById`、`head`、`appendChild`、`append`、`textContent`、`className`、`id`、`hidden`、`dataset`、`style`、`setAttribute`、`addEventListener`・`removeEventListener`、`setInterval`・`clearInterval` に限る。
  - 一時停止の表示は、`textContent` が `PAUSED` と等しい要素で表す。一時停止中は、その要素と祖先のどれも `hidden` が true でない。一時停止していないときは、その要素か祖先のどれかの `hidden` が true（または要素が DOM にない）。
  - seed は `Date.now() % 2**32`。`start` は、タイマーと listener を外す関数 `stop` を返す。

## 6. 制約
- `step` 1回の計算量は、盤面の大きさに比例する程度に収める。盤面の大きさは定数で、外から変えられない。
- 不正な input（真偽値以外）は真偽値に変換して扱う（`Boolean(v)`）。例外を投げない。
- 実装は `src/game.js` 1ファイルに収める。

## 7. 受入条件
- `node --test` がすべて合格する。
- テストは第4節の各規則（処理の順番、境界、hp、得点、イベント、gameover、次の面、乱数の決定性、state を変更しないこと）を確かめる。
- 同じ seed と同じ入力の列からは、必ず同じ state の列になる。
- ブラウザで、移動・射撃・只→口→消滅・防壁・UFO・gameover・次の面を人間が確かめられる。

## 8. 公開（GitHub Pages）
- リポジトリ `hikch/totsugeki` は非公開のまま、GitHub Actions でゲームのファイルだけを GitHub Pages に配信する。
- workflow は `.github/workflows/pages.yml` の1ファイル。
  - 起動: `main` への push と `workflow_dispatch`。
  - 権限: `contents: read`、`pages: write`、`id-token: write` だけ。`concurrency` は group `pages`、`cancel-in-progress: false`（配信の途中で打ち切らない）。
  - 1つの job で、checkout → Node.js（`actions/setup-node`、node 22）を用意 → `node --test` → 配信物を `_site/` に集める → `actions/configure-pages` → `actions/upload-pages-artifact`（path `_site`）→ `actions/deploy-pages`。environment は `github-pages`、url は deploy の `page_url`。
  - `node --test` が失敗したら配信しない（後の手順に進まない）。
  - action はメジャーバージョンで指定する（`actions/checkout@v4`、`actions/setup-node@v4`、`actions/configure-pages@v5`、`actions/upload-pages-artifact@v3`、`actions/deploy-pages@v4`）。
- 配信物（`_site/` の中身）は `index.html`、`src/`（`src/` の中身すべて）、空の `.nojekyll` だけ。`SPEC.md`、`docs/`、`test/`、`.github/`、`.gitignore` は含めない。
- ゲームのコード（`index.html`、`src/`）は変更しない。

### 8.1 受入条件
- YAML として正しく読める。
- 上記の手順と権限を満たし、配信物に余計なファイルが入らない。
- 配信物を作る手順を手元で実行すると、`_site/` が `index.html`、`.nojekyll`、`src/game.js`、`src/render.js` だけになる。
