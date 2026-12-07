// War Wars – klient przeglądarkowy (vanilla JS, bez kroku budowania)
import { icon, brand, logoMark } from './icons.js';

// ---------- helpery ----------
// replaceChildren/append pomijają null/false i spłaszczają tablice (wygodne przy warunkowym renderowaniu)
for (const m of ['replaceChildren', 'append']) {
  const orig = Element.prototype[m];
  Element.prototype[m] = function (...kids) { return orig.apply(this, kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false)); };
}
const $ = (sel, root = document) => root.querySelector(sel);
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
// przycisk z ikoną: btn('plus', 'Dodaj', { class: 'small' })
const btn = (ic, label, attrs = {}) => h('button', attrs, ic ? icon(ic) : null, label ? h('span', {}, label) : null);
const iconBtn = (ic, title, attrs = {}) => h('button', { ...attrs, title, 'aria-label': title, class: `icon-btn ${attrs.class || ''}` }, icon(ic));

async function api(path, body, method) {
  const res = await fetch(path, {
    method: method || (body !== undefined ? 'POST' : 'GET'),
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth')) { state.me = null; go('#/login'); }
    throw new Error(data.error || `Błąd ${res.status}`);
  }
  return data;
}
function toast(text, { error = false, onClick, ic } = {}) {
  const t = h('div', { class: `toast${error ? ' error' : ''}`, onclick: () => { onClick?.(); t.remove(); } },
    h('span', { class: 'toast-ic' }, icon(ic || (error ? 'x' : 'bell'))), h('span', {}, text));
  $('#toasts').append(t);
  setTimeout(() => t.classList.add('out'), 5600);
  setTimeout(() => t.remove(), 6000);
}
const fail = (e) => toast(e.message || String(e), { error: true });
function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'przed chwilą';
  if (s < 3600) return `${Math.floor(s / 60)} min temu`;
  if (s < 86400) return `${Math.floor(s / 3600)} godz. temu`;
  return new Date(ts).toLocaleDateString('pl-PL');
}
function fmtDuration(ms) {
  if (ms <= 0) return '00:00';
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  if (d) return `${d}d ${p(hh)}:${p(mm)}`;
  if (hh) return `${hh}:${p(mm)}:${p(ss)}`;
  return `${p(mm)}:${p(ss)}`;
}
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
function modal(title, ...content) {
  const bg = h('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg) close(); } });
  const close = () => { bg.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);
  bg.append(h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'modal-h' }, typeof title === 'string' ? h('h2', {}, title) : title, iconBtn('x', 'Zamknij', { onclick: close })),
    h('div', { class: 'modal-b' }, ...content)));
  $('#modal-root').append(bg);
  return close;
}
// karta z nagłówkiem
const card = (ic, title, right, ...body) => h('section', { class: 'card' },
  title ? h('div', { class: 'card-h' }, ic ? h('span', { class: 'card-ic' }, icon(ic)) : null, h('h2', {}, title), h('div', { class: 'spacer' }), right) : null,
  h('div', { class: 'card-b' }, ...body));
const emptyState = (ic, text) => h('div', { class: 'empty' }, h('span', { class: 'empty-ic' }, icon(ic)), h('span', {}, text));

// ---------- stan globalny ----------
const state = { me: null, socket: null, notifications: [], friends: { friends: [], incoming: [], outgoing: [] } };
const listeners = {}; // zdarzenia socket -> handlery bieżącego widoku
function onSocket(event, fn) { (listeners[event] ||= new Set()).add(fn); return () => listeners[event].delete(fn); }
let viewCleanup = [];

const colorCache = {};
function colorFor(id) {
  if (colorCache[id]) return colorCache[id];
  let hsh = 0; for (const c of id) hsh = (hsh * 31 + c.charCodeAt(0)) | 0;
  return (colorCache[id] = `hsl(${Math.abs(hsh) % 360} 55% 58%)`);
}
const initials = (name) => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
function avatar(u, { size = 32, color, status } = {}) {
  const c = color || colorFor(u.id);
  return h('span', { class: 'avatar', style: { width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.4}px`, '--c': c } },
    u.avatar ? h('img', { src: u.avatar, alt: '', referrerpolicy: 'no-referrer' }) : initials(u.name),
    status !== undefined ? h('span', { class: `presence${status ? ' on' : ''}`, title: status ? 'online' : 'offline' }) : null);
}
const userLabel = (u, extra) => h('div', { class: 'user-label' }, avatar(u, { status: u.online }),
  h('div', { class: 'user-text' }, h('span', { class: 'user-name' }, u.name), h('span', { class: 'tag' }, extra ?? `#${u.tag}`)));

function connectSocket() {
  if (state.socket) return;
  const s = io({ withCredentials: true });
  state.socket = s;
  const fwd = (ev) => s.on(ev, (p) => listeners[ev]?.forEach((fn) => fn(p)));
  ['game:update', 'lobby:update', 'lobby:started', 'lobby:left', 'lobbies:changed', 'chat:message', 'groups:changed', 'friends:changed'].forEach(fwd);
  s.on('notification', (n) => {
    state.notifications.unshift(n);
    renderBell();
    const { text, href, ic } = describeNotif(n);
    toast(text, { ic, onClick: () => href && go(href) });
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      new Notification('War Wars', { body: text, icon: '/favicon.svg' });
    }
  });
  s.on('friends:changed', loadFriends);
  s.on('connect_error', (e) => { if (e.message === 'unauthorized') { s.disconnect(); state.socket = null; } });
}

// ---------- powiadomienia ----------
function describeNotif(n) {
  const d = n.data;
  switch (n.type) {
    case 'friend_request': return { ic: 'userPlus', text: `${d.user.name} zaprasza Cię do znajomych.`, href: '#/friends' };
    case 'friend_accepted': return { ic: 'users', text: `${d.user.name} przyjął zaproszenie do znajomych.`, href: '#/friends' };
    case 'lobby_invite': return { ic: 'mail', text: `${d.from.name} zaprasza Cię do lobby „${d.lobbyName}”.`, href: `#/lobby/${d.lobbyId}` };
    case 'game_started': return { ic: 'play', text: `Gra „${d.lobbyName}” wystartowała!`, href: `#/game/${d.gameId}` };
    case 'game_over': return { ic: 'trophy', text: d.youWon ? 'Wygrałeś grę!' : `Gra zakończona. ${d.winner ? `Zwycięzca: ${d.winner}` : 'Remis.'}`, href: `#/game/${d.gameId}` };
    case 'group_added': return { ic: 'shield', text: `${d.from.name} dodał Cię do grupy „${d.groupName}”.`, href: `#/game/${d.gameId}` };
    default: return { ic: 'bell', text: d.text || n.type, href: null };
  }
}
async function loadNotifications() {
  const { notifications } = await api('/api/notifications');
  state.notifications = notifications;
  renderBell();
}
function renderBell() {
  const unread = state.notifications.filter((n) => !n.read).length;
  const b = $('#bell-badge');
  b.hidden = !unread; b.textContent = unread > 9 ? '9+' : unread;
  const panel = $('#notif-panel');
  if (panel.hidden) return;
  panel.replaceChildren(
    h('div', { class: 'dropdown-h' }, h('b', {}, 'Powiadomienia'), h('div', { class: 'spacer' }),
      unread ? h('button', { class: 'link-btn', onclick: async () => { await api('/api/notifications/read', { all: true }); state.notifications.forEach((n) => (n.read = 1)); renderBell(); } }, 'Oznacz jako przeczytane') : null),
    state.notifications.length ? state.notifications.map((n) => {
      const { text, href, ic } = describeNotif(n);
      const actions = [];
      if (n.type === 'lobby_invite') actions.push(btn('play', 'Dołącz', { class: 'small', onclick: () => joinLobby(n.data.lobbyId).catch(fail) }));
      if (n.type === 'friend_request' && state.friends.incoming.some((u) => u.id === n.data.user.id)) {
        actions.push(btn('check', 'Akceptuj', { class: 'small', onclick: () => api('/api/friends/accept', { userId: n.data.user.id }).then(loadFriends).catch(fail) }));
      }
      if (href) actions.push(h('button', { class: 'ghost small', onclick: () => go(href) }, 'Pokaż'));
      return h('div', { class: `notif${n.read ? '' : ' unread'}`, onclick: () => { if (!n.read) { n.read = 1; api('/api/notifications/read', { ids: [n.id] }); renderBell(); } } },
        h('span', { class: 'notif-ic' }, icon(ic)),
        h('div', { class: 'notif-body' }, h('div', {}, text), h('div', { class: 'when' }, timeAgo(n.created_at)), actions.length ? h('div', { class: 'row' }, actions) : null));
    }) : emptyState('inbox', 'Brak powiadomień'));
}
$('#bell').prepend(icon('bell'));
$('#logo').prepend(logoMark(30));
$('#bell').addEventListener('click', (e) => {
  e.stopPropagation();
  const p = $('#notif-panel');
  p.hidden = !p.hidden;
  renderBell();
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
});
document.addEventListener('click', (e) => { if (!e.target.closest('.bell-wrap')) $('#notif-panel').hidden = true; });

async function loadFriends() {
  if (!state.me) return;
  state.friends = await api('/api/friends');
  renderTop();
  listeners['friends:refresh']?.forEach((fn) => fn());
}

$('#me-btn').addEventListener('click', () => {
  const name = h('input', { value: state.me.name, maxlength: 24 });
  const close = modal('Twoje konto',
    h('div', { class: 'profile' }, avatar(state.me, { size: 56 }), h('div', {}, h('div', { class: 'user-name lg' }, state.me.name), h('div', { class: 'tag' }, `${state.me.name}#${state.me.tag}`))),
    h('p', { class: 'muted small' }, 'Podaj swój tag znajomym, żeby mogli Cię łatwo znaleźć.'),
    h('label', { class: 'field' }, h('span', {}, 'Nazwa gracza'), name),
    h('div', { class: 'row' },
      btn('save', 'Zapisz', { onclick: async () => { try { const r = await api('/api/me', { name: name.value }, 'PATCH'); Object.assign(state.me, r.user); renderTop(); close(); } catch (e) { fail(e); } } }),
      h('div', { class: 'spacer' }),
      btn('logout', 'Wyloguj', { class: 'danger', onclick: async () => { await api('/api/auth/logout', {}); location.hash = '#/login'; location.reload(); } })));
});

function renderTop() {
  $('#topbar').hidden = !state.me;
  if (!state.me) return;
  $('#me-btn').replaceChildren(avatar(state.me, { size: 30 }), h('span', { class: 'me-name' }, state.me.name));
  const hash = location.hash || '#/';
  const inc = state.friends.incoming.length;
  const link = (href, ic, label, active, badge) => h('a', { href, class: active ? 'active' : '' }, icon(ic), h('span', {}, label), badge ? h('span', { class: 'badge' }, badge) : null);
  $('#nav').replaceChildren(
    link('#/', 'grid', 'Gry', !hash.startsWith('#/friends')),
    link('#/friends', 'users', 'Znajomi', hash.startsWith('#/friends'), inc));
}

// ---------- routing ----------
function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
function parseHash() {
  const raw = (location.hash || '#/').slice(1);
  const [p, qs] = raw.split('?');
  return { parts: p.split('/').filter(Boolean), query: new URLSearchParams(qs || '') };
}
async function route() {
  viewCleanup.forEach((fn) => fn()); viewCleanup = [];
  const { parts, query } = parseHash();
  const app = $('#app');
  if (!state.me && parts[0] !== 'login') {
    sessionStorage.setItem('ww_after_login', location.hash);
    return go('#/login');
  }
  renderTop();
  document.body.classList.toggle('is-login', parts[0] === 'login');
  app.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' })));
  try {
    if (parts[0] === 'login') await viewLogin(app, query);
    else if (parts[0] === 'friends') await viewFriends(app);
    else if (parts[0] === 'lobby') await viewLobby(app, parts[1], query);
    else if (parts[0] === 'game') await viewGame(app, parts[1]);
    else await viewHome(app);
  } catch (e) {
    app.replaceChildren(card('x', 'Coś poszło nie tak', null, h('p', {}, e.message), h('a', { href: '#/', class: 'back' }, icon('chevronLeft'), 'Wróć do listy gier')));
  }
}
window.addEventListener('hashchange', route);

// ---------- logowanie ----------
async function viewLogin(app, query) {
  if (state.me) return go('#/');
  const providers = await api('/api/auth/providers');
  const err = h('div', { class: 'err' }, query.get('error') === 'oauth' ? 'Logowanie przez zewnętrzny serwis się nie powiodło.' : '');
  const after = () => { const to = sessionStorage.getItem('ww_after_login') || '#/'; sessionStorage.removeItem('ww_after_login'); boot(to); };
  let mode = 'login';
  const email = h('input', { type: 'email', placeholder: 'email@przyklad.pl', autocomplete: 'email', required: true });
  const pass = h('input', { type: 'password', placeholder: 'Minimum 8 znaków', autocomplete: 'current-password', required: true });
  const name = h('input', { placeholder: 'Jak mają Cię widzieć inni', maxlength: 24 });
  const nameField = h('label', { class: 'field', hidden: true }, h('span', {}, 'Nazwa gracza'), name);
  const submit = h('button', { type: 'submit', class: 'block' }, 'Zaloguj się');
  const tabs = h('div', { class: 'seg' });
  const setMode = (m) => {
    mode = m; nameField.hidden = m !== 'register'; submit.textContent = m === 'login' ? 'Zaloguj się' : 'Załóż konto';
    pass.autocomplete = m === 'login' ? 'current-password' : 'new-password';
    tabs.replaceChildren(
      h('button', { type: 'button', class: m === 'login' ? 'active' : '', onclick: () => setMode('login') }, 'Logowanie'),
      h('button', { type: 'button', class: m === 'register' ? 'active' : '', onclick: () => setMode('register') }, 'Rejestracja'));
  };
  setMode('login');
  const form = h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    try {
      const r = await api(mode === 'login' ? '/api/auth/login' : '/api/auth/register', { email: email.value, password: pass.value, name: name.value });
      state.me = r.user; after();
    } catch (ex) { err.textContent = ex.message; }
  } }, tabs, nameField, h('label', { class: 'field' }, h('span', {}, 'Email'), email), h('label', { class: 'field' }, h('span', {}, 'Hasło'), pass), submit);

  const devName = h('input', { placeholder: 'Nazwa testowego gracza' });
  const feature = (ic, title, text) => h('div', { class: 'feature' }, h('span', { class: 'feature-ic' }, icon(ic)), h('div', {}, h('b', {}, title), h('p', {}, text)));
  app.replaceChildren(h('div', { class: 'login' },
    h('div', { class: 'login-hero' },
      h('div', { class: 'hero-logo' }, logoMark(64)),
      h('h1', { class: 'hero-title' }, 'WAR', h('span', {}, 'WARS')),
      h('p', { class: 'hero-sub' }, 'Strategiczna gra wieloosobowa do ostatniego żywego. Jeden punkt akcji dziennie – wydaj go mądrze.'),
      h('div', { class: 'features' },
        feature('zap', 'Punkty akcji', 'Ruch, atak, prezent lub większy zasięg – każda decyzja się liczy.'),
        feature('eye', 'Mgła wojny', 'Nie widzisz życia, zasięgu ani ataków innych graczy.'),
        feature('shield', 'Tajne sojusze', 'Prywatne grupy i rozmowy z wybranymi graczami.'))),
    h('div', { class: 'login-panel' },
      h('h2', {}, 'Wejdź do gry'),
      h('div', { class: 'oauth' }, providers.oauth.map((p) => h('button', {
        class: `oauth-btn ${p.key}`, disabled: !p.enabled, title: p.enabled ? '' : 'Nie skonfigurowano na serwerze',
        onclick: () => { location.href = `/auth/${p.key}`; },
      }, brand(p.key), h('span', {}, `Kontynuuj z ${p.label}`)))),
      h('div', { class: 'sep' }, 'lub email'),
      form, err,
      providers.dev ? h('details', { class: 'dev' }, h('summary', {}, icon('code'), 'Tryb deweloperski'),
        h('form', { class: 'row nowrap', onsubmit: async (e) => {
          e.preventDefault();
          try { const r = await api('/api/auth/dev', { name: devName.value }); state.me = r.user; after(); } catch (ex) { err.textContent = ex.message; }
        } }, devName, h('button', { class: 'ghost' }, 'Wejdź'))) : null)));
}

// ---------- strona główna ----------
const VIS = { public: 'Publiczne', friends: 'Dla znajomych', invite: 'Tylko z zaproszeniem' };
const VIS_IC = { public: 'globe', friends: 'users', invite: 'lock' };
const visPill = (v) => h('span', { class: 'pill' }, icon(VIS_IC[v]), VIS[v]);
async function joinLobby(id, code) {
  await api(`/api/lobbies/${id}/join`, { code });
  go(`#/lobby/${id}${code ? `?code=${code}` : ''}`);
}

async function viewHome(app) {
  let gone = false;
  viewCleanup.push(() => { gone = true; });
  const name = h('input', { placeholder: 'np. Wojna o Kraków', maxlength: 40 });
  let vis = 'public';
  const visSeg = h('div', { class: 'seg seg-3' });
  const renderVis = () => visSeg.replaceChildren(Object.keys(VIS).map((k) => h('button', { type: 'button', class: vis === k ? 'active' : '', onclick: () => { vis = k; renderVis(); } }, icon(VIS_IC[k]), h('span', {}, VIS[k]))));
  renderVis();
  const createCard = card('plus', 'Nowe lobby', null,
    h('label', { class: 'field' }, h('span', {}, 'Nazwa'), name),
    h('div', { class: 'field' }, h('span', {}, 'Widoczność'), visSeg),
    btn('plus', 'Utwórz lobby', { class: 'block', onclick: async () => {
      try { const r = await api('/api/lobbies', { name: name.value, visibility: vis }); go(`#/lobby/${r.lobby.id}`); } catch (e) { fail(e); }
    } }),
    h('p', { class: 'muted small' }, 'Po utworzeniu ustawisz zasady gry i zaprosisz znajomych.'));
  const gamesBox = h('div');
  const lobbiesBox = h('div');
  const render = async () => {
    const { lobbies, games } = await api('/api/lobbies');
    if (gone) return;
    const active = games.filter((g) => g.status !== 'finished');
    const done = games.filter((g) => g.status === 'finished');
    gamesBox.replaceChildren(card('swords', 'Twoje gry', null,
      active.length ? h('div', { class: 'list' }, active.map((g) => h('a', { class: 'item item-link', href: `#/game/${g.id}` },
        h('span', { class: 'item-ic live' }, icon('swords')),
        h('div', { class: 'grow' }, h('div', { class: 'item-title' }, g.lobby_name), h('div', { class: 'muted small' }, `aktualizacja ${timeAgo(g.updated_at)}`)),
        h('span', { class: `pill ${g.status === 'placement' ? 'warn' : 'ok'}` }, g.status === 'placement' ? 'rozstawianie' : 'w toku'), icon('chevronRight'))))
        : emptyState('swords', 'Nie grasz teraz w żadnej grze.'),
      done.length ? [h('h3', { class: 'subhead' }, 'Zakończone'), h('div', { class: 'list' }, done.slice(0, 10).map((g) => h('a', { class: 'item item-link', href: `#/game/${g.id}` },
        h('span', { class: 'item-ic' }, icon('trophy')), h('div', { class: 'grow item-title' }, g.lobby_name), h('span', { class: 'pill' }, 'zakończona'), icon('chevronRight'))))] : null));
    lobbiesBox.replaceChildren(card('globe', 'Otwarte lobby', h('span', { class: 'count' }, lobbies.length),
      lobbies.length ? h('div', { class: 'list' }, lobbies.map((l) => {
        const full = l.members.length >= l.settings.maxPlayers;
        return h('div', { class: 'item' },
          avatar(l.owner, { size: 36 }),
          h('div', { class: 'grow' },
            h('div', { class: 'item-title' }, l.name, l.invited ? h('span', { class: 'pill accent' }, icon('mail'), 'zaproszenie') : null),
            h('div', { class: 'meta' }, visPill(l.visibility), h('span', {}, l.owner.name),
              h('span', { class: 'meta-i' }, icon('users'), `${l.members.length}/${l.settings.maxPlayers}`))),
          l.isMember ? h('button', { class: 'ghost small', onclick: () => go(`#/lobby/${l.id}`) }, 'Otwórz')
            : h('button', { class: 'small', disabled: full, onclick: () => joinLobby(l.id).catch(fail) }, full ? 'Pełne' : 'Dołącz'));
      })) : emptyState('globe', 'Brak otwartych lobby. Utwórz własne!')));
  };
  app.replaceChildren(
    h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, `Witaj, ${state.me.name}`), h('p', { class: 'muted' }, 'Dołącz do lobby lub stwórz własną wojnę.'))),
    h('div', { class: 'layout-2' }, h('div', { class: 'stack' }, createCard, gamesBox), lobbiesBox));
  await render();
  let t, dead = false;
  viewCleanup.push(() => { dead = true; clearTimeout(t); });
  viewCleanup.push(onSocket('lobbies:changed', () => { clearTimeout(t); t = setTimeout(() => { if (!dead) render().catch(() => {}); }, 300); }));
}

// ---------- znajomi ----------
async function viewFriends(app) {
  const results = h('div', { class: 'list' });
  const search = h('input', { placeholder: 'Nazwa, email lub tag (np. Ania#AB12)' });
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const { users } = await api(`/api/users/search?q=${encodeURIComponent(search.value)}`);
      const known = new Set([...state.friends.friends, ...state.friends.outgoing].map((u) => u.id));
      results.replaceChildren(users.map((u) => h('div', { class: 'item' }, userLabel(u),
        known.has(u.id) ? h('span', { class: 'pill' }, state.friends.friends.some((f) => f.id === u.id) ? 'znajomy' : 'wysłano')
          : btn('userPlus', 'Dodaj', { class: 'small', onclick: async (e) => { e.currentTarget.disabled = true; await api('/api/friends/request', { userId: u.id }).catch(fail); loadFriends(); } }))));
      if (!users.length && search.value.length >= 2) results.replaceChildren(emptyState('search', 'Nikogo nie znaleziono.'));
    }, 250);
  });
  const lists = h('div', { class: 'stack' });
  const render = () => {
    const f = state.friends;
    lists.replaceChildren(
      f.incoming.length ? card('userPlus', 'Zaproszenia do znajomych', h('span', { class: 'count accent' }, f.incoming.length),
        h('div', { class: 'list' }, f.incoming.map((u) => h('div', { class: 'item' }, userLabel(u),
          btn('check', 'Akceptuj', { class: 'small', onclick: () => api('/api/friends/accept', { userId: u.id }).then(loadFriends).catch(fail) }),
          iconBtn('x', 'Odrzuć', { onclick: () => api('/api/friends/remove', { userId: u.id }).then(loadFriends).catch(fail) }))))) : null,
      card('users', 'Znajomi', h('span', { class: 'count' }, f.friends.length),
        f.friends.length ? h('div', { class: 'list' }, f.friends.map((u) => h('div', { class: 'item' }, userLabel(u, u.online ? 'online' : `#${u.tag}`),
          iconBtn('message', 'Napisz wiadomość', { onclick: () => openDM(u) }),
          iconBtn('x', 'Usuń ze znajomych', { onclick: () => { if (confirm(`Usunąć ${u.name} ze znajomych?`)) api('/api/friends/remove', { userId: u.id }).then(loadFriends).catch(fail); } }))))
          : emptyState('users', 'Nie masz jeszcze znajomych – wyszukaj ich obok.')),
      f.outgoing.length ? card('mail', 'Wysłane zaproszenia', null,
        h('div', { class: 'list' }, f.outgoing.map((u) => h('div', { class: 'item' }, userLabel(u),
          h('button', { class: 'ghost small', onclick: () => api('/api/friends/remove', { userId: u.id }).then(loadFriends).catch(fail) }, 'Anuluj'))))) : null);
  };
  app.replaceChildren(
    h('div', { class: 'page-h' }, h('div', {}, h('h1', {}, 'Znajomi'), h('p', { class: 'muted' }, 'Zapraszaj znajomych do gier i rozmawiaj z nimi.'))),
    h('div', { class: 'layout-2' },
      card('search', 'Dodaj znajomego', null,
        h('div', { class: 'my-tag' }, h('span', { class: 'muted small' }, 'Twój tag'), h('code', {}, `${state.me.name}#${state.me.tag}`),
          iconBtn('copy', 'Kopiuj tag', { onclick: () => navigator.clipboard.writeText(`${state.me.name}#${state.me.tag}`).then(() => toast('Skopiowano tag.', { ic: 'check' })) })),
        h('div', { class: 'input-ic' }, icon('search'), search), results),
      lists));
  render();
  (listeners['friends:refresh'] ||= new Set()).add(render);
  viewCleanup.push(() => listeners['friends:refresh'].delete(render));
  loadFriends();
}

function openDM(u) {
  const [a, b] = [state.me.id, u.id].sort();
  const chat = createChat([{ channel: `dm:${a}:${b}`, label: u.name }], { hideTabs: true });
  modal(h('div', { class: 'user-label' }, avatar(u, { status: u.online }), h('h2', {}, u.name)), chat.el);
  viewCleanup.push(chat.destroy);
}

// ---------- czat ----------
function createChat(channels, { hideTabs = false } = {}) {
  let current = channels[0]?.channel;
  const msgs = h('div', { class: 'msgs' });
  const tabs = h('div', { class: 'tabs', hidden: hideTabs });
  const unread = {};
  const input = h('input', { placeholder: 'Napisz wiadomość…', maxlength: 1000 });
  const form = h('form', { class: 'chat-form', onsubmit: (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || !current) return;
    state.socket.emit('chat:send', { channel: current, text }, (r) => { if (r?.error) fail(new Error(r.error)); });
    input.value = '';
  } }, input, h('button', { class: 'send', 'aria-label': 'Wyślij' }, icon('send')));
  const el = h('div', { class: 'chat' }, tabs, msgs, form);
  let lastSender = null;
  const renderMsg = (m) => {
    const mine = m.sender.id === state.me.id;
    const cont = lastSender === m.sender.id;
    lastSender = m.sender.id;
    return h('div', { class: `msg${mine ? ' mine' : ''}${cont ? ' cont' : ''}` },
      !mine ? (cont ? h('span', { class: 'avatar-sp' }) : avatar(m.sender, { size: 28 })) : null,
      h('div', { class: 'bubble' },
        !mine && !cont ? h('div', { class: 'who', style: { color: colorFor(m.sender.id) } }, m.sender.name) : null,
        h('div', { class: 'txt' }, m.text), h('div', { class: 't' }, fmtTime(m.created_at))));
  };
  const renderTabs = () => tabs.replaceChildren(channels.map((c) => h('button', {
    class: c.channel === current ? 'active' : '', onclick: () => select(c.channel),
  }, c.icon ? icon(c.icon) : null, h('span', {}, c.label), unread[c.channel] ? h('span', { class: 'badge' }, unread[c.channel]) : null)));
  async function select(ch) {
    current = ch; unread[ch] = 0; renderTabs();
    msgs.replaceChildren(h('div', { class: 'loading' }, h('span', { class: 'spinner' })));
    try {
      const { messages } = await api(`/api/chat/${encodeURIComponent(ch)}`);
      if (current !== ch) return;
      lastSender = null;
      msgs.replaceChildren(messages.length ? messages.map(renderMsg) : emptyState('message', 'Brak wiadomości. Napisz pierwszy!'));
      msgs.scrollTop = msgs.scrollHeight;
    } catch (e) { msgs.replaceChildren(h('div', { class: 'err' }, e.message)); }
  }
  const off = onSocket('chat:message', (m) => {
    if (!channels.some((c) => c.channel === m.channel)) return;
    if (m.channel === current) {
      msgs.querySelector('.empty')?.remove();
      const atBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 40;
      msgs.append(renderMsg(m));
      if (atBottom || m.sender.id === state.me.id) msgs.scrollTop = msgs.scrollHeight;
    } else { unread[m.channel] = (unread[m.channel] || 0) + 1; renderTabs(); }
  });
  if (current) select(current); else renderTabs();
  return {
    el,
    destroy: off,
    setChannels(list, focus) {
      const prev = current;
      channels = list;
      if (focus) current = focus;
      if (!channels.some((c) => c.channel === current)) current = channels[0]?.channel;
      if (current !== prev) select(current); else renderTabs();
    },
  };
}

// ---------- lobby ----------
const SETTING_LABELS = {
  shrink: { none: 'Nie', empty: 'Usuwaj puste wiersze i kolumny', edges: 'Zdejmuj puste krawędzie' },
  placement: { random: 'Losowo', rowcol: 'Jeden gracz na wiersz i kolumnę', even: 'Równe odstępy', choose: 'Gracze wybierają pozycję' },
  updateMode: { dynamic: 'Dynamiczna (od razu)', turn: 'Turowa (rozliczenie co turę)' },
  killReward: { none: 'Brak', point: '+1 punkt akcji', steal: 'Przejęcie punktów ofiary' },
  ghostVote: { off: 'Wyłączone', percent: 'Próg procentowy', count: 'Minimalna liczba głosów' },
};
function settingsForm(s, editable, onSave) {
  const dis = !editable;
  const el = {};
  const num = (k, min, max) => (el[k] = h('input', { type: 'number', min, max, value: s[k], disabled: dis }));
  const sel = (k) => (el[k] = h('select', { disabled: dis }, Object.entries(SETTING_LABELS[k]).map(([v, l]) => h('option', { value: v, selected: s[k] === v }, l))));
  const chk = (k) => (el[k] = h('input', { type: 'checkbox', class: 'switch', checked: s[k], disabled: dis }));
  const unitMin = s.apIntervalMinutes % 1440 === 0 ? 1440 : s.apIntervalMinutes % 60 === 0 ? 60 : 1;
  const ivVal = h('input', { type: 'number', min: 1, value: s.apIntervalMinutes / unitMin, disabled: dis });
  const ivUnit = h('select', { disabled: dis }, [[1, 'minut'], [60, 'godzin'], [1440, 'dni']].map(([v, l]) => h('option', { value: v, selected: v === unitMin }, l)));
  const toLocal = (iso) => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const startAt = h('input', { type: 'datetime-local', value: toLocal(s.startAt), disabled: dis });
  const L = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', {}, hint) : null);
  const C = (input, label) => h('label', { class: 'check' }, input, h('span', {}, label));
  const group = (ic, title, ...fields) => h('fieldset', { class: 'fs' }, h('legend', {}, icon(ic), title), h('div', { class: 'settings' }, fields));
  return h('div', { class: 'stack' },
    group('clock', 'Czas',
      L('Punkt akcji co', h('div', { class: 'pair' }, ivVal, ivUnit)),
      L('Data rozpoczęcia', startAt, 'puste = start ręczny przez właściciela'),
      L('Aktualizacja planszy', sel('updateMode')),
      L('Czas na wybór pozycji (min)', num('placementMinutes', 1, 10080), 'tylko gdy gracze wybierają pozycję')),
    group('grid', 'Plansza',
      L('Maks. liczba graczy', num('maxPlayers', 2, 100)),
      L('Rozmiar planszy', num('boardSize', 0, 100), '0 = tyle pól, ilu graczy'),
      L('Rozstawienie', sel('placement')),
      L('Zmniejszanie mapy (co turę)', sel('shrink')),
      C(chk('wrap'), 'Mapa „kula” – krawędzie się łączą'),
      C(chk('diagonal'), 'Chodzenie na ukos')),
    group('swords', 'Walka',
      L('Życia', num('lives', 1, 20)),
      L('Startowy zasięg', num('startRange', 1, 50)),
      L('Startowe punkty akcji', num('startAP', 0, 50)),
      L('Koszt zwiększenia zasięgu', num('upgradeCost', 1, 50)),
      L('Nagroda za zabicie', sel('killReward'))),
    group('eye', 'Widoczność',
      C(chk('giftInRangeOnly'), 'Podarunek tylko w zasięgu'),
      C(chk('showGiftSender'), 'Gracz widzi, kto dał mu punkt'),
      C(chk('showAttacker'), 'Widać, kto Cię zaatakował')),
    group('dice', 'Dodatki',
      C(chk('gambling'), 'Hazard – blackjack i ruletka za punkty akcji'),
      L('Głosowanie poległych', sel('ghostVote'), 'polegli wybierają, kto dostanie dodatkowy punkt w następnej turze'),
      L('Próg procentowy (%)', num('ghostVotePercent', 1, 100), 'ile % poległych musi zagłosować na zwycięzcę'),
      L('Minimalna liczba głosów', num('ghostVoteCount', 1, 100), 'ile głosów potrzeba w trybie „liczba głosów”')),
    editable ? h('div', { class: 'row' }, btn('save', 'Zapisz ustawienia', { onclick: () => {
      const out = { apIntervalMinutes: Number(ivVal.value) * Number(ivUnit.value), startAt: startAt.value ? new Date(startAt.value).toISOString() : null };
      for (const [k, input] of Object.entries(el)) out[k] = input.type === 'checkbox' ? input.checked : input.tagName === 'SELECT' ? input.value : Number(input.value);
      onSave(out);
    } })) : null);
}

async function viewLobby(app, id, query) {
  const code = query.get('code') || undefined;
  let { lobby } = await api(`/api/lobbies/${id}${code ? `?code=${encodeURIComponent(code)}` : ''}`);
  if (lobby.status === 'started' && lobby.gameId && lobby.isMember) return go(`#/game/${lobby.gameId}`);
  const chatBox = h('div');
  let chat = null;
  const render = () => {
    const l = lobby;
    const inviteLink = l.inviteCode ? `${location.origin}/#/lobby/${l.id}?code=${l.inviteCode}` : null;
    const memberIds = new Set(l.members.map((m) => m.id));
    const invitable = state.friends.friends.filter((f) => !memberIds.has(f.id));
    const nameIn = h('input', { value: l.name, maxlength: 40, disabled: !l.isOwner });
    const visIn = h('select', { disabled: !l.isOwner }, Object.entries(VIS).map(([k, v]) => h('option', { value: k, selected: k === l.visibility }, v)));
    const save = (settings) => api(`/api/lobbies/${l.id}`, { name: nameIn.value, visibility: visIn.value, settings }, 'PATCH')
      .then((r) => { lobby = r.lobby; render(); toast('Zapisano ustawienia.', { ic: 'check' }); }).catch(fail);
    const slots = Math.min(l.settings.maxPlayers, 24) - l.members.length;

    const header = h('div', { class: 'lobby-h' },
      h('a', { href: '#/', class: 'back' }, icon('chevronLeft'), 'Gry'),
      h('div', { class: 'lobby-title' },
        h('div', {}, h('h1', {}, l.name),
          h('div', { class: 'meta' }, visPill(l.visibility), h('span', { class: 'meta-i' }, icon('crown'), l.owner.name),
            l.settings.startAt ? h('span', { class: 'meta-i' }, icon('clock'), `start ${new Date(l.settings.startAt).toLocaleString('pl-PL')}`) : null)),
        h('div', { class: 'spacer' }),
        l.isMember ? h('div', { class: 'row' },
          h('button', { class: 'ghost', onclick: async () => { await api(`/api/lobbies/${l.id}/leave`, {}).catch(fail); go('#/'); } }, 'Opuść'),
          l.isOwner ? btn('play', 'Rozpocznij grę', { class: 'lg', disabled: l.members.length < 2, title: l.members.length < 2 ? 'Potrzeba min. 2 graczy' : '', onclick: async () => {
            try { const r = await api(`/api/lobbies/${l.id}/start`, {}); go(`#/game/${r.gameId}`); } catch (e) { fail(e); }
          } }) : h('span', { class: 'waiting' }, h('span', { class: 'pulse' }), 'Czekamy na start'))
          : btn('play', 'Dołącz do lobby', { class: 'lg', onclick: () => joinLobby(l.id, code).then(() => route()).catch(fail) })));

    const players = card('users', 'Gracze', h('span', { class: 'count' }, `${l.members.length}/${l.settings.maxPlayers}`),
      h('div', { class: 'roster' }, l.members.map((m) => h('div', { class: 'roster-i' }, avatar(m, { size: 44, status: m.online }),
        h('span', { class: 'user-name' }, m.name), m.id === l.owner.id ? h('span', { class: 'owner-tag' }, icon('crown')) : null,
        l.isOwner && m.id !== state.me.id ? h('button', { class: 'kick', title: 'Wyrzuć', onclick: () => api(`/api/lobbies/${l.id}/kick`, { userId: m.id }).catch(fail) }, icon('x')) : null)),
      Array.from({ length: Math.max(0, Math.min(slots, 4)) }, () => h('div', { class: 'roster-i empty-slot' }, h('span', { class: 'slot' }, icon('plus')), h('span', { class: 'muted small' }, 'wolne')))));

    const invite = l.isMember ? card('mail', 'Zaproś znajomych', null,
      invitable.length ? h('div', { class: 'list' }, invitable.map((f) => h('div', { class: 'item' }, userLabel(f),
        btn('mail', 'Zaproś', { class: 'small', onclick: async (e) => {
          const b = e.currentTarget; b.disabled = true;
          try { await api(`/api/lobbies/${l.id}/invite`, { userIds: [f.id] }); b.replaceChildren(icon('check'), h('span', {}, 'Wysłano')); } catch (ex) { fail(ex); b.disabled = false; }
        } }))))
        : emptyState('users', state.friends.friends.length ? 'Wszyscy znajomi już są w lobby.' : 'Nie masz jeszcze znajomych.'),
      invitable.length > 1 ? btn('mail', 'Zaproś wszystkich znajomych', { class: 'ghost block', onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { const r = await api(`/api/lobbies/${l.id}/invite`, { userIds: invitable.map((f) => f.id) }); toast(`Wysłano ${r.sent} zaproszeń.`, { ic: 'check' }); } catch (ex) { fail(ex); }
      } }) : null,
      inviteLink ? h('div', { class: 'field' }, h('span', {}, 'Link z zaproszeniem'),
        h('div', { class: 'row nowrap' }, h('div', { class: 'input-ic grow' }, icon('link'), h('input', { value: inviteLink, readonly: true, onclick: (e) => e.target.select() })),
          iconBtn('copy', 'Kopiuj link', { class: 'boxed', onclick: () => { navigator.clipboard.writeText(inviteLink).then(() => toast('Skopiowano link.', { ic: 'check' })); } }),
          navigator.share ? iconBtn('share', 'Udostępnij', { class: 'boxed', onclick: () => navigator.share({ title: 'War Wars', text: `Dołącz do mojej gry „${l.name}”!`, url: inviteLink }).catch(() => {}) }) : null)) : null) : null;

    const rules = card('sliders', 'Zasady gry', l.isOwner ? null : h('span', { class: 'muted small' }, 'ustawia właściciel'),
      l.isOwner ? h('div', { class: 'settings' }, h('label', { class: 'field' }, h('span', {}, 'Nazwa lobby'), nameIn), h('label', { class: 'field' }, h('span', {}, 'Widoczność'), visIn)) : null,
      settingsForm(l.settings, l.isOwner, save));

    app.replaceChildren(header, h('div', { class: 'layout-2' },
      h('div', { class: 'stack' }, players, invite, rules),
      l.isMember ? h('div', { class: 'sticky' }, card('message', 'Czat lobby', null, chatBox)) : null));
    if (l.isMember && !chat) { chat = createChat([{ channel: `lobby:${l.id}`, label: 'Lobby' }], { hideTabs: true }); viewCleanup.push(chat.destroy); }
    if (chat) chatBox.append(chat.el);
  };
  render();
  viewCleanup.push(onSocket('lobby:update', (l) => { if (l.id === id) { lobby = l; render(); } }));
  viewCleanup.push(onSocket('lobby:started', (p) => { if (p.lobbyId === id) go(`#/game/${p.gameId}`); }));
  viewCleanup.push(onSocket('lobby:left', (p) => { if (p.lobbyId === id && p.kicked) { toast('Zostałeś usunięty z lobby.', { error: true }); go('#/'); } }));
  const refresh = () => render();
  (listeners['friends:refresh'] ||= new Set()).add(refresh);
  viewCleanup.push(() => listeners['friends:refresh'].delete(refresh));
}

// ---------- gra ----------
function inRange(g, a, b, r) {
  let dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
  if (g.settings.wrap) { dx = Math.min(dx, g.w - dx); dy = Math.min(dy, g.h - dy); }
  return dx * dx + dy * dy <= r * r + r;
}
function isStep(g, a, b) {
  let dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
  if (g.settings.wrap) { dx = Math.min(dx, g.w - dx); dy = Math.min(dy, g.h - dy); }
  if ((!dx && !dy) || dx > 1 || dy > 1) return false;
  return g.settings.diagonal || dx + dy === 1;
}
const colName = (x) => (x < 26 ? String.fromCharCode(65 + x) : String.fromCharCode(65 + Math.floor(x / 26) - 1) + String.fromCharCode(65 + (x % 26)));
const cellName = (x, y) => `${colName(x)}${y + 1}`;

// ikona dla wpisu dziennika (na podstawie treści)
function logIcon(text) {
  if (/^Ruletka/.test(text)) return 'wheel';
  if (/[Pp]olegli|głos/.test(text)) return 'users';
  if (/blackjack/i.test(text)) return 'cards';
  if (/wyeliminowan|poddał/.test(text)) return 'skull';
  if (/wygrywa|Remis/.test(text)) return 'trophy';
  if (/zaatakow|Zaatakowałeś/i.test(text)) return 'sword';
  if (/podarow/i.test(text)) return 'gift';
  if (/zasięg/i.test(text)) return 'target';
  if (/Przesunąłeś|ruch/i.test(text)) return 'move';
  if (/punkt akcji|Tura/.test(text)) return 'zap';
  if (/Plansza/.test(text)) return 'grid';
  return 'flag';
}

async function viewGame(app, id) {
  let { game } = await api(`/api/games/${id}`);
  let groups = [];
  const dmTargets = new Map(); // userId -> name (otwarte rozmowy prywatne)
  const casinoUi = { tab: 'blackjack', bet: 'red', number: 17, amount: 1, busy: false };
  const boardWrap = h('section', { class: 'card board-card' });
  const side = h('div', { class: 'stack' });
  const top = h('div');
  const chat = createChat([{ channel: `game:${id}`, label: 'Wszyscy', icon: 'globe' }]);
  viewCleanup.push(chat.destroy);
  const chatCard = card('message', 'Czat', btn('shield', 'Nowa grupa', { class: 'ghost small', onclick: () => newGroupDialog() }),
    chat.el, h('p', { class: 'muted small' }, 'Grupy są widoczne tylko dla ich członków – idealne na tajne sojusze.'));

  boardWrap.style.gridArea = 'board'; side.style.gridArea = 'side'; chatCard.style.gridArea = 'chat';
  app.replaceChildren(top, h('div', { class: 'game' }, boardWrap, side, chatCard));

  const me = () => game.players.find((p) => p.id === game.meId);
  const playerAt = (x, y) => game.players.find((p) => p.alive && p.x === x && p.y === y);
  const name = (pid) => game.players.find((p) => p.id === pid)?.name || '?';
  const projected = () => {
    const m = me(); if (!m) return null;
    const p = { ...m };
    for (const a of game.queue) { if (a.type === 'move') { p.x = a.x; p.y = a.y; } if (a.type === 'upgrade') p.range += 1; }
    return p;
  };

  async function act(body) {
    try {
      const r = await api(`/api/games/${id}/action`, body);
      game = r.game; render();
    } catch (e) { fail(e); }
  }

  function cellDialog(x, y) {
    const m = me();
    if (!m) return;
    if (game.status === 'placement') {
      if (playerAt(x, y) && playerAt(x, y).id !== m.id) return toast('To pole jest zajęte.', { error: true });
      return api(`/api/games/${id}/place`, { x, y }).then((r) => { game = r.game; render(); }).catch(fail);
    }
    if (game.status === 'running' && !m.alive && game.ghost?.tally) {
      const t = playerAt(x, y);
      if (t) ghostVoteFor(game.ghost.myVote === t.id ? null : t.id);
      return;
    }
    if (game.status !== 'running' || !m.alive) return;
    const turn = game.settings.updateMode === 'turn';
    const from = turn ? projected() : m;
    const target = playerAt(x, y);
    const rows = [];
    const opt = (ic, label, sub, cost, enabled, why, fn, tone = '') => rows.push(h('button', {
      class: `action ${tone}`, disabled: !enabled, onclick: () => { close(); fn(); },
    }, h('span', { class: 'action-ic' }, icon(ic)), h('span', { class: 'action-t' }, h('b', {}, label), h('small', {}, enabled ? sub : why)),
    cost ? h('span', { class: 'cost' }, icon('zap'), cost) : null));
    const noAp = (c) => m.ap < c;
    if (target && target.id === m.id) {
      const c = game.settings.upgradeCost;
      opt('chevronsUp', 'Zwiększ zasięg', `Promień ${from.range} → ${from.range + 1}`, c, !noAp(c), `Potrzebujesz ${c} punktów`, () => act({ type: 'upgrade' }));
    } else if (target) {
      const rangeOk = turn || inRange(game, from, target, from.range);
      opt('sword', 'Atakuj', `${target.name} straci 1 życie`, 1, rangeOk && !noAp(1), !rangeOk ? 'Gracz jest poza Twoim zasięgiem' : 'Brak punktów akcji', () => act({ type: 'attack', targetId: target.id }), 'tone-danger');
      const giftOk = turn || !game.settings.giftInRangeOnly || inRange(game, from, target, from.range);
      opt('gift', 'Podaruj punkt', `${target.name} dostanie 1 punkt akcji`, 1, giftOk && !noAp(1), !giftOk ? 'Gracz jest poza Twoim zasięgiem' : 'Brak punktów akcji', () => act({ type: 'gift', targetId: target.id, amount: 1 }));
      opt('message', 'Napisz wiadomość', 'Prywatna rozmowa', 0, true, '', () => openGameDM(target), 'plain');
    } else {
      const step = isStep(game, from, { x, y });
      opt('move', 'Idź tutaj', `Przesuń się na pole ${cellName(x, y)}`, 1, step && !noAp(1), step ? 'Brak punktów akcji' : 'Możesz iść tylko na sąsiednie pole', () => act({ type: 'move', x, y }));
    }
    const titleEl = target
      ? h('div', { class: 'user-label' }, h('span', { class: 'token sm', style: { '--c': target.color } }, initials(target.name)), h('h2', {}, target.id === m.id ? 'Ty' : target.name))
      : h('h2', {}, `Pole ${cellName(x, y)}`);
    const close = modal(titleEl,
      turn ? h('div', { class: 'note' }, icon('hourglass'), 'Tryb turowy: akcja wykona się na koniec tury. Zasięg sprawdzany jest przy rozliczeniu.') : null,
      h('div', { class: 'actions' }, rows));
  }

  function openGameDM(p) {
    dmTargets.set(p.id, p.name);
    const [a, b] = [game.meId, p.id].sort();
    updateChatChannels(`dm:${a}:${b}`);
    chatCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function updateChatChannels(focus) {
    const chans = [{ channel: `game:${id}`, label: 'Wszyscy', icon: 'globe' },
      ...groups.map((g) => ({ channel: `group:${g.id}`, label: g.name, icon: 'shield' })),
      ...[...dmTargets].map(([pid, n]) => { const [a, b] = [game.meId, pid].sort(); return { channel: `dm:${a}:${b}`, label: n, icon: 'mail' }; })];
    chat.setChannels(chans, focus);
  }
  async function loadGroups(focus) {
    groups = (await api(`/api/games/${id}/groups`)).groups;
    updateChatChannels(focus);
    render();
  }
  function newGroupDialog() {
    const nameIn = h('input', { placeholder: 'np. Pakt Północy', maxlength: 30 });
    const boxes = game.players.filter((p) => p.id !== game.meId).map((p) => ({ p, box: h('input', { type: 'checkbox' }) }));
    const close = modal('Nowa grupa',
      h('p', { class: 'muted small' }, 'Grupę i jej wiadomości widzą tylko zaproszeni gracze.'),
      h('label', { class: 'field' }, h('span', {}, 'Nazwa'), nameIn),
      h('div', { class: 'list' }, boxes.map(({ p, box }) => h('label', { class: 'item pick' }, box,
        h('span', { class: 'token sm', style: { '--c': p.color } }, initials(p.name)), h('span', { class: 'grow' }, p.name), p.alive ? null : h('span', { class: 'pill' }, icon('skull'), 'poległ')))),
      btn('shield', 'Utwórz grupę', { class: 'block', onclick: async () => {
        try {
          const r = await api(`/api/games/${id}/groups`, { name: nameIn.value, memberIds: boxes.filter((b) => b.box.checked).map((b) => b.p.id) });
          close(); await loadGroups(`group:${r.id}`);
        } catch (e) { fail(e); }
      } }));
  }

  function renderBoard() {
    const m = me();
    const proj = game.settings.updateMode === 'turn' ? projected() : m;
    const labels = true;
    const avail = Math.max(240, (boardWrap.clientWidth || 640) - 40 - (labels ? 22 : 0));
    const size = Math.max(20, Math.min(64, Math.floor((avail - (game.w - 1) * 3) / game.w)));
    const board = h('div', { class: 'board', style: { gridTemplateColumns: `repeat(${game.w}, ${size}px)`, gridAutoRows: `${size}px`, '--fs': `${Math.max(9, size * 0.36)}px` } });
    const placed = m && m.x !== undefined;
    for (let y = 0; y < game.h; y++) {
      for (let x = 0; x < game.w; x++) {
        const p = playerAt(x, y);
        const cls = ['cell'];
        if (game.status === 'running' && m?.alive && proj && placed) {
          if (inRange(game, proj, { x, y }, proj.range) && !(proj.x === x && proj.y === y)) cls.push('range');
          if (!p && isStep(game, proj, { x, y })) cls.push('step');
          if (proj.x === x && proj.y === y && (proj.x !== m.x || proj.y !== m.y)) cls.push('ghost');
        }
        if (game.status === 'placement' && !p) cls.push('pickable');
        board.append(h('div', { class: cls.join(' '), title: p ? `${p.name}${p.id === game.meId ? ' (Ty)' : ''} · ${cellName(x, y)}` : cellName(x, y), onclick: () => cellDialog(x, y) },
          p ? h('div', { class: `token${p.id === game.meId ? ' me' : ''}`, style: { '--c': p.color } }, initials(p.name)) : null));
      }
    }
    const colLabels = h('div', { class: 'axis axis-x', style: { gridTemplateColumns: `repeat(${game.w}, ${size}px)` } }, Array.from({ length: game.w }, (_, i) => h('span', {}, colName(i))));
    const rowLabels = h('div', { class: 'axis axis-y', style: { gridAutoRows: `${size}px` } }, Array.from({ length: game.h }, (_, i) => h('span', {}, i + 1)));
    boardWrap.replaceChildren(
      h('div', { class: 'card-h' }, h('span', { class: 'card-ic' }, icon('grid')), h('h2', {}, 'Pole bitwy'), h('div', { class: 'spacer' }),
        h('span', { class: 'pill' }, `${game.w}×${game.h}`), game.settings.wrap ? h('span', { class: 'pill' }, icon('globe'), 'kula') : null,
        h('span', { class: 'pill' }, icon('move'), game.settings.diagonal ? '8 kierunków' : '4 kierunki')),
      game.status === 'placement' ? h('div', { class: 'note accent' }, icon('mapPin'),
        placed ? 'Pozycja wybrana – możesz ją zmienić, klikając inne pole.' : 'Kliknij wolne pole, aby wybrać pozycję startową.') : null,
      h('div', { class: 'board-scroll' }, h('div', { class: 'board-frame' }, h('span'), colLabels, rowLabels, board)),
      h('div', { class: 'legend' },
        h('span', {}, h('i', { class: 'lg-me' }), 'Ty'),
        h('span', {}, h('i', { class: 'lg-range' }), 'Twój zasięg'),
        h('span', {}, h('i', { class: 'lg-step' }), 'Możliwy ruch'),
        game.settings.updateMode === 'turn' ? h('span', {}, h('i', { class: 'lg-ghost' }), 'Planowana pozycja') : null));
  }

  function renderSide() {
    const m = me();
    const turn = game.settings.updateMode === 'turn';
    const alive = game.players.filter((p) => p.alive);
    const winner = game.players.find((p) => p.id === game.winner);
    top.replaceChildren(
      h('div', { class: 'game-h' }, h('a', { href: '#/', class: 'back' }, icon('chevronLeft'), 'Gry'), h('div', { class: 'spacer' }),
        h('span', { class: 'pill' }, icon(turn ? 'hourglass' : 'zap'), turn ? 'Tryb turowy' : 'Tryb dynamiczny'),
        h('span', { class: 'pill' }, icon('flag'), `Tura ${game.tick}`),
        game.status === 'running' ? h('span', { class: 'pill ok' }, h('span', { class: 'pulse' }), 'Na żywo') : null),
      game.status === 'finished' ? h('div', { class: 'victory' }, h('span', { class: 'victory-ic' }, icon('trophy')),
        h('div', {}, h('div', { class: 'victory-k' }, 'Koniec gry'),
          h('h2', {}, winner ? (winner.id === game.meId ? 'Zwycięstwo! Jesteś ostatnim żywym.' : `Zwycięzca: ${winner.name}`) : 'Remis – nikt nie przeżył.'))) : null);

    const hearts = m ? h('div', { class: 'hearts' }, m.alive
      ? Array.from({ length: game.settings.lives }, (_, i) => icon('heart', { fill: i < m.hp, cls: i < m.hp ? 'hp' : 'hp-lost' }))
      : h('span', { class: 'dead' }, icon('skull'), 'Wyeliminowany')) : null;
    const tile = (ic, value, label, extra = '') => h('div', { class: `tile ${extra}` }, h('span', { class: 'tile-ic' }, icon(ic)), h('div', {}, h('b', {}, value), h('span', {}, label)));
    side.replaceChildren(
      m ? h('section', { class: 'card hud' },
        h('div', { class: 'hud-top' }, h('span', { class: 'token', style: { '--c': m.color } }, initials(m.name)),
          h('div', { class: 'grow' }, h('div', { class: 'user-name lg' }, m.name), hearts)),
        h('div', { class: 'tiles' },
          tile('zap', m.ap ?? 0, 'Punkty akcji', 'accent'),
          tile('target', m.range ?? '-', 'Zasięg'),
          tile('clock', h('span', { id: 'tick-timer' }, ''), game.status === 'placement' ? 'Do końca wyboru' : 'Następny punkt')),
        m.alive && game.status === 'running' ? h('div', { class: 'row' },
          btn('chevronsUp', `Zasięg +1`, { class: 'grow', disabled: m.ap < game.settings.upgradeCost, onclick: () => act({ type: 'upgrade' }) }),
          btn('flag', 'Poddaj się', { class: 'ghost', onclick: () => { if (confirm('Na pewno się poddać? Zostaniesz wyeliminowany.')) api(`/api/games/${id}/resign`, {}).catch(fail); } })) : null,
        turn && game.queue.length ? h('div', { class: 'queue' }, h('h3', { class: 'subhead' }, 'Zaplanowane na tę turę'),
          h('div', { class: 'list' }, game.queue.map((a) => h('div', { class: 'item compact' },
            h('span', { class: 'item-ic' }, icon(a.type === 'move' ? 'move' : a.type === 'attack' ? 'sword' : a.type === 'gift' ? 'gift' : 'chevronsUp')),
            h('span', { class: 'grow' }, a.type === 'move' ? `Ruch na ${cellName(a.x, a.y)}` : a.type === 'attack' ? `Atak: ${name(a.targetId)}` : a.type === 'gift' ? `Prezent: ${name(a.targetId)}` : 'Zasięg +1'),
            h('span', { class: 'cost' }, icon('zap'), a.cost),
            iconBtn('x', 'Anuluj', { onclick: () => api(`/api/games/${id}/cancel`, { qid: a.qid }).then((r) => { game = r.game; render(); }).catch(fail) }))))) : null)
        : card('eye', 'Obserwujesz tę grę', null),
      renderGhostVote(),
      renderCasino(),
      card('users', 'Gracze', h('span', { class: 'count' }, `${alive.length}/${game.players.length}`),
        h('div', { class: 'list' }, [...game.players].sort((a, b) => Number(b.alive) - Number(a.alive)).map((p) => h('div', { class: `item compact${p.alive ? '' : ' fallen'}` },
          h('span', { class: 'token sm', style: { '--c': p.color } }, initials(p.name)),
          h('span', { class: 'grow' }, p.name, p.id === game.meId ? h('span', { class: 'muted' }, ' (Ty)') : null),
          p.alive ? (p.x !== undefined ? h('span', { class: 'coord' }, cellName(p.x, p.y)) : null) : h('span', { class: 'pill' }, icon('skull'), 'poległ'),
          game.status === 'finished' ? h('span', { class: 'stats-mini' }, h('span', {}, icon('heart', { fill: true }), p.hp), h('span', {}, icon('sword'), p.kills), h('span', {}, icon('target'), p.range)) : null,
          p.id !== game.meId ? iconBtn('message', 'Wiadomość prywatna', { onclick: () => openGameDM(p) }) : null)))),
      groups.length ? card('shield', 'Twoje grupy', null,
        h('div', { class: 'list' }, groups.map((g) => h('div', { class: 'item compact' },
          h('span', { class: 'item-ic' }, icon('shield')),
          h('div', { class: 'grow' }, h('div', { class: 'item-title' }, g.name), h('div', { class: 'muted small' }, g.members.map(name).join(', '))),
          iconBtn('userPlus', 'Dodaj gracza', { onclick: () => addToGroup(g) }),
          iconBtn('logout', 'Opuść grupę', { onclick: () => api(`/api/groups/${g.id}/leave`, {}).then(() => loadGroups()).catch(fail) }))))) : null,
      card('list', 'Dziennik', null,
        h('div', { class: 'log' }, [...game.log].reverse().map((l) => h('div', { class: `log-i${l.to ? ' mine' : ''}` },
          h('span', { class: 'log-ic' }, icon(logIcon(l.text))), h('span', { class: 'grow' }, l.text), h('time', {}, fmtTime(l.t)))))));
    updateTimer();
  }
  // ---------- głosowanie poległych ----------
  async function ghostVoteFor(targetId) {
    try {
      const r = await api(`/api/games/${id}/ghost-vote`, { targetId });
      game = r.game; render();
      toast(targetId ? `Oddano głos na: ${name(targetId)}` : 'Głos wycofany.');
    } catch (e) { fail(e); }
  }
  function renderGhostVote() {
    const g = game.ghost, m = me();
    if (!g || !m || game.status !== 'running') return null;
    const rule = game.settings.ghostVote === 'percent'
      ? `Punkt dostaje gracz z największą liczbą głosów, jeśli zagłosuje na niego co najmniej ${game.settings.ghostVotePercent}% poległych (teraz: ${g.required} z ${g.fallen}).`
      : `Punkt dostaje gracz z największą liczbą głosów, jeśli zbierze co najmniej ${g.required} gł. Remis – nikt.`;
    if (m.alive) {
      return g.fallen ? h('div', { class: 'note' }, icon('users'),
        `Polegli (${g.fallen}) głosują, kto dostanie dodatkowy punkt w następnej turze. Głosy są tajne.`) : null;
    }
    const alive = game.players.filter((p) => p.alive);
    const max = Math.max(g.required, ...Object.values(g.tally), 1);
    return card('users', 'Głos poległych', h('span', { class: 'pill' }, `próg: ${g.required}`),
      h('p', { class: 'muted small' }, 'Wybierz żywego gracza, który dostanie dodatkowy punkt akcji przy następnej turze. Możesz też kliknąć jego pionek na planszy.'),
      h('div', { class: 'list' }, alive.map((p) => {
        const votes = g.tally[p.id] || 0;
        const mine = g.myVote === p.id;
        return h('div', { class: `item compact gv${mine ? ' voted' : ''}` },
          h('span', { class: 'token sm', style: { '--c': p.color } }, initials(p.name)),
          h('div', { class: 'grow' },
            h('div', { class: 'gv-row' }, h('span', {}, p.name), h('b', {}, `${votes} gł.`)),
            h('div', { class: 'gv-bar' }, h('i', { style: { width: `${(votes / max) * 100}%` } }), h('s', { style: { left: `${(g.required / max) * 100}%` } }))),
          mine ? btn('x', 'Cofnij', { class: 'ghost small', onclick: () => ghostVoteFor(null) })
            : btn('check', 'Głosuj', { class: 'small', onclick: () => ghostVoteFor(p.id) }));
      })),
      h('p', { class: 'muted small' }, rule, ' Głosy zerują się po każdej turze.'));
  }

  // ---------- kasyno ----------
  async function casino(body) {
    if (casinoUi.busy) return;
    casinoUi.busy = true;
    try {
      const r = await api(`/api/games/${id}/casino`, body);
      game = r.game;
    } catch (e) { fail(e); }
    casinoUi.busy = false;
    render();
  }
  const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const playingCard = (code, i = 0) => {
    if (!code) return h('div', { class: 'pcard back', style: { animationDelay: `${i * 70}ms` } });
    const rank = code.slice(0, -1), suit = code.slice(-1);
    return h('div', { class: `pcard${suit === 'H' || suit === 'D' ? ' red' : ''}`, style: { animationDelay: `${i * 70}ms` } },
      h('span', { class: 'pc-r' }, rank), h('span', { class: 'pc-s' }, SUIT[suit]), h('span', { class: 'pc-r pc-flip' }, rank));
  };
  function renderBlackjack(m, bj) {
    const playing = bj?.status === 'playing';
    const hand = (label, cards, total) => h('div', { class: 'bj-hand' },
      h('div', { class: 'bj-label' }, h('span', {}, label), cards ? h('span', { class: 'bj-total' }, total) : null),
      h('div', { class: 'bj-cards' }, cards ? cards.map(playingCard) : h('div', { class: 'pcard ghost' })));
    const RES = {
      blackjack: ['Blackjack!', 'ok'], win: ['Wygrana', 'ok'], push: ['Remis', ''], lose: ['Przegrana', 'bad'], bust: ['Fura – ponad 21', 'bad'],
    };
    const res = bj && !playing ? RES[bj.result] : null;
    const net = bj && !playing ? bj.payout - bj.bet : 0;
    return h('div', { class: 'casino-pane' },
      h('div', { class: 'bj-table' },
        hand('Krupier', bj?.dealer, bj?.dealerTotal),
        res ? h('div', { class: `bj-result ${res[1]}` }, h('b', {}, res[0]), h('span', {}, net > 0 ? `+${net} pkt` : net < 0 ? `${net} pkt` : 'zwrot stawki')) : h('div', { class: 'bj-divider' }),
        hand('Ty', bj?.player, bj?.playerTotal)),
      playing ? h('div', { class: 'row' },
        btn('plus', 'Dobierz', { class: 'grow', disabled: casinoUi.busy, onclick: () => casino({ game: 'blackjack', action: 'hit' }) }),
        btn('check', 'Stój', { class: 'ghost grow', disabled: casinoUi.busy, onclick: () => casino({ game: 'blackjack', action: 'stand' }) }),
        bj.player.length === 2 ? btn('chevronsUp', `Podwój · ${bj.bet}`, { class: 'ghost', disabled: casinoUi.busy || m.ap < bj.bet, onclick: () => casino({ game: 'blackjack', action: 'double' }) }) : null)
        : btn('cards', bj ? 'Rozdaj ponownie · 2 pkt' : 'Rozdaj · 2 pkt', { class: 'block', disabled: casinoUi.busy || m.ap < 2, onclick: () => casino({ game: 'blackjack', action: 'deal' }) }),
      h('p', { class: 'muted small' }, 'Stawka 2 pkt. Blackjack płaci 3:2 (+3 pkt), zwykła wygrana 1:1 (+2 pkt). Krupier dobiera do 17.'));
  }
  const ROUL = [
    ['red', 'Czerwone', '1:1'], ['black', 'Czarne', '1:1'], ['even', 'Parzyste', '1:1'], ['odd', 'Nieparzyste', '1:1'],
    ['low', '1–18', '1:1'], ['high', '19–36', '1:1'], ['dozen1', '1–12', '2:1'], ['dozen2', '13–24', '2:1'], ['dozen3', '25–36', '2:1'],
    ['number', 'Numer', '35:1'],
  ];
  const ball = (spin, big) => h('span', { class: `rball ${spin.color}${big ? ' big' : ''}` }, spin.n);
  function renderRoulette(m, spins) {
    const last = spins[0];
    const maxAmt = Math.max(1, m.ap);
    casinoUi.amount = Math.min(Math.max(1, casinoUi.amount), maxAmt);
    const numIn = h('input', { type: 'number', min: 0, max: 36, value: casinoUi.number, class: 'num-in', oninput: (e) => { casinoUi.number = Number(e.target.value); } });
    const amtIn = h('input', { type: 'number', min: 1, max: maxAmt, value: casinoUi.amount, oninput: (e) => { casinoUi.amount = Number(e.target.value) || 1; } });
    const step = (d) => { casinoUi.amount = Math.min(maxAmt, Math.max(1, casinoUi.amount + d)); amtIn.value = casinoUi.amount; };
    const lastWon = last && last.payout > 0;
    return h('div', { class: 'casino-pane' },
      h('div', { class: 'r-result' },
        last ? [ball(last, true), h('div', {}, h('b', { class: lastWon ? 'okc' : 'badc' }, lastWon ? `Wygrana +${last.payout - last.amount} pkt` : `Przegrana -${last.amount} pkt`),
          h('div', { class: 'muted small' }, `Zakład: ${ROUL.find((r) => r[0] === last.bet)?.[1] ?? last.bet}${last.bet === 'number' ? ` ${last.number}` : ''} · ${last.amount} pkt`))]
          : [h('span', { class: 'rball big green' }, icon('wheel')), h('div', { class: 'muted' }, 'Wybierz zakład i zakręć kołem.')]),
      spins.length > 1 ? h('div', { class: 'r-history' }, spins.slice(1, 12).map((sp) => ball(sp))) : null,
      h('div', { class: 'r-bets' }, ROUL.map(([k, label, pay]) => h('button', {
        type: 'button', class: `r-bet r-${k}${casinoUi.bet === k ? ' active' : ''}`, onclick: () => { casinoUi.bet = k; render(); },
      }, h('span', {}, label), h('small', {}, pay)))),
      casinoUi.bet === 'number' ? h('label', { class: 'field' }, h('span', {}, 'Numer (0–36)'), numIn) : null,
      h('div', { class: 'field' }, h('span', {}, 'Stawka (pkt)'),
        h('div', { class: 'row nowrap' },
          iconBtn('minus', 'Mniej', { class: 'boxed', onclick: () => step(-1) }), amtIn,
          iconBtn('plus', 'Więcej', { class: 'boxed', onclick: () => step(1) }),
          h('button', { class: 'ghost', onclick: () => { casinoUi.amount = maxAmt; amtIn.value = maxAmt; } }, 'Max'))),
      btn('wheel', 'Zakręć', { class: 'block', disabled: casinoUi.busy || m.ap < 1, onclick: () => casino({ game: 'roulette', bet: casinoUi.bet, number: casinoUi.number, amount: casinoUi.amount }) }),
      h('p', { class: 'muted small' }, 'Ruletka europejska (0–36). Zero przegrywa wszystkie zakłady poza numerem 0.'));
  }
  function renderCasino() {
    const m = me();
    if (!game.settings.gambling || !m || !game.casino) return null;
    const canPlay = m.alive && game.status === 'running';
    const tabs = h('div', { class: 'seg' }, [['blackjack', 'cards', 'Blackjack'], ['roulette', 'wheel', 'Ruletka']].map(([k, ic, label]) =>
      h('button', { type: 'button', class: casinoUi.tab === k ? 'active' : '', onclick: () => { casinoUi.tab = k; render(); } }, icon(ic), h('span', {}, label))));
    return card('dice', 'Kasyno', h('span', { class: 'pill accent' }, icon('zap'), `${m.ap ?? 0} pkt`),
      canPlay ? [tabs, casinoUi.tab === 'blackjack' ? renderBlackjack(m, game.casino.bj) : renderRoulette(m, game.casino.roulette)]
        : emptyState('dice', m.alive ? 'Kasyno działa tylko w trakcie gry.' : 'Wyeliminowani gracze nie mogą grać.'),
      h('p', { class: 'muted small' }, 'Wyniki widzisz tylko Ty. Gry są natychmiastowe także w trybie turowym.'));
  }

  function addToGroup(g) {
    const others = game.players.filter((p) => !g.members.includes(p.id));
    if (!others.length) return toast('Wszyscy gracze są już w tej grupie.');
    const close = modal(`Dodaj do „${g.name}”`, h('div', { class: 'list' }, others.map((p) => h('div', { class: 'item' },
      h('span', { class: 'token sm', style: { '--c': p.color } }, initials(p.name)), h('span', { class: 'grow' }, p.name),
      btn('plus', 'Dodaj', { class: 'small', onclick: () => api(`/api/groups/${g.id}/members`, { userId: p.id }).then(() => { close(); loadGroups(); }).catch(fail) })))));
  }
  function updateTimer() {
    const el = document.getElementById('tick-timer');
    if (!el) return;
    const target = game.status === 'placement' ? game.placementEndsAt : game.nextTickAt;
    el.textContent = target && game.status !== 'finished' ? fmtDuration(target - Date.now()) : '—';
  }
  function render() { renderBoard(); renderSide(); }

  render();
  loadGroups().catch(() => {});
  const iv = setInterval(updateTimer, 1000);
  let rt;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(renderBoard, 100); };
  window.addEventListener('resize', onResize);
  viewCleanup.push(() => { clearInterval(iv); window.removeEventListener('resize', onResize); });
  viewCleanup.push(onSocket('game:update', (g) => { if (g.id === id) { game = g; render(); } }));
  viewCleanup.push(onSocket('groups:changed', (p) => { if (p.gameId === id) loadGroups().catch(() => {}); }));
  viewCleanup.push(onSocket('chat:message', (msg) => {
    if (msg.channel.startsWith('dm:') && msg.sender.id !== state.me.id && !dmTargets.has(msg.sender.id) && game.players.some((p) => p.id === msg.sender.id)) {
      dmTargets.set(msg.sender.id, msg.sender.name);
      updateChatChannels();
    }
  }));
}

// ---------- start ----------
async function boot(to) {
  const { user } = await api('/api/me');
  state.me = user;
  if (user) {
    connectSocket();
    loadNotifications().catch(() => {});
    loadFriends().catch(() => {});
  }
  if (to && location.hash !== to) location.hash = to; else route();
}
boot();
