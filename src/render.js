import { createGame, step, toGrid, GLYPHS, WIDTH, HEIGHT } from "./game.js";

const TICK_MS = 100;
const SEED_MOD = 2 ** 32;
const STYLE_ID = "totsugeki-render-style";

const GLYPH_KIND = new Map([
  [GLYPHS.player, "player"],
  [GLYPHS.enemy2, "enemy2"],
  [GLYPHS.enemy1, "enemy1"],
  [GLYPHS.ufo, "ufo"],
  [GLYPHS.playerShot, "player-shot"],
  [GLYPHS.enemyShot, "enemy-shot"],
  [GLYPHS.shield3, "shield3"],
  [GLYPHS.shield2, "shield2"],
  [GLYPHS.shield1, "shield1"],
  [GLYPHS.empty, "empty"],
]);

const STYLES = `
.tg-root {
  --tg-cell-size: clamp(1.6rem, 4.2vmin, 2.3rem);
  --tg-font-size: calc(var(--tg-cell-size) * 0.72);
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  font-family: "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic", "Meiryo", "MS Gothic", monospace;
  color: #222222;
  user-select: none;
}

.tg-hud {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 1rem;
  padding: 0.5rem 0.85rem;
  box-sizing: border-box;
  background: #ffffff;
  border: 1px solid #f4b183;
  border-radius: 6px;
}

.tg-stat {
  display: inline-flex;
  align-items: baseline;
  gap: 0.4rem;
}

.tg-label {
  font-size: 0.85rem;
  color: #6b6b6b;
}

.tg-value {
  font-size: 1.15rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #222222;
}

.tg-stage {
  --tg-column-gap: calc(var(--tg-cell-size) * 0.3);
  position: relative;
  padding-inline: var(--tg-column-gap);
  background: #ffffff;
  border: 6px double #ec9a5f;
}

.tg-grid {
  display: grid;
  column-gap: var(--tg-column-gap);
  line-height: 1;
}

.tg-cell {
  width: var(--tg-cell-size);
  height: var(--tg-cell-size);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--tg-font-size);
  box-sizing: border-box;
  border-inline: 1px solid #f4b183;
}

.tg-cell:not(:nth-last-child(-n + ${WIDTH})) {
  border-bottom: 1px solid #f4b183;
}

.tg-cell[data-kind="player"],
.tg-cell[data-kind="ufo"],
.tg-cell[data-kind="player-shot"],
.tg-cell[data-kind="enemy-shot"] {
  font-weight: 700;
}

.tg-cell[data-kind="empty"] {
  color: transparent;
}

.tg-gameover,
.tg-pause {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  background: rgba(255, 255, 255, 0.85);
  text-align: center;
}

.tg-gameover[hidden],
.tg-pause[hidden] {
  display: none;
}

.tg-gameover-title,
.tg-pause-title {
  font-size: 1.75rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: #222222;
}

.tg-gameover-sub,
.tg-pause-sub {
  font-size: 0.95rem;
  color: #6b6b6b;
}

.tg-help {
  font-size: 0.85rem;
  color: #6b6b6b;
  text-align: center;
}
`;

function ensureStyles(doc) {
  if (!doc.head || doc.getElementById(STYLE_ID)) {
    return;
  }
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = STYLES;
  doc.head.appendChild(style);
}

function makeSeed() {
  return Date.now() % SEED_MOD;
}

function classifyByKey(key) {
  switch (key) {
    case "ArrowLeft":
      return { action: "left", token: "ArrowLeft", prevent: true };
    case "a":
    case "A":
      return { action: "left", token: "KeyA", prevent: false };
    case "ArrowRight":
      return { action: "right", token: "ArrowRight", prevent: true };
    case "d":
    case "D":
      return { action: "right", token: "KeyD", prevent: false };
    case " ":
    case "Spacebar":
      return { action: "fire", token: "Space", prevent: true };
    case "r":
    case "R":
      return { action: "restart", token: "KeyR", prevent: false };
    case "p":
    case "P":
      return { action: "pause", token: "KeyP", prevent: false };
    default:
      return null;
  }
}

function classifyByCode(code) {
  switch (code) {
    case "ArrowLeft":
      return { action: "left", token: "ArrowLeft", prevent: true };
    case "KeyA":
      return { action: "left", token: "KeyA", prevent: false };
    case "ArrowRight":
      return { action: "right", token: "ArrowRight", prevent: true };
    case "KeyD":
      return { action: "right", token: "KeyD", prevent: false };
    case "Space":
      return { action: "fire", token: "Space", prevent: true };
    case "KeyR":
      return { action: "restart", token: "KeyR", prevent: false };
    case "KeyP":
      return { action: "pause", token: "KeyP", prevent: false };
    default:
      return null;
  }
}

function classifyKey(event) {
  return classifyByKey(event.key) ?? classifyByCode(event.code);
}

function createStatElement(doc, labelText, field) {
  const stat = doc.createElement("div");
  stat.className = "tg-stat";

  const label = doc.createElement("span");
  label.className = "tg-label";
  label.textContent = labelText;

  const value = doc.createElement("span");
  value.className = "tg-value";
  value.dataset.field = field;

  stat.append(label, value);
  return { stat, value };
}

export function start(rootElement) {
  if (!rootElement) {
    throw new TypeError("start(rootElement) requires a DOM element");
  }

  const doc = rootElement.ownerDocument;
  const win = doc.defaultView ?? window;
  ensureStyles(doc);

  rootElement.textContent = "";

  const wrapper = doc.createElement("div");
  wrapper.className = "tg-root";

  const hud = doc.createElement("header");
  hud.className = "tg-hud";
  const scoreStat = createStatElement(doc, "得点", "score");
  const waveStat = createStatElement(doc, "面", "wave");
  const livesStat = createStatElement(doc, "残機", "lives");
  hud.append(scoreStat.stat, waveStat.stat, livesStat.stat);

  const stage = doc.createElement("div");
  stage.className = "tg-stage";

  const gridEl = doc.createElement("div");
  gridEl.className = "tg-grid";
  gridEl.setAttribute("role", "grid");
  gridEl.setAttribute("aria-label", "凸撃 盤面");
  gridEl.style.gridTemplateColumns = `repeat(${WIDTH}, var(--tg-cell-size))`;
  gridEl.style.gridTemplateRows = `repeat(${HEIGHT}, var(--tg-cell-size))`;

  const cells = [];
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const cell = doc.createElement("div");
      cell.className = "tg-cell";
      cell.dataset.kind = "empty";
      cell.textContent = GLYPHS.empty;
      gridEl.appendChild(cell);
      cells.push(cell);
    }
  }

  const gameoverEl = doc.createElement("div");
  gameoverEl.className = "tg-gameover";
  gameoverEl.hidden = true;

  const gameoverTitle = doc.createElement("div");
  gameoverTitle.className = "tg-gameover-title";
  gameoverTitle.textContent = "GAME OVER";

  const gameoverSub = doc.createElement("div");
  gameoverSub.className = "tg-gameover-sub";
  gameoverSub.textContent = "R キーでリトライ";

  gameoverEl.append(gameoverTitle, gameoverSub);

  const pauseEl = doc.createElement("div");
  pauseEl.className = "tg-pause";
  pauseEl.hidden = true;

  const pauseTitle = doc.createElement("div");
  pauseTitle.className = "tg-pause-title";
  pauseTitle.textContent = "PAUSED";

  const pauseSub = doc.createElement("div");
  pauseSub.className = "tg-pause-sub";
  pauseSub.textContent = "P キーで再開";

  pauseEl.append(pauseTitle, pauseSub);
  stage.append(gridEl, gameoverEl, pauseEl);

  const help = doc.createElement("footer");
  help.className = "tg-help";
  help.textContent = "← / A: 左　→ / D: 右　Space: 発射　P: 一時停止　R: リトライ";

  wrapper.append(hud, stage, help);
  rootElement.appendChild(wrapper);

  const held = {
    left: new Set(),
    right: new Set(),
    fire: new Set(),
  };
  const pressedCodes = new Map();
  const queued = { left: false, right: false, fire: false };

  function clearQueued() {
    queued.left = false;
    queued.right = false;
    queued.fire = false;
  }

  let state = createGame({ seed: makeSeed() });
  let paused = false;
  let timerId = null;

  function render() {
    scoreStat.value.textContent = String(state.score);
    waveStat.value.textContent = String(state.wave);
    livesStat.value.textContent = String(state.lives);
    gameoverEl.hidden = state.status !== "gameover";
    pauseEl.hidden = !paused;

    const grid = toGrid(state);
    for (let y = 0; y < HEIGHT; y += 1) {
      const row = grid[y];
      for (let x = 0; x < WIDTH; x += 1) {
        const ch = row ? (row[x] ?? GLYPHS.empty) : GLYPHS.empty;
        const cell = cells[y * WIDTH + x];
        if (cell.textContent !== ch) {
          cell.textContent = ch;
        }
        const kind = GLYPH_KIND.get(ch) ?? "empty";
        if (cell.dataset.kind !== kind) {
          cell.dataset.kind = kind;
        }
      }
    }
  }

  function tick() {
    if (paused) {
      return;
    }
    const input = {
      left: held.left.size > 0 || queued.left,
      right: held.right.size > 0 || queued.right,
      fire: held.fire.size > 0 || queued.fire,
    };
    clearQueued();
    state = step(state, input);
    render();
  }

  function resetTimer() {
    if (timerId !== null) {
      win.clearInterval(timerId);
    }
    timerId = win.setInterval(tick, TICK_MS);
  }

  function togglePause() {
    if (state.status === "gameover") {
      return;
    }
    paused = !paused;
    if (paused) {
      clearQueued();
    }
    render();
  }

  function restart() {
    paused = false;
    clearQueued();
    state = createGame({ seed: makeSeed() });
    render();
    resetTimer();
  }

  function clearHeldKeys() {
    held.left.clear();
    held.right.clear();
    held.fire.clear();
    pressedCodes.clear();
    clearQueued();
  }

  function getEventCode(event) {
    return typeof event.code === "string" && event.code !== "" ? event.code : null;
  }

  function releaseCode(code) {
    const prevAction = pressedCodes.get(code);
    if (prevAction) {
      held[prevAction].delete(code);
    }
  }

  function onKeyDown(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const code = getEventCode(event);
    const mapped = classifyKey(event);
    if (!mapped) {
      if (code !== null) {
        releaseCode(code);
        pressedCodes.set(code, null);
      }
      return;
    }
    if (mapped.prevent) {
      event.preventDefault();
    }
    if (mapped.action === "restart") {
      if (code !== null) {
        releaseCode(code);
        pressedCodes.set(code, null);
      }
      if (!event.repeat) {
        restart();
      }
      return;
    }
    if (mapped.action === "pause") {
      if (code !== null) {
        releaseCode(code);
        pressedCodes.set(code, null);
      }
      if (!event.repeat) {
        togglePause();
      }
      return;
    }
    const token = code ?? mapped.token;
    if (code !== null) {
      releaseCode(code);
      pressedCodes.set(code, mapped.action);
    }
    held[mapped.action].add(token);
    if (!event.repeat && !paused) {
      queued[mapped.action] = true;
    }
  }

  function onKeyUp(event) {
    const code = getEventCode(event);
    if (code !== null && pressedCodes.has(code)) {
      releaseCode(code);
      pressedCodes.delete(code);
      return;
    }
    const mapped = classifyKey(event);
    if (!mapped || mapped.action === "restart" || mapped.action === "pause") {
      return;
    }
    held[mapped.action].clear();
    for (const [pressedCode, action] of pressedCodes) {
      if (action === mapped.action) {
        pressedCodes.delete(pressedCode);
      }
    }
  }

  win.addEventListener("keydown", onKeyDown);
  win.addEventListener("keyup", onKeyUp);
  win.addEventListener("blur", clearHeldKeys);

  render();
  resetTimer();

  return function stop() {
    if (timerId !== null) {
      win.clearInterval(timerId);
      timerId = null;
    }
    win.removeEventListener("keydown", onKeyDown);
    win.removeEventListener("keyup", onKeyUp);
    win.removeEventListener("blur", clearHeldKeys);
    clearHeldKeys();
  };
}
