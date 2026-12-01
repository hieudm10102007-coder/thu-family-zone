/**
 * Mèo nổ (Exploding Kittens - 2-player house rules)
 * - Each player starts with 4 action cards + 1 Defuse (5 cards)
 * - Draw pile starts with remaining action cards + 1 Exploding Kitten + 2 Defuse
 * - Turn = play any number of action cards, then draw 1 card
 * - Skip ends 1 pending turn without drawing
 * - Attack ends all pending turns without drawing and passes extra turns
 * - Favor: opponent chooses 1 card from their hand to give
 * - See the Future: view top 3 cards
 * - Shuffle: shuffle draw pile
 * - Nope: cancels an action card within a 5 second window
 * - Defuse: insert Exploding Kitten back at an index in the draw pile
 */

const CARD_NAMES = {
  exploding_kitten: "Mèo Nổ",
  defuse: "Gỡ Bom",
  attack: "Tấn Công",
  skip: "Bỏ Lượt",
  favor: "Xin Xỏ",
  shuffle: "Xáo Bài",
  see_the_future: "Tiên Tri",
  nope: "Chặn Đứng"
};

const NOPE_WINDOW_MS = 5000;

let uidCounter = 1;

function makeCard(id) {
  return { uid: `mn_${uidCounter++}`, id };
}

function shuffleArray(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildActionPool() {
  const counts = {
    attack: 4,
    skip: 4,
    favor: 4,
    shuffle: 4,
    see_the_future: 5,
    nope: 5
  };

  const pool = [];
  for (const [id, count] of Object.entries(counts)) {
    for (let i = 0; i < count; i++) pool.push(makeCard(id));
  }
  return shuffleArray(pool);
}

function createInitialState(players) {
  if (!Array.isArray(players) || players.length !== 2) {
    throw new Error("Mèo nổ requires exactly two players");
  }

  const pool = buildActionPool();
  const p0Hand = [...pool.slice(0, 4), makeCard("defuse")];
  const p1Hand = [...pool.slice(4, 8), makeCard("defuse")];
  const drawPile = shuffleArray([
    ...pool.slice(8),
    makeCard("exploding_kitten"),
    makeCard("defuse"),
    makeCard("defuse")
  ]);

  return {
    state: {
      players: players.map((player) => ({ id: player.id, name: player.name })),
      hands: {
        [players[0].id]: p0Hand,
        [players[1].id]: p1Hand
      },
      drawPile,
      discardPile: [],
      turnPlayerId: players[0].id,
      turnsRemaining: 1,
      phase: "playing",
      pendingAction: null,
      nopeTimer: null,
      nopeEndsAt: null,
      privateFuture: {},
      winnerId: null
    },
    logs: []
  };
}

function advanceAfterTurnComplete(state) {
  state.privateFuture = {};
  if (state.turnsRemaining > 1) {
    state.turnsRemaining -= 1;
  } else {
    const opponent = state.players.find((player) => player.id !== state.turnPlayerId);
    state.turnPlayerId = opponent.id;
    state.turnsRemaining = 1;
  }
}

function resolvePendingAction(state, hooks = {}) {
  const action = state.pendingAction;
  state.pendingAction = null;
  state.nopeEndsAt = null;
  state.nopeTimer = null;

  if (!action) {
    state.phase = "playing";
    hooks.onStateChange?.();
    return;
  }

  if (action.nopeCount % 2 === 1) {
    state.phase = "playing";
    hooks.onStateChange?.();
    return;
  }

  const actor = state.players.find((player) => player.id === action.actorId);
  const opponent = state.players.find((player) => player.id !== action.actorId);

  switch (action.cardId) {
    case "skip": {
      state.phase = "playing";
      hooks.onLog?.("mn_skip", { player: actor.name });
      advanceAfterTurnComplete(state);
      break;
    }

    case "attack": {
      const owedTurns = state.turnsRemaining;
      const nextTurns = owedTurns > 1 ? owedTurns + 2 : 2;

      state.turnPlayerId = opponent.id;
      state.turnsRemaining = nextTurns;
      state.phase = "playing";
      hooks.onLog?.("mn_attack", {
        player: actor.name,
        opponent: opponent.name,
        turns: nextTurns
      });
      break;
    }

    case "shuffle": {
      state.drawPile = shuffleArray(state.drawPile);
      state.privateFuture = {};
      state.phase = "playing";
      hooks.onLog?.("mn_shuffled", { player: actor.name });
      break;
    }

    case "see_the_future": {
      state.privateFuture[actor.id] = state.drawPile.slice(0, 3);
      state.phase = "playing";
      hooks.onLog?.("mn_seeFuture", { player: actor.name });
      break;
    }

    case "favor": {
      if (state.hands[opponent.id].length === 0) {
        state.phase = "playing";
      } else {
        state.phase = "favor_select";
        hooks.onLog?.("mn_favorAsk", {
          player: actor.name,
          opponent: opponent.name
        });
      }
      break;
    }

    default:
      state.phase = "playing";
      break;
  }

  hooks.onStateChange?.();
}

function handleAction(state, playerId, payload, hooks = {}) {
  if (!payload || typeof payload.type !== "string") {
    return { error: "invalidMove" };
  }
  if (state.phase === "ended" || state.winnerId) {
    return { error: "invalidMove" };
  }

  const player = state.players.find((entry) => entry.id === playerId);
  const opponent = state.players.find((entry) => entry.id !== playerId);
  if (!player || !opponent) return { error: "invalidMove" };

  if (payload.type === "play_nope") {
    if (state.phase !== "nope_window" || !state.pendingAction) {
      return { error: "invalidMove" };
    }

    const hand = state.hands[playerId];
    const nopeIndex = hand.findIndex((card) => card.id === "nope");
    if (nopeIndex === -1) return { error: "invalidMove" };

    const [nopeCard] = hand.splice(nopeIndex, 1);
    state.discardPile.push(nopeCard);
    state.pendingAction.nopeCount += 1;

    if (state.nopeTimer) clearTimeout(state.nopeTimer);
    state.nopeEndsAt = Date.now() + NOPE_WINDOW_MS;
    state.nopeTimer = setTimeout(
      () => resolvePendingAction(state, hooks),
      NOPE_WINDOW_MS
    );

    const key = state.pendingAction.nopeCount % 2 === 1
      ? "mn_nope"
      : "mn_nopeNoped";

    return { logs: [{ key, params: { player: player.name } }] };
  }

  if (payload.type === "favor_give") {
    if (state.phase !== "favor_select") return { error: "invalidMove" };
    if (state.turnPlayerId === playerId) return { error: "notYourTurn" };

    const hand = state.hands[playerId];
    const index = hand.findIndex((card) => card.uid === payload.uid);
    if (index === -1) return { error: "invalidMove" };

    const [givenCard] = hand.splice(index, 1);
    state.hands[opponent.id].push(givenCard);
    state.phase = "playing";

    return {
      logs: [{
        key: "mn_favorGive",
        params: { opponent: player.name, player: opponent.name }
      }]
    };
  }

  if (payload.type === "reinsert_bomb") {
    if (state.phase !== "reinsert_bomb") return { error: "invalidMove" };
    if (state.turnPlayerId !== playerId) return { error: "notYourTurn" };

    const position = Math.max(
      0,
      Math.min(state.drawPile.length, Number(payload.index) || 0)
    );
    state.drawPile.splice(position, 0, makeCard("exploding_kitten"));
    state.phase = "playing";
    advanceAfterTurnComplete(state);

    return {
      logs: [{ key: "mn_defused", params: { player: player.name } }]
    };
  }

  if (state.phase !== "playing") return { error: "invalidMove" };
  if (state.turnPlayerId !== playerId) return { error: "notYourTurn" };

  if (payload.type === "play_card") {
    const hand = state.hands[playerId];
    const index = hand.findIndex((card) => card.uid === payload.uid);
    if (index === -1) return { error: "invalidMove" };

    const playedCard = hand[index];
    if (
      playedCard.id === "defuse" ||
      playedCard.id === "nope" ||
      playedCard.id === "exploding_kitten"
    ) {
      return { error: "invalidMove" };
    }

    hand.splice(index, 1);
    state.discardPile.push(playedCard);
    state.privateFuture = {};
    state.phase = "nope_window";
    state.pendingAction = {
      actorId: playerId,
      cardId: playedCard.id,
      nopeCount: 0
    };
    state.nopeEndsAt = Date.now() + NOPE_WINDOW_MS;
    state.nopeTimer = setTimeout(
      () => resolvePendingAction(state, hooks),
      NOPE_WINDOW_MS
    );

    return {
      logs: [{
        key: "mn_playCard",
        params: {
          player: player.name,
          cardName: CARD_NAMES[playedCard.id] || playedCard.id
        }
      }]
    };
  }

  if (payload.type === "draw_card") {
    if (state.drawPile.length === 0) return { error: "invalidMove" };

    const drawn = state.drawPile.shift();
    state.privateFuture = {};

    if (drawn.id === "exploding_kitten") {
      const hand = state.hands[playerId];
      const defuseIndex = hand.findIndex((card) => card.id === "defuse");

      if (defuseIndex !== -1) {
        const [defuseCard] = hand.splice(defuseIndex, 1);
        state.discardPile.push(defuseCard);
        state.phase = "reinsert_bomb";
        return {
          logs: [{ key: "mn_drewExploding", params: { player: player.name } }]
        };
      }

      state.discardPile.push(drawn);
      state.phase = "ended";
      state.winnerId = opponent.id;
      return {
        logs: [
          { key: "mn_drewExploding", params: { player: player.name } },
          { key: "mn_exploded", params: { player: player.name } },
          { key: "mn_win", params: { player: opponent.name } }
        ],
        roundOver: {
          winnerId: opponent.id,
          scoreDelta: { [opponent.id]: 1, [playerId]: 0 }
        }
      };
    }

    state.hands[playerId].push(drawn);
    advanceAfterTurnComplete(state);
    return { logs: [{ key: "mn_drawSafe", params: { player: player.name } }] };
  }

  return { error: "invalidMove" };
}

function getPublicState(state, viewerId) {
  const opponent = state.players.find((player) => player.id !== viewerId);
  const myHand = state.hands[viewerId] || [];
  const hasNope = myHand.some((card) => card.id === "nope");

  return {
    myHand,
    opponentCardCount: opponent
      ? (state.hands[opponent.id] || []).length
      : 0,
    drawPileCount: state.drawPile.length,
    topDiscard: state.discardPile[state.discardPile.length - 1] || null,
    turnPlayerId: state.turnPlayerId,
    turnsRemaining: state.turnsRemaining,
    phase: state.phase,
    nopeEndsAt: state.nopeEndsAt,
    canNope: state.phase === "nope_window" && hasNope,
    pendingAction: state.pendingAction
      ? {
          actorId: state.pendingAction.actorId,
          cardId: state.pendingAction.cardId,
          nopeCount: state.pendingAction.nopeCount
        }
      : null,
    futureCards: state.privateFuture[viewerId] || null,
    winnerId: state.winnerId
  };
}

module.exports = {
  createInitialState,
  handleAction,
  getPublicState,
  resolvePendingAction
};
