// Logowanie: email+hasło, Google, Facebook, Discord (OAuth2) + tryb deweloperski.
import crypto from 'node:crypto';
import express from 'express';
import { q, tx } from './db.js';
import { publicUser } from './hub.js';

export const COOKIE = 'ww_session';
// Adres publiczny: z BASE_URL albo z nagłówków żądania (działa za proxy Heroku dzięki trust proxy)
const baseUrl = (req) => (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
export const devLoginEnabled = () => process.env.ALLOW_DEV_LOGIN === '1' || process.env.NODE_ENV !== 'production';

export const newId = () => crypto.randomBytes(9).toString('base64url');

// ---------- hasła ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [, saltHex, hashHex] = stored.split('$');
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

// ---------- sesje ----------
export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
export function userFromCookieHeader(header) {
  const token = parseCookies(header)[COOKIE];
  if (!token) return null;
  return q.get('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?', token) || null;
}
function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  q.run('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)', token, userId, Date.now());
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 1000 * 60 * 60 * 24 * 60,
  });
}

export function requireUser(req, res, next) {
  const user = userFromCookieHeader(req.headers.cookie);
  if (!user) return res.status(401).json({ error: 'Musisz się zalogować.' });
  req.user = user;
  next();
}

function cleanName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
}

function createUser({ name, email = null, passwordHash = null, avatar = null }) {
  const id = newId();
  q.run('INSERT INTO users (id, name, email, password_hash, avatar, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id, cleanName(name) || 'Gracz', email, passwordHash, avatar, Date.now());
  return q.get('SELECT * FROM users WHERE id = ?', id);
}

// ---------- OAuth ----------
const PROVIDERS = {
  google: {
    label: 'Google',
    env: 'GOOGLE',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    async profile(token) {
      const p = await (await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token}` } })).json();
      return { id: p.sub, name: p.name, email: p.email_verified ? p.email : null, avatar: p.picture };
    },
  },
  facebook: {
    label: 'Facebook',
    env: 'FACEBOOK',
    authUrl: 'https://www.facebook.com/v19.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v19.0/oauth/access_token',
    scope: 'public_profile,email',
    async profile(token) {
      const p = await (await fetch(`https://graph.facebook.com/me?fields=id,name,email,picture&access_token=${encodeURIComponent(token)}`)).json();
      return { id: p.id, name: p.name, email: p.email || null, avatar: p.picture?.data?.url };
    },
  },
  discord: {
    label: 'Discord',
    env: 'DISCORD',
    authUrl: 'https://discord.com/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    scope: 'identify email',
    async profile(token) {
      const p = await (await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${token}` } })).json();
      return {
        id: p.id, name: p.global_name || p.username, email: p.verified ? p.email : null,
        avatar: p.avatar ? `https://cdn.discordapp.com/avatars/${p.id}/${p.avatar}.png` : null,
      };
    },
  },
};
const creds = (p) => ({ id: process.env[`${p.env}_CLIENT_ID`], secret: process.env[`${p.env}_CLIENT_SECRET`] });
const configured = (key) => { const c = creds(PROVIDERS[key]); return Boolean(c.id && c.secret); };

function loginWithIdentity(provider, prof) {
  return tx(() => {
    const ident = q.get('SELECT user_id FROM identities WHERE provider = ? AND provider_id = ?', provider, String(prof.id));
    if (ident) return q.get('SELECT * FROM users WHERE id = ?', ident.user_id);
    let user = prof.email ? q.get('SELECT * FROM users WHERE email = ?', prof.email.toLowerCase()) : null;
    if (!user) user = createUser({ name: prof.name, email: prof.email?.toLowerCase() || null, avatar: prof.avatar });
    q.run('INSERT INTO identities (provider, provider_id, user_id) VALUES (?, ?, ?)', provider, String(prof.id), user.id);
    return user;
  });
}

export function authRouter() {
  const r = express.Router();

  r.get('/api/auth/providers', (req, res) => {
    res.json({
      oauth: Object.entries(PROVIDERS).map(([key, p]) => ({ key, label: p.label, enabled: configured(key) })),
      dev: devLoginEnabled(),
    });
  });

  r.get('/api/me', (req, res) => {
    const u = userFromCookieHeader(req.headers.cookie);
    res.json({ user: u ? { ...publicUser(u), email: u.email } : null });
  });

  r.post('/api/auth/register', (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const name = cleanName(req.body.name);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Niepoprawny email.' });
    if (password.length < 8) return res.status(400).json({ error: 'Hasło musi mieć co najmniej 8 znaków.' });
    if (name.length < 2) return res.status(400).json({ error: 'Nazwa musi mieć co najmniej 2 znaki.' });
    if (q.get('SELECT 1 FROM users WHERE email = ?', email)) return res.status(409).json({ error: 'Konto z tym emailem już istnieje.' });
    const user = createUser({ name, email, passwordHash: hashPassword(password) });
    startSession(req, res, user.id);
    res.json({ user: publicUser(user) });
  });

  r.post('/api/auth/login', (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const user = q.get('SELECT * FROM users WHERE email = ?', email);
    if (!user || !verifyPassword(String(req.body.password || ''), user.password_hash)) {
      return res.status(401).json({ error: 'Zły email lub hasło.' });
    }
    startSession(req, res, user.id);
    res.json({ user: publicUser(user) });
  });

  // Szybkie logowanie do testów lokalnych (wyłączone gdy NODE_ENV=production)
  r.post('/api/auth/dev', (req, res) => {
    if (!devLoginEnabled()) return res.status(404).end();
    const name = cleanName(req.body.name);
    if (name.length < 2) return res.status(400).json({ error: 'Podaj nazwę (min. 2 znaki).' });
    const user = loginWithIdentity('dev', { id: name.toLowerCase(), name });
    startSession(req, res, user.id);
    res.json({ user: publicUser(user) });
  });

  r.post('/api/auth/logout', (req, res) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) q.run('DELETE FROM sessions WHERE token = ?', token);
    res.clearCookie(COOKIE);
    res.json({ ok: true });
  });

  r.patch('/api/me', requireUser, (req, res) => {
    const name = cleanName(req.body.name);
    if (name.length < 2) return res.status(400).json({ error: 'Nazwa musi mieć co najmniej 2 znaki.' });
    q.run('UPDATE users SET name = ? WHERE id = ?', name, req.user.id);
    res.json({ user: publicUser({ ...req.user, name }) });
  });

  r.get('/auth/:provider', (req, res) => {
    const p = PROVIDERS[req.params.provider];
    if (!p || !configured(req.params.provider)) return res.status(404).send('Ten sposób logowania nie jest skonfigurowany.');
    const state = crypto.randomBytes(16).toString('base64url');
    res.cookie('ww_oauth_state', state, { httpOnly: true, sameSite: 'lax', maxAge: 10 * 60 * 1000 });
    const url = new URL(p.authUrl);
    url.search = new URLSearchParams({
      client_id: creds(p).id,
      redirect_uri: `${baseUrl(req)}/auth/${req.params.provider}/callback`,
      response_type: 'code',
      scope: p.scope,
      state,
    }).toString();
    res.redirect(url.toString());
  });

  r.get('/auth/:provider/callback', async (req, res) => {
    const key = req.params.provider;
    const p = PROVIDERS[key];
    try {
      if (!p || !configured(key)) throw new Error('provider');
      const expected = parseCookies(req.headers.cookie).ww_oauth_state;
      if (!expected || expected !== req.query.state) throw new Error('state');
      res.clearCookie('ww_oauth_state');
      const body = new URLSearchParams({
        client_id: creds(p).id,
        client_secret: creds(p).secret,
        code: String(req.query.code || ''),
        grant_type: 'authorization_code',
        redirect_uri: `${baseUrl(req)}/auth/${key}/callback`,
      });
      const tokRes = await fetch(p.tokenUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body,
      });
      const tok = await tokRes.json();
      if (!tok.access_token) throw new Error('token');
      const prof = await p.profile(tok.access_token);
      if (!prof?.id) throw new Error('profile');
      const user = loginWithIdentity(key, prof);
      startSession(req, res, user.id);
      res.redirect('/#/');
    } catch (e) {
      console.error('OAuth error', key, e.message);
      res.redirect('/#/login?error=oauth');
    }
  });

  return r;
}
