"use strict";

const rules = require("./tienlen");

function createInitialState(players, options = {}) {
  if (!Array.isArray(players) || players.length !== 2) {
    throw new Error("Tiến lên requires exactly two players");
  }

  const ids = players.map((player) => player.id);
  const dealt = rules.deal(ids, options.random || Math.random);
  const previousToiTrangPlayer = options.previousToiTrangPlayer || null;

  let leaderId = null;
  let toiTrangWinnerId = null;
  for (const id of ids) {
    if (rules.hasToiTrang(dealt.hands[id]) && id !== previousToiTrangPlayer) {
      toiTrangWinnerId = id;
      break;
    }
  }

  if (toiTrangWinnerId) {
    leaderId = toiTrangWinnerId;
  } else if (options.previousWinnerId && ids.includes(options.previousWinnerId)) {
    leaderId = options.previousWinnerId;
  } else {
    const lowest = { rank: 3, suit: "S" };
    leaderId = ids.find((id) => dealt.hands[id].some(
      (card) => card.rank === lowest.rank && card.suit === lowest.suit
    ));
  }

  return {
    state: {
      players: players.map(({ id, name }) => ({ id, name })),
      hands: dealt.hands,
      turnPlayerId: leaderId,
      leaderId,
      tableCards: [],
      tableCombo: null,
      lastPlayPlayerId: null,
      passedPlayerIds: [],
      winnerId: toiTrangWinnerId,
      previousWinnerId: options.previousWinnerId || null,
      previousToiTrangPlayer: toiTrangWinnerId || previousToiTrangPlayer,
      scores: { ...(options.scores || {}) },
      status: toiTrangWinnerId ? "ended" : "playing"
    },
    logs: toiTrangWinnerId
      ? [{ key: "tl_toiTrang", params: { player: players.find((p) => p.id === toiTrangWinnerId).name } }]
      : []
  };
}

function publicState(state, viewerId) {
  const opponent = state.players.find((player) => player.id !== viewerId);
  return {
    myHand: state.hands[viewerId] || [],
    opponentCardCount: opponent ? (state.hands[opponent.id] || []).length : 0,
    turnPlayerId: state.turnPlayerId,
    tableCards: state.tableCards,
    canPass: Boolean(state.tableCombo && state.turnPlayerId === viewerId),
    winnerId: state.winnerId,
    scores: { ...state.scores }
  };
}

function finishGame(state, winnerId) {
  state.winnerId = winnerId;
  state.status = "ended";
  state.previousWinnerId = winnerId;
  const winner = state.players.find((player) => player.id === winnerId);
  const loser = state.players.find((player) => player.id !== winnerId);
  const loserHand = state.hands[loser.id];
  const isCong = loserHand.length === 13;
  const penalty = rules.calculatePenalty(loserHand, isCong);
  state.scores[winnerId] = (state.scores[winnerId] || 0) + penalty;

  return {
    roundOver: {
      winnerId,
      scoreDelta: { [winnerId]: penalty, [loser.id]: 0 }
    },
    logs: [{ key: "tl_win", params: { player: winner.name, penalty, cong: isCong } }]
  };
}

function handleAction(state, playerId, payload, hooks = {}) {
  if (!payload || typeof payload.type !== "string") return { error: "invalidMove" };

  if (payload.type === "rematch") {
    if (state.status !== "ended") return { error: "invalidMove" };
    const players = state.players;
    const next = createInitialState(players, {
      previousWinnerId: state.previousWinnerId,
      previousToiTrangPlayer: state.previousToiTrangPlayer,
      scores: state.scores
    });
    Object.assign(state, next.state);
    hooks.onStateChange?.();
    return { logs: next.logs };
  }

  if (state.status !== "playing") return { error: "invalidMove" };
  if (!state.players.some((player) => player.id === playerId)) return { error: "invalidMove" };
  if (state.turnPlayerId !== playerId) return { error: "notYourTurn" };

  if (payload.type === "pass") {
    if (!state.tableCombo || !state.lastPlayPlayerId || state.lastPlayPlayerId === playerId) {
      return { error: "invalidMove" };
    }
    if (state.passedPlayerIds.includes(playerId)) return { error: "invalidMove" };

    state.passedPlayerIds.push(playerId);
    const nextPlayer = state.players.find((player) => player.id !== playerId);
    if (state.passedPlayerIds.includes(nextPlayer.id)) {
      state.tableCards = [];
      state.tableCombo = null;
      state.passedPlayerIds = [];
      state.lastPlayPlayerId = null;
      state.turnPlayerId = playerId === state.lastPlayPlayerId
        ? playerId
        : state.lastPlayPlayerId || playerId;
      // The last player who played leads the cleared round.
      const leader = state.roundWinnerId || playerId;
      state.turnPlayerId = leader;
      state.roundWinnerId = null;
      hooks.onStateChange?.();
      return { logs: [] };
    }

    state.turnPlayerId = nextPlayer.id;
    hooks.onStateChange?.();
    return { logs: [] };
  }

  if (payload.type !== "play") return { error: "invalidMove" };
  if (!Array.isArray(payload.cards) || payload.cards.length === 0) {
    return { error: "noCardSelected" };
  }

  const hand = state.hands[playerId];
  const handKeys = new Set(hand.map((card) => `${card.rank}:${card.suit}`));
  const cards = payload.cards;
  if (!cards.every(rules.validateCard) ||
      new Set(cards.map((card) => `${card.rank}:${card.suit}`)).size !== cards.length ||
      cards.some((card) => !handKeys.has(`${card.rank}:${card.suit}`))) {
    return { error: "invalidMove" };
  }

  const combo = rules.classifyCombo(cards);
  if (!combo) return { error: "invalidMove" };

  if (state.tableCombo && !rules.beats(combo, state.tableCombo)) {
    return {
      error: combo.type === state.tableCombo.type && combo.length === state.tableCombo.length
        ? "mustBeatPrevious"
        : "invalidMove"
    };
  }

  const chosen = new Set(cards.map((card) => `${card.rank}:${card.suit}`));
  state.hands[playerId] = hand.filter((card) => !chosen.has(`${card.rank}:${card.suit}`));
  state.tableCards = rules.sortCards(cards);
  state.tableCombo = combo;
  state.lastPlayPlayerId = playerId;
  state.roundWinnerId = playerId;
  state.passedPlayerIds = [];
  const win = state.hands[playerId].length === 0;

  if (win) {
    const result = finishGame(state, playerId);
    hooks.onStateChange?.();
    return result;
  }

  const opponent = state.players.find((player) => player.id !== playerId);
  state.turnPlayerId = opponent.id;
  hooks.onStateChange?.();
  return { logs: [] };
}

function getPublicState(state, viewerId) {
  return publicState(state, viewerId);
}

module.exports = { createInitialState, handleAction, getPublicState };
