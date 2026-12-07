import express from 'express';
import crypto from 'node:crypto';
import { q, tx } from './db.js';
import { requireUser, newId } from './auth.js';
import { emitTo, notify, publicUser, getIO } from './hub.js';
import * as engine from './engine.js';
import * as games from './games.js';

const wrap = (fn) => (req, res) => {
  try {
    const out = fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (e) {
    if (e instanceof engine.GameError || e instanceof ApiError) return res.status(e.status || 400).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Błąd serwera.' });
  }
};
class ApiError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
const bad = (msg, status) => { throw new ApiError(msg, status); };

// ---------- znajomi ----------
export function areFriends(a, b) {
  return Boolean(q.get(`SELECT 1 FROM friendships WHERE status = 'accepted' AND
    ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))`, a, b, b, a));
}
export function friendIds(userId) {
  return q.all(`SELECT CASE WHEN from_id = ? THEN to_id ELSE from_id END AS id FROM friendships
    WHERE status = 'accepted' AND (from_id = ? OR to_id = ?)`, userId, userId, userId).map((r) => r.id);
}
const userById = (id) => q.get('SELECT * FROM users WHERE id = ?', id);

// ---------- lobby ----------
function lobbyMembers(lobbyId) {
  return q.all(`SELECT u.* FROM lobby_members m JOIN users u ON u.id = m.user_id WHERE m.lobby_id = ? ORDER BY m.joined_at`, lobbyId);
}
function canSeeLobby(lobby, userId, code) {
  if (lobby.owner_id === userId) return true;
  if (q.get('SELECT 1 FROM lobby_members WHERE lobby_id = ? AND user_id = ?', lobby.id, userId)) return true;
  if (q.get('SELECT 1 FROM lobby_invites WHERE lobby_id = ? AND user_id = ?', lobby.id, userId)) return true;
  if (code && code === lobby.invite_code) return true;
  if (lobby.visibility === 'public') return true;
  if (lobby.visibility === 'friends') return areFriends(lobby.owner_id, userId);
  return false;
}
function lobbyView(lobby, userId) {
  const members = lobbyMembers(lobby.id);
  const isMember = members.some((m) => m.id === userId);
  return {
    id: lobby.id,
    name: lobby.name,
    visibility: lobby.visibility,
    status: lobby.status,
    gameId: lobby.game_id,
    owner: publicUser(userById(lobby.owner_id)),
    isOwner: lobby.owner_id === userId,
    isMember,
    invited: Boolean(q.get('SELECT 1 FROM lobby_invites WHERE lobby_id = ? AND user_id = ?', lobby.id, userId)),
    inviteCode: isMember ? lobby.invite_code : undefined,
    settings: JSON.parse(lobby.settings),
    members: members.map(publicUser),
    createdAt: lobby.created_at,
  };
}
function broadcastLobby(lobbyId) {
  const lobby = q.get('SELECT * FROM lobbies WHERE id = ?', lobbyId);
  const io = getIO();
  if (lobby) {
    for (const m of lobbyMembers(lobbyId)) emitTo([m.id], 'lobby:update', lobbyView(lobby, m.id));
  }
  io?.emit('lobbies:changed');
}
function getLobby(id) {
  return q.get('SELECT * FROM lobbies WHERE id = ?', id) || bad('Lobby nie istnieje.', 404);
}

// ---------- czat ----------
export function channelMembers(channel) {
  const [kind, a, b] = channel.split(':');
  switch (kind) {
    case 'lobby': return lobbyMembers(a).map((u) => u.id);
    case 'game': return q.all('SELECT user_id FROM game_players WHERE game_id = ?', a).map((r) => r.user_id);
    case 'group': return q.all('SELECT user_id FROM chat_group_members WHERE group_id = ?', a).map((r) => r.user_id);
    case 'dm': return [a, b];
    default: return [];
  }
}
export function canUseChannel(channel, userId) {
  if (!/^(lobby|game|group):[\w-]+$|^dm:[\w-]+:[\w-]+$/.test(channel)) return false;
  if (channel.startsWith('dm:')) {
    const [, a, b] = channel.split(':');
    if (a >= b || (userId !== a && userId !== b)) return false;
    return Boolean(userById(a) && userById(b));
  }
  return channelMembers(channel).includes(userId);
}
export function postMessage(channel, user, text) {
  text = String(text || '').trim().slice(0, 1000);
  if (!text) bad('Pusta wiadomość.');
  if (!canUseChannel(channel, user.id)) bad('Brak dostępu do tego czatu.', 403);
  const now = Date.now();
  const r = q.run('INSERT INTO messages (channel, sender_id, text, created_at) VALUES (?, ?, ?, ?)', channel, user.id, text, now);
  const msg = { id: Number(r.lastInsertRowid), channel, sender: publicUser(user), text, created_at: now };
  emitTo(channelMembers(channel), 'chat:message', msg);
  return msg;
}

export function apiRouter() {
  const r = express.Router();
  r.use('/api', (req, res, next) => (req.path.startsWith('/auth') || req.path === '/me' ? next() : requireUser(req, res, next)));

  // ---- użytkownicy / znajomi ----
  r.get('/api/users/search', wrap((req) => {
    const term = String(req.query.q || '').trim();
    if (term.length < 2) return { users: [] };
    const tagMatch = term.match(/#(\w{4})$/);
    const rows = tagMatch
      ? q.all("SELECT * FROM users WHERE upper(substr(id, 1, 4)) = ? AND id != ? LIMIT 20", tagMatch[1].toUpperCase(), req.user.id)
      : q.all("SELECT * FROM users WHERE (name LIKE ? OR email = ?) AND id != ? ORDER BY name LIMIT 20",
        `%${term.replace(/[%_]/g, '')}%`, term.toLowerCase(), req.user.id);
    return { users: rows.map(publicUser) };
  }));

  r.get('/api/friends', wrap((req) => {
    const me = req.user.id;
    const rows = q.all('SELECT * FROM friendships WHERE from_id = ? OR to_id = ?', me, me);
    const out = { friends: [], incoming: [], outgoing: [] };
    for (const f of rows) {
      const other = publicUser(userById(f.from_id === me ? f.to_id : f.from_id));
      if (f.status === 'accepted') out.friends.push(other);
      else if (f.to_id === me) out.incoming.push(other);
      else out.outgoing.push(other);
    }
    out.friends.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
    return out;
  }));

  r.post('/api/friends/request', wrap((req) => {
    const me = req.user.id, other = String(req.body.userId || '');
    if (other === me || !userById(other)) bad('Nie ma takiego gracza.');
    const existing = q.get('SELECT * FROM friendships WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', me, other, other, me);
    if (existing?.status === 'accepted') return { ok: true };
    if (existing && existing.from_id === other) {
      q.run("UPDATE friendships SET status = 'accepted' WHERE from_id = ? AND to_id = ?", other, me);
      notify(other, 'friend_accepted', { user: publicUser(req.user) });
    } else if (!existing) {
      q.run("INSERT INTO friendships (from_id, to_id, status, created_at) VALUES (?, ?, 'pending', ?)", me, other, Date.now());
      notify(other, 'friend_request', { user: publicUser(req.user) });
    }
    emitTo([me, other], 'friends:changed', {});
    return { ok: true };
  }));

  r.post('/api/friends/accept', wrap((req) => {
    const me = req.user.id, other = String(req.body.userId || '');
    const res = q.run("UPDATE friendships SET status = 'accepted' WHERE from_id = ? AND to_id = ? AND status = 'pending'", other, me);
    if (!res.changes) bad('Brak zaproszenia.');
    notify(other, 'friend_accepted', { user: publicUser(req.user) });
    emitTo([me, other], 'friends:changed', {});
    return { ok: true };
  }));

  r.post('/api/friends/remove', wrap((req) => {
    const me = req.user.id, other = String(req.body.userId || '');
    q.run('DELETE FROM friendships WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', me, other, other, me);
    emitTo([me, other], 'friends:changed', {});
    return { ok: true };
  }));

  // ---- powiadomienia ----
  r.get('/api/notifications', wrap((req) => ({
    notifications: q.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50', req.user.id)
      .map((n) => ({ ...n, data: JSON.parse(n.data) })),
  })));
  r.post('/api/notifications/read', wrap((req) => {
    if (req.body.all) q.run('UPDATE notifications SET read = 1 WHERE user_id = ?', req.user.id);
    else for (const id of [].concat(req.body.ids || [])) q.run('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?', id, req.user.id);
    return { ok: true };
  }));

  // ---- lobby ----
  r.get('/api/lobbies', wrap((req) => {
    const me = req.user.id;
    const rows = q.all(`SELECT * FROM lobbies WHERE status = 'open' ORDER BY created_at DESC LIMIT 200`);
    const friends = new Set(friendIds(me));
    const visible = rows.filter((l) => l.owner_id === me || l.visibility === 'public'
      || (l.visibility === 'friends' && friends.has(l.owner_id))
      || q.get('SELECT 1 FROM lobby_invites WHERE lobby_id = ? AND user_id = ?', l.id, me)
      || q.get('SELECT 1 FROM lobby_members WHERE lobby_id = ? AND user_id = ?', l.id, me));
    return { lobbies: visible.map((l) => lobbyView(l, me)), games: games.userGames(me) };
  }));

  r.post('/api/lobbies', wrap((req) => {
    const me = req.user.id;
    const name = String(req.body.name || '').trim().slice(0, 40) || `Gra gracza ${req.user.name}`;
    const visibility = ['public', 'friends', 'invite'].includes(req.body.visibility) ? req.body.visibility : 'public';
    const settings = engine.sanitizeSettings(req.body.settings || {});
    const id = newId();
    tx(() => {
      q.run(`INSERT INTO lobbies (id, owner_id, name, visibility, invite_code, settings, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`, id, me, name, visibility, crypto.randomBytes(6).toString('base64url'), JSON.stringify(settings), Date.now());
      q.run('INSERT INTO lobby_members (lobby_id, user_id, joined_at) VALUES (?, ?, ?)', id, me, Date.now());
    });
    broadcastLobby(id);
    return { lobby: lobbyView(getLobby(id), me) };
  }));

  r.get('/api/lobbies/:id', wrap((req) => {
    const lobby = getLobby(req.params.id);
    if (!canSeeLobby(lobby, req.user.id, req.query.code)) bad('To lobby jest prywatne.', 403);
    return { lobby: lobbyView(lobby, req.user.id) };
  }));

  r.patch('/api/lobbies/:id', wrap((req) => {
    const lobby = getLobby(req.params.id);
    if (lobby.owner_id !== req.user.id) bad('Tylko właściciel może zmieniać ustawienia.', 403);
    if (lobby.status !== 'open') bad('Gra już wystartowała.');
    const name = req.body.name !== undefined ? String(req.body.name).trim().slice(0, 40) || lobby.name : lobby.name;
    const visibility = ['public', 'friends', 'invite'].includes(req.body.visibility) ? req.body.visibility : lobby.visibility;
    const settings = req.body.settings ? engine.sanitizeSettings(req.body.settings, JSON.parse(lobby.settings)) : JSON.parse(lobby.settings);
    if (lobbyMembers(lobby.id).length > settings.maxPlayers) bad('W lobby jest już więcej graczy niż nowy limit.');
    q.run('UPDATE lobbies SET name = ?, visibility = ?, settings = ? WHERE id = ?', name, visibility, JSON.stringify(settings), lobby.id);
    broadcastLobby(lobby.id);
    return { lobby: lobbyView(getLobby(lobby.id), req.user.id) };
  }));

  r.post('/api/lobbies/:id/join', wrap((req) => {
    const lobby = getLobby(req.params.id);
    const me = req.user.id;
    if (lobby.status !== 'open') bad('Gra już wystartowała.');
    if (!canSeeLobby(lobby, me, req.body.code) || (lobby.visibility === 'invite' && lobby.owner_id !== me
      && !q.get('SELECT 1 FROM lobby_invites WHERE lobby_id = ? AND user_id = ?', lobby.id, me) && req.body.code !== lobby.invite_code)) {
      bad('Potrzebujesz zaproszenia do tego lobby.', 403);
    }
    const members = lobbyMembers(lobby.id);
    if (members.some((m) => m.id === me)) return { lobby: lobbyView(lobby, me) };
    if (members.length >= JSON.parse(lobby.settings).maxPlayers) bad('Lobby jest pełne.');
    q.run('INSERT INTO lobby_members (lobby_id, user_id, joined_at) VALUES (?, ?, ?)', lobby.id, me, Date.now());
    q.run('DELETE FROM lobby_invites WHERE lobby_id = ? AND user_id = ?', lobby.id, me);
    broadcastLobby(lobby.id);
    return { lobby: lobbyView(lobby, me) };
  }));

  r.post('/api/lobbies/:id/leave', wrap((req) => {
    const lobby = getLobby(req.params.id);
    if (lobby.status !== 'open') bad('Gra już wystartowała.');
    const me = req.user.id;
    if (lobby.owner_id === me) {
      const remaining = lobbyMembers(lobby.id).filter((m) => m.id !== me);
      if (!remaining.length) {
        q.run('DELETE FROM lobbies WHERE id = ?', lobby.id);
        getIO()?.emit('lobbies:changed');
        return { ok: true };
      }
      q.run('UPDATE lobbies SET owner_id = ? WHERE id = ?', remaining[0].id, lobby.id);
    }
    q.run('DELETE FROM lobby_members WHERE lobby_id = ? AND user_id = ?', lobby.id, me);
    emitTo([me], 'lobby:left', { lobbyId: lobby.id });
    broadcastLobby(lobby.id);
    return { ok: true };
  }));

  r.post('/api/lobbies/:id/kick', wrap((req) => {
    const lobby = getLobby(req.params.id);
    if (lobby.owner_id !== req.user.id) bad('Tylko właściciel może wyrzucać graczy.', 403);
    const uid = String(req.body.userId || '');
    if (uid === req.user.id) bad('Nie możesz wyrzucić siebie.');
    q.run('DELETE FROM lobby_members WHERE lobby_id = ? AND user_id = ?', lobby.id, uid);
    emitTo([uid], 'lobby:left', { lobbyId: lobby.id, kicked: true });
    broadcastLobby(lobby.id);
    return { ok: true };
  }));

  r.post('/api/lobbies/:id/invite', wrap((req) => {
    const lobby = getLobby(req.params.id);
    const me = req.user.id;
    if (!q.get('SELECT 1 FROM lobby_members WHERE lobby_id = ? AND user_id = ?', lobby.id, me)) bad('Nie jesteś w tym lobby.', 403);
    if (lobby.status !== 'open') bad('Gra już wystartowała.');
    const friends = new Set(friendIds(me));
    let sent = 0;
    for (const uid of [].concat(req.body.userIds || [])) {
      if (!friends.has(uid)) continue;
      q.run('INSERT OR REPLACE INTO lobby_invites (lobby_id, user_id, invited_by, created_at) VALUES (?, ?, ?, ?)', lobby.id, uid, me, Date.now());
      notify(uid, 'lobby_invite', { lobbyId: lobby.id, lobbyName: lobby.name, from: publicUser(req.user) });
      sent++;
    }
    return { ok: true, sent };
  }));

  r.post('/api/lobbies/:id/start', wrap((req) => {
    const lobby = getLobby(req.params.id);
    if (lobby.owner_id !== req.user.id) bad('Tylko właściciel może rozpocząć grę.', 403);
    if (lobby.status !== 'open') bad('Gra już wystartowała.');
    const state = games.startGameFromLobby(lobby);
    broadcastLobby(lobby.id);
    return { gameId: state.id };
  }));

  // ---- gra ----
  const playerGuard = (req) => {
    if (!games.isPlayer(req.params.id, req.user.id)) bad('Nie grasz w tej grze.', 403);
  };

  r.get('/api/games/:id', wrap((req) => {
    playerGuard(req);
    const state = games.loadGame(req.params.id) || bad('Gra nie istnieje.', 404);
    return { game: engine.viewFor(state, req.user.id) };
  }));

  r.post('/api/games/:id/action', wrap((req) => {
    playerGuard(req);
    const b = req.body || {};
    games.mutate(req.params.id, (s) => engine.performAction(s, req.user.id,
      { type: b.type, x: Number(b.x), y: Number(b.y), targetId: b.targetId, amount: Number(b.amount) || 1 }));
    return { game: engine.viewFor(games.loadGame(req.params.id), req.user.id) };
  }));

  r.post('/api/games/:id/cancel', wrap((req) => {
    playerGuard(req);
    games.mutate(req.params.id, (s) => engine.cancelQueued(s, req.user.id, String(req.body.qid)));
    return { game: engine.viewFor(games.loadGame(req.params.id), req.user.id) };
  }));

  r.post('/api/games/:id/place', wrap((req) => {
    playerGuard(req);
    games.mutate(req.params.id, (s) => engine.choosePosition(s, req.user.id, Number(req.body.x), Number(req.body.y)));
    return { game: engine.viewFor(games.loadGame(req.params.id), req.user.id) };
  }));

  r.post('/api/games/:id/resign', wrap((req) => {
    playerGuard(req);
    games.mutate(req.params.id, (s) => engine.resign(s, req.user.id));
    return { ok: true };
  }));

  // głosowanie poległych
  r.post('/api/games/:id/ghost-vote', wrap((req) => {
    playerGuard(req);
    games.mutate(req.params.id, (s) => engine.ghostVote(s, req.user.id, req.body?.targetId || null));
    return { game: engine.viewFor(games.loadGame(req.params.id), req.user.id) };
  }));

  // kasyno (gdy w ustawieniach włączono „gambling”)
  r.post('/api/games/:id/casino', wrap((req) => {
    playerGuard(req);
    const b = req.body || {};
    games.mutate(req.params.id, (s) => {
      if (b.game === 'blackjack') return engine.blackjack(s, req.user.id, String(b.action));
      if (b.game === 'roulette') return engine.roulette(s, req.user.id, { bet: String(b.bet), number: b.number, amount: b.amount });
      throw new engine.GameError('Nieznana gra.');
    });
    return { game: engine.viewFor(games.loadGame(req.params.id), req.user.id) };
  }));

  // grupy (nieformalne sojusze) – widoczne tylko dla członków
  r.get('/api/games/:id/groups', wrap((req) => {
    playerGuard(req);
    const groups = q.all(`SELECT g.* FROM chat_groups g JOIN chat_group_members m ON m.group_id = g.id
      WHERE g.game_id = ? AND m.user_id = ? ORDER BY g.created_at`, req.params.id, req.user.id);
    return {
      groups: groups.map((g) => ({
        id: g.id, name: g.name, createdBy: g.created_by,
        members: q.all('SELECT user_id FROM chat_group_members WHERE group_id = ?', g.id).map((m) => m.user_id),
      })),
    };
  }));

  r.post('/api/games/:id/groups', wrap((req) => {
    playerGuard(req);
    const name = String(req.body.name || '').trim().slice(0, 30) || 'Sojusz';
    const players = new Set(q.all('SELECT user_id FROM game_players WHERE game_id = ?', req.params.id).map((r) => r.user_id));
    const members = [...new Set([req.user.id, ...[].concat(req.body.memberIds || [])])].filter((id) => players.has(id));
    if (members.length < 2) bad('Grupa musi mieć co najmniej 2 osoby.');
    const id = newId();
    tx(() => {
      q.run('INSERT INTO chat_groups (id, game_id, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)', id, req.params.id, name, req.user.id, Date.now());
      for (const m of members) q.run('INSERT INTO chat_group_members (group_id, user_id) VALUES (?, ?)', id, m);
    });
    for (const m of members.filter((m) => m !== req.user.id)) {
      notify(m, 'group_added', { gameId: req.params.id, groupName: name, from: publicUser(req.user) });
    }
    emitTo(members, 'groups:changed', { gameId: req.params.id });
    return { ok: true, id };
  }));

  r.post('/api/groups/:gid/members', wrap((req) => {
    const g = q.get('SELECT * FROM chat_groups WHERE id = ?', req.params.gid) || bad('Brak grupy.', 404);
    if (!q.get('SELECT 1 FROM chat_group_members WHERE group_id = ? AND user_id = ?', g.id, req.user.id)) bad('Nie jesteś w tej grupie.', 403);
    const uid = String(req.body.userId || '');
    if (!games.isPlayer(g.game_id, uid)) bad('Ten gracz nie gra w tej grze.');
    q.run('INSERT OR IGNORE INTO chat_group_members (group_id, user_id) VALUES (?, ?)', g.id, uid);
    notify(uid, 'group_added', { gameId: g.game_id, groupName: g.name, from: publicUser(req.user) });
    emitTo(channelMembers(`group:${g.id}`), 'groups:changed', { gameId: g.game_id });
    return { ok: true };
  }));

  r.post('/api/groups/:gid/leave', wrap((req) => {
    const g = q.get('SELECT * FROM chat_groups WHERE id = ?', req.params.gid) || bad('Brak grupy.', 404);
    const before = channelMembers(`group:${g.id}`);
    q.run('DELETE FROM chat_group_members WHERE group_id = ? AND user_id = ?', g.id, req.user.id);
    if (before.length <= 1) q.run('DELETE FROM chat_groups WHERE id = ?', g.id);
    emitTo(before, 'groups:changed', { gameId: g.game_id });
    return { ok: true };
  }));

  // ---- czat ----
  r.get('/api/chat/:channel', wrap((req) => {
    const ch = req.params.channel;
    if (!canUseChannel(ch, req.user.id)) bad('Brak dostępu do tego czatu.', 403);
    const rows = q.all('SELECT * FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 100', ch).reverse();
    const users = new Map();
    return {
      messages: rows.map((m) => {
        if (!users.has(m.sender_id)) users.set(m.sender_id, publicUser(userById(m.sender_id)));
        return { id: m.id, channel: m.channel, sender: users.get(m.sender_id), text: m.text, created_at: m.created_at };
      }),
    };
  }));
  r.post('/api/chat/:channel', wrap((req) => ({ message: postMessage(req.params.channel, req.user, req.body.text) })));

  return r;
}

export function autoStartLobby(lobby) {
  games.startGameFromLobby(lobby);
  broadcastLobby(lobby.id);
}
