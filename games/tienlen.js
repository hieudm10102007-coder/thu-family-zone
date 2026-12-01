"use strict";

const SUITS = Object.freeze(["S", "C", "D", "H"]);
const SUIT_POWER = Object.freeze({ S: 1, C: 2, D: 3, H: 4 });
const RANK_MIN = 3;
const RANK_MAX = 15;
const TWO = 15;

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
  const cards = [];
  for (let rank = RANK_MIN; rank <= RANK_MAX; rank++) {
    for (const suit of SUITS) cards.push({ rank, suit });
  }
  return cards;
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

  for (let i = 0; i < 26; i++) {
    hands[players[i % 2]].push(deck[i]);
  }

  for (const id of players) hands[id] = sortCards(hands[id]);

  return { hands, remainingDeck: deck.slice(26) };
}

function rankCounts(cards) {
  const counts = new Map();
  for (const card of cards) counts.set(card.rank, (counts.get(card.rank) || 0) + 1);
  return counts;
}

function classifyCombo(cards) {
  if (!Array.isArray(cards) || cards.length === 0 || !cards.every(validateCard)) {
    return null;
  }

  const unique = new Set(cards.map((c) => `${c.rank}${c.suit}`));
  if (unique.size !== cards.length) return null;

  const sorted = sortCards(cards);
  const counts = rankCounts(sorted);
  const ranks = [...counts.keys()].sort((a, b) => a - b);
  const mainCard = sorted[sorted.length - 1];
  const mainRank = mainCard.rank;
  const mainSuit = mainCard.suit;

  if (cards.length === 1) return { type: "single", length: 1, mainRank, mainSuit };
  if (cards.length === 2 && counts.size === 1) {
    return { type: "pair", length: 2, mainRank, mainSuit };
  }
  if (cards.length === 3 && counts.size === 1) {
    return { type: "triple", length: 3, mainRank, mainSuit };
  }
  if (cards.length === 4 && counts.size === 1) {
    return { type: "quad", length: 4, mainRank, mainSuit };
  }

  if (cards.length >= 3 && counts.size === cards.length) {
    const isStraight =
      ranks.length === cards.length &&
      ranks.every((rank, i) => i === 0 || rank === ranks[i - 1] + 1) &&
      !ranks.includes(TWO);
    if (isStraight) return { type: "straight", length: cards.length, mainRank, mainSuit };
  }

  if (cards.length >= 6 && cards.length % 2 === 0 && counts.size === cards.length / 2) {
    const isPairsRun =
      [...counts.values()].every((count) => count === 2) &&
      ranks.every((rank, i) => i === 0 || rank === ranks[i - 1] + 1) &&
      !ranks.includes(TWO);

    if (isPairsRun) {
      return {
        type: cards.length === 6 ? "threePairs" : cards.length === 8 ? "fourPairs" : "pairsRun",
        length: cards.length,
        mainRank,
        mainSuit
      };
    }
  }

  return null;
}

function beats(candidate, previous) {
  const next = Array.isArray(candidate) ? classifyCombo(candidate) : candidate;
  const prev = Array.isArray(previous) ? classifyCombo(previous) : previous;
  if (!next || !prev) return false;

  if (next.type === "threePairs" && prev.type === "single" && prev.mainRank === TWO) return true;
  if (next.type === "threePairs" && prev.type === "threePairs") {
    return next.mainRank > prev.mainRank ||
      (next.mainRank === prev.mainRank && SUIT_POWER[next.mainSuit] > SUIT_POWER[prev.mainSuit]);
  }

  if (next.type === "quad" && prev.type === "single" && prev.mainRank === TWO) return true;
  if (next.type === "quad" && prev.type === "pair" && prev.mainRank === TWO) return true;
  if (next.type === "quad" && prev.type === "quad") {
    return next.mainRank > prev.mainRank ||
      (next.mainRank === prev.mainRank && SUIT_POWER[next.mainSuit] > SUIT_POWER[prev.mainSuit]);
  }

  if (next.type === "fourPairs" && (
    (prev.type === "single" && prev.mainRank === TWO) ||
    (prev.type === "pair" && prev.mainRank === TWO) ||
    prev.type === "quad" ||
    prev.type === "fourPairs"
  )) {
    if (prev.type !== "fourPairs") return true;
    return next.mainRank > prev.mainRank ||
      (next.mainRank === prev.mainRank && SUIT_POWER[next.mainSuit] > SUIT_POWER[prev.mainSuit]);
  }

  if (next.type !== prev.type || next.length !== prev.length) return false;
  return next.mainRank > prev.mainRank ||
    (next.mainRank === prev.mainRank && SUIT_POWER[next.mainSuit] > SUIT_POWER[prev.mainSuit]);
}

function hasToiTrang(hand) {
  if (!Array.isArray(hand) || hand.length !== 13) return false;
  const counts = rankCounts(hand);
  const ranks = [...counts.keys()].sort((a, b) => a - b);

  // Sảnh rồng: ranks 3 through A; the thirteenth card may be any card.
  if (Array.from({ length: 11 }, (_, i) => i + 3).every((rank) => counts.has(rank))) {
    return true;
  }

  if (counts.get(TWO) === 4) return true;

  // Five consecutive pairs, with no 2.
  for (let start = 3; start <= 10; start++) {
    if (Array.from({ length: 5 }, (_, i) => start + i).every((rank) => counts.get(rank) >= 2)) {
      return true;
    }
  }

  // Six pair ranks, with at least two cards of each rank.
  if ([...counts.values()].filter((count) => count >= 2).length >= 6) return true;

  // At least twelve cards of one color.
  const black = hand.filter((card) => card.suit === "S" || card.suit === "C").length;
  const red = hand.length - black;
  return black >= 12 || red >= 12;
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
      if (rank === TWO) {
        const twoPenalty = cards
          .filter((card) => card.rank === TWO)
          .reduce((sum, card) => sum + (card.suit === "S" || card.suit === "C"
            ? SCORING.THOI_BLACK_TWO
            : SCORING.THOI_RED_TWO), 0);
        total -= twoPenalty;
      }
    }
  }

  let longestPairsRun = 0;
  let run = 0;
  for (let rank = 3; rank <= 14; rank++) {
    if ((counts.get(rank) || 0) >= 2) {
      run++;
      longestPairsRun = Math.max(longestPairsRun, run);
    } else {
      run = 0;
    }
  }

  if (longestPairsRun >= 4) total += SCORING.THOI_FOUR_PAIRS;
  else if (longestPairsRun === 3) total += SCORING.THOI_THREE_PAIRS;

  return total * (isCong ? SCORING.CONG_MULTIPLIER : 1);
}

module.exports = {
  SUITS,
  SUIT_POWER,
  RANK_MIN,
  RANK_MAX,
  TWO,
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
  calculatePenalty
};
