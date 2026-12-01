// Wspólne helpery czasu rzeczywistego: socket.io, powiadomienia, obecność.
import { q } from './db.js';

let io = null;
const online = new Map(); // userId -> liczba socketów

export function setIO(instance) { io = instance; }
export function getIO() { return io; }

export function markOnline(userId, delta) {
  const n = (online.get(userId) || 0) + delta;
  if (n <= 0) online.delete(userId); else online.set(userId, n);
  return n;
}
export const isOnline = (userId) => online.has(userId);

export function emitTo(userIds, event, payload) {
  if (!io) return;
  for (const id of new Set(userIds)) io.to(`user:${id}`).emit(event, payload);
}

export function notify(userId, type, data) {
  const now = Date.now();
  const r = q.run('INSERT INTO notifications (user_id, type, data, created_at) VALUES (?, ?, ?, ?)', userId, type, JSON.stringify(data), now);
  emitTo([userId], 'notification', { id: Number(r.lastInsertRowid), type, data, read: 0, created_at: now });
}

export function publicUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, avatar: u.avatar || null, tag: u.id.slice(0, 4).toUpperCase(), online: isOnline(u.id) };
}
