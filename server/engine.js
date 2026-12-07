// War Wars – czysty silnik gry (bez I/O). Wszystkie funkcje operują na obiekcie stanu.

export const DEFAULT_SETTINGS = Object.freeze({
  apIntervalMinutes: 1440,   // co ile minut każdy gracz dostaje punkt akcji
  startAt: null,             // ISO data automatycznego startu (opcjonalnie)
  maxPlayers: 12,
  boardSize: 0,              // 0 = automatycznie (liczba graczy)
  shrink: 'none',            // none | empty | edges
  placement: 'random',       // random | rowcol | even | choose
  placementMinutes: 60,      // czas na wybór pozycji (placement = choose)
  updateMode: 'dynamic',     // dynamic | turn
  killReward: 'none',        // none | point | steal
  wrap: false,               // mapa „kula” (torus) – krawędzie się łączą
  diagonal: true,            // ruch na ukos
  giftInRangeOnly: true,     // punkt można podarować tylko graczowi w zasięgu
  showGiftSender: true,      // obdarowany widzi kto dał punkt
  showAttacker: false,       // zaatakowany widzi kto go zaatakował
  gambling: false,           // kasyno: blackjack i ruletka za punkty akcji
  ghostVote: 'off',          // głosowanie poległych o dodatkowy punkt: off | percent | count
  ghostVotePercent: 50,      // percent: zwycięzca potrzebuje głosów od tylu % poległych
  ghostVoteCount: 2,         // count: zwycięzca potrzebuje co najmniej tylu głosów
  lives: 3,
  startRange: 1,
  startAP: 1,
  upgradeCost: 2,
});

const ENUMS = {
  ghostVote: ['off', 'percent', 'count'],
  shrink: ['none', 'empty', 'edges'],
  placement: ['random', 'rowcol', 'even', 'choose'],
  updateMode: ['dynamic', 'turn'],
  killReward: ['none', 'point', 'steal'],
};
const NUMS = {
  apIntervalMinutes: [1, 60 * 24 * 30],
  maxPlayers: [2, 100],
  boardSize: [0, 100],
  placementMinutes: [1, 60 * 24 * 7],
  lives: [1, 20],
  startRange: [1, 50],
  startAP: [0, 50],
  upgradeCost: [1, 50],
  ghostVotePercent: [1, 100],
  ghostVoteCount: [1, 100],
};
const BOOLS = ['wrap', 'diagonal', 'giftInRangeOnly', 'showGiftSender', 'showAttacker', 'gambling'];

export function sanitizeSettings(input = {}, base = DEFAULT_SETTINGS) {
  const s = { ...base };
  for (const [k, vals] of Object.entries(ENUMS)) if (vals.includes(input[k])) s[k] = input[k];
  for (const [k, [min, max]] of Object.entries(NUMS)) {
    if (input[k] === undefined || input[k] === null || input[k] === '') continue;
    const n = Math.round(Number(input[k]));
    if (Number.isFinite(n)) s[k] = Math.min(max, Math.max(min, n));
  }
  for (const k of BOOLS) if (typeof input[k] === 'boolean') s[k] = input[k];
  if ('startAt' in input) {
    const d = input.startAt ? new Date(input.startAt) : null;
    s.startAt = d && !isNaN(d) ? d.toISOString() : null;
  }
  return s;
}

const COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#bfef45',
  '#fabed4', '#469990', '#dcbeff', '#9a6324', '#fffac8', '#800000', '#aaffc3', '#808000', '#ffd8b1', '#000075', '#a9a9a9'];

function shuffle(arr, rnd = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- geometria ----------

export function delta(state, a, b) {
  let dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
  if (state.settings.wrap) {
    dx = Math.min(dx, state.w - dx);
    dy = Math.min(dy, state.h - dy);
  }
  return { dx, dy };
}

// „Okrąg” na siatce: dx² + dy² <= r² + r (zaokrąglony okrąg – r=1 obejmuje 8 sąsiadów)
export function inRange(state, a, b, r) {
  const { dx, dy } = delta(state, a, b);
  return dx * dx + dy * dy <= r * r + r;
}

export function isStep(state, from, to) {
  const { dx, dy } = delta(state, from, to);
  if (dx === 0 && dy === 0) return false;
  if (dx > 1 || dy > 1) return false;
  return state.settings.diagonal || dx + dy === 1;
}

function normPos(state, x, y) {
  if (state.settings.wrap) return { x: ((x % state.w) + state.w) % state.w, y: ((y % state.h) + state.h) % state.h };
  if (x < 0 || y < 0 || x >= state.w || y >= state.h) return null;
  return { x, y };
}

export function alivePlayers(state) {
  return Object.values(state.players).filter((p) => p.alive);
}

function occupant(state, x, y, exceptId) {
  return alivePlayers(state).find((p) => p.placed && p.x === x && p.y === y && p.id !== exceptId);
}

// ---------- tworzenie gry ----------

export function createGame({ id, settings, members, now = Date.now(), rnd = Math.random }) {
  const n = members.length;
  const size = settings.boardSize > 0 ? Math.max(settings.boardSize, Math.ceil(Math.sqrt(n))) : Math.max(n, 2);
  const state = {
    id,
    settings,
    w: size,
    h: size,
    status: 'running',
    tick: 0,
    startedAt: now,
    nextTickAt: now + settings.apIntervalMinutes * 60000,
    placementEndsAt: null,
    players: {},
    queue: {},
    log: [],
    winner: null,
    finishedAt: null,
  };
  members.forEach((m, i) => {
    state.players[m.id] = {
      id: m.id, name: m.name, color: COLORS[i % COLORS.length],
      x: -1, y: -1, placed: false,
      hp: settings.lives, ap: settings.startAP, range: settings.startRange,
      alive: true, eliminatedAt: null, kills: 0,
    };
    state.queue[m.id] = [];
  });

  if (settings.placement === 'choose') {
    state.status = 'placement';
    state.placementEndsAt = now + settings.placementMinutes * 60000;
    state.nextTickAt = null;
    addLog(state, null, `Gra utworzona. Wybierz pozycję startową (masz ${settings.placementMinutes} min).`, now);
  } else {
    autoPlace(state, Object.keys(state.players), settings.placement, rnd);
    addLog(state, null, 'Gra rozpoczęta! Powodzenia.', now);
  }
  return state;
}

function autoPlace(state, ids, mode, rnd) {
  const taken = new Set(alivePlayers(state).filter((p) => p.placed).map((p) => `${p.x},${p.y}`));
  const free = [];
  for (let y = 0; y < state.h; y++) for (let x = 0; x < state.w; x++) if (!taken.has(`${x},${y}`)) free.push({ x, y });
  let cells;
  if (mode === 'rowcol' && taken.size === 0) {
    const rows = shuffle([...Array(state.h).keys()], rnd).slice(0, ids.length);
    const cols = shuffle([...Array(state.w).keys()], rnd).slice(0, ids.length);
    cells = rows.map((y, i) => ({ x: cols[i], y }));
  } else if (mode === 'even' && taken.size === 0) {
    const k = Math.ceil(Math.sqrt(ids.length));
    const blocks = [];
    for (let by = 0; by < k; by++) for (let bx = 0; bx < k; bx++) {
      blocks.push({ x: Math.floor(((bx + 0.5) * state.w) / k), y: Math.floor(((by + 0.5) * state.h) / k) });
    }
    // usuń duplikaty (mała plansza) i dopełnij losowo
    const uniq = [...new Map(blocks.map((c) => [`${c.x},${c.y}`, c])).values()];
    cells = shuffle(uniq, rnd).slice(0, ids.length);
    if (cells.length < ids.length) {
      const used = new Set(cells.map((c) => `${c.x},${c.y}`));
      cells.push(...shuffle(free.filter((c) => !used.has(`${c.x},${c.y}`)), rnd).slice(0, ids.length - cells.length));
    }
  } else {
    cells = shuffle(free, rnd).slice(0, ids.length);
  }
  ids.forEach((id, i) => Object.assign(state.players[id], cells[i], { placed: true }));
}

// ---------- log ----------

function addLog(state, to, text, now = Date.now()) {
  state.log.push({ t: now, tick: state.tick, to, text });
  if (state.log.length > 2000) state.log.splice(0, state.log.length - 2000);
}

// ---------- akcje ----------

export class GameError extends Error {}

function fail(msg) { throw new GameError(msg); }

export function choosePosition(state, playerId, x, y, now = Date.now()) {
  if (state.status !== 'placement') fail('Faza wyboru pozycji się skończyła.');
  const p = state.players[playerId] || fail('Nie jesteś graczem.');
  const pos = normPos(state, x, y) || fail('Poza planszą.');
  if (occupant(state, pos.x, pos.y, playerId)) fail('To pole jest zajęte.');
  Object.assign(p, pos, { placed: true });
  if (alivePlayers(state).every((pl) => pl.placed)) finishPlacement(state, now);
}

export function finishPlacement(state, now = Date.now(), rnd = Math.random) {
  if (state.status !== 'placement') return;
  const unplaced = alivePlayers(state).filter((p) => !p.placed).map((p) => p.id);
  if (unplaced.length) autoPlace(state, unplaced, 'random', rnd);
  state.status = 'running';
  state.startedAt = now;
  state.placementEndsAt = null;
  state.nextTickAt = now + state.settings.apIntervalMinutes * 60000;
  addLog(state, null, 'Wszyscy na pozycjach – gra rozpoczęta!', now);
}

function actionCost(state, action) {
  switch (action.type) {
    case 'move': case 'attack': return 1;
    case 'gift': return Math.max(1, Math.floor(action.amount || 1));
    case 'upgrade': return state.settings.upgradeCost;
    default: return fail('Nieznana akcja.');
  }
}

// Sprawdza poprawność akcji wobec aktualnego stanu (używane w trybie dynamicznym i przy kolejkowaniu)
function validate(state, p, action, { strictTarget = true } = {}) {
  if (action.type === 'move') {
    const to = normPos(state, action.x, action.y) || fail('Poza planszą.');
    if (!isStep(state, p, to)) fail(state.settings.diagonal ? 'Możesz ruszyć się tylko o jedno pole.' : 'Możesz ruszyć się tylko o jedno pole (bez ukosów).');
    if (strictTarget && occupant(state, to.x, to.y, p.id)) fail('Pole jest zajęte.');
    return { ...action, x: to.x, y: to.y };
  }
  if (action.type === 'attack' || action.type === 'gift') {
    const t = state.players[action.targetId];
    if (!t || !t.alive) fail('Ten gracz nie żyje lub nie istnieje.');
    if (t.id === p.id) fail('Nie możesz wybrać siebie.');
    const needRange = action.type === 'attack' || state.settings.giftInRangeOnly;
    if (strictTarget && needRange && !inRange(state, p, t, p.range)) fail('Gracz jest poza Twoim zasięgiem.');
    return action.type === 'gift'
      ? { type: 'gift', targetId: t.id, amount: Math.max(1, Math.floor(action.amount || 1)) }
      : { type: 'attack', targetId: t.id };
  }
  if (action.type === 'upgrade') return { type: 'upgrade' };
  return fail('Nieznana akcja.');
}

export function performAction(state, playerId, rawAction, now = Date.now(), rnd = Math.random) {
  if (state.status !== 'running') fail('Gra nie jest w toku.');
  const p = state.players[playerId];
  if (!p) fail('Nie jesteś graczem w tej grze.');
  if (!p.alive) fail('Zostałeś wyeliminowany.');
  const action = { type: rawAction.type, x: rawAction.x, y: rawAction.y, targetId: rawAction.targetId, amount: rawAction.amount };
  const cost = actionCost(state, action);
  if (p.ap < cost) fail(`Za mało punktów akcji (potrzeba ${cost}).`);

  if (state.settings.updateMode === 'turn') {
    // W trybie turowym walidujemy tylko podstawowo; zasięg/zajętość sprawdzane przy rozliczeniu tury.
    const queued = validate(state, projectedPlayer(state, p), action, { strictTarget: false });
    queued.cost = cost;
    queued.qid = `${now}-${Math.floor(rnd() * 1e9)}`;
    p.ap -= cost;
    state.queue[playerId].push(queued);
    addLog(state, playerId, `Zaplanowano: ${describe(state, queued)}.`, now);
    return { queued: true };
  }

  const a = validate(state, p, action);
  p.ap -= cost;
  applyAction(state, p, a, now, rnd);
  checkWin(state, now);
  return { queued: false };
}

// Pozycja/zasięg gracza po zaplanowanych ruchach (do walidacji kolejnych ruchów w trybie turowym)
function projectedPlayer(state, p) {
  const proj = { ...p };
  for (const q of state.queue[p.id] || []) {
    if (q.type === 'move') { proj.x = q.x; proj.y = q.y; }
    if (q.type === 'upgrade') proj.range += 1;
  }
  return proj;
}

export function cancelQueued(state, playerId, qid, now = Date.now()) {
  const q = state.queue[playerId] || [];
  const idx = q.findIndex((a) => a.qid === qid);
  if (idx < 0) fail('Nie ma takiej zaplanowanej akcji.');
  // anulowanie ruchu anuluje także wszystkie późniejsze akcje (zależą od pozycji)
  const removed = q[idx].type === 'move' ? q.splice(idx) : q.splice(idx, 1);
  const refund = removed.reduce((s, a) => s + a.cost, 0);
  state.players[playerId].ap += refund;
  addLog(state, playerId, `Anulowano ${removed.length} akcj${removed.length === 1 ? 'ę' : 'e'} (zwrot ${refund} pkt).`, now);
}

function describe(state, a) {
  const name = (id) => state.players[id]?.name ?? '?';
  switch (a.type) {
    case 'move': return `ruch na pole (${a.x + 1}, ${a.y + 1})`;
    case 'attack': return `atak na ${name(a.targetId)}`;
    case 'gift': return `podarowanie ${a.amount} pkt graczowi ${name(a.targetId)}`;
    case 'upgrade': return 'zwiększenie zasięgu';
    default: return a.type;
  }
}

function applyAction(state, p, a, now, rnd) {
  switch (a.type) {
    case 'move':
      p.x = a.x; p.y = a.y;
      addLog(state, p.id, `Przesunąłeś się na pole (${a.x + 1}, ${a.y + 1}).`, now);
      break;
    case 'upgrade':
      p.range += 1;
      addLog(state, p.id, `Zwiększyłeś zasięg do ${p.range}.`, now);
      break;
    case 'gift': {
      const t = state.players[a.targetId];
      t.ap += a.amount;
      addLog(state, p.id, `Podarowałeś ${a.amount} pkt graczowi ${t.name}.`, now);
      addLog(state, t.id, state.settings.showGiftSender
        ? `${p.name} podarował Ci ${a.amount} pkt akcji!`
        : `Ktoś podarował Ci ${a.amount} pkt akcji!`, now);
      break;
    }
    case 'attack': {
      const t = state.players[a.targetId];
      t.hp -= 1;
      addLog(state, p.id, `Zaatakowałeś gracza ${t.name}.`, now);
      addLog(state, t.id, state.settings.showAttacker
        ? `${p.name} Cię zaatakował! Tracisz 1 serce (zostało ${Math.max(0, t.hp)}).`
        : `Ktoś Cię zaatakował! Tracisz 1 serce (zostało ${Math.max(0, t.hp)}).`, now);
      if (t.hp <= 0 && t.alive) eliminate(state, t, p, now);
      break;
    }
  }
}

function eliminate(state, victim, killer, now) {
  victim.alive = false;
  victim.hp = 0;
  victim.eliminatedAt = now;
  if (killer) {
    killer.kills += 1;
    if (state.settings.killReward === 'point') {
      killer.ap += 1;
      addLog(state, killer.id, `Wyeliminowałeś gracza ${victim.name}! +1 pkt akcji.`, now);
    } else if (state.settings.killReward === 'steal') {
      const stolen = victim.ap;
      killer.ap += stolen;
      addLog(state, killer.id, `Wyeliminowałeś gracza ${victim.name}! Przejmujesz jego ${stolen} pkt akcji.`, now);
    } else {
      addLog(state, killer.id, `Wyeliminowałeś gracza ${victim.name}!`, now);
    }
  }
  victim.ap = 0;
  state.queue[victim.id] = [];
  addLog(state, null, `${victim.name} został wyeliminowany.`, now);
}

function checkWin(state, now) {
  if (state.status === 'finished') return;
  const alive = alivePlayers(state);
  if (alive.length <= 1) {
    state.status = 'finished';
    state.finishedAt = now;
    state.nextTickAt = null;
    state.winner = alive[0]?.id ?? null;
    addLog(state, null, alive[0] ? `${alive[0].name} wygrywa grę!` : 'Remis – nikt nie przeżył.', now);
  }
}

// ---------- tura / tick ----------

function resolveTurn(state, now, rnd) {
  const alive = () => alivePlayers(state);
  const takeAll = (type) => {
    const out = [];
    for (const p of alive()) {
      const q = state.queue[p.id];
      for (const a of q.filter((x) => x.type === type)) out.push({ p, a });
    }
    return shuffle(out, rnd);
  };
  const refund = (p, a, why) => {
    p.ap += a.cost;
    addLog(state, p.id, `Nie udało się: ${describe(state, a)} – ${why}. Zwrot ${a.cost} pkt.`, now);
  };

  // 1) zasięg
  for (const { p, a } of takeAll('upgrade')) applyAction(state, p, a, now, rnd);

  // 2) prezenty (zasięg sprawdzany po ruchach byłby dziwny – sprawdzamy na pozycjach z początku tury)
  for (const { p, a } of takeAll('gift')) {
    const t = state.players[a.targetId];
    if (!t?.alive) refund(p, a, 'gracz nie żyje');
    else if (state.settings.giftInRangeOnly && !inRange(state, p, t, p.range)) refund(p, a, 'poza zasięgiem');
    else applyAction(state, p, a, now, rnd);
  }

  // 3) ruchy – rundami (k-ty ruch każdego gracza), konflikty o to samo pole = nikt nie wchodzi
  const moves = {};
  for (const p of alive()) moves[p.id] = state.queue[p.id].filter((a) => a.type === 'move');
  const maxRounds = Math.max(0, ...Object.values(moves).map((m) => m.length));
  const blocked = new Set();
  for (let r = 0; r < maxRounds; r++) {
    let pending = [];
    for (const p of alive()) {
      const a = moves[p.id][r];
      if (!a) continue;
      if (blocked.has(p.id)) { refund(p, a, 'wcześniejszy ruch był zablokowany'); continue; }
      if (!isStep(state, p, a)) { blocked.add(p.id); refund(p, a, 'pole nie sąsiaduje'); continue; }
      pending.push({ p, a });
    }
    const counts = {};
    for (const { a } of pending) counts[`${a.x},${a.y}`] = (counts[`${a.x},${a.y}`] || 0) + 1;
    for (const m of pending.filter(({ a }) => counts[`${a.x},${a.y}`] > 1)) {
      blocked.add(m.p.id); refund(m.p, m.a, 'kilku graczy chciało wejść na to pole');
    }
    pending = pending.filter(({ a }) => counts[`${a.x},${a.y}`] === 1);
    let progress = true;
    while (progress && pending.length) {
      progress = false;
      for (const m of [...pending]) {
        if (!occupant(state, m.a.x, m.a.y, m.p.id)) {
          applyAction(state, m.p, m.a, now, rnd);
          pending.splice(pending.indexOf(m), 1);
          progress = true;
        }
      }
    }
    for (const m of pending) { blocked.add(m.p.id); refund(m.p, m.a, 'pole zajęte'); }
  }

  // 4) ataki – jednocześnie (wyeliminowani w tej turze też wykonują swoje ataki)
  const attacks = takeAll('attack');
  const valid = [];
  for (const { p, a } of attacks) {
    const t = state.players[a.targetId];
    if (!t?.alive) refund(p, a, 'gracz już nie żyje');
    else if (!inRange(state, p, t, p.range)) refund(p, a, 'poza zasięgiem');
    else valid.push({ p, a });
  }
  for (const { p, a } of valid) {
    const t = state.players[a.targetId];
    if (!t.alive) { refund(p, a, 'gracz już nie żyje'); continue; }
    applyAction(state, p, a, now, rnd);
  }

  for (const id of Object.keys(state.queue)) state.queue[id] = [];
}

function shrinkBoard(state, now) {
  const mode = state.settings.shrink;
  if (mode === 'none') return;
  const alive = alivePlayers(state);
  const rowsUsed = new Set(alive.map((p) => p.y));
  const colsUsed = new Set(alive.map((p) => p.x));
  let removeRows = [], removeCols = [];
  if (mode === 'empty') {
    removeRows = [...Array(state.h).keys()].filter((y) => !rowsUsed.has(y));
    removeCols = [...Array(state.w).keys()].filter((x) => !colsUsed.has(x));
  } else if (mode === 'edges') {
    // co turę: zdejmij po jednej pustej krawędzi z każdej strony
    if (state.h > 1 && !rowsUsed.has(0)) removeRows.push(0);
    if (state.h > 1 && !rowsUsed.has(state.h - 1) && state.h - 1 !== 0) removeRows.push(state.h - 1);
    if (state.w > 1 && !colsUsed.has(0)) removeCols.push(0);
    if (state.w > 1 && !colsUsed.has(state.w - 1) && state.w - 1 !== 0) removeCols.push(state.w - 1);
  }
  // nie zmniejszaj poniżej 1×1
  removeRows = [...new Set(removeRows)].slice(0, state.h - 1);
  removeCols = [...new Set(removeCols)].slice(0, state.w - 1);
  if (!removeRows.length && !removeCols.length) return;
  const rr = new Set(removeRows), rc = new Set(removeCols);
  const mapY = [], mapX = [];
  for (let y = 0, n = 0; y < state.h; y++) mapY[y] = rr.has(y) ? -1 : n++;
  for (let x = 0, n = 0; x < state.w; x++) mapX[x] = rc.has(x) ? -1 : n++;
  for (const p of Object.values(state.players)) {
    if (!p.placed) continue;
    if (p.alive) { p.x = mapX[p.x]; p.y = mapY[p.y]; } else { p.x = -1; p.y = -1; }
  }
  for (const q of Object.values(state.queue)) {
    for (const a of q) if (a.type === 'move') { a.x = mapX[a.x] ?? -1; a.y = mapY[a.y] ?? -1; }
  }
  state.h -= rr.size;
  state.w -= rc.size;
  addLog(state, null, `Plansza się zmniejszyła do ${state.w}×${state.h}.`, now);
}

export function runTick(state, now = Date.now(), rnd = Math.random) {
  if (state.status !== 'running') return false;
  state.tick += 1;
  if (state.settings.updateMode === 'turn') {
    resolveTurn(state, now, rnd);
    checkWin(state, now);
    if (state.status === 'finished') return true;
  }
  for (const p of alivePlayers(state)) p.ap += 1;
  addLog(state, null, `Tura ${state.tick}: każdy żywy gracz otrzymał 1 punkt akcji.`, now);
  resolveGhostVote(state, now);
  shrinkBoard(state, now);
  state.nextTickAt = (state.nextTickAt ?? now) + state.settings.apIntervalMinutes * 60000;
  return true;
}

// Rozlicza zaległe tury i koniec fazy wyboru pozycji. Zwraca true jeśli stan się zmienił.
export function advance(state, now = Date.now(), rnd = Math.random) {
  let changed = false;
  if (state.status === 'placement' && state.placementEndsAt && now >= state.placementEndsAt) {
    finishPlacement(state, state.placementEndsAt, rnd);
    changed = true;
  }
  let guard = 0;
  while (state.status === 'running' && state.nextTickAt && now >= state.nextTickAt && guard++ < 1000) {
    runTick(state, state.nextTickAt, rnd);
    changed = true;
  }
  return changed;
}

export function resign(state, playerId, now = Date.now()) {
  const p = state.players[playerId];
  if (!p || !p.alive || state.status === 'finished') return;
  addLog(state, null, `${p.name} poddał się.`, now);
  eliminate(state, p, null, now);
  checkWin(state, now);
}

// ---------- kasyno (opcja „gambling”) ----------
// Wyniki gier są prywatne – trafiają tylko do dziennika gracza.

export const BJ_BET = 2;
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['S', 'H', 'D', 'C'];
const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const ROULETTE_BETS = {
  red: { mult: 1, label: 'czerwone', win: (n) => RED_NUMBERS.has(n) },
  black: { mult: 1, label: 'czarne', win: (n) => n > 0 && !RED_NUMBERS.has(n) },
  even: { mult: 1, label: 'parzyste', win: (n) => n > 0 && n % 2 === 0 },
  odd: { mult: 1, label: 'nieparzyste', win: (n) => n % 2 === 1 },
  low: { mult: 1, label: '1–18', win: (n) => n >= 1 && n <= 18 },
  high: { mult: 1, label: '19–36', win: (n) => n >= 19 },
  dozen1: { mult: 2, label: '1–12', win: (n) => n >= 1 && n <= 12 },
  dozen2: { mult: 2, label: '13–24', win: (n) => n >= 13 && n <= 24 },
  dozen3: { mult: 2, label: '25–36', win: (n) => n >= 25 },
  number: { mult: 35, label: 'numer', win: (n, num) => n === num },
};
export const rouletteColor = (n) => (n === 0 ? 'green' : RED_NUMBERS.has(n) ? 'red' : 'black');

function casinoFor(state, playerId) {
  if (!state.settings.gambling) fail('Hazard jest wyłączony w tej grze.');
  if (state.status !== 'running') fail('Gra nie jest w toku.');
  const p = state.players[playerId] || fail('Nie jesteś graczem w tej grze.');
  if (!p.alive) fail('Zostałeś wyeliminowany.');
  state.casino ||= {};
  const c = (state.casino[playerId] ||= { bj: null, roulette: [] });
  return { p, c };
}

export function handTotal(cards) {
  let total = 0, aces = 0;
  for (const card of cards) {
    const r = card.slice(0, -1);
    if (r === 'A') { aces++; total += 11; } else total += ['J', 'Q', 'K'].includes(r) ? 10 : Number(r);
  }
  while (total > 21 && aces) { total -= 10; aces--; }
  return total;
}
const isBlackjack = (cards) => cards.length === 2 && handTotal(cards) === 21;

function settleBlackjack(state, p, c, now) {
  const bj = c.bj;
  const pBJ = isBlackjack(bj.player) && !bj.doubled;
  // krupier dobiera do 17, chyba że gracz ma blackjacka albo furę
  while (!pBJ && handTotal(bj.player) <= 21 && handTotal(bj.dealer) < 17) bj.dealer.push(bj.deck.pop());
  const pt = handTotal(bj.player), dt = handTotal(bj.dealer);
  const dBJ = isBlackjack(bj.dealer);
  let result, payout;
  if (pBJ && !dBJ) { result = 'blackjack'; payout = bj.bet + Math.floor(bj.bet * 1.5); }
  else if (pBJ && dBJ) { result = 'push'; payout = bj.bet; }
  else if (dBJ) { result = 'lose'; payout = 0; }
  else if (pt > 21) { result = 'bust'; payout = 0; }
  else if (dt > 21 || pt > dt) { result = 'win'; payout = bj.bet * 2; }
  else if (pt === dt) { result = 'push'; payout = bj.bet; }
  else { result = 'lose'; payout = 0; }
  p.ap += payout;
  Object.assign(bj, { status: 'done', result, payout });
  delete bj.deck;
  const txt = { blackjack: 'Blackjack!', win: 'Wygrana w blackjacku', push: 'Remis w blackjacku', lose: 'Przegrana w blackjacku', bust: 'Fura w blackjacku' }[result];
  const net = payout - bj.bet;
  addLog(state, p.id, `${txt} (${pt} vs ${dt}) – ${net > 0 ? `+${net}` : net} pkt.`, now);
}

export function blackjack(state, playerId, action, now = Date.now(), rnd = Math.random) {
  const { p, c } = casinoFor(state, playerId);
  const bj = c.bj;
  const playing = bj?.status === 'playing';
  if (action === 'deal') {
    if (playing) fail('Najpierw dokończ bieżące rozdanie.');
    if (p.ap < BJ_BET) fail(`Za mało punktów akcji (stawka ${BJ_BET}).`);
    p.ap -= BJ_BET;
    const deck = shuffle(SUITS.flatMap((s) => RANKS.map((r) => r + s)), rnd);
    c.bj = { deck, player: [deck.pop(), deck.pop()], dealer: [deck.pop(), deck.pop()], bet: BJ_BET, doubled: false, status: 'playing' };
    if (isBlackjack(c.bj.player) || isBlackjack(c.bj.dealer)) settleBlackjack(state, p, c, now);
    return c.bj;
  }
  if (!playing) fail('Nie ma rozdania w toku.');
  if (action === 'hit') {
    bj.player.push(bj.deck.pop());
    if (handTotal(bj.player) >= 21) settleBlackjack(state, p, c, now);
  } else if (action === 'stand') {
    settleBlackjack(state, p, c, now);
  } else if (action === 'double') {
    if (bj.player.length !== 2) fail('Podwoić można tylko na początku rozdania.');
    if (p.ap < bj.bet) fail(`Za mało punktów akcji (potrzeba ${bj.bet}).`);
    p.ap -= bj.bet;
    bj.bet *= 2;
    bj.doubled = true;
    bj.player.push(bj.deck.pop());
    settleBlackjack(state, p, c, now);
  } else fail('Nieznany ruch.');
  return c.bj;
}

export function roulette(state, playerId, { bet, number, amount }, now = Date.now(), rnd = Math.random) {
  const { p, c } = casinoFor(state, playerId);
  const def = ROULETTE_BETS[bet] || fail('Nieznany zakład.');
  const amt = Math.floor(Number(amount));
  if (!(amt >= 1)) fail('Stawka musi wynosić co najmniej 1 pkt.');
  if (p.ap < amt) fail('Za mało punktów akcji.');
  const num = bet === 'number' ? Number(number) : null;
  if (bet === 'number' && !(Number.isInteger(num) && num >= 0 && num <= 36)) fail('Wybierz numer od 0 do 36.');
  p.ap -= amt;
  const n = Math.floor(rnd() * 37);
  const won = def.win(n, num);
  const payout = won ? amt * (def.mult + 1) : 0;
  p.ap += payout;
  const spin = { n, color: rouletteColor(n), bet, number: num, amount: amt, payout, t: now };
  c.roulette.unshift(spin);
  c.roulette.length = Math.min(c.roulette.length, 12);
  const label = bet === 'number' ? `numer ${num}` : def.label;
  addLog(state, p.id, `Ruletka: wypadło ${n} (zakład: ${label}, ${amt} pkt) – ${won ? `wygrana +${payout - amt}` : `przegrana -${amt}`} pkt.`, now);
  return spin;
}

function casinoView(state, userId) {
  if (!state.settings.gambling) return null;
  const c = state.casino?.[userId];
  if (!c) return { bj: null, roulette: [] };
  let bj = null;
  if (c.bj) {
    const hidden = c.bj.status === 'playing';
    bj = {
      status: c.bj.status, bet: c.bj.bet, doubled: c.bj.doubled, result: c.bj.result, payout: c.bj.payout,
      player: c.bj.player, playerTotal: handTotal(c.bj.player),
      dealer: hidden ? [c.bj.dealer[0], null] : c.bj.dealer,
      dealerTotal: hidden ? handTotal([c.bj.dealer[0]]) : handTotal(c.bj.dealer),
    };
  }
  return { bj, roulette: c.roulette };
}

// ---------- głosowanie poległych ----------
// Wyeliminowani gracze głosują, kto z żywych dostanie dodatkowy punkt przy następnej turze.
// Punkt dostaje gracz z największą liczbą głosów (bez remisu), jeśli osiągnął wymagany próg.

const ghostEnabled = (state) => state.settings.ghostVote && state.settings.ghostVote !== 'off';
const fallen = (state) => Object.values(state.players).filter((p) => !p.alive);

export function ghostVotesRequired(state) {
  const s = state.settings;
  if (s.ghostVote === 'percent') return Math.max(1, Math.ceil((fallen(state).length * (s.ghostVotePercent ?? 50)) / 100));
  return s.ghostVoteCount ?? 2;
}

function ghostTally(state) {
  const tally = {};
  for (const [voter, target] of Object.entries(state.ghostVotes || {})) {
    if (state.players[voter]?.alive) continue; // głosują tylko polegli
    if (!state.players[target]?.alive) continue; // głos na nieżyjącego przepada
    tally[target] = (tally[target] || 0) + 1;
  }
  return tally;
}

export function ghostVote(state, voterId, targetId, now = Date.now()) {
  if (!ghostEnabled(state)) fail('Głosowanie poległych jest wyłączone w tej grze.');
  if (state.status !== 'running') fail('Gra nie jest w toku.');
  const voter = state.players[voterId] || fail('Nie jesteś graczem w tej grze.');
  if (voter.alive) fail('Głosować mogą tylko polegli gracze.');
  state.ghostVotes ||= {};
  if (!targetId) {
    delete state.ghostVotes[voterId];
    addLog(state, voterId, 'Wycofałeś swój głos.', now);
    return;
  }
  const target = state.players[targetId];
  if (!target?.alive) fail('Można głosować tylko na żywego gracza.');
  state.ghostVotes[voterId] = targetId;
  addLog(state, voterId, `Zagłosowałeś na gracza ${target.name}.`, now);
}

function resolveGhostVote(state, now) {
  if (!ghostEnabled(state)) return;
  const tally = ghostTally(state);
  state.ghostVotes = {};
  const entries = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return;
  const [winnerId, votes] = entries[0];
  const required = ghostVotesRequired(state);
  const tie = entries[1] && entries[1][1] === votes;
  for (const p of fallen(state)) {
    addLog(state, p.id, tie ? `Głosowanie poległych: remis (${votes} gł.) – nikt nie dostaje punktu.`
      : votes < required ? `Głosowanie poległych: ${state.players[winnerId].name} miał ${votes} gł., potrzeba ${required} – nikt nie dostaje punktu.`
        : `Głosowanie poległych: punkt dostaje ${state.players[winnerId].name} (${votes} gł.).`, now);
  }
  if (tie || votes < required) return;
  const w = state.players[winnerId];
  w.ap += 1;
  addLog(state, w.id, 'Polegli wybrali Ciebie – dostajesz dodatkowy punkt akcji!', now);
  addLog(state, null, 'Polegli przyznali komuś dodatkowy punkt akcji.', now);
}

function ghostView(state, userId) {
  if (!ghostEnabled(state)) return null;
  const me = state.players[userId];
  const base = { required: ghostVotesRequired(state), fallen: fallen(state).length };
  if (!me || me.alive) return base; // żywi nie widzą głosów
  return { ...base, myVote: state.ghostVotes?.[userId] ?? null, tally: ghostTally(state) };
}

// ---------- widok gracza (mgła wojny) ----------

export function viewFor(state, userId) {
  const me = state.players[userId];
  const finished = state.status === 'finished';
  const players = Object.values(state.players).map((p) => {
    const base = { id: p.id, name: p.name, color: p.color, alive: p.alive, eliminatedAt: p.eliminatedAt };
    const showPos = p.placed && p.alive;
    if (showPos) Object.assign(base, { x: p.x, y: p.y });
    if (p.id === userId || finished) Object.assign(base, { hp: p.hp, ap: p.ap, range: p.range, kills: p.kills });
    return base;
  });
  return {
    id: state.id,
    status: state.status,
    w: state.w,
    h: state.h,
    tick: state.tick,
    startedAt: state.startedAt,
    nextTickAt: state.nextTickAt,
    placementEndsAt: state.placementEndsAt,
    settings: state.settings,
    winner: state.winner,
    finishedAt: state.finishedAt,
    meId: me ? userId : null,
    players,
    queue: me ? state.queue[userId] : [],
    casino: me ? casinoView(state, userId) : null,
    ghost: me ? ghostView(state, userId) : null,
    log: state.log.filter((l) => l.to === null || l.to === userId).slice(-300),
  };
}
