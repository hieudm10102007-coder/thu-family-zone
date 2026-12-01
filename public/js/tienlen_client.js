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
import { initMusic } from './music.js';

const socket = io();
const playerId = getOrCreatePlayerId();
const playerName = getSavedPlayerName() || 'Người chơi';

let ui = null;
let roomCode = null;
let latestState = null;
const selectedCardIds = new Set();

// ---- Trạng thái của lần render trước (để biết cái gì vừa thay đổi) ----
let prevStatus = null;
let prevTableKey = null;
let prevTurnKey = null;
let prevMyScore = null;
let prevOppScore = null;

const SUIT_ORDER = { S: 1, C: 2, D: 3, H: 4 };

/* ==========================================================================
   Tiện ích animation
   ========================================================================== */

// Chạy lại 1 animation CSS trên phần tử (xóa class -> reflow -> thêm lại)
function replayAnim(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

// Pháo giấy khi thắng ván
function launchConfetti() {
  const colors = ['#ff7b54', '#ffb26b', '#4ecdc4', '#ffd93d', '#e63946', '#ffffff'];
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('div');
    p.className = 'confetti-piece';
    p.style.left = `${Math.random() * 100}vw`;
    p.style.background = colors[i % colors.length];
    p.style.setProperty('--dx', `${Math.random() * 200 - 100}px`);
    p.style.setProperty('--rot', `${Math.random() * 900 + 360}deg`);
    p.style.setProperty('--dur', `${1.8 + Math.random() * 1.6}s`);
    p.style.animationDelay = `${Math.random() * 0.5}s`;
    p.addEventListener('animationend', () => p.remove());
    document.body.appendChild(p);
  }
}

/* ==========================================================================
   Khởi tạo
   ========================================================================== */

async function init() {
  ui = await loadUiText();
  await initRulesModal();
  initMusic(); // nhạc nền (không chặn việc vào phòng)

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

/* ==========================================================================
   Cập nhật nút Bỏ lượt / Đánh bài (không cần render lại cả bàn)
   ========================================================================== */

function updateActionButtons() {
  if (!latestState) return;
  const { status, gameState } = latestState;
  const isMyTurn = status === 'playing' && gameState?.turnPlayerId === playerId;
  document.getElementById('btn-pass').disabled = !(isMyTurn && gameState?.canPass);
  document.getElementById('btn-play').disabled = !(isMyTurn && selectedCardIds.size > 0);
}

/* ==========================================================================
   Render
   ========================================================================== */

function render() {
  if (!latestState) return;

  const { players, status, gameState } = latestState;
  const me = players.find((p) => p.id === playerId);
  const opponent = players.find((p) => p.id !== playerId);

  // Ván vừa bắt đầu (từ sảnh / kết thúc -> đang chơi) => chạy hiệu ứng chia bài
  const dealing = prevStatus !== null && prevStatus !== 'playing' && status === 'playing';

  document.getElementById('room-badge').textContent = `Phòng: ${latestState.roomCode}`;

  // ---- Điểm số (nảy lên khi thay đổi) + thắng/thua ----
  const myScore = me?.score ?? 0;
  const oppScore = opponent?.score ?? 0;
  const scoreBadge = document.getElementById('score-badge');
  scoreBadge.textContent = `Điểm: ${myScore} - ${oppScore}`;

  if (prevMyScore !== null && (myScore !== prevMyScore || oppScore !== prevOppScore)) {
    replayAnim(scoreBadge, 'anim-bump');
    if (myScore > prevMyScore) {
      launchConfetti();
      showToast('Bạn thắng ván này! 🎉');
    } else if (oppScore > prevOppScore) {
      showToast('Đối thủ thắng ván này 😅');
    }
  }
  prevMyScore = myScore;
  prevOppScore = oppScore;

  // ---- Bài đối thủ ----
  const oppLabel = document.getElementById('opponent-label');
  const oppHandEl = document.getElementById('opponent-hand');
  oppHandEl.innerHTML = '';

  if (opponent) {
    const count = gameState ? gameState.opponentCardCount : 0;
    oppLabel.textContent = `${opponent.name} (${formatTemplate(ui.status.cardsLeft, { count })})`;
    for (let i = 0; i < count; i++) {
      const back = createCardBackElement();
      if (dealing) {
        back.classList.add('anim-deal');
        back.style.animationDelay = `${i * 60 + 30}ms`;
      }
      oppHandEl.appendChild(back);
    }
  } else {
    oppLabel.textContent = ui.status.waitingOpponent;
  }

  // ---- Hộp "Sẵn sàng": chỉ hiện ở sảnh / khi hết ván ----
  const readyPanel = document.getElementById('ready-panel');
  const readyHint = document.getElementById('ready-hint');
  const readyBtn = document.getElementById('btn-ready');

  if (status === 'lobby' || status === 'ended') {
    if (readyPanel.hidden) {
      readyPanel.hidden = false;
      replayAnim(readyPanel, 'anim-pop');
    }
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

  // ---- Trạng thái lượt ----
  const turnStatusEl = document.getElementById('turn-status');
  let isMyTurnNow = false;
  if (status !== 'playing' || !gameState) {
    turnStatusEl.textContent = opponent ? ui.errors.needBothReady : ui.status.waitingOpponent;
  } else {
    isMyTurnNow = gameState.turnPlayerId === playerId;
    turnStatusEl.textContent = isMyTurnNow ? ui.status.yourTurn : ui.status.opponentTurn;
  }
  turnStatusEl.classList.toggle('turn-mine', isMyTurnNow);

  const turnKey = `${status}:${gameState?.turnPlayerId ?? ''}`;
  if (turnKey !== prevTurnKey) {
    replayAnim(turnStatusEl, 'anim-pop');
    prevTurnKey = turnKey;
  }

  // ---- Bài giữa bàn: chỉ dựng lại + animation khi có lá mới ----
  const tableEl = document.getElementById('table-cards');
  const tableCards = gameState?.tableCards || [];
  const tableKey = tableCards.map((c) => `${c.rank}${c.suit}`).join(',');
  if (tableKey !== prevTableKey) {
    tableEl.innerHTML = '';
    tableCards.forEach((c, i) => {
      const el = createTienLenCardElement(c, {});
      el.style.setProperty('--rot', `${((i * 7) % 5) - 2}deg`);
      el.style.animationDelay = `${i * 50}ms`;
      el.classList.add('anim-play');
      tableEl.appendChild(el);
    });
    prevTableKey = tableKey;
  }

  // ---- Bài của mình ----
  const myHandEl = document.getElementById('my-hand');
  myHandEl.innerHTML = '';
  const myCards = gameState?.myHand || [];

  // Bỏ các lá đã chọn nhưng không còn trên tay
  const validIds = new Set(myCards.map((c) => `${c.rank}${c.suit}`));
  for (const id of [...selectedCardIds]) {
    if (!validIds.has(id)) selectedCardIds.delete(id);
  }

  myCards.forEach((card, i) => {
    const cid = `${card.rank}${card.suit}`;
    const el = createTienLenCardElement(card, { selected: selectedCardIds.has(cid) });

    if (dealing) {
      el.classList.add('anim-deal');
      el.style.animationDelay = `${i * 60}ms`;
    }

    // Chỉ bật/tắt class, KHÔNG render lại => lá bài nhấc lên/hạ xuống mượt
    el.addEventListener('click', () => {
      if (selectedCardIds.has(cid)) selectedCardIds.delete(cid);
      else selectedCardIds.add(cid);
      el.classList.toggle('is-selected', selectedCardIds.has(cid));
      updateActionButtons();
    });
    myHandEl.appendChild(el);
  });

  updateActionButtons();
  prevStatus = status;
}

init();
