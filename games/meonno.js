/**
 * Mèo nổ (Exploding Kittens - 2-player house rules, bản có TIM)
 * - Mỗi người có STARTING_LIVES tim (mạng).
 * - Mỗi người bắt đầu với 4 lá chức năng + 1 Gỡ Bom (5 lá).
 * - Chồng rút gồm các lá còn lại + BOMBS_IN_PILE Mèo Nổ + 2 Gỡ Bom.
 * - Lượt = đánh bao nhiêu lá chức năng tùy ý, rồi rút 1 lá.
 * - Rút trúng Mèo Nổ:
 *     + Có Gỡ Bom  -> gỡ bom, giấu lại vào chồng (không mất tim).
 *     + Không có   -> mất 1 tim, bom được nhét lại ngẫu nhiên vào chồng,
 *                     lượt kết thúc. Hết tim thì thua.
 * - Skip: kết thúc 1 lượt mà không rút.
 * - Attack: người kia phải đi thêm lượt.
 * - Favor: đối thủ chọn 1 lá trên tay đưa cho mình.
 * - See the Future: xem 3 lá trên cùng.
 * - Shuffle: xáo chồng rút.
 * - Nope: hủy 1 lá chức năng trong cửa sổ 5 giây.
 * - Steal (MỚI): cướp 1 lá ngẫu nhiên từ tay đối thủ.
 * - Swap Ends (MỚI): đảo lá trên cùng với lá dưới đáy chồng rút.
 * - Heal (MỚI): hồi 1 tim (tối đa STARTING_LIVES).
 */

// ===== Cân bằng ván chơi: chỉnh các số này cho vừa ý =====
const STARTING_LIVES = 3;
const BOMBS_IN_PILE = 3;

const CARD_NAMES = {
  exploding_kitten: "Mèo Nổ",
  defuse: "Gỡ Bom",
  attack: "Tấn Công",
  skip: "Bỏ Lượt",
  favor: "Xin Xỏ",
  shuffle: "Xáo Bài",
  see_the_future: "Tiên Tri",
  nope: "Chặn Đứng",
  steal: "Cướp Bài",
  swap_ends: "Đảo Chồng",
  heal: "Hồi Máu"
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
    nope: 5,
    steal: 3,
    swap_ends: 2,
    heal: 3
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

  const bombs = [];
  for (let i = 0; i < BOMBS_IN_PILE; i++) bombs.push(makeCard("exploding_kitten"));

  const drawPile = shuffleArray([
    ...pool.slice(8),
    ...bombs,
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
      lives: {
        [players[0].id]: STARTING_LIVES,
        [players[1].id]: STARTING_LIVES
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

    case "steal": {
      const oppHand = state.hands[opponent.id];
      state.phase = "playing";
      if (oppHand.length === 0) {
        hooks.onLog?.("mn_stealEmpty", { player: actor.name, opponent: opponent.name });
      } else {
        const index = Math.floor(Math.random() * oppHand.length);
        const [stolen] = oppHand.splice(index, 1);
        state.hands[actor.id].push(stolen);
        hooks.onLog?.("mn_steal", { player: actor.name, opponent: opponent.name });
      }
      break;
    }

    case "swap_ends": {
      state.phase = "playing";
      state.privateFuture = {};
      if (state.drawPile.length >= 2) {
        const last = state.drawPile.length - 1;
        [state.drawPile[0], state.drawPile[last]] = [state.drawPile[last], state.drawPile[0]];
      }
      hooks.onLog?.("mn_swapEnds", { player: actor.name });
      break;
    }

    case "heal": {
      state.phase = "playing";
      state.lives[actor.id] = Math.min(STARTING_LIVES, (state.lives[actor.id] || 0) + 1);
      hooks.onLog?.("mn_heal", { player: actor.name, lives: state.lives[actor.id] });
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

      // Có Gỡ Bom: gỡ và tự chọn chỗ giấu lại (không mất tim)
      if (defuseIndex !== -1) {
        const [defuseCard] = hand.splice(defuseIndex, 1);
        state.discardPile.push(defuseCard);
        state.phase = "reinsert_bomb";
        return {
          logs: [{ key: "mn_drewExploding", params: { player: player.name } }]
        };
      }

      // Không có Gỡ Bom: mất 1 tim
      state.discardPile.push(drawn);
      state.lives[playerId] = (state.lives[playerId] || 1) - 1;

      if (state.lives[playerId] > 0) {
        // Bom quay lại chồng rút ở vị trí ngẫu nhiên, lượt kết thúc
        const position = Math.floor(Math.random() * (state.drawPile.length + 1));
        state.drawPile.splice(position, 0, makeCard("exploding_kitten"));
        advanceAfterTurnComplete(state);
        return {
          logs: [
            { key: "mn_drewExploding", params: { player: player.name } },
            {
              key: "mn_lostLife",
              params: { player: player.name, lives: state.lives[playerId] }
            }
          ]
        };
      }

      // Hết tim: thua ván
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
    myLives: state.lives?.[viewerId] ?? STARTING_LIVES,
    opponentLives: opponent ? (state.lives?.[opponent.id] ?? STARTING_LIVES) : STARTING_LIVES,
    maxLives: STARTING_LIVES,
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
