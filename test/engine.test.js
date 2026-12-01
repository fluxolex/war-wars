import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../server/engine.js';

const members = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
const mk = (n, s = {}) => E.createGame({ id: 'g', settings: E.sanitizeSettings(s), members: members(n), now: 0 });
const put = (st, id, x, y) => Object.assign(st.players[id], { x, y, placed: true });

test('plansza ma rozmiar = liczba graczy, każdy na innym polu', () => {
  for (const placement of ['random', 'rowcol', 'even']) {
    const st = mk(7, { placement });
    assert.equal(st.w, 7);
    const cells = new Set(Object.values(st.players).map((p) => `${p.x},${p.y}`));
    assert.equal(cells.size, 7, placement);
    if (placement === 'rowcol') {
      assert.equal(new Set(Object.values(st.players).map((p) => p.x)).size, 7);
      assert.equal(new Set(Object.values(st.players).map((p) => p.y)).size, 7);
    }
  }
});

test('zasięg: r=1 obejmuje 8 sąsiadów, nie dalej', () => {
  const st = mk(2);
  assert.ok(E.inRange(st, { x: 0, y: 0 }, { x: 1, y: 1 }, 1));
  assert.ok(!E.inRange(st, { x: 0, y: 0 }, { x: 2, y: 0 }, 1));
  assert.ok(E.inRange(st, { x: 0, y: 0 }, { x: 2, y: 1 }, 2));
  assert.ok(!E.inRange(st, { x: 0, y: 0 }, { x: 2, y: 2 }, 2));
});

test('mapa kula (wrap) łączy krawędzie', () => {
  const st = mk(5, { wrap: true });
  assert.ok(E.inRange(st, { x: 0, y: 0 }, { x: 4, y: 4 }, 1));
  const st2 = mk(5);
  assert.ok(!E.inRange(st2, { x: 0, y: 0 }, { x: 4, y: 4 }, 1));
});

test('dynamiczny: ruch, atak, eliminacja, wygrana, nagroda steal', () => {
  const st = mk(2, { killReward: 'steal', lives: 2, startAP: 5 });
  put(st, 'p0', 0, 0); put(st, 'p1', 1, 1);
  assert.throws(() => E.performAction(st, 'p0', { type: 'move', x: 1, y: 1 }), /zajęte/);
  E.performAction(st, 'p0', { type: 'attack', targetId: 'p1' });
  assert.equal(st.players.p1.hp, 1);
  E.performAction(st, 'p0', { type: 'attack', targetId: 'p1' });
  assert.equal(st.players.p1.alive, false);
  assert.equal(st.status, 'finished');
  assert.equal(st.winner, 'p0');
  assert.equal(st.players.p0.ap, 3 + 5);
});

test('ukosy wyłączone blokują ruch po skosie', () => {
  const st = mk(4, { diagonal: false, startAP: 3 });
  put(st, 'p0', 0, 0); put(st, 'p1', 3, 3); put(st, 'p2', 3, 0); put(st, 'p3', 0, 3);
  assert.throws(() => E.performAction(st, 'p0', { type: 'move', x: 1, y: 1 }));
  E.performAction(st, 'p0', { type: 'move', x: 1, y: 0 });
  assert.equal(st.players.p0.x, 1);
});

test('prezent poza zasięgiem odrzucony, w zasięgu działa; upgrade kosztuje 2', () => {
  const st = mk(3, { startAP: 3 });
  put(st, 'p0', 0, 0); put(st, 'p1', 2, 2); put(st, 'p2', 1, 0);
  assert.throws(() => E.performAction(st, 'p0', { type: 'gift', targetId: 'p1' }), /zasięg/);
  E.performAction(st, 'p0', { type: 'gift', targetId: 'p2' });
  assert.equal(st.players.p2.ap, 4);
  E.performAction(st, 'p0', { type: 'upgrade' });
  assert.equal(st.players.p0.range, 2);
  assert.equal(st.players.p0.ap, 0);
});

test('tick daje punkty co interwał (advance nadrabia zaległe)', () => {
  const st = mk(3, { apIntervalMinutes: 60, startAP: 0 });
  E.advance(st, 3 * 3600000 + 1);
  assert.equal(st.tick, 3);
  assert.equal(st.players.p0.ap, 3);
});

test('turowy: akcje w kolejce, konflikt ruchów, ataki jednoczesne', () => {
  const st = mk(3, { updateMode: 'turn', startAP: 2, lives: 1, apIntervalMinutes: 1 });
  put(st, 'p0', 0, 0); put(st, 'p1', 2, 0); put(st, 'p2', 2, 2);
  E.performAction(st, 'p0', { type: 'move', x: 1, y: 0 });
  E.performAction(st, 'p1', { type: 'move', x: 1, y: 0 });
  assert.equal(st.players.p0.ap, 1);
  E.runTick(st, 60000);
  // obaj chcieli na (1,0) – nikt nie wszedł, zwrot + 1 za turę
  assert.equal(st.players.p0.x, 0);
  assert.equal(st.players.p0.ap, 3);
  // p1 i p2 atakują się nawzajem jednocześnie -> obaj giną, p0 wygrywa
  put(st, 'p2', 2, 1);
  E.performAction(st, 'p1', { type: 'attack', targetId: 'p2' });
  E.performAction(st, 'p2', { type: 'attack', targetId: 'p1' });
  E.runTick(st, 120000);
  assert.equal(st.status, 'finished');
  assert.equal(st.winner, 'p0');
});

test('turowy: anulowanie zwraca punkty', () => {
  const st = mk(2, { updateMode: 'turn', startAP: 3 });
  E.performAction(st, 'p0', { type: 'upgrade' });
  assert.equal(st.players.p0.ap, 1);
  E.cancelQueued(st, 'p0', st.queue.p0[0].qid);
  assert.equal(st.players.p0.ap, 3);
});

test('zmniejszanie mapy: puste wiersze i kolumny', () => {
  const st = mk(3, { shrink: 'empty' });
  put(st, 'p0', 0, 0); put(st, 'p1', 2, 2); put(st, 'p2', 2, 0);
  E.runTick(st, 1);
  assert.equal(st.w, 2); assert.equal(st.h, 2);
  assert.deepEqual([st.players.p1.x, st.players.p1.y], [1, 1]);
});

test('zmniejszanie mapy: krawędzie', () => {
  const st = mk(5, { shrink: 'edges' });
  put(st, 'p0', 1, 1); put(st, 'p1', 3, 3); put(st, 'p2', 2, 2); put(st, 'p3', 1, 3); put(st, 'p4', 3, 1);
  E.runTick(st, 1);
  assert.equal(st.w, 3);
  assert.deepEqual([st.players.p0.x, st.players.p0.y], [0, 0]);
});

test('wybór pozycji', () => {
  const st = mk(2, { placement: 'choose' });
  assert.equal(st.status, 'placement');
  E.choosePosition(st, 'p0', 0, 0);
  assert.throws(() => E.choosePosition(st, 'p1', 0, 0), /zajęte/);
  E.choosePosition(st, 'p1', 1, 1);
  assert.equal(st.status, 'running');
});

test('widok ukrywa życia i zasięg innych', () => {
  const st = mk(2);
  const v = E.viewFor(st, 'p0');
  const me = v.players.find((p) => p.id === 'p0');
  const other = v.players.find((p) => p.id === 'p1');
  assert.equal(me.hp, 3);
  assert.equal(other.hp, undefined);
  assert.equal(other.range, undefined);
});
