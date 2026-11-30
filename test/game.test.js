// SPEC.md だけを根拠にした src/game.js のテスト。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  WIDTH,
  HEIGHT,
  SHIELD_ROW,
  PLAYER_ROW,
  GLYPHS,
  createGame,
  step,
  toGrid,
  nextRandom,
} from "../src/game.js";

// ---------- テスト用の補助 ----------

const TWO32 = 2n ** 32n;

// 仕様 4.3 の線形合同法を BigInt で独立に計算する参照実装
function refNext(seed) {
  const next = (1664525n * BigInt(seed) + 1013904223n) % TWO32;
  return { value: Number(next) / 2 ** 32, seed: Number(next) };
}

const clone = (v) => JSON.parse(JSON.stringify(v));
const byXY = (a, b) => a.x - b.x || a.y - b.y;
const sortXY = (arr) => [...arr].sort(byXY);
const sortX = (arr) => [...arr].sort((a, b) => a.x - b.x);
const types = (s) => s.events.map((e) => e.type);
const countType = (s, t) => s.events.filter((e) => e.type === t).length;

const NONE = { left: false, right: false, fire: false };

// 初期の隊列（仕様 3）
function initialEnemies() {
  const out = [];
  for (const y of [2, 3, 4]) {
    for (const x of [2, 4, 6, 8, 10]) out.push({ x, y, hp: 2 });
  }
  return out;
}

// 他の規則が働きにくい状態を作る。tick 0 からの1 step（tick 1）では
// 敵の移動・UFO の出現・敵の射撃が起きない。
// 敵は全滅による次の面を避けるため、遠い位置に1体だけ置く。
function makeState(over = {}) {
  const s = createGame({ seed: 1 });
  return { ...s, enemies: [{ x: 12, y: 1, hp: 2 }], ...over };
}

// 条件を満たす seed を探す
function findSeed(pred) {
  for (let s = 1; s < 100000; s++) if (pred(s)) return s;
  throw new Error("seed not found");
}

// ---------- 4. 定数 ----------

describe("4. 定数", () => {
  test("盤面の大きさと行の定数", () => {
    assert.equal(WIDTH, 13);
    assert.equal(HEIGHT, 15);
    assert.equal(SHIELD_ROW, 11);
    assert.equal(PLAYER_ROW, 14);
    assert.equal(PLAYER_ROW, HEIGHT - 1);
  });

  test("GLYPHS の字", () => {
    assert.deepEqual({ ...GLYPHS }, {
      player: "凸",
      enemy2: "只",
      enemy1: "口",
      ufo: "皿",
      playerShot: "丨",
      enemyShot: "丶",
      shield3: "凹",
      shield2: "凵",
      shield1: "一",
      empty: "　",
    });
  });
});

// ---------- 4.2 createGame ----------

describe("4.2 createGame", () => {
  test("引数なしで第3節の初期状態を返す（seed は 1）", () => {
    const s = createGame();
    assert.equal(s.status, "playing");
    assert.equal(s.tick, 0);
    assert.equal(s.wave, 1);
    assert.equal(s.score, 0);
    assert.equal(s.lives, 3);
    assert.equal(s.seed, 1);
    assert.equal(s.dir, 1);
    assert.deepEqual(s.player, { x: 6 });
    assert.deepEqual(sortXY(s.enemies), sortXY(initialEnemies()));
    assert.deepEqual(sortX(s.shields), [
      { x: 2, hp: 3 },
      { x: 6, hp: 3 },
      { x: 10, hp: 3 },
    ]);
    assert.equal(s.ufo, null);
    assert.equal(s.playerShot, null);
    assert.deepEqual(s.enemyShots, []);
    assert.deepEqual(s.events, []);
  });

  test("空の options でも seed は 1", () => {
    assert.equal(createGame({}).seed, 1);
  });

  test("options.seed を乱数の初期値にする（境界の 0 と 2^32-1 も有効）", () => {
    assert.equal(createGame({ seed: 12345 }).seed, 12345);
    assert.equal(createGame({ seed: 0 }).seed, 0);
    assert.equal(createGame({ seed: 2 ** 32 - 1 }).seed, 2 ** 32 - 1);
  });

  test("不正な seed は RangeError", () => {
    for (const seed of [1.5, -1, 2 ** 32, 2 ** 40, NaN, Infinity, -Infinity, "1", true]) {
      assert.throws(() => createGame({ seed }), RangeError, `seed=${String(seed)}`);
    }
  });

  test("state は JSON に変換しても同じ内容になる", () => {
    const s = createGame({ seed: 7 });
    assert.deepEqual(clone(s), s);
  });

  test("呼ぶたびに独立した state を返す", () => {
    const a = createGame();
    const b = createGame();
    a.enemies[0].hp = 1;
    a.shields[0].hp = 1;
    a.player.x = 0;
    assert.deepEqual(sortXY(b.enemies), sortXY(initialEnemies()));
    assert.ok(b.shields.every((sh) => sh.hp === 3));
    assert.equal(b.player.x, 6);
  });
});

// ---------- 4.3 nextRandom ----------

describe("4.3 nextRandom", () => {
  test("seed 0 と 1 の値", () => {
    assert.deepEqual(nextRandom(0), { value: 1013904223 / 2 ** 32, seed: 1013904223 });
    assert.deepEqual(nextRandom(1), { value: 1015568748 / 2 ** 32, seed: 1015568748 });
  });

  test("大きな seed でも mod 2^32 を正確に計算する", () => {
    for (const s of [2 ** 32 - 1, 2 ** 31, 4000000000, 123456789]) {
      assert.deepEqual(nextRandom(s), refNext(s), `seed=${s}`);
    }
  });

  test("連続して呼んだ列が参照実装と一致し、value は 0 以上 1 未満", () => {
    let a = 42;
    for (let i = 0; i < 1000; i++) {
      const got = nextRandom(a);
      const want = refNext(a);
      assert.deepEqual(got, want);
      assert.ok(got.value >= 0 && got.value < 1);
      assert.ok(Number.isInteger(got.seed) && got.seed >= 0 && got.seed < 2 ** 32);
      a = got.seed;
    }
  });
});

// ---------- 4.4 step: 共通 ----------

describe("4.4 step の共通の規則", () => {
  test("引数の state を変更しない", () => {
    const s = makeState({
      tick: 5, // tick 6 で敵の射撃が起きる
      enemies: [{ x: 3, y: 5, hp: 2 }, { x: 8, y: 3, hp: 1 }],
      playerShot: { x: 3, y: 6 },
      enemyShots: [{ x: 6, y: 13 }],
      ufo: { x: 4, dir: 1 },
      events: [{ type: "wave" }],
    });
    const before = clone(s);
    step(s, { left: true, fire: true });
    assert.deepEqual(s, before);
  });

  test("tick が 1 増え、前回の events は消える", () => {
    const s = makeState({ events: [{ type: "hit" }, { type: "wave" }] });
    const n = step(s, NONE);
    assert.equal(n.tick, 1);
    assert.deepEqual(n.events, []);
  });

  test("input が null・undefined・{} のときは全部 false と同じ", () => {
    const s = makeState({ tick: 7 });
    const want = step(s, NONE);
    assert.deepEqual(step(s, null), want);
    assert.deepEqual(step(s, undefined), want);
    assert.deepEqual(step(s), want);
    assert.deepEqual(step(s, {}), want);
    assert.equal(want.player.x, 6);
    assert.equal(want.playerShot, null);
  });

  test("真偽値でない input は Boolean(v) として扱い、例外を投げない", () => {
    const s = makeState();
    assert.equal(step(s, { left: 1 }).player.x, 5);
    assert.equal(step(s, { right: "yes" }).player.x, 7);
    assert.equal(step(s, { left: "", right: {} }).player.x, 7);
    assert.equal(step(s, { left: 0, right: null }).player.x, 6);
    assert.equal(step(s, { left: "a", right: [] }).player.x, 6); // 両方 true
    assert.equal(step(s, { fire: 0 }).playerShot, null);
    assert.deepEqual(step(s, { fire: "x" }).playerShot, { x: 6, y: PLAYER_ROW - 1 });
  });

  test("gameover のときは events だけ空にした同じ内容を返し、tick も増えない", () => {
    const s = makeState({
      status: "gameover",
      tick: 49, // playing なら UFO が出る tick
      lives: 0,
      playerShot: { x: 3, y: 5 },
      enemyShots: [{ x: 6, y: 13 }],
      ufo: { x: 4, dir: 1 },
      events: [{ type: "hit" }, { type: "gameover" }],
    });
    const before = clone(s);
    const n = step(s, { left: true, fire: true });
    assert.deepEqual(n, { ...before, events: [] });
    assert.deepEqual(s, before);
  });
});

// ---------- 4.4-2 弾の移動 ----------

describe("4.4-2 弾の移動", () => {
  test("自機の弾は y-1、敵の弾は y+1", () => {
    const n = step(makeState({
      playerShot: { x: 3, y: 5 },
      enemyShots: [{ x: 1, y: 5 }, { x: 4, y: 13 }],
    }), NONE);
    assert.deepEqual(n.playerShot, { x: 3, y: 4 });
    assert.deepEqual(sortXY(n.enemyShots), [{ x: 1, y: 6 }, { x: 4, y: 14 }]);
  });

  test("自機の弾は y<0 で消える（y=0 は残る）", () => {
    assert.equal(step(makeState({ playerShot: { x: 3, y: 0 } }), NONE).playerShot, null);
    assert.deepEqual(step(makeState({ playerShot: { x: 3, y: 1 } }), NONE).playerShot, { x: 3, y: 0 });
  });

  test("敵の弾は y>PLAYER_ROW で消える", () => {
    const n = step(makeState({ enemyShots: [{ x: 1, y: PLAYER_ROW }, { x: 4, y: PLAYER_ROW - 1 }] }), NONE);
    assert.deepEqual(n.enemyShots, [{ x: 4, y: PLAYER_ROW }]);
  });
});

// ---------- 4.4-3 自機の移動 ----------

describe("4.4-3 自機の移動", () => {
  test("left で x-1、right で x+1、両方なら動かない", () => {
    const s = makeState();
    assert.equal(step(s, { left: true }).player.x, 5);
    assert.equal(step(s, { right: true }).player.x, 7);
    assert.equal(step(s, { left: true, right: true }).player.x, 6);
    assert.equal(step(s, NONE).player.x, 6);
  });

  test("盤面の外には出ない", () => {
    assert.equal(step(makeState({ player: { x: 0 } }), { left: true }).player.x, 0);
    assert.equal(step(makeState({ player: { x: WIDTH - 1 } }), { right: true }).player.x, WIDTH - 1);
    assert.equal(step(makeState({ player: { x: 1 } }), { left: true }).player.x, 0);
    assert.equal(step(makeState({ player: { x: WIDTH - 2 } }), { right: true }).player.x, WIDTH - 1);
  });
});

// ---------- 4.4-4 発射 ----------

describe("4.4-4 発射", () => {
  test("弾がなければ (player.x, PLAYER_ROW-1) に置き、その step では動かさない", () => {
    const n = step(makeState(), { fire: true });
    assert.deepEqual(n.playerShot, { x: 6, y: PLAYER_ROW - 1 });
  });

  test("移動のあとの位置から撃つ", () => {
    assert.deepEqual(step(makeState(), { left: true, fire: true }).playerShot, { x: 5, y: 13 });
    assert.deepEqual(step(makeState(), { right: true, fire: true }).playerShot, { x: 7, y: 13 });
  });

  test("弾がすでにあれば撃たない（同時に1発まで）", () => {
    const n = step(makeState({ playerShot: { x: 3, y: 5 } }), { fire: true });
    assert.deepEqual(n.playerShot, { x: 3, y: 4 });
  });

  test("弾の移動で画面外に消えた step では新しく撃てる", () => {
    const n = step(makeState({ playerShot: { x: 3, y: 0 } }), { fire: true });
    assert.deepEqual(n.playerShot, { x: 6, y: 13 });
  });
});

// ---------- 4.4-5 敵の隊列の移動 ----------

describe("4.4-5 敵の隊列の移動", () => {
  const formation = () => [
    { x: 3, y: 5, hp: 2 },
    { x: 5, y: 6, hp: 1 },
  ];

  test("interval = max(2, 8-(wave-1)*2) の倍数の tick だけ動く", () => {
    const cases = [
      [1, 8], [2, 6], [3, 4], [4, 2], [5, 2], [10, 2],
    ];
    for (const [wave, interval] of cases) {
      // tick が interval の倍数になる step では動く
      const moved = step(makeState({ wave, tick: interval * 3 - 1, enemies: formation() }), NONE);
      assert.deepEqual(sortXY(moved.enemies), [
        { x: 4, y: 5, hp: 2 },
        { x: 6, y: 6, hp: 1 },
      ], `wave=${wave} 動く`);
      // 倍数でない tick では動かない
      const still = step(makeState({ wave, tick: interval * 3, enemies: formation() }), NONE);
      assert.deepEqual(sortXY(still.enemies), sortXY(formation()), `wave=${wave} 動かない`);
    }
  });

  test("wave 1 は tick 8 の倍数でだけ動く（tick 2, 4, 6 では動かない）", () => {
    for (const t of [1, 3, 5]) {
      const n = step(makeState({ tick: t, enemies: formation() }), NONE);
      assert.deepEqual(sortXY(n.enemies), sortXY(formation()), `tick=${t + 1}`);
    }
  });

  test("dir が -1 なら x-1", () => {
    const n = step(makeState({ tick: 7, dir: -1, enemies: formation() }), NONE);
    assert.deepEqual(sortXY(n.enemies), [
      { x: 2, y: 5, hp: 2 },
      { x: 4, y: 6, hp: 1 },
    ]);
    assert.equal(n.dir, -1);
  });

  test("1体でも右端を越えるなら全員 y+1 して dir を反転する", () => {
    const n = step(makeState({
      tick: 7,
      dir: 1,
      enemies: [{ x: 12, y: 3, hp: 2 }, { x: 4, y: 5, hp: 1 }],
    }), NONE);
    assert.deepEqual(sortXY(n.enemies), [
      { x: 4, y: 6, hp: 1 },
      { x: 12, y: 4, hp: 2 },
    ]);
    assert.equal(n.dir, -1);
  });

  test("1体でも左端を越えるなら全員 y+1 して dir を反転する", () => {
    const n = step(makeState({
      tick: 7,
      dir: -1,
      enemies: [{ x: 0, y: 3, hp: 2 }, { x: 8, y: 5, hp: 2 }],
    }), NONE);
    assert.deepEqual(sortXY(n.enemies), [
      { x: 0, y: 4, hp: 2 },
      { x: 8, y: 6, hp: 2 },
    ]);
    assert.equal(n.dir, 1);
  });

  test("端の1つ手前（x=11）なら下がらずに横へ動く", () => {
    const n = step(makeState({ tick: 7, dir: 1, enemies: [{ x: 11, y: 3, hp: 2 }] }), NONE);
    assert.deepEqual(n.enemies, [{ x: 12, y: 3, hp: 2 }]);
    assert.equal(n.dir, 1);
  });

  test("初期状態から入力なしで 8 step 進めると隊列が右へ 1 動く", () => {
    let s = createGame({ seed: 3 });
    for (let i = 0; i < 7; i++) {
      s = step(s, NONE);
      assert.deepEqual(sortXY(s.enemies), sortXY(initialEnemies()), `tick=${s.tick}`);
    }
    s = step(s, NONE);
    assert.equal(s.tick, 8);
    assert.deepEqual(
      sortXY(s.enemies),
      sortXY(initialEnemies().map((e) => ({ ...e, x: e.x + 1 }))),
    );
  });
});

// ---------- 4.4-6 UFO ----------

describe("4.4-6 UFO", () => {
  const seedLow = findSeed((s) => refNext(s).value < 0.5);
  const seedHigh = findSeed((s) => refNext(s).value >= 0.5);

  test("tick が 50 の倍数で value < 0.5 なら左端から右向きに出現し、その step では動かない", () => {
    const n = step(makeState({ tick: 49, seed: seedLow }), NONE);
    assert.deepEqual(n.ufo, { x: 0, dir: 1 });
    assert.equal(n.seed, refNext(seedLow).seed);
  });

  test("value >= 0.5 なら右端から左向きに出現する", () => {
    const n = step(makeState({ tick: 49, seed: seedHigh }), NONE);
    assert.deepEqual(n.ufo, { x: WIDTH - 1, dir: -1 });
    assert.equal(n.seed, refNext(seedHigh).seed);
  });

  test("tick 100 でも出現する", () => {
    const n = step(makeState({ tick: 99, seed: seedLow }), NONE);
    assert.deepEqual(n.ufo, { x: 0, dir: 1 });
  });

  test("50 の倍数でない tick では出現せず、乱数も使わない", () => {
    const n = step(makeState({ tick: 48, seed: 777 }), NONE);
    assert.equal(n.ufo, null);
    assert.equal(n.seed, 777);
  });

  test("UFO がいるときは出現せず乱数も使わない（偶数 tick なので動く）", () => {
    const n = step(makeState({ tick: 49, seed: 777, ufo: { x: 5, dir: 1 } }), NONE);
    assert.deepEqual(n.ufo, { x: 6, dir: 1 });
    assert.equal(n.seed, 777);
  });

  test("偶数 tick で x+dir に動き、奇数 tick では動かない", () => {
    assert.deepEqual(step(makeState({ tick: 1, ufo: { x: 5, dir: 1 } }), NONE).ufo, { x: 6, dir: 1 });
    assert.deepEqual(step(makeState({ tick: 1, ufo: { x: 5, dir: -1 } }), NONE).ufo, { x: 4, dir: -1 });
    assert.deepEqual(step(makeState({ tick: 2, ufo: { x: 5, dir: 1 } }), NONE).ufo, { x: 5, dir: 1 });
  });

  test("盤面の外に出たら消える", () => {
    assert.equal(step(makeState({ tick: 1, ufo: { x: WIDTH - 1, dir: 1 } }), NONE).ufo, null);
    assert.equal(step(makeState({ tick: 1, ufo: { x: 0, dir: -1 } }), NONE).ufo, null);
  });
});

// ---------- 4.4-7 敵の射撃 ----------

describe("4.4-7 敵の射撃", () => {
  // 各列の最も下の敵: (1,5), (4,2), (7,6) が x の小さい順の候補
  const enemies = () => [
    { x: 7, y: 4, hp: 2 },
    { x: 1, y: 3, hp: 2 },
    { x: 7, y: 6, hp: 1 },
    { x: 4, y: 2, hp: 2 },
    { x: 1, y: 5, hp: 2 },
  ];
  const candidates = [{ x: 1, y: 5 }, { x: 4, y: 2 }, { x: 7, y: 6 }];

  test("tick 6 の倍数で、各列の最も下の敵から floor(value×候補数) 番目が撃つ", () => {
    const seen = new Set();
    // 小さい seed が続くと value がほぼ同じになるので、間隔を空けた seed を使う
    for (let i = 0; i < 60; i++) {
      const seed = (i * 2654435761) % 2 ** 32;
      const r = refNext(seed);
      const c = candidates[Math.floor(r.value * candidates.length)];
      seen.add(c.x);
      const n = step(makeState({ tick: 5, seed, enemies: enemies() }), NONE);
      assert.deepEqual(n.enemyShots, [{ x: c.x, y: c.y + 1 }], `seed=${seed}`);
      assert.equal(n.seed, r.seed, `seed=${seed}`);
    }
    assert.equal(seen.size, 3); // 3つの候補がすべて選ばれる seed を含む
  });

  test("6 の倍数でない tick では撃たず、乱数も使わない", () => {
    const n = step(makeState({ tick: 4, seed: 99, enemies: enemies() }), NONE);
    assert.deepEqual(n.enemyShots, []);
    assert.equal(n.seed, 99);
  });

  test("敵の弾が3発あれば撃たず、乱数も使わない", () => {
    const shots = [{ x: 0, y: 6 }, { x: 0, y: 7 }, { x: 0, y: 8 }];
    const n = step(makeState({ tick: 5, seed: 99, enemies: enemies(), enemyShots: shots }), NONE);
    assert.deepEqual(sortXY(n.enemyShots), [{ x: 0, y: 7 }, { x: 0, y: 8 }, { x: 0, y: 9 }]);
    assert.equal(n.seed, 99);
  });

  test("敵の弾が2発なら撃って3発になる", () => {
    const shots = [{ x: 0, y: 6 }, { x: 0, y: 7 }];
    const n = step(makeState({ tick: 5, seed: 99, enemies: enemies(), enemyShots: shots }), NONE);
    assert.equal(n.enemyShots.length, 3);
    assert.equal(n.seed, refNext(99).seed);
  });

  test("画面外に出て減った弾の数で判定する（移動のあとに撃つ）", () => {
    const shots = [{ x: 0, y: 6 }, { x: 0, y: 7 }, { x: 0, y: PLAYER_ROW }];
    const n = step(makeState({ tick: 5, seed: 99, enemies: enemies(), enemyShots: shots }), NONE);
    assert.equal(n.enemyShots.length, 3);
    assert.equal(n.seed, refNext(99).seed);
  });

  test("敵が0体なら撃たず、乱数も使わない", () => {
    const n = step(makeState({ tick: 5, seed: 99, enemies: [] }), NONE);
    assert.equal(n.seed, 99);
  });

  test("tick 150 では UFO が先に乱数を使い、射撃は次の乱数を使う", () => {
    const seed = 2024;
    const r1 = refNext(seed);
    const r2 = refNext(r1.seed);
    const n = step(makeState({ tick: 149, seed, enemies: enemies() }), NONE);
    assert.deepEqual(n.ufo, r1.value < 0.5 ? { x: 0, dir: 1 } : { x: WIDTH - 1, dir: -1 });
    const c = candidates[Math.floor(r2.value * candidates.length)];
    assert.deepEqual(n.enemyShots, [{ x: c.x, y: c.y + 1 }]);
    assert.equal(n.seed, r2.seed);
  });

  test("隊列の移動のあとの位置から撃つ", () => {
    // wave 2 は interval 6 なので tick 6 で移動と射撃が同時に起きる
    const n = step(makeState({ wave: 2, tick: 5, seed: 5, enemies: [{ x: 3, y: 4, hp: 2 }] }), NONE);
    assert.deepEqual(n.enemies, [{ x: 4, y: 4, hp: 2 }]);
    assert.deepEqual(n.enemyShots, [{ x: 4, y: 5 }]);
  });
});

// ---------- 4.4-8 当たり判定 ----------

describe("4.4-8 当たり判定", () => {
  test("8.1 自機の弾と敵の弾が同じマスなら両方消える", () => {
    const n = step(makeState({ playerShot: { x: 3, y: 8 }, enemyShots: [{ x: 3, y: 6 }, { x: 0, y: 2 }] }), NONE);
    assert.equal(n.playerShot, null);
    assert.deepEqual(n.enemyShots, [{ x: 0, y: 3 }]);
  });

  test("8.1 すれ違いは当たらない", () => {
    const n = step(makeState({ playerShot: { x: 3, y: 7 }, enemyShots: [{ x: 3, y: 6 }] }), NONE);
    assert.deepEqual(n.playerShot, { x: 3, y: 6 });
    assert.deepEqual(n.enemyShots, [{ x: 3, y: 7 }]);
  });

  test("8.1 発射したばかりの弾も敵の弾と相殺する", () => {
    const n = step(makeState({ enemyShots: [{ x: 6, y: 12 }] }), { fire: true });
    assert.equal(n.playerShot, null);
    assert.deepEqual(n.enemyShots, []);
    assert.equal(n.lives, 3);
  });

  test("8.2 自機の弾と UFO が同じマスなら両方消えて 50 点、イベント ufo", () => {
    const n = step(makeState({ score: 30, ufo: { x: 4, dir: 1 }, playerShot: { x: 4, y: 1 } }), NONE);
    assert.equal(n.ufo, null);
    assert.equal(n.playerShot, null);
    assert.equal(n.score, 80);
    assert.deepEqual(types(n), ["ufo"]);
  });

  test("8.2 UFO が動いた先で当たる", () => {
    const n = step(makeState({ tick: 1, ufo: { x: 3, dir: 1 }, playerShot: { x: 4, y: 1 } }), NONE);
    assert.equal(n.ufo, null);
    assert.equal(n.score, 50);
    assert.deepEqual(types(n), ["ufo"]);
  });

  test("8.2 違う列の UFO には当たらない", () => {
    const n = step(makeState({ ufo: { x: 5, dir: 1 }, playerShot: { x: 4, y: 1 } }), NONE);
    assert.deepEqual(n.ufo, { x: 5, dir: 1 });
    assert.deepEqual(n.playerShot, { x: 4, y: 0 });
    assert.equal(n.score, 0);
  });

  test("8.3 只（hp 2）に当てると口（hp 1）になり 10 点、イベント crack", () => {
    const n = step(makeState({
      score: 5,
      enemies: [{ x: 3, y: 5, hp: 2 }, { x: 12, y: 1, hp: 2 }],
      playerShot: { x: 3, y: 6 },
    }), NONE);
    assert.equal(n.playerShot, null);
    assert.deepEqual(sortXY(n.enemies), [{ x: 3, y: 5, hp: 1 }, { x: 12, y: 1, hp: 2 }]);
    assert.equal(n.score, 15);
    assert.deepEqual(types(n), ["crack"]);
  });

  test("8.3 口（hp 1）に当てると消えて 20 点、イベント destroy", () => {
    const n = step(makeState({
      score: 5,
      enemies: [{ x: 3, y: 5, hp: 1 }, { x: 12, y: 1, hp: 2 }],
      playerShot: { x: 3, y: 6 },
    }), NONE);
    assert.equal(n.playerShot, null);
    assert.deepEqual(n.enemies, [{ x: 12, y: 1, hp: 2 }]);
    assert.equal(n.score, 25);
    assert.deepEqual(types(n), ["destroy"]);
  });

  test("8.3 隊列が動いた先で当たる", () => {
    const n = step(makeState({
      tick: 7,
      enemies: [{ x: 3, y: 5, hp: 2 }, { x: 8, y: 1, hp: 2 }],
      playerShot: { x: 4, y: 6 },
    }), NONE);
    assert.equal(n.playerShot, null);
    assert.deepEqual(sortXY(n.enemies), [{ x: 4, y: 5, hp: 1 }, { x: 9, y: 1, hp: 2 }]);
    assert.deepEqual(types(n), ["crack"]);
  });

  test("8.3 只は2発で消える（合計 30 点）", () => {
    let s = makeState({
      enemies: [{ x: 3, y: 5, hp: 2 }, { x: 12, y: 1, hp: 2 }],
      playerShot: { x: 3, y: 6 },
    });
    s = step(s, NONE);
    assert.deepEqual(types(s), ["crack"]);
    s = step({ ...s, playerShot: { x: 3, y: 6 } }, NONE);
    assert.deepEqual(types(s), ["destroy"]);
    assert.equal(s.score, 30);
    assert.deepEqual(s.enemies, [{ x: 12, y: 1, hp: 2 }]);
  });

  test("8.3 同じ列でも別のマスの敵には当たらない", () => {
    const n = step(makeState({
      enemies: [{ x: 3, y: 3, hp: 2 }],
      playerShot: { x: 3, y: 6 },
    }), NONE);
    assert.deepEqual(n.playerShot, { x: 3, y: 5 });
    assert.deepEqual(n.enemies, [{ x: 3, y: 3, hp: 2 }]);
    assert.deepEqual(n.events, []);
  });

  test("8.4 自機の弾は防壁をすり抜け、防壁は壊れない", () => {
    let s = step(makeState({ playerShot: { x: 2, y: SHIELD_ROW + 1 } }), NONE);
    assert.deepEqual(s.playerShot, { x: 2, y: SHIELD_ROW });
    assert.deepEqual(sortX(s.shields), [{ x: 2, hp: 3 }, { x: 6, hp: 3 }, { x: 10, hp: 3 }]);
    assert.deepEqual(s.events, []);
    s = step(s, NONE);
    assert.deepEqual(s.playerShot, { x: 2, y: SHIELD_ROW - 1 });
    assert.ok(s.shields.every((sh) => sh.hp === 3));
  });

  test("8.5 敵の弾が防壁に当たると弾が消え hp-1、イベント shield", () => {
    const n = step(makeState({ enemyShots: [{ x: 2, y: SHIELD_ROW - 1 }] }), NONE);
    assert.deepEqual(n.enemyShots, []);
    assert.deepEqual(sortX(n.shields), [{ x: 2, hp: 2 }, { x: 6, hp: 3 }, { x: 10, hp: 3 }]);
    assert.deepEqual(types(n), ["shield"]);
  });

  test("8.5 hp 1 の防壁は当たると消える", () => {
    const n = step(makeState({
      shields: [{ x: 2, hp: 1 }, { x: 6, hp: 2 }, { x: 10, hp: 3 }],
      enemyShots: [{ x: 2, y: SHIELD_ROW - 1 }, { x: 6, y: SHIELD_ROW - 1 }],
    }), NONE);
    assert.deepEqual(n.enemyShots, []);
    assert.deepEqual(sortX(n.shields), [{ x: 6, hp: 1 }, { x: 10, hp: 3 }]);
    assert.equal(countType(n, "shield"), 2);
  });

  test("8.5 防壁のない列では敵の弾は通り抜ける", () => {
    const n = step(makeState({ enemyShots: [{ x: 3, y: SHIELD_ROW - 1 }] }), NONE);
    assert.deepEqual(n.enemyShots, [{ x: 3, y: SHIELD_ROW }]);
    assert.ok(n.shields.every((sh) => sh.hp === 3));
  });

  test("8.1 は 8.5 より先: 防壁のマスで弾同士が相殺したら防壁は無傷", () => {
    const n = step(makeState({
      playerShot: { x: 2, y: SHIELD_ROW + 1 },
      enemyShots: [{ x: 2, y: SHIELD_ROW - 1 }],
    }), NONE);
    assert.equal(n.playerShot, null);
    assert.deepEqual(n.enemyShots, []);
    assert.ok(n.shields.every((sh) => sh.hp === 3));
    assert.equal(countType(n, "shield"), 0);
  });

  test("8.6 敵の弾が自機に当たると残機-1、敵の弾をすべて消す、イベント hit", () => {
    const n = step(makeState({
      enemyShots: [{ x: 6, y: PLAYER_ROW - 1 }, { x: 0, y: 3 }, { x: 4, y: 8 }],
    }), NONE);
    assert.equal(n.lives, 2);
    assert.deepEqual(n.enemyShots, []);
    assert.equal(n.status, "playing");
    assert.deepEqual(types(n), ["hit"]);
  });

  test("8.6 自機が動いた先で当たる", () => {
    const n = step(makeState({ enemyShots: [{ x: 5, y: PLAYER_ROW - 1 }] }), { left: true });
    assert.equal(n.player.x, 5);
    assert.equal(n.lives, 2);
    assert.deepEqual(types(n), ["hit"]);
  });

  test("8.6 よければ当たらない", () => {
    const n = step(makeState({ enemyShots: [{ x: 6, y: PLAYER_ROW - 1 }] }), { right: true });
    assert.equal(n.player.x, 7);
    assert.equal(n.lives, 3);
    assert.deepEqual(n.enemyShots, [{ x: 6, y: PLAYER_ROW }]);
    assert.deepEqual(n.events, []);
  });

  test("8.6 残機が 0 になると gameover（イベント hit と gameover）", () => {
    const n = step(makeState({ lives: 1, enemyShots: [{ x: 6, y: PLAYER_ROW - 1 }] }), NONE);
    assert.equal(n.lives, 0);
    assert.equal(n.status, "gameover");
    assert.equal(countType(n, "hit"), 1);
    assert.equal(countType(n, "gameover"), 1);
    assert.equal(n.tick, 1);
    // その後は何も変わらない
    const m = step(n, { left: true, fire: true });
    assert.deepEqual(m, { ...n, events: [] });
  });

  test("8.7 敵と防壁が同じマスなら防壁が消え、敵は残る", () => {
    const n = step(makeState({
      tick: 7,
      enemies: [{ x: 1, y: SHIELD_ROW, hp: 2 }],
    }), NONE);
    assert.deepEqual(n.enemies, [{ x: 2, y: SHIELD_ROW, hp: 2 }]);
    assert.deepEqual(sortX(n.shields), [{ x: 6, hp: 3 }, { x: 10, hp: 3 }]);
    assert.equal(n.status, "playing");
  });

  test("8.7 hp に関係なく防壁は消える", () => {
    const n = step(makeState({
      enemies: [{ x: 10, y: SHIELD_ROW, hp: 1 }],
      shields: [{ x: 10, hp: 3 }],
    }), NONE);
    assert.deepEqual(n.shields, []);
    assert.deepEqual(n.enemies, [{ x: 10, y: SHIELD_ROW, hp: 1 }]);
  });

  test("8.1 は 8.3 より先: 敵のマスで弾同士が相殺したら敵は無傷", () => {
    const n = step({
      ...createGame(),
      enemies: [{ x: 3, y: 5, hp: 2 }],
      playerShot: { x: 3, y: 6 },
      enemyShots: [{ x: 3, y: 4 }],
    }, {});
    assert.equal(n.playerShot, null);
    assert.deepEqual(n.enemyShots, []);
    assert.deepEqual(n.enemies, [{ x: 3, y: 5, hp: 2 }]);
    assert.equal(n.score, 0);
    assert.deepEqual(n.events, []);
  });

  test("その step で撃った敵の弾も当たり判定される（防壁の真上の敵が撃つ）", () => {
    const n = step({
      ...createGame(),
      tick: 5,
      enemies: [{ x: 3, y: 10, hp: 2 }],
      shields: [{ x: 3, hp: 3 }],
    }, {});
    assert.deepEqual(n.enemyShots, []);
    assert.deepEqual(n.shields, [{ x: 3, hp: 2 }]);
    assert.equal(countType(n, "shield"), 1);
  });

  test("8.6 敵の弾が2発同時に自機に当たっても残機の減少は1", () => {
    const n = step({
      ...createGame(),
      enemyShots: [{ x: 6, y: 13 }, { x: 6, y: 13 }],
    }, {});
    assert.equal(n.lives, 2);
    assert.deepEqual(n.enemyShots, []);
    assert.equal(countType(n, "hit"), 1);
  });
});

// ---------- 4.4-9 終了と次の面 ----------

describe("4.4-9 終了と次の面", () => {
  test("敵が PLAYER_ROW に達したら gameover", () => {
    const n = step(makeState({
      tick: 7,
      dir: 1,
      enemies: [{ x: 12, y: PLAYER_ROW - 1, hp: 2 }],
    }), NONE);
    assert.deepEqual(n.enemies, [{ x: 12, y: PLAYER_ROW, hp: 2 }]);
    assert.equal(n.status, "gameover");
    assert.deepEqual(types(n), ["gameover"]);
    assert.equal(n.lives, 3);
  });

  test("PLAYER_ROW の1つ上なら gameover にならない", () => {
    const n = step(makeState({ enemies: [{ x: 12, y: PLAYER_ROW - 1, hp: 2 }] }), NONE);
    assert.equal(n.status, "playing");
    assert.deepEqual(n.events, []);
  });

  test("被弾と敵の到達が同じ step でも gameover イベントは1つ", () => {
    const n = step(makeState({
      lives: 1,
      enemies: [{ x: 12, y: PLAYER_ROW, hp: 2 }],
      enemyShots: [{ x: 6, y: PLAYER_ROW - 1 }],
    }), NONE);
    assert.equal(n.status, "gameover");
    assert.equal(countType(n, "gameover"), 1);
    assert.equal(countType(n, "hit"), 1);
  });

  test("最後の敵を倒すと次の面（隊列・dir を初期化し弾と UFO を消す。他はそのまま）", () => {
    const shields = [{ x: 2, hp: 1 }, { x: 10, hp: 2 }];
    const n = step(makeState({
      wave: 1,
      score: 100,
      lives: 2,
      dir: -1,
      player: { x: 4 },
      shields,
      enemies: [{ x: 3, y: 5, hp: 1 }],
      playerShot: { x: 3, y: 6 },
      enemyShots: [{ x: 0, y: 3 }, { x: 8, y: 7 }],
      ufo: { x: 9, dir: -1 },
    }), NONE);
    assert.equal(n.status, "playing");
    assert.equal(n.wave, 2);
    assert.deepEqual(sortXY(n.enemies), sortXY(initialEnemies()));
    assert.equal(n.dir, 1);
    assert.equal(n.playerShot, null);
    assert.deepEqual(n.enemyShots, []);
    assert.equal(n.ufo, null);
    assert.deepEqual(sortX(n.shields), shields);
    assert.equal(n.score, 120);
    assert.equal(n.lives, 2);
    assert.deepEqual(n.player, { x: 4 });
    assert.equal(n.tick, 1);
    assert.equal(countType(n, "destroy"), 1);
    assert.equal(countType(n, "wave"), 1);
  });

  test("敵が0体の state を step すると次の面になる", () => {
    const n = step(makeState({ wave: 3, enemies: [] }), NONE);
    assert.equal(n.wave, 4);
    assert.deepEqual(sortXY(n.enemies), sortXY(initialEnemies()));
    assert.deepEqual(types(n), ["wave"]);
  });

  test("最後の敵を倒した step で gameover になったら次の面にならない", () => {
    const n = step(makeState({
      lives: 1,
      enemies: [{ x: 3, y: 5, hp: 1 }],
      playerShot: { x: 3, y: 6 },
      enemyShots: [{ x: 6, y: PLAYER_ROW - 1 }],
    }), NONE);
    assert.equal(n.status, "gameover");
    assert.equal(n.wave, 1);
    assert.deepEqual(n.enemies, []);
    assert.equal(countType(n, "wave"), 0);
    assert.equal(countType(n, "destroy"), 1);
    assert.equal(countType(n, "gameover"), 1);
  });

  test("次の面では隊列が interval 6 で動く", () => {
    let s = step(makeState({ enemies: [] }), NONE); // tick 1, wave 2
    assert.equal(s.wave, 2);
    while (s.tick < 5) s = step(s, NONE);
    assert.deepEqual(sortXY(s.enemies), sortXY(initialEnemies()));
    s = step(s, NONE); // tick 6
    assert.deepEqual(
      sortXY(s.enemies),
      sortXY(initialEnemies().map((e) => ({ ...e, x: e.x + 1 }))),
    );
  });
});

// ---------- 4.5 toGrid ----------

describe("4.5 toGrid", () => {
  const E = GLYPHS.empty;

  function expectCells(grid, cells) {
    const want = Array.from({ length: HEIGHT }, () => Array(WIDTH).fill(E));
    for (const [x, y, ch] of cells) want[y][x] = ch;
    assert.deepEqual(grid.map((row) => [...row]), want);
  }

  test("HEIGHT 行 × WIDTH 列の1文字の文字列", () => {
    const g = toGrid(createGame());
    assert.equal(g.length, HEIGHT);
    for (const row of g) {
      assert.equal(row.length, WIDTH);
      for (const c of row) {
        assert.equal(typeof c, "string");
        assert.equal([...c].length, 1);
      }
    }
  });

  test("初期状態の画面", () => {
    const cells = [[6, PLAYER_ROW, "凸"]];
    for (const e of initialEnemies()) cells.push([e.x, e.y, "只"]);
    for (const x of [2, 6, 10]) cells.push([x, SHIELD_ROW, "凹"]);
    expectCells(toGrid(createGame()), cells);
  });

  test("各要素の字（口・皿・丨・丶・凵・一）", () => {
    const s = makeState({
      player: { x: 0 },
      enemies: [{ x: 3, y: 4, hp: 1 }, { x: 5, y: 4, hp: 2 }],
      ufo: { x: 7, dir: 1 },
      playerShot: { x: 8, y: 9 },
      enemyShots: [{ x: 9, y: 7 }, { x: 1, y: 12 }],
      shields: [{ x: 2, hp: 3 }, { x: 6, hp: 2 }, { x: 10, hp: 1 }],
    });
    expectCells(toGrid(s), [
      [0, PLAYER_ROW, "凸"],
      [3, 4, "口"],
      [5, 4, "只"],
      [7, 0, "皿"],
      [8, 9, "丨"],
      [9, 7, "丶"],
      [1, 12, "丶"],
      [2, SHIELD_ROW, "凹"],
      [6, SHIELD_ROW, "凵"],
      [10, SHIELD_ROW, "一"],
    ]);
  });

  test("重なりの優先順位: 自機 > 敵 > UFO > 自機の弾 > 敵の弾 > 防壁", () => {
    const s = makeState({
      player: { x: 6 },
      enemies: [
        { x: 6, y: PLAYER_ROW, hp: 2 }, // 自機と重なる
        { x: 1, y: 0, hp: 1 },          // UFO と重なる
        { x: 2, y: SHIELD_ROW, hp: 2 }, // 防壁と重なる
        { x: 4, y: 6, hp: 2 },          // 自機の弾と重なる
      ],
      ufo: { x: 1, dir: 1 },
      playerShot: { x: 4, y: 6 },
      enemyShots: [{ x: 6, y: PLAYER_ROW }, { x: 10, y: SHIELD_ROW }],
      shields: [{ x: 2, hp: 3 }, { x: 6, hp: 3 }, { x: 10, hp: 2 }],
    });
    expectCells(toGrid(s), [
      [6, PLAYER_ROW, "凸"],
      [1, 0, "口"],
      [2, SHIELD_ROW, "只"],
      [4, 6, "只"],
      [10, SHIELD_ROW, "丶"],
      [6, SHIELD_ROW, "凹"],
    ]);
  });

  test("UFO > 自機の弾 > 敵の弾 > 防壁", () => {
    const s = makeState({
      enemies: [{ x: 12, y: 1, hp: 2 }],
      ufo: { x: 3, dir: -1 },
      playerShot: { x: 3, y: 0 },
      enemyShots: [{ x: 6, y: SHIELD_ROW }],
    });
    // 自機の弾と敵の弾
    const t = makeState({
      enemies: [{ x: 12, y: 1, hp: 2 }],
      playerShot: { x: 2, y: SHIELD_ROW },
      enemyShots: [{ x: 2, y: SHIELD_ROW }],
    });
    const g = toGrid(s);
    assert.equal(g[0][3], "皿");
    assert.equal(g[SHIELD_ROW][6], "丶");
    assert.equal(toGrid(t)[SHIELD_ROW][2], "丨");
    // 自機の弾と防壁（すり抜け中）
    const u = makeState({ playerShot: { x: 10, y: SHIELD_ROW } });
    assert.equal(toGrid(u)[SHIELD_ROW][10], "丨");
  });

  test("state を変更しない", () => {
    const s = makeState({ playerShot: { x: 3, y: 3 }, ufo: { x: 2, dir: 1 } });
    const before = clone(s);
    toGrid(s);
    assert.deepEqual(s, before);
  });
});

// ---------- 6・7 決定性と不変条件 ----------

describe("6・7 決定性と不変条件", () => {
  // 入力の列（i から決まる）
  const inputAt = (i) => ({
    left: i % 7 < 2,
    right: i % 11 > 7,
    fire: i % 3 === 0,
  });
  const EVENT_TYPES = new Set(["crack", "destroy", "ufo", "shield", "hit", "gameover", "wave"]);

  function run(seed, n) {
    const out = [];
    let s = createGame({ seed });
    for (let i = 0; i < n; i++) {
      s = step(s, inputAt(i));
      out.push(s);
    }
    return out;
  }

  test("同じ seed と同じ入力の列からは同じ state の列になる", () => {
    const a = run(42, 600);
    const b = run(42, 600);
    assert.deepEqual(a, b);
  });

  test("長く遊んでも規則の不変条件を守る（state 不変・JSON・範囲・イベントの型）", () => {
    for (const seed of [1, 99, 2 ** 32 - 1]) {
      let s = createGame({ seed });
      for (let i = 0; i < 800; i++) {
        const before = clone(s);
        const n = step(s, inputAt(i + seed));
        assert.deepEqual(s, before, "引数の state を変更しない");
        assert.deepEqual(clone(n), n, "JSON に変換できる");
        if (s.status === "playing") assert.equal(n.tick, s.tick + 1);
        else assert.equal(n.tick, s.tick);
        assert.ok(n.player.x >= 0 && n.player.x < WIDTH);
        assert.ok(n.enemyShots.length <= 3);
        assert.ok(n.playerShot === null || (typeof n.playerShot.x === "number" && typeof n.playerShot.y === "number"));
        assert.ok(Number.isInteger(n.seed) && n.seed >= 0 && n.seed < 2 ** 32);
        for (const e of n.enemies) assert.ok(e.hp === 1 || e.hp === 2);
        for (const sh of n.shields) assert.ok(sh.hp >= 1 && sh.hp <= 3);
        for (const ev of n.events) assert.ok(EVENT_TYPES.has(ev.type), ev.type);
        assert.ok(n.score >= s.score);
        assert.ok(n.lives <= s.lives && n.lives >= 0);
        s = n;
      }
    }
  });
});
