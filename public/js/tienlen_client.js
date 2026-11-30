import {
  getOrCreatePlayerId,
  getSavedPlayerName,
  loadUiText,
  formatTemplate,
  showToast,
  initRulesModal,
  appendLogLine
} from './common.js';
import {
  createTienLenCardElement,
  createCardBackElement
} from './tien_len_render.js';

const socket = io();
const playerId = getOrCreatePlayerId();
const playerName = getSavedPlayerName() || 'Người chơi';

let ui = null;
let roomCode = null;
let latestState = null;
const selectedCardIds = new Set();

const SUIT_ORDER = { S: 1, C: 2, D: 3, H: 4 };

async function init() {
  ui = await loadUiText();
  await initRulesModal();

  const params = new URLSearchParams(window.location.search);
  const action = params.get('action');
  const codeParam = params.get('room');

  if (action === 'join' && codeParam) {
    socket.emit('join_room', {
      roomCode: codeParam,
      playerName,
      playerId,
      gameType: 'tienlen'
    });
  } else if (codeParam) {
    socket.emit('join_room', {
      roomCode: codeParam,
      playerName,
      playerId,
      gameType: 'tienlen'
    });
  } else {
    socket.emit('create_room', {
      playerName,
      playerId,
      gameType: 'tienlen'
    });
  }

  bindControls();
  bindSocketEvents();
}

function bindControls() {
  document.getElementById('btn-copy-code').addEventListener('click', async () => {
    if (!roomCode) return;
    await navigator.clipboard.writeText(roomCode);
    showToast(ui.buttons.copied);
  });

  document.getElementById('btn-leave').addEventListener('click', () => {
    socket.emit('leave_room');
    window.location.href = '/';
  });

  document.getElementById('btn-ready').addEventListener('click', () => {
    socket.emit('toggle_ready');
  });

  document.getElementById('btn-sort').addEventListener('click', () => {
    if (!latestState?.gameState?.myHand) return;
    latestState.gameState.myHand.sort(
      (a, b) => a.rank * 10 + SUIT_ORDER[a.suit] - (b.rank * 10 + SUIT_ORDER[b.suit])
    );
    render();
  });

  document.getElementById('btn-pass').addEventListener('click', () => {
    socket.emit('game_action', { type: 'pass' });
  });

  document.getElementById('btn-play').addEventListener('click', () => {
    if (!latestState?.gameState?.myHand) return;
    const cards = latestState.gameState.myHand.filter((c) =>
      selectedCardIds.has(`${c.rank}${c.suit}`)
    );
    if (cards.length === 0) {
      showToast(ui.errors.noCardSelected);
      return;
    }
    socket.emit('game_action', { type: 'play', cards });
    selectedCardIds.clear();
  });
}

function bindSocketEvents() {
  socket.on('room_joined', ({ roomCode: code }) => {
    roomCode = code;
    const url = new URL(window.location.href);
    url.searchParams.set('room', code);
    url.searchParams.delete('action');
    window.history.replaceState({}, '', url);
  });

  socket.on('room_state', (state) => {
    latestState = state;
    render();
  });

  socket.on('game_log', ({ key, params }) => {
    const text = formatTemplate(ui.logs[key], params);
    appendLogLine(document.getElementById('game-log'), text);
  });

  socket.on('game_error', ({ key, params }) => {
    const text = formatTemplate(ui.errors[key], params);
    showToast(text);
  });

  socket.on('reconnect_countdown', ({ seconds }) => {
    showToast(formatTemplate(ui.status.reconnectCountdown, { seconds }), 1200);
  });
}

function render() {
  if (!latestState) return;

  const { players, status, gameState } = latestState;
  const me = players.find((p) => p.id === playerId);
  const opponent = players.find((p) => p.id !== playerId);

  document.getElementById('room-badge').textContent = `Phòng: ${latestState.roomCode}`;
  document.getElementById('score-badge').textContent = `Điểm: ${me?.score ?? 0} - ${opponent?.score ?? 0}`;

  const oppLabel = document.getElementById('opponent-label');
  const oppHandEl = document.getElementById('opponent-hand');
  oppHandEl.innerHTML = '';

  if (opponent) {
    const count = gameState ? gameState.opponentCardCount : 0;
    oppLabel.textContent = `${opponent.name} (${formatTemplate(ui.status.cardsLeft, { count })})`;
    for (let i = 0; i < count; i++) {
      oppHandEl.appendChild(createCardBackElement());
    }
  } else {
    oppLabel.textContent = ui.status.waitingOpponent;
  }

  // Ready panel visibility
  const readyPanel = document.getElementById('ready-panel');
  const readyHint = document.getElementById('ready-hint');
  const readyBtn = document.getElementById('btn-ready');

  if (status === 'lobby' || status === 'ended') {
    readyPanel.hidden = false;
    readyBtn.textContent = me?.ready ? ui.buttons.unready : ui.buttons.ready;
    if (!opponent) {
      readyHint.textContent = ui.status.waitingOpponent;
    } else if (opponent.ready && !me?.ready) {
      readyHint.textContent = ui.status.opponentReady;
    } else {
      readyHint.textContent = status === 'ended' ? ui.buttons.playAgain : ui.errors.needBothReady;
    }
  } else {
    readyPanel.hidden = true;
  }

  // Turn status
  const turnStatusEl = document.getElementById('turn-status');
  if (status !== 'playing' || !gameState) {
    turnStatusEl.textContent = opponent ? ui.errors.needBothReady : ui.status.waitingOpponent;
  } else {
    const isMyTurn = gameState.turnPlayerId === playerId;
    turnStatusEl.textContent = isMyTurn ? ui.status.yourTurn : ui.status.opponentTurn;
  }

  // Center table cards
  const tableEl = document.getElementById('table-cards');
  tableEl.innerHTML = '';
  if (gameState && gameState.tableCards.length > 0) {
    for (const c of gameState.tableCards) {
      tableEl.appendChild(createTienLenCardElement(c, { animate: 'anim-play' }));
    }
  }

  // My hand
  const myHandEl = document.getElementById('my-hand');
  myHandEl.innerHTML = '';
  const myCards = gameState?.myHand || [];

  // Clean stale selections
  const validIds = new Set(myCards.map((c) => `${c.rank}${c.suit}`));
  for (const id of [...selectedCardIds]) {
    if (!validIds.has(id)) selectedCardIds.delete(id);
  }

  for (const card of myCards) {
    const cid = `${card.rank}${card.suit}`;
    const isSelected = selectedCardIds.has(cid);
    const el = createTienLenCardElement(card, { selected: isSelected });
    el.addEventListener('click', () => {
      if (selectedCardIds.has(cid)) selectedCardIds.delete(cid);
      else selectedCardIds.add(cid);
      render();
    });
    myHandEl.appendChild(el);
  }

  // Action buttons
  const isMyTurn = status === 'playing' && gameState?.turnPlayerId === playerId;
  document.getElementById('btn-pass').disabled = !(isMyTurn && gameState?.canPass);
  document.getElementById('btn-play').disabled = !(isMyTurn && selectedCardIds.size > 0);
}

init();
