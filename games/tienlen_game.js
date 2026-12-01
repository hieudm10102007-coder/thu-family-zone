"use strict";

const rules = require("./tienlen");

function lowestDealtCard(hands, playerIds) {
  let lowestCard = null;
  let lowestOwner = null;

  for (const playerId of playerIds) {
    for (const card of hands[playerId]) {
      if (!lowestCard || rules.compareCards(card, lowestCard) < 0) {
        lowestCard = card;
        lowestOwner = playerId;
      }
    }
  }

  return lowestOwner;
}

function makeState(players, options, dealt) {
  const ids = players.map((player) => player.id);
  const previousToiTrangPlayer = options.previousToiTrangPlayer || null;
  const eligibleInstantWinner = ids.find(
    (id) => id !== previousToiTrangPlayer && rules.hasToiTrang(dealt.hands[id])
  );

  const scores = { ...(options.scores || {}) };
  let leaderId = eligibleInstantWinner ||
    (options.previousWinnerId && ids.includes(options.previousWinnerId)
      ? options.previousWinnerId
      : lowestDealtCard(dealt.hands, ids));

  const state = {
    players: players.map(({ id, name }) => ({ id, name })),
    hands: dealt.hands,
    turnPlayerId: leaderId,
    leaderId,
    tableCards: [],
    tableCombo: null,
    lastPlayPlayerId: null,
    winnerId: null,
    previousWinnerId: options.previousWinnerId || null,
    previousToiTrangPlayer,
    scores,
    status: "playing"
  };

  if (eligibleInstantWinner) {
    const winner = players.find((player) => player.id === eligibleInstantWinner);
    state.winnerId = eligibleInstantWinner;
    state.previousWinnerId = eligibleInstantWinner;
    state.previousToiTrangPlayer = eligibleInstantWinner;
    state.status = "ended";
    state.scores[eligibleInstantWinner] =
      (state.scores[eligibleInstantWinner] || 0) + rules.TOI_TRANG_POINTS;

    return {
      state,
      logs: [
        { key: "tl_instantWin", params: { player: winner.name } },
        { key: "tl_scoreUpdate", params: {
          player: winner.name,
          score: state.scores[eligibleInstantWinner]
        } }
      ]
    };
  }

  return { state, logs: [] };
}

function createInitialState(players, options = {}) {
  if (!Array.isArray(players) || players.length !== 2) {
    throw new Error("Tiến lên requires exactly two players");
  }

  const dealt = rules.deal(
    players.map((player) => player.id),
    options.random || Math.random
  );
  return makeState(players, options, dealt);
}

function getPublicState(state, viewerId) {
  const opponent = state.players.find((player) => player.id !== viewerId);
  const myHand = state.hands[viewerId] || [];

  return {
    myHand,
    opponentCardCount: opponent ? (state.hands[opponent.id] || []).length : 0,
    turnPlayerId: state.turnPlayerId,
    tableCards: state.tableCards,
    canPass: Boolean(
      state.status === "playing" &&
      state.tableCombo &&
      state.lastPlayPlayerId !== viewerId &&
      state.turnPlayerId === viewerId
    ),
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

  const logs = [];
  if (rules.hasThoi(loserHand)) {
    logs.push({ key: "tl_thoi", params: { player: loser.name } });
  }
  if (isCong) {
    logs.push({ key: "tl_cong", params: { player: loser.name } });
  }
  logs.push(
    { key: "tl_win", params: { player: winner.name } },
    {
      key: "tl_scoreUpdate",
      params: { player: winner.name, score: state.scores[winnerId] }
    }
  );

  return {
    logs,
    roundOver: {
      winnerId,
      scoreDelta: { [winnerId]: penalty, [loser.id]: 0 }
    }
  };
}

function handleAction(state, playerId, payload, hooks = {}) {
  if (!payload || typeof payload.type !== "string") return { error: "invalidMove" };

  if (payload.type === "rematch") return { error: "invalidMove" };
  if (state.status !== "playing") return { error: "invalidMove" };
  if (!state.players.some((player) => player.id === playerId)) {
    return { error: "invalidMove" };
  }
  if (state.turnPlayerId !== playerId) return { error: "notYourTurn" };

  if (payload.type === "pass") {
    // On a two-player table, only the player facing the last play can pass.
    // That pass clears the table and hands the lead back to the last player.
    if (!state.tableCombo || !state.lastPlayPlayerId ||
        state.lastPlayPlayerId === playerId) {
      return { error: "invalidMove" };
    }

    const nextLeader = state.lastPlayPlayerId;
    state.tableCards = [];
    state.tableCombo = null;
    state.lastPlayPlayerId = null;
    state.turnPlayerId = nextLeader;
    state.leaderId = nextLeader;
    hooks.onStateChange?.();
    return { logs: [] };
  }

  if (payload.type !== "play") return { error: "invalidMove" };
  if (!Array.isArray(payload.cards) || payload.cards.length === 0) {
    return { error: "noCardSelected" };
  }

  const hand = state.hands[playerId];
  const available = new Set(hand.map((card) => `${card.rank}:${card.suit}`));
  const selected = payload.cards;

  if (
    !selected.every(rules.validateCard) ||
    new Set(selected.map((card) => `${card.rank}:${card.suit}`)).size !== selected.length ||
    selected.some((card) => !available.has(`${card.rank}:${card.suit}`))
  ) {
    return { error: "invalidMove" };
  }

  const combo = rules.classifyCombo(selected);
  if (!combo) return { error: "invalidMove" };

  if (state.tableCombo && !rules.beats(combo, state.tableCombo)) {
    const sameKind = combo.type === state.tableCombo.type &&
      combo.length === state.tableCombo.length;
    return { error: sameKind ? "mustBeatPrevious" : "invalidMove" };
  }

  const played = new Set(selected.map((card) => `${card.rank}:${card.suit}`));
  state.hands[playerId] = hand.filter(
    (card) => !played.has(`${card.rank}:${card.suit}`)
  );
  state.tableCards = rules.sortCards(selected);
  state.tableCombo = combo;
  state.lastPlayPlayerId = playerId;

  if (state.hands[playerId].length === 0) {
    const result = finishGame(state, playerId);
    hooks.onStateChange?.();
    return result;
  }

  state.turnPlayerId = state.players.find((player) => player.id !== playerId).id;
  hooks.onStateChange?.();
  return { logs: [] };
}

module.exports = { createInitialState, handleAction, getPublicState };
