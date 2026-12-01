"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { resolvePendingAction } = require("../games/meonno");

function stateWithTurns(turnsRemaining) {
  return {
    players: [
      { id: "a", name: "A" },
      { id: "b", name: "B" }
    ],
    hands: { a: [], b: [] },
    drawPile: [],
    discardPile: [],
    turnPlayerId: "a",
    turnsRemaining,
    phase: "nope_window",
    pendingAction: {
      actorId: "a",
      cardId: "attack",
      nopeCount: 0
    },
    nopeTimer: null,
    nopeEndsAt: Date.now() + 5000,
    privateFuture: {},
    winnerId: null
  };
}

test("normal Attack gives the next player two turns", () => {
  const state = stateWithTurns(1);
  const logs = [];

  resolvePendingAction(state, {
    onLog(key, params) {
      logs.push({ key, params });
    }
  });

  assert.equal(state.turnPlayerId, "b");
  assert.equal(state.turnsRemaining, 2);
  assert.equal(logs[0].key, "mn_attack");
  assert.equal(logs[0].params.turns, 2);
});

test("Attack while the attacker owes turns gives the next player four", () => {
  const state = stateWithTurns(2);
  const logs = [];

  resolvePendingAction(state, {
    onLog(key, params) {
      logs.push({ key, params });
    }
  });

  assert.equal(state.turnPlayerId, "b");
  assert.equal(state.turnsRemaining, 4);
  assert.equal(logs[0].key, "mn_attack");
  assert.equal(logs[0].params.turns, 4);
});
