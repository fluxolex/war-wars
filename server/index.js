import './env.js';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { authRouter, userFromCookieHeader, devLoginEnabled } from './auth.js';
import { apiRouter, postMessage, friendIds, autoStartLobby } from './api.js';
import { setIO, markOnline, emitTo } from './hub.js';
import { startScheduler } from './games.js';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(authRouter());
app.use(apiRouter());
app.use(express.static(path.resolve('public')));

const server = http.createServer(app);
const io = new Server(server);
setIO(io);

io.use((socket, next) => {
  const user = userFromCookieHeader(socket.handshake.headers.cookie);
  if (!user) return next(new Error('unauthorized'));
  socket.data.user = user;
  next();
});

io.on('connection', (socket) => {
  const user = socket.data.user;
  socket.join(`user:${user.id}`);
  if (markOnline(user.id, 1) === 1) emitTo(friendIds(user.id), 'friends:changed', {});

  socket.on('chat:send', ({ channel, text } = {}, ack) => {
    try {
      postMessage(String(channel), user, text);
      ack?.({ ok: true });
    } catch (e) {
      ack?.({ error: e.message });
    }
  });

  socket.on('disconnect', () => {
    if (markOnline(user.id, -1) === 0) emitTo(friendIds(user.id), 'friends:changed', {});
  });
});

startScheduler(autoStartLobby);

if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
  console.warn('UWAGA: brak DATABASE_URL – dane gry zostaną utracone przy restarcie serwera (np. na Heroku raz na dobę).');
}

const port = Number(process.env.PORT || 3000);
server.listen(port, () => {
  console.log(`War Wars działa na http://localhost:${port}${devLoginEnabled() ? '  (logowanie deweloperskie włączone)' : ''}`);
});
