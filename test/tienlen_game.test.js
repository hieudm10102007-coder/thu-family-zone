"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const rules = require("../games/tienlen");
const game = require("../games/tienlen_game");

const players = [
  { id: "a", name: "A" },
  { id: "b", name: "B" }
];

function card(rank, suit) {
  return { rank, suit };
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function stateWith(hands, turnPlayerId = "a") {
  return {
    players,
    hands,
    turnPlayerId,
    leaderId: turnPlayerId,
    tableCards: [],
    tableCombo: null,
    lastPlayPlayerId: null,
    winnerId: null,
    previousWinnerId: null,
    previousToiTrangPlayer: null,
    scores: {},
    status: "playing"
  };
}

function findSeed(predicate) {
  for (let seed = 1; seed < 10000; seed++) {
    const dealt = rules.deal(["a", "b"], seededRandom(seed));
    if (predicate(dealt)) return seed;
  }
  throw new Error("No deterministic seed found");
}

function withFixedDeal(hands, callback) {
  const original = rules.deal;
  rules.deal = () => ({ hands, remainingDeck: [] });
  try {
    callback();
  } finally {
    rules.deal = original;
  }
}

function handWithRanks(ranks, extras = []) {
  return [
    ...ranks.map((rank, index) => card(rank, ["S", "C", "D", "H"][index % 4])),
    ...extras
  ];
}

test("first leader is the holder of the lowest dealt card, even without 3 of spades", () => {
  const seed = findSeed((dealt) =>
    !dealt.hands.a.some((c) => c.rank === 3 && c.suit === "S") &&
    !dealt.hands.b.some((c) => c.rank === 3 && c.suit === "S")
  );
  const dealt = rules.deal(["a", "b"], seededRandom(seed));
  const all = [
    ...dealt.hands.a.map((c) => ({ playerId: "a", card: c })),
    ...dealt.hands.b.map((c) => ({ playerId: "b", card: c }))
  ].sort((x, y) => rules.compareCards(x.card, y.card));

  const created = game.createInitialState(players, { random: seededRandom(seed) });
  assert.equal(created.state.turnPlayerId, all[0].playerId);
});

test("a player who passed cannot act after the pass clears the two-player round", () => {
  const state = stateWith({
    a: [card(4, "S"), card(5, "S")],
    b: [card(6, "S"), card(7, "S")]
  });
  state.tableCombo = { type: "single", length: 1, mainRank: 3, mainSuit: "S" };
  state.tableCards = [card(3, "S")];
  state.lastPlayPlayerId = "a";
  state.turnPlayerId = "b";

  game.handleAction(state, "b", { type: "pass" });
  assert.equal(state.tableCombo, null);
  assert.equal(state.turnPlayerId, "a");
  assert.equal(game.handleAction(state, "b", {
    type: "play",
    cards: [card(6, "S")]
  }).error, "notYourTurn");
});

test("a pass clears the table and lets the last player lead", () => {
  const state = stateWith({
    a: [card(4, "S"), card(5, "S")],
    b: [card(6, "S"), card(7, "S")]
  });
  state.tableCombo = { type: "single", length: 1, mainRank: 3, mainSuit: "S" };
  state.tableCards = [card(3, "S")];
  state.lastPlayPlayerId = "a";
  state.turnPlayerId = "b";

  const result = game.handleAction(state, "b", { type: "pass" });
  assert.equal(result.error, undefined);
  assert.equal(state.turnPlayerId, "a");
  assert.deepEqual(state.tableCards, []);
  assert.equal(state.tableCombo, null);
  assert.equal(state.lastPlayPlayerId, null);
});

test("leader cannot pass when the table is empty", () => {
  const state = stateWith({
    a: [card(3, "S")],
    b: [card(4, "S")]
  });

  assert.equal(game.handleAction(state, "a", { type: "pass" }).error, "invalidMove");
});

test("sảnh rồng needs ranks 3 through A", () => {
  const dragon = handWithRanks(
    Array.from({ length: 12 }, (_, index) => index + 3),
    [card(15, "S")]
  );
  const notDragon = handWithRanks(
    Array.from({ length: 11 }, (_, index) => index + 3),
    [card(15, "S"), card(15, "C")]
  );

  assert.equal(rules.hasToiTrang(dragon), true);
  assert.equal(rules.hasToiTrang(notDragon), false);
});

test("twelve same-color cards qualify, eleven do not", () => {
  const blackCards = rules.createDeck().filter(
    (c) => c.suit === "S" || c.suit === "C"
  );

  // 12 black cards (spades 3..K plus the black 2), no dragon (no A), no pairs run.
  const positive = [
    ...Array.from({ length: 11 }, (_, index) => card(index + 3, "S")),
    card(15, "C"),
    card(15, "D")
  ];

  // Eleven spades of ranks 3..K plus the two red 2s.
  const negative = [
    ...Array.from({ length: 11 }, (_, index) => card(index + 3, "S")),
    card(15, "D"),
    card(15, "H")
  ];

  assert.equal(positive.length, 13);
  assert.equal(rules.hasToiTrang(positive), true);
  assert.equal(rules.hasToiTrang(negative), false);
});

test("tới trắng awards 26 points and updates the previous winner", () => {
  const hands = {
    a: handWithRanks(
      Array.from({ length: 12 }, (_, index) => index + 3),
      [card(15, "S")]
    ),
    b: rules.createDeck().slice(0, 13)
  };

  withFixedDeal(hands, () => {
    const created = game.createInitialState(players, {
      scores: { a: 5 },
      random: seededRandom(10)
    });
    assert.equal(created.state.winnerId, "a");
    assert.equal(created.state.scores.a, 31);
    assert.equal(created.state.previousWinnerId, "a");
    assert.equal(created.state.previousToiTrangPlayer, "a");
    assert.equal(created.logs[0].key, "tl_instantWin");
  });
});

test("a player cannot win by tới trắng twice in a row", () => {
  const hands = {
    a: handWithRanks(
      Array.from({ length: 12 }, (_, index) => index + 3),
      [card(15, "S")]
    ),
    b: rules.createDeck().slice(0, 13)
  };

  withFixedDeal(hands, () => {
    const created = game.createInitialState(players, {
      previousToiTrangPlayer: "a",
      random: seededRandom(11)
    });
    assert.equal(created.state.status, "playing");
    assert.equal(created.state.winnerId, null);
  });
});

test("three-pair and four-pair runs add their thối penalties", () => {
  const threeRun = [
    card(3, "S"), card(3, "C"),
    card(4, "S"), card(4, "C"),
    card(5, "S"), card(5, "C")
  ];
  const fourRun = [...threeRun, card(6, "S"), card(6, "C")];

  assert.equal(rules.calculatePenalty(threeRun), 10);
  assert.equal(rules.calculatePenalty(fourRun), 16);
});

test("black and red 2s have different thối points", () => {
  assert.equal(rules.calculatePenalty([card(15, "S")]), 2);
  assert.equal(rules.calculatePenalty([card(15, "H")]), 3);
});

test("a four-of-a-kind of 2s is counted once as tứ quý", () => {
  const twos = [
    card(15, "S"), card(15, "C"), card(15, "D"), card(15, "H")
  ];
  assert.equal(rules.calculatePenalty(twos), 8);
});

test("playing the last card wins and records the winner", () => {
  const state = stateWith({
    a: [card(3, "S")],
    b: [card(4, "S")]
  });

  const result = game.handleAction(state, "a", {
    type: "play",
    cards: [card(3, "S")]
  });

  assert.equal(state.winnerId, "a");
  assert.equal(state.status, "ended");
  assert.equal(result.roundOver.winnerId, "a");
});
