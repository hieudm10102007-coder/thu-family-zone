"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const game = require("../games/tienlen_game");

const players = [{ id: "a", name: "A" }, { id: "b", name: "B" }];

function card(rank, suit) {
  return { rank, suit };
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
    passedPlayerIds: [],
    roundWinnerId: null,
    winnerId: null,
    previousWinnerId: null,
    previousToiTrangPlayer: null,
    scores: {},
    status: "playing"
  };
}

test("first leader holds 3 of spades", () => {
  const created = game.createInitialState(players, {
    random: () => 0.5
  });
  const leaderHand = created.state.hands[created.state.turnPlayerId];
  assert.ok(leaderHand.some((c) => c.rank === 3 && c.suit === "S"));
});

test("pass locks player out until the other player wins the round", () => {
  const state = stateWith({
    a: [card(4, "S"), card(5, "S")],
    b: [card(6, "S"), card(7, "S")]
  });
  state.tableCombo = { type: "single", length: 1, mainRank: 3, mainSuit: "S" };
  state.tableCards = [card(3, "S")];
  state.lastPlayPlayerId = "a";
  state.roundWinnerId = "a";

  assert.equal(game.handleAction(state, "b", { type: "pass" }).error, undefined);
  assert.deepEqual(state.passedPlayerIds, ["b"]);
});

test("round clears after both opponents are locked out and last player leads", () => {
  const state = stateWith({
    a: [card(4, "S"), card(5, "S")],
    b: [card(6, "S"), card(7, "S")]
  }, "b");
  state.tableCombo = { type: "single", length: 1, mainRank: 3, mainSuit: "S" };
  state.tableCards = [card(3, "S")];
  state.lastPlayPlayerId = "a";
  state.roundWinnerId = "a";
  state.passedPlayerIds = ["a"];

  const result = game.handleAction(state, "b", { type: "pass" });
  assert.equal(result.error, undefined);
  assert.equal(state.turnPlayerId, "a");
  assert.equal(state.tableCombo, null);
  assert.deepEqual(state.passedPlayerIds, []);
});

test("playing final card ends game and records winner", () => {
  const state = stateWith({ a: [card(3, "S")], b: [card(4, "S")] });
  const result = game.handleAction(state, "a", { type: "play", cards: [card(3, "S")] });
  assert.equal(state.winnerId, "a");
  assert.equal(state.status, "ended");
  assert.equal(result.roundOver.winnerId, "a");
});

test("chặt: tứ quý beats a single 2", () => {
  const state = stateWith({
    a: [card(5, "S"), card(5, "C"), card(5, "D"), card(5, "H")],
    b: [card(3, "S")]
  });
  state.tableCombo = { type: "single", length: 1, mainRank: 15, mainSuit: "H" };
  state.tableCards = [card(15, "H")];
  state.lastPlayPlayerId = "b";
  state.roundWinnerId = "b";

  const result = game.handleAction(state, "a", {
    type: "play",
    cards: [card(5, "S"), card(5, "C"), card(5, "D"), card(5, "H")]
  });
  assert.equal(result.error, undefined);
  assert.equal(state.lastPlayPlayerId, "a");
});

test("cóng doubles remaining-card and thối penalty", () => {
  const state = stateWith({
    a: [card(3, "S")],
    b: [
      card(4, "S"), card(5, "S"), card(6, "S"), card(7, "S"),
      card(8, "S"), card(9, "S"), card(10, "S"), card(11, "S"),
      card(12, "S"), card(13, "S"), card(14, "S"), card(15, "S"), card(15, "H")
    ]
  });
  const result = game.handleAction(state, "a", { type: "play", cards: [card(3, "S")] });
  assert.equal(result.roundOver.winnerId, "a");
  assert.ok(state.scores.a > 0);
  assert.equal(state.scores.a, result.roundOver.scoreDelta.a);
});
