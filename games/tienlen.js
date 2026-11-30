"use strict";

// ============================================================
// CẤU HÌNH LUẬT VÀ ĐIỂM
// ============================================================

const SUITS = ["H", "D", "C", "S"];
const SUIT_POWER = { H: 1, D: 2, C: 3, S: 4 };

const RANK_MIN = 3;
const RANK_MAX = 15;
const TWO = 15;

const SCORING = Object.freeze({
  CARD: 1,

  // Điểm phạt khi còn giữ các tổ hợp đặc biệt lúc kết thúc ván.
  THOI_TWO: 2,
  THOI_QUAD: 4,
  THOI_THREE_PAIRS: 4,
  THOI_FOUR_PAIRS: 8,

  // Cóng: không đánh được lá nào trong suốt ván.
  CONG: 13
});

// ============================================================
// BÀI TÂY
// ============================================================

function createDeck() {
  const deck = [];

  for (let rank = RANK_MIN; rank <= RANK_MAX; rank++) {
    for (const suit of SUITS) {
      deck.push({ rank, suit });
    }
  }

  return deck;
}

function validateCard(card) {
  return (
    card &&
    Number.isInteger(card.rank) &&
    card.rank >= RANK_MIN &&
    card.rank <= RANK_MAX &&
    SUITS.includes(card.suit)
  );
}

function compareCards(a, b) {
  if (a.rank !== b.rank) {
    return a.rank - b.rank;
  }

  return SUIT_POWER[a.suit] - SUIT_POWER[b.suit];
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

/**
 * Chia bài cho đúng 2 người chơi.
 *
 * Kết quả:
 * {
 *   hands: {
 *     player1: Card[],
 *     player2: Card[]
 *   },
 *   remainingDeck: Card[]
 * }
 */
function deal(players = ["player1", "player2"], random = Math.random) {
  if (!Array.isArray(players) || players.length !== 2) {
    throw new Error("Tiến lên cần đúng 2 người chơi.");
  }

  if (players[0] === players[1]) {
    throw new Error("Hai người chơi phải có ID khác nhau.");
  }

  const deck = shuffleDeck(createDeck(), random);

  return {
    hands: {
      [players[0]]: deck.slice(0, 13),
      [players[1]]: deck.slice(13, 26)
    },
    remainingDeck: deck.slice(26)
  };
}

// ============================================================
// HÀM HỖ TRỢ NHẬN DIỆN TỔ HỢP
// ============================================================

function countRanks(cards) {
  const counts = new Map();

  for (const card of cards) {
    counts.set(card.rank, (counts.get(card.rank) || 0) + 1);
  }

  return counts;
}

function isConsecutiveRanks(ranks) {
  const sorted = [...ranks].sort((a, b) => a - b);

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] !== sorted[i - 1] + 1) {
      return false;
    }
  }

  return true;
}

function makeCombo(type, cards, mainRank, mainSuit = 0) {
  return {
    type,
    cards: sortCards(cards),
    length: cards.length,
    mainRank,
    mainSuit
  };
}

function getMainCard(cards) {
  return sortCards(cards).at(-1);
}

// ============================================================
// NHẬN DIỆN ĐÔI THÔNG
// ============================================================

function detectPairSequence(cards) {
  if (cards.length < 6 || cards.length % 2 !== 0) {
    return null;
  }

  const counts = countRanks(cards);

  if ([...counts.values()].some(count => count !== 2)) {
    return null;
  }

  const ranks = [...counts.keys()].sort((a, b) => a - b);

  if (!isConsecutiveRanks(ranks)) {
    return null;
  }

  // Đôi thông không chứa 2.
  if (ranks.includes(TWO)) {
    return null;
  }

  return {
    type: "pairSequence",
    pairCount: ranks.length,
    mainRank: ranks[ranks.length - 1],
    cards: sortCards(cards),
    length: cards.length
  };
}

// ============================================================
// NHẬN DIỆN TỔ HỢP
// ============================================================

/**
 * Trả về:
 * - single
 * - pair
 * - triple
 * - fourOfAKind
 * - straight
 * - pairSequence
 *
 * Nếu không hợp lệ, trả về null.
 */
function detectCombo(cards) {
  if (!Array.isArray(cards) || cards.length === 0) {
    return null;
  }

  if (!cards.every(validateCard)) {
    return null;
  }

  if (cards.length > 13) {
    return null;
  }

  // Không cho phép một lá bài xuất hiện nhiều lần.
  const unique = new Set(
    cards.map(card => `${card.rank}-${card.suit}`)
  );

  if (unique.size !== cards.length) {
    return null;
  }

  const counts = countRanks(cards);
  const rankCounts = [...counts.values()];
  const mainCard = getMainCard(cards);

  // Một lá.
  if (cards.length === 1) {
    return makeCombo(
      "single",
      cards,
      mainCard.rank,
      SUIT_POWER[mainCard.suit]
    );
  }

  // Đôi.
  if (cards.length === 2 && rankCounts.every(n => n === 2)) {
    return makeCombo("pair", cards, mainCard.rank);
  }

  // Bộ ba.
  if (cards.length === 3 && rankCounts.every(n => n === 3)) {
    return makeCombo("triple", cards, mainCard.rank);
  }

  // Tứ quý.
  if (cards.length === 4 && rankCounts.every(n => n === 4)) {
    return makeCombo("fourOfAKind", cards, mainCard.rank);
  }

  // Sảnh.
  if (cards.length >= 3 && rankCounts.every(n => n === 1)) {
    const ranks = cards.map(card => card.rank);

    if (
      !ranks.includes(TWO) &&
      isConsecutiveRanks(ranks)
    ) {
      return makeCombo("straight", cards, Math.max(...ranks));
    }
  }

  // Đôi thông.
  const pairSequence = detectPairSequence(cards);

  if (pairSequence) {
    return pairSequence;
  }

  return null;
}

// ============================================================
// SO SÁNH TỔ HỢP
// ============================================================

function normalizeCombo(value) {
  if (Array.isArray(value)) {
    return detectCombo(value);
  }

  if (value && Array.isArray(value.cards)) {
    return detectCombo(value.cards);
  }

  return null;
}

function compareMainValue(a, b) {
  if (a.mainRank !== b.mainRank) {
    return a.mainRank > b.mainRank ? 1 : -1;
  }

  if (a.mainSuit !== b.mainSuit) {
    return a.mainSuit > b.mainSuit ? 1 : -1;
  }

  return 0;
}

// ============================================================
// LUẬT CHẶT
// ============================================================

function isTwoCombo(combo) {
  return (
    combo &&
    (combo.type === "single" || combo.type === "pair") &&
    combo.mainRank === TWO
  );
}

function canChop(candidate, current) {
  const a = candidate;
  const b = current;

  if (!a || !b) return false;

  // 3 đôi thông:
  // - Chặt một lá 2.
  // - Chặt 3 đôi thông nhỏ hơn.
  if (a.type === "pairSequence" && a.pairCount === 3) {
    if (b.type === "single" && isTwoCombo(b)) {
      return true;
    }

    if (
      b.type === "pairSequence" &&
      b.pairCount === 3 &&
      a.mainRank > b.mainRank
    ) {
      return true;
    }
  }

  // Tứ quý:
  // - Chặt một lá 2.
  // - Chặt đôi 2.
  // - Chặt tứ quý nhỏ hơn.
  if (a.type === "fourOfAKind") {
    if (isTwoCombo(b)) {
      return true;
    }

    if (
      b.type === "fourOfAKind" &&
      a.mainRank > b.mainRank
    ) {
      return true;
    }

    // Tứ quý cũng chặt được 3 đôi thông.
    if (b.type === "pairSequence" && b.pairCount === 3) {
      return true;
    }
  }

  // 4 đôi thông:
  // - Chặt một lá 2.
  // - Chặt đôi 2.
  // - Chặt tứ quý.
  // - Chặt 3 đôi thông.
  // - Chặt 4 đôi thông nhỏ hơn.
  if (a.type === "pairSequence" && a.pairCount === 4) {
    if (isTwoCombo(b)) {
      return true;
    }

    if (b.type === "fourOfAKind") {
      return true;
    }

    if (b.type === "pairSequence" && b.pairCount === 3) {
      return true;
    }

    if (
      b.type === "pairSequence" &&
      b.pairCount === 4 &&
      a.mainRank > b.mainRank
    ) {
      return true;
    }
  }

  return false;
}

// ============================================================
// CÓ ĐÁNH ĐƯỢC TỔ HỢP HIỆN TẠI KHÔNG?
// ============================================================

/**
 * canBeat(candidate, current)
 *
 * candidate/current có thể là:
 * - Mảng các lá bài.
 * - Kết quả từ detectCombo().
 *
 * Quy tắc:
 * 1. Tổ hợp thông thường phải cùng loại và cùng số lá.
 * 2. Tổ hợp có giá trị lớn hơn mới được đánh.
 * 3. Các trường hợp chặt được xử lý riêng.
 */
function canBeat(candidate, current) {
  const a = normalizeCombo(candidate);
  const b = normalizeCombo(current);

  if (!a || !b) return false;

  // Chặt được tổ hợp hiện tại.
  if (canChop(a, b)) {
    return true;
  }

  // Hai tổ hợp thông thường phải cùng loại.
  if (a.type !== b.type) {
    return false;
  }

  if (a.length !== b.length) {
    return false;
  }

  if (
    a.type === "pairSequence" &&
    a.pairCount !== b.pairCount
  ) {
    return false;
  }

  return compareMainValue(a, b) > 0;
}

// ============================================================
// TỚI TRẮNG
// ============================================================

/**
 * Các trường hợp tới trắng được hỗ trợ:
 *
 * 1. Sảnh rồng: đủ 13 hạng từ 3 đến 2.
 * 2. Tứ quý 2.
 * 3. Sáu đôi.
 * 4. Năm đôi thông.
 * 5. Bốn bộ ba.
 * 6. Bốn đôi thông.
 *
 * previousWinner:
 * ID người chơi đã tới trắng ở ván trước.
 *
 * Không cho cùng một người tới trắng hai ván liên tiếp.
 */
function detectToiTrang(
  hand,
  {
    playerId = null,
    previousWinner = null
  } = {}
) {
  if (!Array.isArray(hand) || hand.length !== 13) {
    return null;
  }

  if (!hand.every(validateCard)) {
    return null;
  }

  const unique = new Set(
    hand.map(card => `${card.rank}-${card.suit}`)
  );

  if (unique.size !== hand.length) {
    return null;
  }

  // Chặn người vừa tới trắng ở ván trước.
  if (
    playerId !== null &&
    previousWinner !== null &&
    playerId === previousWinner
  ) {
    return null;
  }

  const counts = countRanks(hand);
  const values = [...counts.values()];
  const ranks = [...counts.keys()].sort((a, b) => a - b);

  // Sảnh rồng: đủ 13 hạng từ 3 đến 2.
  if (
    ranks.length === 13 &&
    ranks[0] === 3 &&
    ranks[12] === 15
  ) {
    return "dragonStraight";
  }

  // Tứ quý 2.
  if (counts.get(TWO) === 4) {
    return "fourTwos";
  }

  // Sáu đôi và một lá lẻ.
  const pairCount = values.filter(n => n === 2).length;

  if (pairCount === 6) {
    return "sixPairs";
  }

  // Năm đôi thông và ba lá còn lại.
  const pairRanks = [...counts.entries()]
    .filter(([, count]) => count === 2)
    .map(([rank]) => rank)
    .sort((a, b) => a - b);

  if (
    pairRanks.length === 5 &&
    isConsecutiveRanks(pairRanks) &&
    !pairRanks.includes(TWO)
  ) {
    return "fiveConsecutivePairs";
  }

  // Bốn bộ ba và một lá lẻ.
  const tripleCount = values.filter(n => n === 3).length;

  if (tripleCount === 4) {
    return "fourTriples";
  }

  // Bốn đôi thông.
  const pairSequence = detectPairSequence(hand);

  if (pairSequence && pairSequence.pairCount === 4) {
    return "fourConsecutivePairs";
  }

  return null;
}

// ============================================================
// THỐI VÀ CÓNG
// ============================================================

/**
 * Tính điểm phạt khi kết thúc ván.
 *
 * isCong = true:
 * Người chơi không đánh được lá nào.
 *
 * Các khoản phạt:
 * - Lá bài thường còn lại.
 * - Lá 2 còn lại.
 * - Tứ quý còn lại.
 * - 3 đôi thông còn lại.
 * - 4 đôi thông còn lại.
 *
 * Lưu ý: mỗi nhóm đặc biệt chỉ được tính một lần.
 */
function calculatePenalty(hand, { isCong = false } = {}) {
  if (!Array.isArray(hand) || !hand.every(validateCard)) {
    throw new Error("Tay bài không hợp lệ.");
  }

  const counts = countRanks(hand);
  const ranks = [...counts.keys()].sort((a, b) => a - b);

  const cardsPenalty = isCong
    ? 0
    : hand.length * SCORING.CARD;

  const congPenalty = isCong
    ? SCORING.CONG
    : 0;

  let thoiPenalty = 0;

  // Thối 2: tính theo số lá 2 còn lại.
  thoiPenalty +=
    (counts.get(TWO) || 0) * SCORING.THOI_TWO;

  // Thối tứ quý.
  for (const count of counts.values()) {
    if (count === 4) {
      thoiPenalty += SCORING.THOI_QUAD;
    }
  }

  // Thối đôi thông.
  const pairRanks = [...counts.entries()]
    .filter(([, count]) => count === 2)
    .map(([rank]) => rank)
    .sort((a, b) => a - b);

  if (
    pairRanks.length >= 3 &&
    isConsecutiveRanks(pairRanks)
  ) {
    if (pairRanks.length >= 4) {
      thoiPenalty += SCORING.THOI_FOUR_PAIRS;
    } else {
      thoiPenalty += SCORING.THOI_THREE_PAIRS;
    }
  }

  return {
    cardsPenalty,
    congPenalty,
    thoiPenalty,
    total: cardsPenalty + congPenalty + thoiPenalty
  };
}

// ============================================================
// EXPORTS
// ============================================================

module.exports = {
  SUITS,
  SUIT_POWER,
  SCORING,

  createDeck,
  validateCard,
  compareCards,
  sortCards,
  shuffleDeck,
  deal,

  detectCombo,
  detectPairSequence,
  canBeat,
  canChop,

  detectToiTrang,
  calculatePenalty
};