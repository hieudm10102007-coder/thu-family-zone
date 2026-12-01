/**
 * Render helpers for Thù family's zone (loaded via <script type="module">).
 * Order of suits for Tiến lên: bích < chuồn < rô < cơ (S < C < D < H).
 */

const SUITS = {
  S: { symbol: '♠', name: 'Bích', cssClass: 'card-black' },
  C: { symbol: '♣', name: 'Chuồn', cssClass: 'card-black' },
  D: { symbol: '♦', name: 'Rô', cssClass: 'card-red' },
  H: { symbol: '♥', name: 'Cơ', cssClass: 'card-red' }
};

const RANKS = {
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
  15: '2'
};

export function createTienLenCardElement(card, { selected = false, disabled = false, animate = '' } = {}) {
  const rankLabel = RANKS[card.rank] ?? String(card.rank);
  const suitInfo = SUITS[card.suit] ?? { symbol: '?', name: '', cssClass: 'card-black' };

  const el = document.createElement('div');
  el.className = `card ${suitInfo.cssClass}`;
  if (selected) el.classList.add('is-selected');
  if (disabled) el.classList.add('is-disabled');
  if (animate) el.classList.add(animate);

  el.dataset.cardId = `${card.rank}${card.suit}`;
  el.setAttribute('aria-label', `${rankLabel} ${suitInfo.name}`);

  el.innerHTML = `
    <div class="card-corner">
      <span>${rankLabel}</span>
      <span>${suitInfo.symbol}</span>
    </div>
    <div class="card-center-suit">${suitInfo.symbol}</div>
    <div class="card-corner" style="transform: rotate(180deg);">
      <span>${rankLabel}</span>
      <span>${suitInfo.symbol}</span>
    </div>
  `;

  return el;
}

export function createCardBackElement() {
  const el = document.createElement('div');
  el.className = 'card card-back';
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function createMeoNoCardElement(card, cardsData, { selected = false, disabled = false, animate = '' } = {}) {
  const data = (cardsData || []).find((item) => item.id === card.id) ?? {
    id: card.id,
    name: card.id,
    emoji: '🐾',
    color: '#ff7b54',
    description: ''
  };

  const el = document.createElement('div');
  el.className = 'card card-meo-no';
  if (selected) el.classList.add('is-selected');
  if (disabled) el.classList.add('is-disabled');
  if (animate) el.classList.add(animate);

  el.style.borderColor = data.color;
  el.dataset.uid = card.uid;
  el.title = data.description;
  el.setAttribute('aria-label', data.name);

  el.innerHTML = `
    <div class="mn-icon">${data.emoji}</div>
    <div class="mn-title">${data.name}</div>
  `;

  return el;
}
