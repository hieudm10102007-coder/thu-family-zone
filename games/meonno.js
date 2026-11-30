/**
 * Mèo nổ (Exploding Kittens - 2-player house rules)
 * - Each player starts with 4 action cards + 1 Defuse (5 cards)
 * - Draw pile starts with remaining action cards + 1 Exploding Kitten + 2 Defuse
 * - Turn = play any number of action cards, then draw 1 card
 * - Skip ends 1 pending turn without drawing
 * - Attack ends ALL pending turns without drawing; opponent takes 2 turns (+ any remaining turns owed)
 * - Favor: opponent chooses 1 card from their hand to give
 * - See the Future: view top 3 cards
 * - Shuffle: shuffle draw pile
 * - Nope: cancels any action card within 5s window; Nope can be Noped
 * - Defuse: insert Exploding Kitten back at a secret index in draw pile
 */

const CARD_NAMES = {
  exploding_kitten: 'Mèo Nổ',
  defuse: 'Gỡ Bom',
  attack: 'Tấn Công',
  skip: 'Bỏ Lượt',
  favor: 'Xin Xỏ',
  shuffle: 'Xáo Bài',
  see_the_future: 'Tiên Tri',
  nope: 'Chặn Đứng'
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
  // Base 2-player action deck (26 cards -> 8 dealt to players, 18 in draw pile + 1 Bomb + 2 Defuse = 21)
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
    for (let i = 0; i < count; i++) {
      pool.push(makeCard(id));
    }
  }
  return shuffleArray(pool);
}

function createInitialState(players) {
  const pool = buildActionPool();
  const p0Hand = [...pool.slice(0, 4), makeCard('defuse')];
  const p1Hand = [...pool.slice(4, 8), makeCard('defuse')];

  const drawPile = shuffleArray([
    ...pool.slice(8),
    makeCard('exploding_kitten'),
    makeCard('defuse'),
    makeCard('defuse')
  ]);

  return {
    state: {
      players: players.map((p) => ({ id: p.id, name: p.name })),
      hands: {
        [players[0].id]: p0Hand,
        [players[1].id]: p1Hand
      },
      drawPile,
      discardPile: [],
      turnPlayerId: players[0].id,
      turnsRemaining: 1,
      phase: 'playing', // 'playing' | 'nope_window' | 'favor_select' | 'reinsert_bomb' | 'ended'
      pendingAction: null,
      nopeTimer: null,
      nopeEndsAt: null,
      privateFuture: {}, // playerId -> array of top 3 cards
      winnerId: null
    },
    logs: []
  };
}

function resolvePendingAction(state, hooks) {
  const action = state.pendingAction;
  state.pendingAction = null;
  state.nopeEndsAt = null;
  state.nopeTimer = null;

  if (!action) {
    state.phase = 'playing';
    hooks.onStateChange();
    return;
  }

  // Odd number of Nopes cancels the action
  if (action.nopeCount % 2 === 1) {
    state.phase = 'playing';
    hooks.onStateChange();
    return;
  }

  const actor = state.players.find((p) => p.id === action.actorId);
  const opponent = state.players.find((p) => p.id !== action.actorId);

  switch (action.cardId) {
    case 'skip': {
      state.phase = 'playing';
      hooks.onLog('mn_skip', { player: actor.name });
      advanceAfterTurnComplete(state);
      break;
    }

    case 'attack': {
      // Ends ALL pending turns for current player; opponent takes 2 + remaining turns owed
      const carriedTurns = Math.max(0, state.turnsRemaining - 1);
      const nextTurns = 2 + carriedTurns;
      state.turnPlayerId = opponent.id;
      state.turnsRemaining = nextTurns;
      state.phase = 'playing';
      hooks.onLog('mn_attack', {
        player: actor.name,
        opponent: opponent.name,
        turns: nextTurns
      });
      break;
    }

    case 'shuffle': {
      state.drawPile = shuffleArray(state.drawPile);
      state.privateFuture = {};
      state.phase = 'playing';
      hooks.onLog('mn_shuffled', { player: actor.name });
      break;
    }

    case 'see_the_future': {
      state.privateFuture[actor.id] = state.drawPile.slice(0, 3);
      state.phase = 'playing';
      hooks.onLog('mn_seeFuture', { player: actor.name });
      break;
    }

    case 'favor': {
      if (state.hands[opponent.id].length === 0) {
        state.phase = 'playing';
      } else {
        state.phase = 'favor_select';
        hooks.onLog('mn_favorAsk', { player: actor.name, opponent: opponent.name });
      }
      break;
    }

    default:
      state.phase = 'playing';
      break;
  }

  hooks.onStateChange();
}

function advanceAfterTurnComplete(state) {
  state.privateFuture = {};
  if (state.turnsRemaining > 1) {
    state.turnsRemaining -= 1;
  } else {
    const opponent = state.players.find((p) => p.id !== state.turnPlayerId);
    state.turnPlayerId = opponent.id;
    state.turnsRemaining = 1;
  }
}

function handleAction(state, playerId, payload, hooks) {
  if (state.phase === 'ended' || state.winnerId) {
    return { error: 'invalidMove' };
  }

  const player = state.players.find((p) => p.id === playerId);
  const opponent = state.players.find((p) => p.id !== playerId);

  // 1) Play a Nope card during nope_window
  if (payload.type === 'play_nope') {
    if (state.phase !== 'nope_window' || !state.pendingAction) {
      return { error: 'invalidMove' };
    }
    const hand = state.hands[playerId];
    const nopeIdx = hand.findIndex((c) => c.id === 'nope');
    if (nopeIdx === -1) return { error: 'invalidMove' };

    const [nopeCard] = hand.splice(nopeIdx, 1);
    state.discardPile.push(nopeCard);
    state.pendingAction.nopeCount += 1;

    if (state.nopeTimer) clearTimeout(state.nopeTimer);
    state.nopeEndsAt = Date.now() + NOPE_WINDOW_MS;
    state.nopeTimer = setTimeout(() => resolvePendingAction(state, hooks), NOPE_WINDOW_MS);

    const logKey = state.pendingAction.nopeCount % 2 === 1 ? 'mn_nope' : 'mn_nopeNoped';
    return {
      logs: [{ key: logKey, params: { player: player.name } }]
    };
  }

  // 2) Opponent selects 1 card to give for Favor
  if (payload.type === 'favor_give') {
    if (state.phase !== 'favor_select') return { error: 'invalidMove' };
    if (state.turnPlayerId === playerId) return { error: 'notYourTurn' };

    const hand = state.hands[playerId];
    const idx = hand.findIndex((c) => c.uid === payload.uid);
    if (idx === -1) return { error: 'invalidMove' };

    const [givenCard] = hand.splice(idx, 1);
    state.hands[opponent.id].push(givenCard);
    state.phase = 'playing';

    return {
      logs: [
        {
          key: 'mn_favorGive',
          params: { opponent: player.name, player: opponent.name }
        }
      ]
    };
  }

  // 3) Reinsert Exploding Kitten after Defuse
  if (payload.type === 'reinsert_bomb') {
    if (state.phase !== 'reinsert_bomb') return { error: 'invalidMove' };
    if (state.turnPlayerId !== playerId) return { error: 'notYourTurn' };

    const pos = Math.max(0, Math.min(state.drawPile.length, Number(payload.index) || 0));
    state.drawPile.splice(pos, 0, makeCard('exploding_kitten'));
    state.phase = 'playing';
    advanceAfterTurnComplete(state);

    return {
      logs: [{ key: 'mn_defused', params: { player: player.name } }]
    };
  }

  // Standard turn actions require active turn & 'playing' phase
  if (state.phase !== 'playing') return { error: 'invalidMove' };
  if (state.turnPlayerId !== playerId) return { error: 'notYourTurn' };

  // 4) Play an action card from hand
  if (payload.type === 'play_card') {
    const hand = state.hands[playerId];
    const idx = hand.findIndex((c) => c.uid === payload.uid);
    if (idx === -1) return { error: 'invalidMove' };

    const card = hand[idx];
    // Defuse and Nope cannot be played proactively as normal turn actions
    if (card.id === 'defuse' || card.id === 'nope' || card.id === 'exploding_kitten') {
      return { error: 'invalidMove' };
    }

    hand.splice(idx, 1);
    state.discardPile.push(card);
    state.privateFuture = {};

    state.phase = 'nope_window';
    state.pendingAction = {
      actorId: playerId,
      cardId: card.id,
      nopeCount: 0
    };
    state.nopeEndsAt = Date.now() + NOPE_WINDOW_MS;
    state.nopeTimer = setTimeout(() => resolvePendingAction(state, hooks), NOPE_WINDOW_MS);

    return {
      logs: [
        {
          key: 'mn_playCard',
          params: { player: player.name, cardName: CARD_NAMES[card.id] || card.id }
        }
      ]
    };
  }

  // 5) Draw a card to end current pending turn
  if (payload.type === 'draw_card') {
    if (state.drawPile.length === 0) return { error: 'invalidMove' };

    const drawn = state.drawPile.shift();
    state.privateFuture = {};

    if (drawn.id === 'exploding_kitten') {
      const hand = state.hands[playerId];
      const defuseIdx = hand.findIndex((c) => c.id === 'defuse');

      if (defuseIdx !== -1) {
        const [defuseCard] = hand.splice(defuseIdx, 1);
        state.discardPile.push(defuseCard);
        state.phase = 'reinsert_bomb';
        return {
          logs: [{ key: 'mn_drewExploding', params: { player: player.name } }]
        };
      } else {
        state.discardPile.push(drawn);
        state.phase = 'ended';
        state.winnerId = opponent.id;
        return {
          logs: [
            { key: 'mn_drewExploding', params: { player: player.name } },
            { key: 'mn_exploded', params: { player: player.name } },
            { key: 'mn_win', params: { player: opponent.name } }
          ],
          roundOver: {
            winnerId: opponent.id,
            scoreDelta: {
              [opponent.id]: 1,
              [playerId]: 0
            }
          }
        };
      }
    }

    // Safe card drawn
    state.hands[playerId].push(drawn);
    advanceAfterTurnComplete(state);
    return {
      logs: [{ key: 'mn_drawSafe', params: { player: player.name } }]
    };
  }

  return { error: 'invalidMove' };
}

function getPublicState(state, viewerId) {
  const opponent = state.players.find((p) => p.id !== viewerId);
  const myHand = state.hands[viewerId] || [];
  const hasNope = myHand.some((c) => c.id === 'nope');

  return {
    myHand,
    opponentCardCount: opponent ? (state.hands[opponent.id] || []).length : 0,
    drawPileCount: state.drawPile.length,
    topDiscard: state.discardPile[state.discardPile.length - 1] || null,
    turnPlayerId: state.turnPlayerId,
    turnsRemaining: state.turnsRemaining,
    phase: state.phase,
    nopeEndsAt: state.nopeEndsAt,
    canNope: state.phase === 'nope_window' && hasNope,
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
  getPublicState
};
