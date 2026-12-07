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

// ---------- kasyno ----------
const casinoGame = (ap = 10) => {
  const st = mk(2, { gambling: true, startAP: ap });
  return st;
};
// rozdanie z ustalonymi kartami: gracz, gracz, krupier, krupier, a dalej kolejne karty do dobrania
function dealWith(st, cards) {
  const d = [...cards];
  st.players.p0.ap -= E.BJ_BET;
  st.casino = { p0: { roulette: [], bj: { player: [d.shift(), d.shift()], dealer: [d.shift(), d.shift()], deck: d.reverse(), bet: E.BJ_BET, doubled: false, status: 'playing' } } };
  return st.casino.p0.bj;
}

test('blackjack: rozdanie pobiera stawkę 2 pkt', () => {
  const st = casinoGame(10);
  E.blackjack(st, 'p0', 'deal', 0, () => 0.3);
  const bj = st.casino.p0.bj;
  assert.equal(bj.player.length, 2);
  assert.equal(st.players.p0.ap, bj.status === 'playing' ? 8 : 8 + bj.payout);
});

test('hazard domyślnie wyłączony', () => {
  const st = mk(2, { startAP: 5 });
  assert.equal(st.settings.gambling, false);
  assert.throws(() => E.blackjack(st, 'p0', 'deal'), /wyłączony/);
  assert.throws(() => E.roulette(st, 'p0', { bet: 'red', amount: 1 }), /wyłączony/);
  assert.equal(E.viewFor(st, 'p0').casino, null);
});

test('blackjack: sumy z asami', () => {
  assert.equal(E.handTotal(['AS', 'KH']), 21);
  assert.equal(E.handTotal(['AS', 'AH', '9C']), 21);
  assert.equal(E.handTotal(['AS', '9H', '5C']), 15);
  assert.equal(E.handTotal(['KS', 'QH', '5C']), 25);
});

test('blackjack: stawka 2, blackjack płaci +3, wygrana +2, fura -2', () => {
  // blackjack gracza: ustawiamy rękę i rozliczamy przez „stand”
  let st = casinoGame(10);
  let bj = dealWith(st, ['AS', 'KH', '9C', '8D']);
  assert.equal(st.players.p0.ap, 8);
  E.blackjack(st, 'p0', 'stand');
  assert.equal(bj.result, 'blackjack');
  assert.equal(st.players.p0.ap, 13); // 8 + 5

  st = casinoGame(10);
  bj = dealWith(st, ['10S', '9H', '10C', '7D']);
  E.blackjack(st, 'p0', 'stand');
  assert.equal(bj.result, 'win');
  assert.equal(st.players.p0.ap, 12); // 8 + 4

  st = casinoGame(10);
  bj = dealWith(st, ['10S', '6H', '10C', '7D', 'KC']);
  E.blackjack(st, 'p0', 'hit');
  assert.equal(bj.result, 'bust');
  assert.equal(st.players.p0.ap, 8);

  st = casinoGame(10);
  bj = dealWith(st, ['10S', '7H', '10C', '7D']);
  E.blackjack(st, 'p0', 'stand');
  assert.equal(bj.result, 'push');
  assert.equal(st.players.p0.ap, 10);
});

test('blackjack: krupier dobiera do 17, podwojenie podwaja stawkę', () => {
  const st = casinoGame(10);
  const bj = dealWith(st, ['6S', '5H', '10C', '4D', 'KC', '8H']);
  E.blackjack(st, 'p0', 'double'); // gracz dostaje K -> 21, krupier 14 + 8 = 22
  assert.equal(bj.bet, 4);
  assert.equal(E.handTotal(bj.dealer), 22);
  assert.equal(bj.result, 'win');
  assert.equal(st.players.p0.ap, 6 + 8);
});

test('blackjack: brak punktów i podwójne rozdanie zablokowane', () => {
  const st = casinoGame(1);
  assert.throws(() => E.blackjack(st, 'p0', 'deal'), /Za mało/);
  const st2 = casinoGame(10);
  dealWith(st2, ['10S', '7H', '10C', '7D']);
  assert.throws(() => E.blackjack(st2, 'p0', 'deal'), /dokończ/);
  // karta zakryta krupiera jest ukryta w widoku
  const v = E.viewFor(st2, 'p0');
  assert.equal(v.casino.bj.dealer[1], null);
  assert.equal(E.viewFor(st2, 'p1').casino.bj, null);
});

test('ruletka: wypłaty i zero', () => {
  const rndFor = (n) => () => (n + 0.5) / 37;
  let st = casinoGame(10);
  E.roulette(st, 'p0', { bet: 'red', amount: 3 }, 0, rndFor(1)); // 1 = czerwone
  assert.equal(st.players.p0.ap, 13);
  E.roulette(st, 'p0', { bet: 'red', amount: 3 }, 0, rndFor(0)); // zero
  assert.equal(st.players.p0.ap, 10);
  E.roulette(st, 'p0', { bet: 'number', number: 17, amount: 1 }, 0, rndFor(17));
  assert.equal(st.players.p0.ap, 45);
  E.roulette(st, 'p0', { bet: 'dozen3', amount: 5 }, 0, rndFor(30));
  assert.equal(st.players.p0.ap, 55);
  assert.throws(() => E.roulette(st, 'p0', { bet: 'red', amount: 999 }), /Za mało/);
  assert.equal(st.casino.p0.roulette[0].n, 30);
});

// ---------- głosowanie poległych ----------
const ghostGame = (s) => {
  const st = mk(6, { startAP: 0, shrink: 'none', ...s });
  for (const id of ['p2', 'p3', 'p4', 'p5']) st.players[id].alive = false; // 4 poległych, żyją p0 i p1
  return st;
};
const ap = (st) => [st.players.p0.ap, st.players.p1.ap];

test('głos poległych: domyślnie wyłączony, głosują tylko polegli na żywych', () => {
  assert.throws(() => E.ghostVote(mk(3), 'p2', 'p0'), /wyłączone/);
  const st = ghostGame({ ghostVote: 'count', ghostVoteCount: 2 });
  assert.throws(() => E.ghostVote(st, 'p0', 'p1'), /tylko polegli/);
  assert.throws(() => E.ghostVote(st, 'p2', 'p3'), /żywego/);
  E.ghostVote(st, 'p2', 'p1');
  assert.equal(E.viewFor(st, 'p2').ghost.tally.p1, 1);
  assert.equal(E.viewFor(st, 'p0').ghost.tally, undefined); // żywi nie widzą głosów
});

test('głos poległych: próg liczbowy, remis, zerowanie po turze', () => {
  const st = ghostGame({ ghostVote: 'count', ghostVoteCount: 2 });
  E.ghostVote(st, 'p2', 'p1');
  E.runTick(st, 1);
  assert.deepEqual(ap(st), [1, 1]); // 1 głos < 2
  E.ghostVote(st, 'p2', 'p1'); E.ghostVote(st, 'p3', 'p1'); E.ghostVote(st, 'p4', 'p0');
  E.runTick(st, 2);
  assert.deepEqual(ap(st), [2, 3]);
  assert.deepEqual(st.ghostVotes, {});
  E.ghostVote(st, 'p2', 'p1'); E.ghostVote(st, 'p3', 'p1'); E.ghostVote(st, 'p4', 'p0'); E.ghostVote(st, 'p5', 'p0');
  E.runTick(st, 3);
  assert.deepEqual(ap(st), [3, 4]); // remis 2:2 – nikt
});

test('głos poległych: próg procentowy i wycofanie głosu', () => {
  const st = ghostGame({ ghostVote: 'percent', ghostVotePercent: 75 }); // 75% z 4 = 3 głosy
  assert.equal(E.ghostVotesRequired(st), 3);
  E.ghostVote(st, 'p2', 'p0'); E.ghostVote(st, 'p3', 'p0'); E.ghostVote(st, 'p4', 'p0');
  E.ghostVote(st, 'p4', null);
  E.runTick(st, 1);
  assert.deepEqual(ap(st), [1, 1]);
  E.ghostVote(st, 'p2', 'p0'); E.ghostVote(st, 'p3', 'p0'); E.ghostVote(st, 'p4', 'p0');
  E.runTick(st, 2);
  assert.deepEqual(ap(st), [3, 2]);
  assert.ok(st.log.some((l) => l.to === 'p0' && /Polegli wybrali/.test(l.text)));
});
