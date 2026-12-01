// Zarządzanie grami: start z lobby, zapis/odczyt stanu, rozsyłanie widoków, scheduler.
import { q, tx } from './db.js';
import { emitTo, notify } from './hub.js';
import { newId } from './auth.js';
import * as engine from './engine.js';

const cache = new Map(); // gameId -> state

export function loadGame(id) {
  if (cache.has(id)) return cache.get(id);
  const row = q.get('SELECT state FROM games WHERE id = ?', id);
  if (!row) return null;
  const state = JSON.parse(row.state);
  cache.set(id, state);
  return state;
}

export function saveGame(state) {
  q.run('UPDATE games SET state = ?, status = ?, updated_at = ? WHERE id = ?', JSON.stringify(state), state.status, Date.now(), state.id);
}

export function broadcastGame(state) {
  for (const id of Object.keys(state.players)) emitTo([id], 'game:update', engine.viewFor(state, id));
}

export function startGameFromLobby(lobby) {
  const members = q.all(
    'SELECT u.id, u.name FROM lobby_members m JOIN users u ON u.id = m.user_id WHERE m.lobby_id = ? ORDER BY m.joined_at', lobby.id);
  if (members.length < 2) throw new engine.GameError('Do startu potrzeba co najmniej 2 graczy.');
  const settings = engine.sanitizeSettings(JSON.parse(lobby.settings));
  const id = newId();
  const state = engine.createGame({ id, settings, members });
  tx(() => {
    q.run('INSERT INTO games (id, lobby_id, status, state, updated_at) VALUES (?, ?, ?, ?, ?)', id, lobby.id, state.status, JSON.stringify(state), Date.now());
    for (const m of members) q.run('INSERT INTO game_players (game_id, user_id) VALUES (?, ?)', id, m.id);
    q.run("UPDATE lobbies SET status = 'started', game_id = ? WHERE id = ?", id, lobby.id);
  });
  cache.set(id, state);
  for (const m of members) notify(m.id, 'game_started', { gameId: id, lobbyName: lobby.name });
  emitTo(members.map((m) => m.id), 'lobby:started', { lobbyId: lobby.id, gameId: id });
  return state;
}

// Wywołuje mutację na stanie gry, zapisuje i rozsyła widoki.
export function mutate(gameId, fn) {
  const state = loadGame(gameId);
  if (!state) throw new engine.GameError('Gra nie istnieje.');
  const wasFinished = state.status === 'finished';
  const backup = JSON.stringify(state);
  let result;
  try {
    result = fn(state);
  } catch (e) {
    cache.set(gameId, JSON.parse(backup)); // przywróć stan przy błędzie
    throw e;
  }
  saveGame(state);
  broadcastGame(state);
  if (!wasFinished && state.status === 'finished') onFinished(state);
  return result;
}

function onFinished(state) {
  const winner = state.players[state.winner];
  for (const id of Object.keys(state.players)) {
    notify(id, 'game_over', { gameId: state.id, winner: winner?.name ?? null, youWon: id === state.winner });
  }
}

export function userGames(userId) {
  return q.all(`SELECT g.id, g.status, g.updated_at, l.name AS lobby_name
    FROM game_players p JOIN games g ON g.id = p.game_id JOIN lobbies l ON l.id = g.lobby_id
    WHERE p.user_id = ? ORDER BY g.updated_at DESC LIMIT 50`, userId);
}

export const isPlayer = (gameId, userId) => Boolean(q.get('SELECT 1 FROM game_players WHERE game_id = ? AND user_id = ?', gameId, userId));

// Scheduler: tury, koniec fazy rozstawienia, automatyczny start lobby.
export function startScheduler(onLobbyAutoStart) {
  const tickAll = () => {
    const now = Date.now();
    for (const { id } of q.all("SELECT id FROM games WHERE status IN ('running', 'placement')")) {
      try {
        const state = loadGame(id);
        const due = (state.status === 'placement' && state.placementEndsAt <= now) || (state.status === 'running' && state.nextTickAt <= now);
        if (due) mutate(id, (s) => engine.advance(s, now));
      } catch (e) { console.error('tick error', id, e); }
    }
    for (const lobby of q.all("SELECT * FROM lobbies WHERE status = 'open'")) {
      const startAt = JSON.parse(lobby.settings).startAt;
      if (startAt && Date.parse(startAt) <= now) {
        try { onLobbyAutoStart(lobby); } catch (e) {
          // za mało graczy – wyłącz auto-start, żeby nie próbować w kółko
          const s = JSON.parse(lobby.settings); s.startAt = null;
          q.run('UPDATE lobbies SET settings = ? WHERE id = ?', JSON.stringify(s), lobby.id);
          notify(lobby.owner_id, 'info', { text: `Lobby „${lobby.name}” nie wystartowało automatycznie: ${e.message}` });
        }
      }
    }
  };
  tickAll();
  return setInterval(tickAll, 5000);
}
