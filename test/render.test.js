// src/render.js のキー処理のテスト。根拠は SPEC.md 第5節だけ（実装は読んでいない）。
// 偽の document / window（「テストのための約束」に挙げた DOM の機能だけ）を作り、
// setInterval のコールバックを捕まえて手で tick を進める。期待する state は
// createGame と step で自分で計算し、toGrid の結果と描かれたマスの文字を比べる。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame, step, toGrid, WIDTH, HEIGHT } from "../src/game.js";
import { start } from "../src/render.js";

// 2**32 以上にして、% 2**32 をしないと createGame が RangeError になる値にする。
const NOW = 1764460800123;
const SEED = NOW % 2 ** 32;

const NONE = { left: false, right: false, fire: false };
const L = { left: true, right: false, fire: false };
const R = { left: false, right: true, fire: false };
const LR = { left: true, right: true, fire: false };
const F = { left: false, right: false, fire: true };

const KEYS = {
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  a: { key: "a", code: "KeyA", keyCode: 65 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  d: { key: "d", code: "KeyD", keyCode: 68 },
  Space: { key: " ", code: "Space", keyCode: 32 },
  r: { key: "r", code: "KeyR", keyCode: 82 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  Enter: { key: "Enter", code: "Enter", keyCode: 13 },
  x: { key: "x", code: "KeyX", keyCode: 88 },
};

// ---- 偽の DOM ----

class FakeText {
  constructor(text) {
    this._text = String(text);
    this._parent = null;
  }
  get textContent() {
    return this._text;
  }
  set textContent(v) {
    this._text = String(v);
  }
}

function adopt(parent, node) {
  if (!(node instanceof FakeElement) && !(node instanceof FakeText)) {
    throw new TypeError("偽の DOM: 子にできないものを追加した");
  }
  if (node._parent) {
    const siblings = node._parent._children;
    siblings.splice(siblings.indexOf(node), 1);
  }
  node._parent = parent;
  parent._children.push(node);
}

class FakeElement {
  constructor(doc, tagName) {
    this.ownerDocument = doc;
    this.tagName = String(tagName).toUpperCase();
    this._children = [];
    this._parent = null;
    this._attributes = {};
    this.id = "";
    this.className = "";
    this.hidden = false;
    this.dataset = {};
    this.style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } };
  }
  appendChild(node) {
    adopt(this, node);
    return node;
  }
  append(...nodes) {
    for (const n of nodes) adopt(this, n instanceof FakeElement || n instanceof FakeText ? n : new FakeText(n));
  }
  get textContent() {
    return this._children.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    for (const c of this._children) c._parent = null;
    this._children = [];
    const s = v == null ? "" : String(v);
    if (s !== "") adopt(this, new FakeText(s));
  }
  setAttribute(name, value) {
    const v = String(value);
    this._attributes[name] = v;
    if (name === "id") this.id = v;
    else if (name === "class") this.className = v;
  }
}

function* walk(el) {
  yield el;
  for (const c of el._children) if (c instanceof FakeElement) yield* walk(c);
}

function makeEnv() {
  const listeners = []; // { type, fn, capture }
  const intervals = new Map();
  const cleared = [];
  let nextId = 1;
  const captureOf = (opts) => (typeof opts === "boolean" ? opts : Boolean(opts && opts.capture));
  const win = {
    addEventListener(type, fn, opts) {
      if (!fn) return;
      const capture = captureOf(opts);
      if (listeners.some((l) => l.type === type && l.fn === fn && l.capture === capture)) return;
      listeners.push({ type, fn, capture });
    },
    removeEventListener(type, fn, opts) {
      const capture = captureOf(opts);
      const i = listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
      if (i >= 0) listeners.splice(i, 1);
    },
    setInterval(fn, ms, ...args) {
      const id = nextId++;
      intervals.set(id, { fn, ms, args });
      return id;
    },
    clearInterval(id) {
      cleared.push(id);
      intervals.delete(id);
    },
  };
  const doc = {
    defaultView: win,
    createElement(tag) {
      return new FakeElement(doc, tag);
    },
    getElementById(id) {
      for (const top of [doc.head, body]) for (const el of walk(top)) if (el.id === id) return el;
      return null;
    },
    head: null,
  };
  doc.head = new FakeElement(doc, "head");
  const body = new FakeElement(doc, "body");
  const root = new FakeElement(doc, "div");
  body.appendChild(root);

  function dispatch(type, props = {}) {
    const ev = {
      type,
      repeat: false,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      target: body,
      currentTarget: win,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...props,
    };
    if (props.keyCode !== undefined) ev.which = props.keyCode;
    for (const l of listeners.filter((x) => x.type === type)) {
      if (typeof l.fn === "function") l.fn.call(win, ev);
      else l.fn.handleEvent(ev);
    }
    return ev;
  }

  return { win, doc, root, body, listeners, intervals, cleared, dispatch };
}

// 盤面のマス: 1文字だけを textContent に持つ要素が WIDTH × HEIGHT 個、同じ親の子として並ぶ。
function readCells(root) {
  const found = [];
  for (const el of walk(root)) {
    const cells = el._children.filter((c) => c instanceof FakeElement && [...c.textContent].length === 1);
    if (cells.length === WIDTH * HEIGHT) found.push(cells);
  }
  assert.equal(found.length, 1, `1文字のマスを ${WIDTH * HEIGHT} 個持つ親がちょうど1つあるはず（見つかった数: ${found.length}）`);
  const texts = found[0].map((c) => c.textContent);
  const rows = [];
  for (let y = 0; y < HEIGHT; y++) rows.push(texts.slice(y * WIDTH, (y + 1) * WIDTH).join(""));
  return rows;
}

const gridRows = (state) => toGrid(state).map((row) => row.join(""));

// ---- ハーネス ----

function setup(t) {
  const env = makeEnv();
  const origNow = Date.now;
  const origSetInterval = globalThis.setInterval;
  Date.now = () => NOW;
  globalThis.setInterval = () => {
    throw new Error("グローバルの setInterval を使った（defaultView の setInterval を使うこと）");
  };
  let stop;
  try {
    stop = start(env.root);
  } finally {
    globalThis.setInterval = origSetInterval;
  }
  let stopped = false;
  t.after(() => {
    Date.now = origNow;
    if (!stopped && typeof stop === "function") stop();
  });

  assert.equal(env.intervals.size, 1, "start の後、defaultView の setInterval がちょうど1つ動いているはず");
  const [[timerId, timer]] = env.intervals;
  assert.equal(timer.ms, 100, "step のタイマーは 100 ms");
  assert.equal(typeof timer.fn, "function");

  let expected = createGame({ seed: SEED });
  let tickNo = 0;
  const key = (type, name, extra = {}) => env.dispatch(type, { ...KEYS[name], ...extra });

  const h = {
    env,
    timerId,
    get expected() {
      return expected;
    },
    set expected(s) {
      expected = s;
    },
    down: (name) => key("keydown", name),
    up: (name) => key("keyup", name),
    repeat: (name) => key("keydown", name, { repeat: true }),
    press(...names) {
      for (const n of names) {
        key("keydown", n);
        key("keyup", n);
      }
    },
    blur: () => env.dispatch("blur"),
    rawTick() {
      tickNo++;
      timer.fn.apply(env.win, timer.args);
    },
    // タイマーを1回進め、input で step した期待 state と描画を比べる。
    tick(input, note = "") {
      h.rawTick();
      expected = step(expected, input);
      assert.deepEqual(readCells(env.root), gridRows(expected), `tick ${tickNo}${note ? `（${note}）` : ""}: 描画が step(state, ${JSON.stringify(input)}) と一致しない`);
    },
    cells: () => readCells(env.root),
    stop() {
      stopped = true;
      return stop();
    },
    stopFn: stop,
  };
  return h;
}

// ---- テスト ----

test("start: defaultView の setInterval で 100 ms のタイマーを1つ動かし、keydown・keyup・blur の listener を window に付ける", (t) => {
  const h = setup(t);
  assert.equal(typeof h.stopFn, "function", "start は stop 関数を返す");
  for (const type of ["keydown", "keyup", "blur"]) {
    assert.ok(h.env.listeners.some((l) => l.type === type), `${type} の listener が window にある`);
  }
  h.tick(NONE, "入力なし");
});

test("seed は Date.now() % 2**32（敵が最初に撃つ tick 6 まで描画が一致する）", (t) => {
  // 前提: この NOW では、seed 1 と seed SEED で tick 6 の盤面が違う（seed が正しくないと検出できる）。
  let a = createGame({ seed: SEED });
  let b = createGame({ seed: 1 });
  for (let i = 0; i < 6; i++) {
    a = step(a, NONE);
    b = step(b, NONE);
  }
  assert.notDeepEqual(gridRows(a), gridRows(b), "テストの前提: seed の違いが tick 6 で見える");
  assert.ok(NOW >= 2 ** 32, "テストの前提: NOW は 2**32 以上");

  const h = setup(t);
  for (let i = 0; i < 8; i++) h.tick(NONE);
  assert.equal(h.expected.enemyShots.length, 1, "テストの前提: tick 6 で敵が撃った");
});

for (const [name, input, dx] of [
  ["ArrowLeft", L, -1],
  ["a", L, -1],
  ["ArrowRight", R, 1],
  ["d", R, 1],
]) {
  test(`短押し ${name}: 同じ tick の間の keydown→keyup で、次の step に true、その次は false`, (t) => {
    const h = setup(t);
    h.press(name);
    h.tick(input, `${name} を短押し`);
    assert.equal(h.expected.player.x, 6 + dx, "テストの前提: 自機が1マス動く");
    h.tick(NONE, "予約は消えている");
    h.tick(NONE);
    assert.equal(h.expected.player.x, 6 + dx);
  });

  test(`押し続け ${name}: 押している間は毎 step true、離した後は false`, (t) => {
    const h = setup(t);
    h.down(name);
    h.tick(input, "押した直後");
    h.tick(input, "押し続け");
    h.tick(input, "押し続け");
    assert.equal(h.expected.player.x, 6 + 3 * dx);
    h.up(name);
    h.tick(NONE, "離した後");
    h.tick(NONE);
    assert.equal(h.expected.player.x, 6 + 3 * dx);
  });
}

test("短押し Space: 次の step に fire が true、その後は false（弾が消えても撃ち直さない）", (t) => {
  const h = setup(t);
  h.press("Space");
  h.tick(F, "Space を短押し");
  assert.deepEqual(h.expected.playerShot, { x: 6, y: 13 }, "テストの前提: 弾が出た");
  let n = 0;
  while (h.expected.playerShot !== null) {
    h.tick(NONE, "弾が飛んでいる間");
    assert.ok(++n < 40, "テストの前提: 弾はいずれ消える");
  }
  // 弾が消えた後も fire が true のままなら、ここで撃ち直して不一致になる。
  h.tick(NONE, "弾が消えた後");
  h.tick(NONE, "弾が消えた後");
});

test("押し続け Space: 押している間は毎 step fire が true（弾が消えたら撃ち直す）、離した後は false", (t) => {
  const h = setup(t);
  h.down("Space");
  let shots = 0;
  let prev = null;
  for (let i = 0; i < 40; i++) {
    h.tick(F, "Space を押し続け");
    if (h.expected.playerShot && (!prev || h.expected.playerShot.y > prev.y)) shots++;
    prev = h.expected.playerShot;
  }
  assert.ok(shots >= 2, `テストの前提: 押し続けで2発以上撃った（${shots} 発）`);
  h.up("Space");
  let n = 0;
  while (h.expected.playerShot !== null) {
    h.tick(NONE, "離した後、弾が飛んでいる間");
    assert.ok(++n < 40);
  }
  h.tick(NONE, "離した後、弾が消えた後");
  h.tick(NONE);
});

test("予約は true で渡した step で消える（弾があって撃てなかった step でも消える）", (t) => {
  const h = setup(t);
  h.press("Space");
  h.tick(F);
  h.tick(NONE);
  h.tick(NONE);
  assert.notEqual(h.expected.playerShot, null, "テストの前提: 弾が飛んでいる");
  h.press("Space"); // 弾があるので、この予約では撃てない
  h.tick(F, "弾がある間に Space を短押し");
  let n = 0;
  while (h.expected.playerShot !== null) {
    h.tick(NONE, "予約は消えている");
    assert.ok(++n < 40);
  }
  h.tick(NONE, "弾が消えた後も撃たない");
  h.tick(NONE);
});

for (const [name, input] of [
  ["ArrowLeft", L],
  ["d", R],
  ["Space", F],
]) {
  test(`キーリピート ${name}: repeat: true の keydown だけでは予約しない`, (t) => {
    const h = setup(t);
    h.repeat(name);
    h.up(name);
    h.tick(NONE, "リピートの keydown→keyup だけ");
    h.tick(NONE);
  });
}

for (const [name, input, dx] of [
  ["ArrowLeft", L, -1],
  ["ArrowRight", R, 1],
]) {
  test(`キーリピート ${name}: 押し続けで予約を使った後、リピートの keydown→keyup では予約しない`, (t) => {
    const h = setup(t);
    h.down(name);
    h.tick(input, "押した");
    h.repeat(name);
    h.repeat(name);
    h.repeat(name);
    h.up(name);
    h.tick(NONE, "リピートの後に離した");
    assert.equal(h.expected.player.x, 6 + dx);
  });
}

test("同じ tick に同じキーを2回短押ししても、予約は1回分（次の step だけ true）", (t) => {
  const h = setup(t);
  h.press("ArrowLeft", "ArrowLeft");
  h.tick(L);
  h.tick(NONE, "2回目の短押しは次の次の step に持ち越さない");
  assert.equal(h.expected.player.x, 5);
});

test("左右の短押しが同じ tick: 両方 true（自機は動かない）、次は両方 false", (t) => {
  const h = setup(t);
  h.press("ArrowLeft", "ArrowRight");
  h.tick(LR, "← と → を短押し");
  assert.equal(h.expected.player.x, 6);
  h.press("d");
  h.press("a");
  h.tick(LR, "D と A を短押し（逆の順番）");
  assert.equal(h.expected.player.x, 6);
  // 後で押したほうだけが残る実装を検出する: 左を押し続け、右だけを短押し。
  h.down("ArrowLeft");
  h.tick(L, "← を押した");
  h.press("ArrowRight");
  h.tick(LR, "← を押し続けたまま → を短押し");
  assert.equal(h.expected.player.x, 5);
  h.tick(L, "→ の予約は消え、← だけ");
  h.up("ArrowLeft");
  h.tick(NONE);
  assert.equal(h.expected.player.x, 4);
});

test("左右を両方押し続け: 両方 true（自機は動かない）。片方を離すと、残った方だけ true", (t) => {
  const h = setup(t);
  h.down("ArrowLeft");
  h.down("ArrowRight");
  h.tick(LR, "← と → を押し続け");
  h.tick(LR, "← と → を押し続け");
  assert.equal(h.expected.player.x, 6);
  h.up("ArrowRight");
  h.tick(L, "→ を離した");
  assert.equal(h.expected.player.x, 5);
  h.down("d");
  h.tick(LR, "← を押したまま D も押した");
  h.up("ArrowLeft");
  h.tick(R, "← を離した");
  h.up("d");
  h.tick(NONE);
  assert.equal(h.expected.player.x, 6);
});

test("左右の短押しと押し続けの組み合わせ: 短押しの左と押し続けの右で両方 true", (t) => {
  const h = setup(t);
  h.down("ArrowRight");
  h.press("ArrowLeft");
  h.tick(LR, "→ を押し続け、← を短押し");
  assert.equal(h.expected.player.x, 6);
  h.tick(R, "← の予約は消え、→ だけ");
  h.up("ArrowRight");
  h.press("a");
  h.down("ArrowRight");
  h.up("ArrowRight");
  h.tick(LR, "A を短押しした後、→ を押して離した");
  h.tick(NONE);
  assert.equal(h.expected.player.x, 7);
});

test("左の keyup の後に右を押した（同じ tick）: 左の予約は残り、両方 true", (t) => {
  const h = setup(t);
  h.down("ArrowLeft");
  h.up("ArrowLeft");
  h.down("ArrowRight");
  h.tick(LR, "← を短押し、→ を押した");
  assert.equal(h.expected.player.x, 6);
  h.tick(R, "→ だけ");
  h.up("ArrowRight");
  h.tick(NONE);
  assert.equal(h.expected.player.x, 7);
});

test("R でリトライ: createGame から始め直し、予約はすべて消える", (t) => {
  const h = setup(t);
  h.down("ArrowRight");
  h.tick(R);
  h.tick(R);
  h.up("ArrowRight");
  h.press("Space");
  h.tick(F);
  for (let i = 0; i < 4; i++) h.tick(NONE);
  assert.equal(h.expected.player.x, 8, "テストの前提: 初期状態から離れている");

  h.press("ArrowLeft", "Space");
  h.press("r");
  h.rawTick();
  const fresh = createGame({ seed: SEED });
  const stepped = step(fresh, NONE);
  const got = h.cells();
  const leaked = step(fresh, { left: true, right: false, fire: true });
  assert.notDeepEqual(got, gridRows(leaked), "予約が R で消えていない");
  // R の直後に作り直すか、次の tick で作り直すかは SPEC で決まっていないので、どちらも認める。
  if (JSON.stringify(got) === JSON.stringify(gridRows(stepped))) h.expected = stepped;
  else {
    assert.deepEqual(got, gridRows(fresh), "R の後は createGame からの state を描く");
    h.expected = fresh;
  }
  h.tick(NONE, "リトライ後");
  h.tick(NONE, "リトライ後");
  assert.equal(h.expected.player.x, 6);
  assert.equal(h.expected.playerShot, null);
});

test("window の blur で予約がすべて消える", (t) => {
  const h = setup(t);
  h.press("ArrowLeft", "Space");
  h.blur();
  h.tick(NONE, "blur の後");
  h.press("d");
  h.blur();
  h.tick(NONE, "blur の後");
  h.press("a");
  h.tick(L, "blur の後でも、新しい短押しは予約される");
  assert.equal(h.expected.player.x, 5);
});

for (const [name, input, dx] of [
  ["ArrowLeft", L, -1],
  ["ArrowRight", R, 1],
]) {
  test(`blur で押し続けの状態も消える: ${name} を keydown したまま（keyup なし）blur した後は false`, (t) => {
    const h = setup(t);
    h.down(name);
    h.tick(input, "押し続け");
    h.tick(input, "押し続け");
    h.blur();
    h.tick(NONE, "keyup なしで blur した後");
    h.tick(NONE);
    h.tick(NONE);
    assert.equal(h.expected.player.x, 6 + 2 * dx);
    // 遅れて届いた keyup は害がなく、その後の新しい押下はふつうに効く。
    h.up(name);
    h.tick(NONE, "遅れて届いた keyup");
    h.down(name);
    h.tick(input, "押し直した");
    h.up(name);
    h.tick(NONE);
    assert.equal(h.expected.player.x, 6 + 3 * dx);
  });

  test(`blur で押し続けと予約の両方が消える: ${name} を keydown した直後（step 前）に blur`, (t) => {
    const h = setup(t);
    h.down(name);
    h.blur();
    h.tick(NONE, "keydown→blur（keyup なし）");
    h.tick(NONE);
    assert.equal(h.expected.player.x, 6);
  });
}

test("blur で押し続けの状態も消える: Space を keydown したまま blur した後は fire が false（弾が消えても撃ち直さない）", (t) => {
  const h = setup(t);
  h.down("Space");
  h.tick(F, "Space を押し続け");
  h.tick(F);
  h.blur();
  let n = 0;
  while (h.expected.playerShot !== null) {
    h.tick(NONE, "blur の後、弾が飛んでいる間");
    assert.ok(++n < 40, "テストの前提: 弾はいずれ消える");
  }
  h.tick(NONE, "blur の後、弾が消えた後も撃たない");
  h.tick(NONE);
});

test("blur で押し続けが消えても、左右同時の扱いは残らない: ← と → を押し続けて blur、その後 → だけ押すと → だけ true", (t) => {
  const h = setup(t);
  h.down("ArrowLeft");
  h.down("ArrowRight");
  h.tick(LR);
  h.blur();
  h.tick(NONE, "blur の後");
  h.down("ArrowRight");
  h.tick(R, "blur の後に → だけ押した（← は押し続けに残っていない）");
  h.up("ArrowRight");
  h.tick(NONE);
  assert.equal(h.expected.player.x, 7);
});

test("関係ないキー（↑・Enter・X）は入力にならない", (t) => {
  const h = setup(t);
  h.press("ArrowUp", "Enter", "x");
  h.down("x");
  h.tick(NONE);
  h.up("x");
  h.tick(NONE);
});

test("stop: タイマーを clearInterval で止め、keydown・keyup・blur の listener を外す", (t) => {
  const h = setup(t);
  h.tick(NONE);
  h.stop();
  assert.ok(h.env.cleared.includes(h.timerId), "setInterval の id で clearInterval した");
  assert.equal(h.env.intervals.size, 0, "動いているタイマーはない");
  for (const type of ["keydown", "keyup", "blur"]) {
    assert.equal(h.env.listeners.filter((l) => l.type === type).length, 0, `${type} の listener が外れている`);
  }
  // stop の後にキーを押しても何も起きない（例外も出ない）。
  const before = h.cells();
  h.press("ArrowLeft", "Space");
  assert.deepEqual(h.cells(), before);
});

// ---- 一時停止のテスト（SPEC 第5節「一時停止」と「テストのための約束」だけが根拠） ----

// P の keydown の形。key が p / P、または code が KeyP のどれかなら P として扱う。
const P_VARIANTS = [
  ["key p・code KeyP", { key: "p", code: "KeyP", keyCode: 80 }],
  ["key P（Shift）・code KeyP", { key: "P", code: "KeyP", keyCode: 80, shiftKey: true }],
  ["key P だけ（code は不明）", { key: "P", code: "", keyCode: 80, shiftKey: true }],
  ["key p だけ（code は不明）", { key: "p", code: "", keyCode: 80 }],
  ["code KeyP だけ（key は IME の Process）", { key: "Process", code: "KeyP", keyCode: 229 }],
];
const P_KEY = P_VARIANTS[0][1];

function pDown(h, ev = P_KEY, extra = {}) {
  return h.env.dispatch("keydown", { ...ev, ...extra });
}
function pUp(h, ev = P_KEY) {
  return h.env.dispatch("keyup", { ...ev });
}
// P を押して離す（keydown だけが切り替える）。
function togglePause(h) {
  pDown(h);
  pUp(h);
}

// 動いている step のタイマー（defaultView の setInterval）をすべて1回ずつ呼ぶ。
// 一時停止のときにタイマーを止めて、再開のときに作り直す実装も認める（SPEC はタイマーの扱いを決めていない）。
// ただし、2つ以上が同時に動いていてはいけない（1 tick に2回 step することになる）。
function liveTick(h) {
  const live = [...h.env.intervals.values()];
  assert.ok(live.length <= 1, `step のタイマーが同時に ${live.length} 個動いている`);
  for (const t of live) {
    assert.equal(t.ms, 100, "step のタイマーは 100 ms");
    t.fn.apply(h.env.win, t.args);
  }
}
// 一時停止していないとき: タイマーを進め、input で step した期待 state と描画を比べる。
function ptick(h, input, note = "") {
  assert.equal(h.env.intervals.size, 1, `一時停止していないのに step のタイマーが動いていない${note ? `（${note}）` : ""}`);
  liveTick(h);
  h.expected = step(h.expected, input);
  assert.deepEqual(h.cells(), gridRows(h.expected), `描画が step(state, ${JSON.stringify(input)}) と一致しない${note ? `（${note}）` : ""}`);
}
// 一時停止中: タイマーを n 回進めても、盤面の表示は変わらない（step を呼ばない）。
function pausedTicks(h, n, note = "") {
  for (let i = 0; i < n; i++) {
    liveTick(h);
    assert.deepEqual(h.cells(), gridRows(h.expected), `一時停止中に盤面が変わった（${i + 1} 回目の tick）${note ? `（${note}）` : ""}`);
  }
}

// DOM（head と body の下）にある要素で、textContent が text と等しいもの。
function findByText(env, text) {
  const out = [];
  for (const top of [env.doc.head, env.body]) for (const el of walk(top)) if (el.textContent === text) out.push(el);
  return out;
}
// 要素と祖先のどれも hidden が true でない。
function shown(el) {
  for (let e = el; e; e = e._parent) if (e.hidden) return false;
  return true;
}
// 要素の子孫に hidden が true のものがない（PAUSED の文字そのものが隠れていない）。
function subtreeShown(el) {
  for (const e of walk(el)) if (e.hidden) return false;
  return true;
}
function assertPausedShown(h, note = "") {
  const els = findByText(h.env, "PAUSED");
  assert.ok(els.length >= 1, `一時停止中なのに textContent が PAUSED の要素が DOM にない${note ? `（${note}）` : ""}`);
  assert.ok(
    els.some((el) => shown(el) && subtreeShown(el)),
    `一時停止中なのに PAUSED の要素（またはその祖先）が hidden になっている${note ? `（${note}）` : ""}`,
  );
}
function assertPausedHidden(h, note = "") {
  for (const el of findByText(h.env, "PAUSED")) {
    assert.ok(!shown(el), `一時停止していないのに PAUSED の要素が見えている（要素と祖先のどれも hidden でない）${note ? `（${note}）` : ""}`);
  }
}
// 見えている要素（自分と祖先が hidden でない）の textContent に text を含むものがある。
function someShownContains(env, text) {
  for (const top of [env.doc.head, env.body]) for (const el of walk(top)) if (shown(el) && el.textContent.includes(text)) return true;
  return false;
}

// 入力なしで gameover まで進める（この seed では 167 tick）。
function runToGameover(h) {
  let n = 0;
  while (h.expected.status !== "gameover") {
    ptick(h, NONE, "gameover まで進める");
    assert.ok(++n < 2000, "テストの前提: 入力なしでいずれ gameover になる");
  }
}

for (const [label, ev] of P_VARIANTS) {
  test(`一時停止 ${label}: keydown で止まり、止まっている間は step しない。もう一度 keydown で再開し、step が続く`, (t) => {
    const h = setup(t);
    for (let i = 0; i < 3; i++) ptick(h, NONE, "一時停止の前");
    pDown(h, ev);
    assertPausedShown(h, "P の keydown の直後");
    pUp(h, ev);
    assertPausedShown(h, "P の keyup では再開しない");
    // 敵の隊列（tick 8）と敵の射撃（tick 6, 12）が起きるだけの tick を進めても、盤面は変わらない。
    pausedTicks(h, 12, "一時停止中");
    assert.equal(h.expected.tick, 3, "テストの前提: 期待 state は止まったまま");
    pDown(h, ev);
    assertPausedHidden(h, "再開の keydown の直後");
    pUp(h, ev);
    assertPausedHidden(h, "再開の後の keyup では止まらない");
    // 一時停止中に step が呼ばれていたら tick がずれ、敵の動き・射撃の時期が合わなくなる。
    for (let i = 0; i < 12; i++) ptick(h, NONE, "再開の後");
    assert.equal(h.expected.tick, 15);
  });
}

test("一時停止: 止めて再開を何度繰り返しても、そのたびに止まり・進む（表示もそのたびに切り替わる）", (t) => {
  const h = setup(t);
  assertPausedHidden(h, "start の直後");
  ptick(h, NONE);
  assertPausedHidden(h, "最初の tick の後");
  for (let round = 1; round <= 3; round++) {
    togglePause(h);
    assertPausedShown(h, `${round} 回目の一時停止`);
    pausedTicks(h, 9, `${round} 回目の一時停止`);
    assertPausedShown(h, `${round} 回目の一時停止中に tick を進めた後`);
    togglePause(h);
    assertPausedHidden(h, `${round} 回目の再開`);
    for (let i = 0; i < 5; i++) ptick(h, NONE, `${round} 回目の再開の後`);
    assertPausedHidden(h, `${round} 回目の再開の後に tick を進めた後`);
  }
  assert.equal(h.expected.tick, 16);
});

// 「P キーで再開」の文字を持つ要素そのもの: textContent にその文字を含み、子の要素の textContent には含まない要素。
// （祖先の textContent ではなく、文字を直接持つ要素で検査する）
const RESUME_HINT = "P キーで再開";
function findHintElements(env) {
  const out = [];
  for (const top of [env.doc.head, env.body]) {
    for (const el of walk(top)) {
      if (!el.textContent.includes(RESUME_HINT)) continue;
      const inChild = el._children.some((c) => c instanceof FakeElement && c.textContent.includes(RESUME_HINT));
      if (!inChild) out.push(el);
    }
  }
  return out;
}
// 一時停止中: その要素と祖先のどれも hidden でない（文字が子に分かれていても、子孫も hidden でない）。
function assertHintShown(h, note = "") {
  const els = findHintElements(h.env);
  assert.ok(els.length >= 1, `一時停止中なのに「${RESUME_HINT}」の文字を持つ要素が DOM にない${note ? `（${note}）` : ""}`);
  assert.ok(
    els.some((el) => shown(el) && subtreeShown(el)),
    `一時停止中なのに「${RESUME_HINT}」の要素（またはその祖先）が hidden になっている${note ? `（${note}）` : ""}`,
  );
}
// 一時停止していないとき: その要素か祖先のどれかの hidden が true（または要素が DOM にない）。
function assertHintHidden(h, note = "") {
  for (const el of findHintElements(h.env)) {
    assert.ok(!shown(el), `一時停止していないのに「${RESUME_HINT}」の要素が見えている（要素と祖先のどれも hidden でない）${note ? `（${note}）` : ""}`);
  }
}

test("「P キーで再開」の文字を持つ要素そのものが、一時停止中は見え、再開後は見えない（hidden の規則）", (t) => {
  const h = setup(t);
  assertHintHidden(h, "start の直後");
  ptick(h, NONE);
  assertHintHidden(h, "最初の tick の後");
  for (let round = 1; round <= 2; round++) {
    togglePause(h);
    assertHintShown(h, `${round} 回目の一時停止`);
    pausedTicks(h, 2);
    assertHintShown(h, `${round} 回目の一時停止中に tick を進めた後`);
    togglePause(h);
    assertHintHidden(h, `${round} 回目の再開の直後`);
    for (let i = 0; i < 3; i++) ptick(h, NONE, `${round} 回目の再開の後`);
    assertHintHidden(h, `${round} 回目の再開の後に tick を進めた後`);
  }
  // R のリトライで一時停止が解除されたときも見えなくなる。
  togglePause(h);
  assertHintShown(h, "R の前の一時停止");
  h.press("r");
  assertHintHidden(h, "R でリトライした直後");
});

test("操作の説明に「P: 一時停止」がある", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  assert.ok(someShownContains(h.env, "P: 一時停止"), "見えている要素に「P: 一時停止」がない");
});

test("キーリピートの P では切り替わらない（止まっていないときも、止まっているときも）", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  pDown(h, P_KEY, { repeat: true });
  pUp(h);
  assertPausedHidden(h, "リピートの P で止まらない");
  for (let i = 0; i < 8; i++) ptick(h, NONE, "リピートの P の後も進む");
  togglePause(h);
  assertPausedShown(h);
  pDown(h, P_KEY, { repeat: true });
  pDown(h, P_KEY, { repeat: true });
  pUp(h);
  assertPausedShown(h, "リピートの P で再開しない");
  pausedTicks(h, 8, "リピートの P の後も止まったまま");
  // 押し続けて（リピートしながら）離す、という実際の流れ: 最初の keydown だけが切り替える。
  pDown(h);
  pDown(h, P_KEY, { repeat: true });
  pDown(h, P_KEY, { repeat: true });
  pDown(h, P_KEY, { repeat: true });
  pUp(h);
  assertPausedHidden(h, "P を押し続けて離した: 最初の keydown で再開し、リピートでは戻らない");
  for (let i = 0; i < 8; i++) ptick(h, NONE, "再開の後");
});

test("P 以外のキー（Pause・Escape・O）では一時停止しない", (t) => {
  const h = setup(t);
  for (const ev of [
    { key: "Pause", code: "Pause", keyCode: 19 },
    { key: "Escape", code: "Escape", keyCode: 27 },
    { key: "o", code: "KeyO", keyCode: 79 },
  ]) {
    h.env.dispatch("keydown", ev);
    h.env.dispatch("keyup", ev);
    assertPausedHidden(h, `${ev.key} の後`);
    for (let i = 0; i < 4; i++) ptick(h, NONE, `${ev.key} の後も進む`);
  }
});

test("gameover 中は P を無視する（PAUSED を出さない）。R でリトライした後は P が効く", (t) => {
  const h = setup(t);
  runToGameover(h);
  togglePause(h);
  assertPausedHidden(h, "gameover 中の P");
  // gameover の step は盤面を変えないので、タイマーを進めても同じ。
  for (let i = 0; i < 3; i++) ptick(h, NONE, "gameover 中");
  assertPausedHidden(h, "gameover 中の P の後に tick を進めた");
  togglePause(h);
  assertPausedHidden(h, "gameover 中の2回目の P");
  // P を無視していれば、R の後は止まっていない（P の回数が奇数でも偶数でも関係ない）。
  togglePause(h);
  assertPausedHidden(h, "gameover 中の3回目の P");
  h.press("r");
  h.expected = createGame({ seed: SEED });
  liveTick(h);
  const got = h.cells();
  if (JSON.stringify(got) === JSON.stringify(gridRows(step(h.expected, NONE)))) h.expected = step(h.expected, NONE);
  else assert.deepEqual(got, gridRows(h.expected), "R の後は createGame からの state を描く");
  for (let i = 0; i < 8; i++) ptick(h, NONE, "リトライの後");
  togglePause(h);
  assertPausedShown(h, "リトライの後の P は効く");
  pausedTicks(h, 8);
});

test("一時停止に入るとき予約が消える（短押しした ← と Space は、再開後の step に渡らない）", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  h.press("ArrowLeft", "Space");
  togglePause(h);
  pausedTicks(h, 3);
  togglePause(h);
  ptick(h, NONE, "一時停止の前の予約は消えている");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 6);
  assert.equal(h.expected.playerShot, null);
});

test("一時停止に入るとき予約が消える: 同じ tick の間に止めてすぐ再開しても、予約は渡らない", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  h.press("d", "Space");
  togglePause(h);
  togglePause(h);
  ptick(h, NONE, "止めてすぐ再開: 予約は消えている");
  assert.equal(h.expected.player.x, 6);
  assert.equal(h.expected.playerShot, null);
});

test("一時停止中の短押しは予約されない（再開後の step に渡らない）", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  h.press("ArrowLeft", "a", "ArrowRight", "d", "Space");
  pausedTicks(h, 2);
  h.press("Space");
  togglePause(h);
  ptick(h, NONE, "一時停止中の短押しは予約されていない");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 6);
  assert.equal(h.expected.playerShot, null);
});

test("再開した後の短押しは、ふつうに予約される", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  pausedTicks(h, 2);
  togglePause(h);
  h.press("a", "Space");
  ptick(h, { left: true, right: false, fire: true }, "再開の後の短押し");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 5);
});

for (const [name, input, dx] of [
  ["ArrowRight", R, 1],
  ["a", L, -1],
]) {
  test(`一時停止中に ${name} を keydown して押し続けると、再開後の最初の step から true`, (t) => {
    const h = setup(t);
    ptick(h, NONE);
    togglePause(h);
    h.down(name);
    pausedTicks(h, 3, "押し続けていても止まったまま");
    togglePause(h);
    ptick(h, input, "再開後の最初の step: 押し続けているキー");
    ptick(h, input, "押し続け");
    h.up(name);
    ptick(h, NONE, "離した後");
    assert.equal(h.expected.player.x, 6 + 2 * dx);
  });
}

test("一時停止中に keydown して keyup した（押し続けていない）キーは、再開後の step に渡らない", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  h.down("ArrowRight");
  pausedTicks(h, 2);
  h.up("ArrowRight");
  pausedTicks(h, 2);
  togglePause(h);
  ptick(h, NONE, "一時停止中に離したキーは false");
  assert.equal(h.expected.player.x, 6);
});

test("一時停止の前から押し続け、一時停止中に離した ← は、再開後は false", (t) => {
  const h = setup(t);
  h.down("ArrowLeft");
  ptick(h, L, "押し続け");
  togglePause(h);
  pausedTicks(h, 2);
  h.up("ArrowLeft");
  togglePause(h);
  ptick(h, NONE, "一時停止中に離した");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 5);
});

test("一時停止の前から押し続けた → は、離さなければ再開後も true", (t) => {
  const h = setup(t);
  h.down("ArrowRight");
  ptick(h, R);
  togglePause(h);
  pausedTicks(h, 3);
  togglePause(h);
  ptick(h, R, "再開後も押し続け");
  h.up("ArrowRight");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 8);
});

test("一時停止の直前に keydown した →（予約と押し続け）を押したまま止めて再開: 押し続けの分だけ true", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  h.down("ArrowRight"); // 予約と押し続け（まだ step に渡していない）
  togglePause(h);
  h.up("ArrowRight");
  togglePause(h);
  ptick(h, NONE, "予約は一時停止で消え、押し続けも一時停止中に離した");
  assert.equal(h.expected.player.x, 6);
});

test("再開後の最初の step には押し続けているキーだけ: Space を押し続け、← は短押し、→ は押して離した", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  h.press("ArrowLeft");
  h.down("ArrowRight");
  h.down("Space");
  h.up("ArrowRight");
  pausedTicks(h, 2);
  togglePause(h);
  ptick(h, F, "再開後の最初の step: Space だけ");
  assert.deepEqual(h.expected.playerShot, { x: 6, y: 13 });
  h.up("Space");
  ptick(h, NONE);
});

test("一時停止中の押し続けと左右同時: ← と → を押したまま再開すると両方 true、→ を離すと ← だけ", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  h.down("ArrowLeft");
  h.down("d");
  togglePause(h);
  ptick(h, LR, "← と D を押し続けて再開");
  assert.equal(h.expected.player.x, 6);
  h.up("d");
  ptick(h, L);
  h.up("ArrowLeft");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 5);
});

test("R のリトライで一時停止が解除され、新しいゲームの step が進む", (t) => {
  const h = setup(t);
  h.down("ArrowRight");
  ptick(h, R);
  ptick(h, R);
  h.up("ArrowRight");
  for (let i = 0; i < 3; i++) ptick(h, NONE);
  assert.equal(h.expected.player.x, 8, "テストの前提: 初期状態から離れている");
  togglePause(h);
  assertPausedShown(h);
  pausedTicks(h, 3);
  h.press("r");
  assertPausedHidden(h, "R の直後");
  liveTick(h);
  const fresh = createGame({ seed: SEED });
  const stepped = step(fresh, NONE);
  const got = h.cells();
  // R の直後に作り直すか、次の tick で作り直すかは SPEC で決まっていないので、どちらも認める。
  if (JSON.stringify(got) === JSON.stringify(gridRows(stepped))) h.expected = stepped;
  else {
    assert.deepEqual(got, gridRows(fresh), "R の後は createGame からの state を描く");
    h.expected = fresh;
  }
  assertPausedHidden(h, "R の後の tick");
  // 新しいゲームは止まっていない: 敵の移動・射撃の時期まで step が進む。
  for (let i = 0; i < 12; i++) ptick(h, NONE, "リトライの後");
  assert.ok(h.expected.tick >= 12);
  assertPausedHidden(h, "リトライの後");
  // リトライの後の最初の P で止まる（一時停止の状態が反転して残っていない）。
  togglePause(h);
  assertPausedShown(h, "リトライの後の最初の P");
  pausedTicks(h, 4);
});

test("R のリトライ: 一時停止中に押し続けていた → は、リトライ後も押し続けとして扱う（予約は消える）", (t) => {
  // SPEC: R で消えるのは予約だけ。押し続けの状態は keydown・keyup で決まる。
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  h.down("ArrowRight");
  h.press("Space");
  h.press("r");
  liveTick(h);
  const fresh = createGame({ seed: SEED });
  const got = h.cells();
  const stepped = step(fresh, R);
  if (JSON.stringify(got) === JSON.stringify(gridRows(stepped))) h.expected = stepped;
  else {
    assert.deepEqual(got, gridRows(fresh), "R の後は createGame からの state を描く（予約の Space は渡らない）");
    h.expected = fresh;
  }
  ptick(h, R, "リトライの後も → を押し続け");
  h.up("ArrowRight");
  ptick(h, NONE);
  assert.equal(h.expected.playerShot, null, "一時停止中の Space の短押しは渡らない");
});

test("blur では一時停止しない（PAUSED は出ず、step は進む）", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  h.blur();
  assertPausedHidden(h, "blur の後");
  for (let i = 0; i < 10; i++) ptick(h, NONE, "blur の後も進む");
  h.blur();
  h.blur();
  assertPausedHidden(h, "blur を重ねても");
  for (let i = 0; i < 4; i++) ptick(h, NONE);
  // blur の後の最初の P で止まる（blur が一時停止の状態を反転させていない）。
  togglePause(h);
  assertPausedShown(h, "blur の後の最初の P");
  pausedTicks(h, 4);
});

test("一時停止中の blur では再開しない。blur で押し続けの状態は消える", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  h.down("ArrowLeft");
  h.down("Space");
  h.blur();
  assertPausedShown(h, "一時停止中の blur の後も止まったまま");
  pausedTicks(h, 8, "一時停止中の blur の後");
  togglePause(h);
  ptick(h, NONE, "blur で押し続けが消えた");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 6);
  assert.equal(h.expected.playerShot, null);
});

test("stop: 一時停止中に stop しても、タイマーと listener は外れる", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  h.stop();
  assert.equal(h.env.intervals.size, 0, "動いているタイマーはない");
  for (const type of ["keydown", "keyup", "blur"]) {
    assert.equal(h.env.listeners.filter((l) => l.type === type).length, 0, `${type} の listener が外れている`);
  }
  const before = h.cells();
  togglePause(h);
  h.press("ArrowLeft");
  assert.deepEqual(h.cells(), before);
});

// ---- キーの判定（SPEC 第5節「キーの判定」だけが根拠） ----
// keyCode は付けない（判定は key と code で行う）。

// 自機を初期位置から動かしておく（リトライが起きたら盤面で分かるように）。
function moveAway(h) {
  h.down("ArrowRight");
  ptick(h, R);
  ptick(h, R);
  h.up("ArrowRight");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 8, "テストの前提: 初期状態から離れている");
}
// R のリトライの後のタイマー1回: createGame からの state（または、それを input で1回 step したもの）を描く。
// R の直後に作り直すか、次の tick で作り直すかは SPEC で決まっていないので、どちらも認める。
function retryTick(h, input = NONE, note = "") {
  assert.equal(h.env.intervals.size, 1, `リトライの後なのに step のタイマーが動いていない${note ? `（${note}）` : ""}`);
  liveTick(h);
  const fresh = createGame({ seed: SEED });
  const stepped = step(fresh, input);
  const got = h.cells();
  if (JSON.stringify(got) === JSON.stringify(gridRows(stepped))) h.expected = stepped;
  else {
    assert.deepEqual(got, gridRows(fresh), `リトライしていない（R の後は createGame からの state を描く）${note ? `（${note}）` : ""}`);
    h.expected = fresh;
  }
}
function downUp(h, ev, extra = {}) {
  h.env.dispatch("keydown", { ...ev, ...extra });
  h.env.dispatch("keyup", { ...ev, ...extra });
}

test("キーの判定は key が優先: { key: \"p\", code: \"KeyR\" } は一時停止（リトライしない）", (t) => {
  const h = setup(t);
  moveAway(h);
  const ev = { key: "p", code: "KeyR" };
  downUp(h, ev);
  assertPausedShown(h, "key p・code KeyR の keydown の後");
  assert.deepEqual(h.cells(), gridRows(h.expected), "リトライしていない（盤面はそのまま）");
  pausedTicks(h, 6, "key p・code KeyR で一時停止中");
  downUp(h, ev);
  assertPausedHidden(h, "同じキーでもう一度押して再開");
  for (let i = 0; i < 4; i++) ptick(h, NONE, "再開の後（リトライしていない）");
  assert.equal(h.expected.player.x, 8);
});

test("キーの判定は key が優先: { key: \"r\", code: \"KeyP\" } はリトライ（一時停止しない）", (t) => {
  const h = setup(t);
  moveAway(h);
  downUp(h, { key: "r", code: "KeyP" });
  assertPausedHidden(h, "key r・code KeyP の keydown の後");
  retryTick(h, NONE, "key r・code KeyP");
  for (let i = 0; i < 4; i++) ptick(h, NONE, "リトライの後も止まっていない");
  assertPausedHidden(h);
  assert.equal(h.expected.player.x, 6);
  // 一時停止中でも同じ: key r・code KeyP は再開ではなくリトライ（リトライは一時停止を解除する）。
  moveAway(h);
  togglePause(h);
  assertPausedShown(h);
  downUp(h, { key: "R", code: "KeyP", shiftKey: true });
  assertPausedHidden(h, "一時停止中の key R・code KeyP");
  retryTick(h, NONE, "一時停止中の key R・code KeyP");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 6);
});

// 左・右・発射の判定の表: [説明, keydown/keyup の形, 期待する input]
const MOVE_CASES = [
  // key が優先（code は別の操作を指している）
  ["key a・code KeyD → 左", { key: "a", code: "KeyD" }, L],
  ["key A（Shift）・code KeyD → 左", { key: "A", code: "KeyD", shiftKey: true }, L],
  ["key ArrowLeft・code KeyD → 左", { key: "ArrowLeft", code: "KeyD" }, L],
  ["key d・code KeyA → 右", { key: "d", code: "KeyA" }, R],
  ["key D（Shift）・code ArrowLeft → 右", { key: "D", code: "ArrowLeft", shiftKey: true }, R],
  ["key ArrowRight・code Space → 右", { key: "ArrowRight", code: "Space" }, R],
  ["key \" \"・code KeyA → 発射", { key: " ", code: "KeyA" }, F],
  ["key Spacebar・code KeyD → 発射", { key: "Spacebar", code: "KeyD" }, F],
  ["key a・code KeyQ（AZERTY）→ 左", { key: "a", code: "KeyQ" }, L],
  // key だけ（code は空）
  ["key A だけ → 左", { key: "A", code: "", shiftKey: true }, L],
  ["key D だけ → 右", { key: "D", code: "", shiftKey: true }, R],
  ["key Spacebar だけ → 発射", { key: "Spacebar", code: "" }, F],
  // key がどの操作にも当たらないときは code で判定
  ["key Process・code KeyA → 左", { key: "Process", code: "KeyA" }, L],
  ["key Unidentified・code ArrowLeft → 左", { key: "Unidentified", code: "ArrowLeft" }, L],
  ["key q・code KeyA（AZERTY）→ 左", { key: "q", code: "KeyA" }, L],
  ["key Process・code KeyD → 右", { key: "Process", code: "KeyD" }, R],
  ["key Unidentified・code ArrowRight → 右", { key: "Unidentified", code: "ArrowRight" }, R],
  ["key Unidentified・code Space → 発射", { key: "Unidentified", code: "Space" }, F],
];

for (const [label, ev, input] of MOVE_CASES) {
  test(`キーの判定 ${label}: 短押しで次の step だけ true、押し続けで毎 step true`, (t) => {
    const h = setup(t);
    downUp(h, ev);
    ptick(h, input, `${label} を短押し`);
    ptick(h, NONE, "予約は消えている");
    h.env.dispatch("keydown", ev);
    ptick(h, input, `${label} を押した`);
    ptick(h, input, `${label} を押し続け`);
    h.env.dispatch("keyup", ev);
    ptick(h, NONE, `${label} を離した`);
    ptick(h, NONE);
  });
}

for (const ev of [
  { key: "Process", code: "KeyR" },
  { key: "Unidentified", code: "KeyR" },
  { key: "R", code: "", shiftKey: true },
]) {
  test(`キーの判定 key ${ev.key}・code ${ev.code || "（空）"} → リトライ`, (t) => {
    const h = setup(t);
    moveAway(h);
    downUp(h, ev);
    retryTick(h, NONE, `key ${ev.key}・code ${ev.code}`);
    ptick(h, NONE);
    assert.equal(h.expected.player.x, 6);
  });
}

test("キーの判定 key Unidentified・code KeyP → 一時停止と再開", (t) => {
  const h = setup(t);
  moveAway(h);
  const ev = { key: "Unidentified", code: "KeyP" };
  downUp(h, ev);
  assertPausedShown(h, "key Unidentified・code KeyP");
  pausedTicks(h, 4);
  downUp(h, ev);
  assertPausedHidden(h, "もう一度押して再開");
  for (let i = 0; i < 3; i++) ptick(h, NONE);
  assert.equal(h.expected.player.x, 8);
});

// ---- 修飾キー（Ctrl・Meta・Alt）付きの keydown は無視、keyup は扱う ----

for (const mod of ["ctrlKey", "metaKey", "altKey"]) {
  test(`${mod} を押しながらの keydown（←・A・→・D・Space）は無視する（予約も押し続けもしない）`, (t) => {
    const h = setup(t);
    for (const name of ["ArrowLeft", "a", "ArrowRight", "d", "Space"]) {
      downUp(h, KEYS[name], { [mod]: true });
      ptick(h, NONE, `${mod} 付きで ${name} を短押し`);
      h.env.dispatch("keydown", { ...KEYS[name], [mod]: true });
      ptick(h, NONE, `${mod} 付きで ${name} を押し続け`);
      ptick(h, NONE, `${mod} 付きで ${name} を押し続け`);
      h.env.dispatch("keyup", { ...KEYS[name] });
      ptick(h, NONE);
    }
    assert.equal(h.expected.player.x, 6);
    assert.equal(h.expected.playerShot, null);
    // 修飾なしで押し続けている ← は、修飾付きの D の keydown で変わらない。
    h.down("ArrowLeft");
    ptick(h, L);
    h.env.dispatch("keydown", { ...KEYS.d, [mod]: true });
    ptick(h, L, `← を押し続けたまま ${mod} 付きの D`);
    h.up("ArrowLeft");
    ptick(h, NONE);
    assert.equal(h.expected.player.x, 4);
  });

  test(`${mod} を押しながらの P・R の keydown は無視する（一時停止もリトライもしない）`, (t) => {
    const h = setup(t);
    moveAway(h);
    downUp(h, P_KEY, { [mod]: true });
    assertPausedHidden(h, `${mod} 付きの P`);
    for (let i = 0; i < 3; i++) ptick(h, NONE, `${mod} 付きの P の後も進む`);
    downUp(h, KEYS.r, { [mod]: true });
    for (let i = 0; i < 3; i++) ptick(h, NONE, `${mod} 付きの R の後もリトライしない`);
    assert.equal(h.expected.player.x, 8);
    // 一時停止中も同じ: 修飾付きの P では再開せず、修飾付きの R でリトライ（解除）もしない。
    togglePause(h);
    assertPausedShown(h);
    downUp(h, P_KEY, { [mod]: true });
    assertPausedShown(h, `一時停止中に ${mod} 付きの P`);
    downUp(h, KEYS.r, { [mod]: true });
    assertPausedShown(h, `一時停止中に ${mod} 付きの R`);
    pausedTicks(h, 3);
    togglePause(h);
    ptick(h, NONE, "修飾なしの P で再開");
    assert.equal(h.expected.player.x, 8);
    // 一時停止中に修飾付きで keydown したキーは押し続けにならない。
    togglePause(h);
    h.env.dispatch("keydown", { ...KEYS.ArrowRight, [mod]: true });
    togglePause(h);
    ptick(h, NONE, `一時停止中に ${mod} 付きで → を keydown した`);
    assert.equal(h.expected.player.x, 8);
  });

  test(`${mod} を押しながらの keyup でも押し続けは解除される`, (t) => {
    const h = setup(t);
    for (const [name, input] of [["ArrowLeft", L], ["d", R]]) {
      h.down(name);
      ptick(h, input, `${name} を押し続け`);
      ptick(h, input, `${name} を押し続け`);
      h.env.dispatch("keyup", { ...KEYS[name], [mod]: true });
      ptick(h, NONE, `${mod} 付きの keyup で ${name} を離した`);
      ptick(h, NONE);
    }
    assert.equal(h.expected.player.x, 6);
    h.down("Space");
    ptick(h, F);
    h.env.dispatch("keyup", { ...KEYS.Space, [mod]: true });
    let n = 0;
    while (h.expected.playerShot !== null) {
      ptick(h, NONE, `${mod} 付きの keyup で Space を離した`);
      assert.ok(++n < 40, "テストの前提: 弾はいずれ消える");
    }
    ptick(h, NONE, "弾が消えた後も撃ち直さない");
    // 一時停止中の修飾付き keyup でも解除される。
    h.down("ArrowRight");
    ptick(h, R);
    togglePause(h);
    h.env.dispatch("keyup", { ...KEYS.ArrowRight, [mod]: true });
    togglePause(h);
    ptick(h, NONE, `一時停止中に ${mod} 付きの keyup で → を離した`);
    assert.equal(h.expected.player.x, 7);
  });
}

// ---- 再開後の扱い（SPEC 第5節「一時停止」） ----

test("再開後の最初の step: 一時停止の前と一時停止中の短押しは渡らず、再開した後の短押しだけが true", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  h.press("ArrowLeft");
  togglePause(h);
  h.press("ArrowRight", "Space");
  pausedTicks(h, 2);
  togglePause(h);
  h.press("a");
  ptick(h, L, "再開後の短押しの A だけ");
  ptick(h, NONE, "予約は最初の step で消えた");
  assert.equal(h.expected.player.x, 5);
  assert.equal(h.expected.playerShot, null);
});

test("同じ tick の間に 短押し→一時停止→短押し→再開→短押し: 再開後の短押しだけが最初の step に渡る", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  h.press("d");
  togglePause(h);
  h.press("a");
  togglePause(h);
  h.press("Space");
  ptick(h, F, "再開後の Space だけ");
  assert.deepEqual(h.expected.playerShot, { x: 6, y: 13 });
  assert.equal(h.expected.player.x, 6);
  ptick(h, NONE);
});

test("再開後の最初の step: 一時停止中から押し続けている → と、再開後に短押しした ← の両方が true", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  h.down("ArrowRight");
  h.press("ArrowLeft"); // 一時停止中の短押しは渡らない
  pausedTicks(h, 2);
  togglePause(h);
  h.press("a");
  ptick(h, LR, "押し続けの → と再開後の A");
  ptick(h, R, "A の予約は消え、→ だけ");
  h.up("ArrowRight");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 7);
});

test("再開後に短押ししても、step の前にまた一時停止すると、その予約は消える", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  togglePause(h);
  h.press("ArrowLeft", "Space");
  togglePause(h);
  pausedTicks(h, 2);
  togglePause(h);
  ptick(h, NONE, "再開後の予約は、もう一度の一時停止で消えた");
  h.press("d");
  ptick(h, R, "2回目の再開の後の短押し");
  assert.equal(h.expected.player.x, 7);
  assert.equal(h.expected.playerShot, null);
});

// ---- keyup は、同じ code の keydown で判定した操作を解除する（SPEC 第5節「キーの判定」） ----

// 発射の押し続けが解除されたこと: 弾が消えるまで NONE で進め、消えた後も撃ち直さない。
function assertFireReleased(h, note = "") {
  let n = 0;
  while (h.expected.playerShot !== null) {
    ptick(h, NONE, `発射の押し続けは解除されているはず${note ? `（${note}）` : ""}`);
    assert.ok(++n < 40, "テストの前提: 弾はいずれ消える");
  }
  ptick(h, NONE, `弾が消えた後も撃ち直さない${note ? `（${note}）` : ""}`);
  ptick(h, NONE);
}
// 発射の押し続けが残っていること: 弾が消えるまで F で進め、消えた後に撃ち直す。
function assertFireStillHeld(h, extra = NONE, note = "") {
  const input = { ...extra, fire: true };
  let n = 0;
  while (h.expected.playerShot !== null) {
    ptick(h, input, `発射の押し続けは残っているはず${note ? `（${note}）` : ""}`);
    assert.ok(++n < 40, "テストの前提: 弾はいずれ消える");
  }
  ptick(h, input, `弾が消えた後に撃ち直す${note ? `（${note}）` : ""}`);
  assert.notEqual(h.expected.playerShot, null, "テストの前提: 撃ち直した");
}

// [説明, keydown の形, keyup の形（code は keydown と同じ、key は変わる）, 押し続けの input]
const KEYUP_BY_CODE_CASES = [
  ["右: keydown key d・code KeyA → keyup key Unidentified", { key: "d", code: "KeyA" }, { key: "Unidentified", code: "KeyA" }, R],
  ["右: keydown key d・code KeyA → keyup key a（左の値）", { key: "d", code: "KeyA" }, { key: "a", code: "KeyA" }, R],
  ["右: keydown key d・code KeyA → keyup key \" \"（発射の値）", { key: "d", code: "KeyA" }, { key: " ", code: "KeyA" }, R],
  ["右: keydown key ArrowRight・code KeyX → keyup key Process", { key: "ArrowRight", code: "KeyX" }, { key: "Process", code: "KeyX" }, R],
  ["左: keydown key a・code KeyD → keyup key Unidentified", { key: "a", code: "KeyD" }, { key: "Unidentified", code: "KeyD" }, L],
  ["左: keydown key a・code KeyD → keyup key d（右の値）", { key: "a", code: "KeyD" }, { key: "d", code: "KeyD" }, L],
  ["左: keydown key A（Shift）・code KeyQ → keyup key q（未知の値）", { key: "A", code: "KeyQ", shiftKey: true }, { key: "q", code: "KeyQ" }, L],
  ["左: keydown key ArrowLeft・code Space → keyup key Spacebar（発射の値）", { key: "ArrowLeft", code: "Space" }, { key: "Spacebar", code: "Space" }, L],
  ["発射: keydown key \" \"・code KeyA → keyup key Unidentified", { key: " ", code: "KeyA" }, { key: "Unidentified", code: "KeyA" }, F],
  ["発射: keydown key \" \"・code KeyA → keyup key a（左の値）", { key: " ", code: "KeyA" }, { key: "a", code: "KeyA" }, F],
  ["発射: keydown key Spacebar・code KeyD → keyup key ArrowRight（右の値）", { key: "Spacebar", code: "KeyD" }, { key: "ArrowRight", code: "KeyD" }, F],
  ["発射: keydown key Unidentified・code Space → keyup key x（未知の値）", { key: "Unidentified", code: "Space" }, { key: "x", code: "Space" }, F],
];

for (const [label, downEv, upEv, input] of KEYUP_BY_CODE_CASES) {
  for (const mod of [null, "altKey", "ctrlKey"]) {
    const upExtra = mod ? { [mod]: true } : {};
    test(`keyup は同じ code の keydown で判定した操作を解除する（${label}${mod ? `、keyup に ${mod}` : ""}）`, (t) => {
      const h = setup(t);
      h.env.dispatch("keydown", downEv);
      ptick(h, input, `${label}: 押した`);
      ptick(h, input, `${label}: 押し続け`);
      h.env.dispatch("keyup", { ...upEv, ...upExtra });
      if (input === F) assertFireReleased(h, label);
      else {
        ptick(h, NONE, `${label}: keyup の key が変わっても解除される`);
        ptick(h, NONE);
      }
    });
  }
}

test("keyup の key が別の操作の値でも、その code の keydown で判定した操作だけを解除する（← の押し続けは残る）", (t) => {
  const h = setup(t);
  h.down("ArrowLeft");
  ptick(h, L, "← を押し続け");
  h.env.dispatch("keydown", { key: "d", code: "KeyA" });
  ptick(h, LR, "← と key d・code KeyA（右）");
  h.env.dispatch("keyup", { key: "a", code: "KeyA" });
  ptick(h, L, "KeyA の keyup で右だけ解除、← は残る");
  ptick(h, L, "← は押し続け");
  h.up("ArrowLeft");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 3);
});

test("keyup の key が別の操作の値でも、その code の keydown で判定した操作だけを解除する（→ の押し続けは残る）", (t) => {
  const h = setup(t);
  h.down("ArrowRight");
  ptick(h, R, "→ を押し続け");
  h.env.dispatch("keydown", { key: "a", code: "KeyD" });
  ptick(h, LR, "→ と key a・code KeyD（左）");
  h.env.dispatch("keyup", { key: "ArrowRight", code: "KeyD", altKey: true });
  ptick(h, R, "KeyD の keyup で左だけ解除、→ は残る");
  ptick(h, R, "→ は押し続け");
  h.up("ArrowRight");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 9);
});

test("keyup の key が別の操作の値でも、その code の keydown で判定した操作だけを解除する（Space の押し続けは残る）", (t) => {
  const h = setup(t);
  h.down("Space");
  ptick(h, F, "Space を押し続け");
  h.env.dispatch("keydown", { key: "d", code: "KeyA" });
  ptick(h, { left: false, right: true, fire: true }, "Space と key d・code KeyA（右）");
  h.env.dispatch("keyup", { key: " ", code: "KeyA" });
  ptick(h, F, "KeyA の keyup で右だけ解除、Space は残る");
  assertFireStillHeld(h, NONE, "Space は押し続け");
  h.up("Space");
  assertFireReleased(h, "Space を離した");
  assert.equal(h.expected.player.x, 7);
});

test("keyup の key が別の操作の値でも、その code の keydown で判定した操作だけを解除する（発射を解除し、→ は残る）", (t) => {
  const h = setup(t);
  h.down("ArrowRight");
  ptick(h, R, "→ を押し続け");
  h.env.dispatch("keydown", { key: " ", code: "KeyD" });
  ptick(h, { left: false, right: true, fire: true }, "→ と key \" \"・code KeyD（発射）");
  h.env.dispatch("keyup", { key: "d", code: "KeyD" });
  ptick(h, R, "KeyD の keyup で発射だけ解除、→ は残る");
  h.up("ArrowRight");
  assertFireReleased(h, "発射は解除済み");
  assert.equal(h.expected.player.x, 9);
});

test("その code の keydown を受け取っていない keyup は、keyup そのものの判定で解除する", (t) => {
  const h = setup(t);
  // key だけの keydown（code は空）→ code KeyD の keyup（KeyD の keydown は受け取っていない）。key が当たらないので code で右。
  h.env.dispatch("keydown", { key: "ArrowRight", code: "" });
  ptick(h, R, "key ArrowRight だけで押し続け");
  h.env.dispatch("keyup", { key: "Unidentified", code: "KeyD" });
  ptick(h, NONE, "keyup そのものの判定（code KeyD → 右）で解除");
  // code ArrowLeft の keydown → code KeyQ の keyup（KeyQ の keydown は受け取っていない）。key a で左。
  h.env.dispatch("keydown", { key: "Unidentified", code: "ArrowLeft" });
  ptick(h, L, "code ArrowLeft で押し続け");
  h.env.dispatch("keyup", { key: "a", code: "KeyQ", altKey: true });
  ptick(h, NONE, "keyup そのものの判定（key a → 左）で解除");
  // code KeyA で発射 → code Space の keyup（Space の keydown は受け取っていない）。
  h.env.dispatch("keydown", { key: " ", code: "KeyA" });
  ptick(h, F, "key \" \"・code KeyA で押し続け");
  h.env.dispatch("keyup", { key: "Unidentified", code: "Space" });
  assertFireReleased(h, "keyup そのものの判定（code Space → 発射）で解除");
  assert.equal(h.expected.player.x, 6);
});

test("その code の keydown を受け取っていない keyup で、どの操作にも当たらないものは何も解除しない", (t) => {
  const h = setup(t);
  h.down("ArrowRight");
  ptick(h, R);
  h.env.dispatch("keyup", { key: "x", code: "KeyX" });
  h.env.dispatch("keyup", { key: "Unidentified", code: "" });
  ptick(h, R, "関係ない keyup の後も → は押し続け");
  h.up("ArrowRight");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 8);
});

test("blur の後に同じ code を別の操作で押し直したら、keyup は新しい keydown の操作を解除する（古い記録で誤って解除しない）", (t) => {
  const h = setup(t);
  h.env.dispatch("keydown", { key: "d", code: "KeyA" }); // KeyA → 右
  ptick(h, R, "key d・code KeyA で押し続け");
  h.blur();
  ptick(h, NONE, "blur で押し続けは消える");
  h.down("ArrowRight");
  h.env.dispatch("keydown", { key: " ", code: "KeyA" }); // KeyA → 発射（押し直し）
  ptick(h, { left: false, right: true, fire: true }, "→ と key \" \"・code KeyA");
  h.env.dispatch("keyup", { key: "d", code: "KeyA" });
  ptick(h, R, "KeyA の keyup は発射を解除し、→ は残る（古い記録の右や、keyup の key d で解除しない）");
  h.up("ArrowRight");
  assertFireReleased(h, "発射は解除済み");
  assert.equal(h.expected.player.x, 9);
});

test("blur の後に同じ code を押し直したら、keyup の key が古い操作の値でも新しい操作を解除する（左右）", (t) => {
  const h = setup(t);
  h.env.dispatch("keydown", { key: "a", code: "KeyD" }); // KeyD → 左
  ptick(h, L);
  h.blur();
  ptick(h, NONE, "blur で押し続けは消える");
  h.env.dispatch("keydown", { key: "d", code: "KeyD" }); // KeyD → 右（押し直し）
  ptick(h, R, "押し直した KeyD は右");
  h.env.dispatch("keyup", { key: "a", code: "KeyD" });
  ptick(h, NONE, "KeyD の keyup で右が解除される");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 6);
});

test("R のリトライの後も、押し続けていた code の keyup は keydown で判定した操作を解除する", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  h.env.dispatch("keydown", { key: "d", code: "KeyA" }); // KeyA → 右
  ptick(h, R, "key d・code KeyA で押し続け");
  downUp(h, KEYS.r);
  retryTick(h, R, "リトライ（押し続けの右は残る）");
  ptick(h, R, "リトライ後も右を押し続け");
  h.env.dispatch("keyup", { key: "Unidentified", code: "KeyA" });
  ptick(h, NONE, "KeyA の keyup で右が解除される");
  ptick(h, NONE);
});

test("一時停止中に keydown した code の keyup も、keydown で判定した操作を解除する", (t) => {
  const h = setup(t);
  ptick(h, NONE);
  togglePause(h);
  h.env.dispatch("keydown", { key: "a", code: "KeyD" }); // 一時停止中に KeyD → 左
  pausedTicks(h, 2);
  togglePause(h);
  ptick(h, L, "一時停止中から押し続けている左");
  h.env.dispatch("keyup", { key: "Unidentified", code: "KeyD" });
  ptick(h, NONE, "KeyD の keyup で左が解除される");
  ptick(h, NONE);
  assert.equal(h.expected.player.x, 5);
});
