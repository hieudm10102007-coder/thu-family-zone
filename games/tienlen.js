"use strict";

const SUITS = Object.freeze(["S", "C", "D", "H"]);
const SUIT_POWER = Object.freeze({ S: 1, C: 2, D: 3, H: 4 });
const RANK_MIN = 3;
const RANK_MAX = 15;
const TWO = 15;
const TOI_TRANG_POINTS = 26;

const SCORING = Object.freeze({
  CARD: 1,
  THOI_BLACK_TWO: 1,
  THOI_RED_TWO: 2,
  THOI_QUAD: 4,
  THOI_THREE_PAIRS: 4,
  THOI_FOUR_PAIRS: 8,
  CONG_MULTIPLIER: 2
});

function createDeck() {
  const deck = [];
  for (let rank = RANK_MIN; rank <= RANK_MAX; rank++) {
    for (const suit of SUITS) deck.push({ rank, suit });
  }
  return deck;
}

function validateCard(card) {
  return Boolean(
    card &&
      Number.isInteger(card.rank) &&
      card.rank >= RANK_MIN &&
      card.rank <= RANK_MAX &&
      SUITS.includes(card.suit)
  );
}

function compareCards(a, b) {
  return a.rank - b.rank || SUIT_POWER[a.suit] - SUIT_POWER[b.suit];
}

function sortCards(cards) {
  return [...cards].sort(compareCards);
}

function shuffleDeck(deck, random = Math.random) {
  const result = [...deck];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function deal(players = ["player1", "player2"], random = Math.random) {
  if (!Array.isArray(players) || players.length !== 2) {
    throw new Error("Tiến lên requires exactly two players");
  }

  const deck = shuffleDeck(createDeck(), random);
  const hands = { [players[0]]: [], [players[1]]: [] };

  // This game deals half the deck: 13 cards to each player.
  for (let i = 0; i < 26; i++) {
    hands[players[i % 2]].push(deck[i]);
  }

  for (const id of players) hands[id] = sortCards(hands[id]);
  return { hands, remainingDeck: deck.slice(26) };
}

function rankCounts(cards) {
  const counts = new Map();
  for (const card of cards) {
    counts.set(card.rank, (counts.get(card.rank) || 0) + 1);
  }
  return counts;
}

function classifyCombo(cards) {
  if (!Array.isArray(cards) || cards.length === 0 || !cards.every(validateCard)) {
    return null;
  }

  const unique = new Set(cards.map((card) => `${card.rank}:${card.suit}`));
  if (unique.size !== cards.length) return null;

  const sorted = sortCards(cards);
  const counts = rankCounts(sorted);
  const ranks = [...counts.keys()].sort((a, b) => a - b);
  const highest = sorted[sorted.length - 1];
  const combo = {
    length: cards.length,
    mainRank: highest.rank,
    mainSuit: highest.suit
  };

  if (cards.length === 1) return { ...combo, type: "single" };
  if (cards.length === 2 && counts.size === 1) return { ...combo, type: "pair" };
  if (cards.length === 3 && counts.size === 1) return { ...combo, type: "triple" };
  if (cards.length === 4 && counts.size === 1) return { ...combo, type: "quad" };

  if (counts.size === cards.length && cards.length >= 3) {
    const straight = ranks.every(
      (rank, index) => index === 0 || rank === ranks[index - 1] + 1
    );
    if (straight && !ranks.includes(TWO)) return { ...combo, type: "straight" };
  }

  if (cards.length >= 6 && cards.length % 2 === 0 && counts.size === cards.length / 2) {
    const consecutivePairs =
      [...counts.values()].every((count) => count === 2) &&
      ranks.every((rank, index) => index === 0 || rank === ranks[index - 1] + 1) &&
      !ranks.includes(TWO);

    if (consecutivePairs) {
      const type =
        cards.length === 6 ? "threePairs" :
        cards.length === 8 ? "fourPairs" :
        "pairsRun";
      return { ...combo, type };
    }
  }

  return null;
}

function compareComboTop(a, b) {
  return a.mainRank - b.mainRank ||
    SUIT_POWER[a.mainSuit] - SUIT_POWER[b.mainSuit];
}

function beats(candidate, previous) {
  const next = Array.isArray(candidate) ? classifyCombo(candidate) : candidate;
  const prev = Array.isArray(previous) ? classifyCombo(previous) : previous;
  if (!next || !prev) return false;

  if (next.type === "threePairs" && prev.type === "single" && prev.mainRank === TWO) {
    return true;
  }
  if (next.type === "threePairs" && prev.type === "threePairs") {
    return compareComboTop(next, prev) > 0;
  }

  if (next.type === "quad" && (
    (prev.type === "single" && prev.mainRank === TWO) ||
    (prev.type === "pair" && prev.mainRank === TWO) ||
    prev.type === "quad"
  )) {
    return prev.type !== "quad" || compareComboTop(next, prev) > 0;
  }

  if (next.type === "fourPairs" && (
    (prev.type === "single" && prev.mainRank === TWO) ||
    (prev.type === "pair" && prev.mainRank === TWO) ||
    prev.type === "quad" ||
    prev.type === "fourPairs"
  )) {
    return prev.type !== "fourPairs" || compareComboTop(next, prev) > 0;
  }

  if (next.type !== prev.type || next.length !== prev.length) return false;
  return compareComboTop(next, prev) > 0;
}

function hasToiTrang(hand) {
  if (!Array.isArray(hand) || hand.length !== 13 || !hand.every(validateCard)) {
    return false;
  }

  const counts = rankCounts(hand);

  // Sảnh rồng: all 12 ranks from 3 through A; the thirteenth card is unrestricted.
  if (Array.from({ length: 12 }, (_, index) => index + 3)
    .every((rank) => counts.has(rank))) {
    return true;
  }

  if (counts.get(TWO) === 4) return true;

  // Five consecutive pairs, with no 2.
  for (let start = 3; start <= 10; start++) {
    if (Array.from({ length: 5 }, (_, index) => start + index)
      .every((rank) => (counts.get(rank) || 0) >= 2)) {
      return true;
    }
  }

  // Six different ranks with at least two cards of each rank.
  if ([...counts.values()].filter((count) => count >= 2).length >= 6) {
    return true;
  }

  const black = hand.filter((card) => card.suit === "S" || card.suit === "C").length;
  return black >= 12 || hand.length - black >= 12;
}

function longestPairsRun(counts) {
  let longest = 0;
  let current = 0;
  for (let rank = 3; rank <= 14; rank++) {
    if ((counts.get(rank) || 0) >= 2) {
      current++;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }
  return longest;
}

function hasThoi(hand) {
  if (!Array.isArray(hand)) return false;
  const counts = rankCounts(hand);
  return hand.some((card) => card.rank === TWO) ||
    [...counts.values()].some((count) => count === 4) ||
    longestPairsRun(counts) >= 3;
}

function calculatePenalty(hand, isCong = false) {
  const cards = Array.isArray(hand) ? hand : [];
  const counts = rankCounts(cards);
  let total = cards.length * SCORING.CARD;

  for (const card of cards) {
    if (card.rank === TWO) {
      total += card.suit === "S" || card.suit === "C"
        ? SCORING.THOI_BLACK_TWO
        : SCORING.THOI_RED_TWO;
    }
  }

  for (const [rank, count] of counts) {
    if (count === 4) {
      total += SCORING.THOI_QUAD;
      // A quad of 2s is scored as one tứ quý; do not also score its four 2s.
      if (rank === TWO) {
        total -= cards
          .filter((card) => card.rank === TWO)
          .reduce((sum, card) => sum + (
            card.suit === "S" || card.suit === "C"
              ? SCORING.THOI_BLACK_TWO
              : SCORING.THOI_RED_TWO
          ), 0);
      }
    }
  }

  const pairRun = longestPairsRun(counts);
  if (pairRun >= 4) total += SCORING.THOI_FOUR_PAIRS;
  else if (pairRun === 3) total += SCORING.THOI_THREE_PAIRS;

  return total * (isCong ? SCORING.CONG_MULTIPLIER : 1);
}

module.exports = {
  SUITS,
  SUIT_POWER,
  RANK_MIN,
  RANK_MAX,
  TWO,
  TOI_TRANG_POINTS,
  SCORING,
  createDeck,
  validateCard,
  compareCards,
  sortCards,
  shuffleDeck,
  deal,
  rankCounts,
  classifyCombo,
  beats,
  hasToiTrang,
  hasThoi,
  calculatePenalty
};
