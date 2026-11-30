export const WIDTH = 13, HEIGHT = 15, SHIELD_ROW = 11, PLAYER_ROW = 14;

export const GLYPHS = {
  player: "凸", enemy2: "只", enemy1: "口", ufo: "皿",
  playerShot: "丨", enemyShot: "丶",
  shield3: "凹", shield2: "凵", shield1: "一", empty: "　",
};

function initialEnemies() {
  return [2, 3, 4].flatMap(y =>
    [2, 4, 6, 8, 10].map(x => ({ x, y, hp: 2 })));
}

export function createGame(options = {}) {
  const seed = options.seed === undefined ? 1 : options.seed;
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32) {
    throw new RangeError("seed must be an integer in [0, 2^32)");
  }
  return {
    status: "playing", tick: 0, wave: 1, score: 0, lives: 3, seed, dir: 1,
    player: { x: 6 }, enemies: initialEnemies(),
    shields: [2, 6, 10].map(x => ({ x, hp: 3 })),
    ufo: null, playerShot: null, enemyShots: [], events: [],
  };
}

export function nextRandom(seed) {
  const next = (1664525 * seed + 1013904223) >>> 0;
  return { value: next / 2 ** 32, seed: next };
}

export function step(state, input) {
  const s = {
    ...state,
    player: { ...state.player },
    enemies: state.enemies.map(enemy => ({ ...enemy })),
    shields: state.shields.map(shield => ({ ...shield })),
    ufo: state.ufo && { ...state.ufo },
    playerShot: state.playerShot && { ...state.playerShot },
    enemyShots: state.enemyShots.map(shot => ({ ...shot })),
    events: [],
  };
  if (s.status === "gameover") return s;

  const event = type => s.events.push({ type });
  const random = () => {
    const result = nextRandom(s.seed);
    s.seed = result.seed;
    return result.value;
  };
  const sameCell = (a, b) => a.x === b.x && a.y === b.y;

  s.tick += 1;
  if (s.playerShot && --s.playerShot.y < 0) s.playerShot = null;
  s.enemyShots = s.enemyShots.filter(shot => ++shot.y <= PLAYER_ROW);

  const left = Boolean(input?.left), right = Boolean(input?.right);
  if (left !== right) {
    s.player.x = Math.max(0, Math.min(WIDTH - 1, s.player.x + (left ? -1 : 1)));
  }
  if (Boolean(input?.fire) && !s.playerShot) {
    s.playerShot = { x: s.player.x, y: PLAYER_ROW - 1 };
  }

  const interval = Math.max(2, 8 - (s.wave - 1) * 2);
  if (s.tick % interval === 0) {
    if (s.enemies.some(enemy => enemy.x + s.dir < 0 || enemy.x + s.dir >= WIDTH)) {
      for (const enemy of s.enemies) enemy.y += 1;
      s.dir = -s.dir;
    } else {
      for (const enemy of s.enemies) enemy.x += s.dir;
    }
  }

  if (!s.ufo) {
    if (s.tick % 50 === 0) {
      s.ufo = random() < 0.5 ? { x: 0, dir: 1 } : { x: WIDTH - 1, dir: -1 };
    }
  } else if (s.tick % 2 === 0) {
    s.ufo.x += s.ufo.dir;
    if (s.ufo.x < 0 || s.ufo.x >= WIDTH) s.ufo = null;
  }

  if (s.tick % 6 === 0 && s.enemies.length > 0 && s.enemyShots.length < 3) {
    const columns = Array(WIDTH).fill(null);
    for (const enemy of s.enemies) {
      if (!columns[enemy.x] || enemy.y > columns[enemy.x].y) columns[enemy.x] = enemy;
    }
    const candidates = columns.filter(Boolean);
    const enemy = candidates[Math.floor(random() * candidates.length)];
    s.enemyShots.push({ x: enemy.x, y: enemy.y + 1 });
  }

  if (s.playerShot) {
    const index = s.enemyShots.findIndex(shot => sameCell(shot, s.playerShot));
    if (index !== -1) {
      s.enemyShots.splice(index, 1);
      s.playerShot = null;
    }
  }
  if (s.playerShot && s.ufo && s.playerShot.y === 0 && s.playerShot.x === s.ufo.x) {
    s.playerShot = null;
    s.ufo = null;
    s.score += 50;
    event("ufo");
  }
  if (s.playerShot) {
    const index = s.enemies.findIndex(enemy => sameCell(enemy, s.playerShot));
    if (index !== -1) {
      s.playerShot = null;
      const enemy = s.enemies[index];
      enemy.hp -= 1;
      if (enemy.hp === 0) {
        s.enemies.splice(index, 1);
        s.score += 20;
        event("destroy");
      } else {
        s.score += 10;
        event("crack");
      }
    }
  }

  // Player shots pass through shields; only enemy shots damage them.
  s.enemyShots = s.enemyShots.filter(shot => {
    const index = s.shields.findIndex(shield => shot.y === SHIELD_ROW && shield.x === shot.x);
    if (index === -1) return true;
    if (--s.shields[index].hp === 0) s.shields.splice(index, 1);
    event("shield");
    return false;
  });
  if (s.enemyShots.some(shot => shot.y === PLAYER_ROW && shot.x === s.player.x)) {
    s.lives -= 1;
    s.enemyShots = [];
    event("hit");
    if (s.lives === 0) {
      s.status = "gameover";
      event("gameover");
    }
  }
  s.shields = s.shields.filter(shield =>
    !s.enemies.some(enemy => enemy.y === SHIELD_ROW && enemy.x === shield.x));

  if (s.status !== "gameover" && s.enemies.some(enemy => enemy.y >= PLAYER_ROW)) {
    s.status = "gameover";
    event("gameover");
  }
  if (s.status === "playing" && s.enemies.length === 0) {
    s.wave += 1;
    s.enemies = initialEnemies();
    s.dir = 1;
    s.playerShot = null;
    s.enemyShots = [];
    s.ufo = null;
    event("wave");
  }
  return s;
}

export function toGrid(state) {
  const grid = Array.from({ length: HEIGHT }, () => Array(WIDTH).fill(GLYPHS.empty));
  const put = (x, y, glyph) => {
    if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT) grid[y][x] = glyph;
  };
  for (const shield of state.shields) put(shield.x, SHIELD_ROW, GLYPHS[`shield${shield.hp}`]);
  for (const shot of state.enemyShots) put(shot.x, shot.y, GLYPHS.enemyShot);
  if (state.playerShot) put(state.playerShot.x, state.playerShot.y, GLYPHS.playerShot);
  if (state.ufo) put(state.ufo.x, 0, GLYPHS.ufo);
  for (const enemy of state.enemies) put(enemy.x, enemy.y, GLYPHS[`enemy${enemy.hp}`]);
  put(state.player.x, PLAYER_ROW, GLYPHS.player);
  return grid;
}
