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
  createCardBackElement,
  createMeoNoCardElement
} from './tien_len_render.js';
import { initMusic } from './music.js';

const socket = io();
const playerId = getOrCreatePlayerId();
const playerName = getSavedPlayerName() || 'Người chơi';

let ui = null;
let cardsData = [];
let roomCode = null;
let latestState = null;
let selectedCardUid = null;
let nopeCountdownInterval = null;

// ---- Trạng thái lần render trước (để biết cái gì vừa thay đổi) ----
let prevStatus = null;
let prevHandUids = null; // Set các uid đang cầm ở lần render trước
let prevOppCount = null;
let prevDiscardKey = null;
let prevDrawCount = null;
let prevTurnKey = null;
let prevBannerKey = null;
let prevMyScore = null;
let prevLivesKey = null;

/* ==========================================================================
   Tiện ích animation
   ========================================================================== */

function replayAnim(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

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

// Màn hình lóe đỏ khi bom nổ
function flashScreen() {
  const f = document.createElement('div');
  f.className = 'flash-overlay';
  f.addEventListener('animationend', () => f.remove());
  document.body.appendChild(f);
}

/* ==========================================================================
   Khởi tạo
   ========================================================================== */

async function init() {
  const [loadedUi, loadedCards] = await Promise.all([
    loadUiText(),
    fetch('/data/meo_no_cards.json').then((r) => r.json())
  ]);
  ui = loadedUi;
  cardsData = loadedCards;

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
      gameType: 'meonno'
    });
  } else if (codeParam) {
    socket.emit('join_room', {
      roomCode: codeParam,
      playerName,
      playerId,
      gameType: 'meonno'
    });
  } else {
    socket.emit('create_room', {
      playerName,
      playerId,
      gameType: 'meonno'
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

  document.getElementById('btn-play-card').addEventListener('click', () => {
    const gs = latestState?.gameState;
    if (!gs || !selectedCardUid) return;

    if (gs.phase === 'favor_select' && gs.turnPlayerId !== playerId) {
      socket.emit('game_action', { type: 'favor_give', uid: selectedCardUid });
      selectedCardUid = null;
      return;
    }

    socket.emit('game_action', { type: 'play_card', uid: selectedCardUid });
    selectedCardUid = null;
  });

  document.getElementById('btn-draw-card').addEventListener('click', () => {
    socket.emit('game_action', { type: 'draw_card' });
  });

  document.getElementById('btn-nope').addEventListener('click', () => {
    socket.emit('game_action', { type: 'play_nope' });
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

    if (key === 'mn_drewExploding' || key === 'mn_exploded') {
      const table = document.querySelector('.game-table');
      table?.classList.add('anim-explode');
      flashScreen();
      setTimeout(() => {
        document.querySelector('.game-table')?.classList.remove('anim-explode');
      }, 650);
    }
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
   Cập nhật nút hành động (không cần render lại cả bàn khi chọn bài)
   ========================================================================== */

function updateActionButtons() {
  if (!latestState) return;
  const { status, gameState } = latestState;

  const isFavorGiving =
    status === 'playing' &&
    gameState?.phase === 'favor_select' &&
    gameState?.turnPlayerId !== playerId;

  const isMyNormalTurn =
    status === 'playing' &&
    gameState?.phase === 'playing' &&
    gameState?.turnPlayerId === playerId;

  const playBtn = document.getElementById('btn-play-card');
  const drawBtn = document.getElementById('btn-draw-card');
  const nopeBtn = document.getElementById('btn-nope');

  if (isFavorGiving) {
    playBtn.textContent = ui.buttons.chooseCardToGive;
    playBtn.disabled = !selectedCardUid;
  } else {
    playBtn.textContent = 'Đánh lá đã chọn';
    playBtn.disabled = !(isMyNormalTurn && selectedCardUid);
  }

  drawBtn.disabled = !isMyNormalTurn;
  nopeBtn.hidden = !(status === 'playing' && gameState?.canNope);
}

/* ==========================================================================
   Render
   ========================================================================== */

function render() {
  if (!latestState) return;
  const { players, status, gameState } = latestState;
  const me = players.find((p) => p.id === playerId);
  const opponent = players.find((p) => p.id !== playerId);

  // Ván vừa bắt đầu => chia bài
  const dealing = prevStatus !== null && prevStatus !== 'playing' && status === 'playing';

  document.getElementById('room-badge').textContent = `Phòng: ${latestState.roomCode}`;

  // ---- Chồng rút: số lá nảy lên khi đổi ----
  const deckBadge = document.getElementById('deck-badge');
  const drawCount = gameState ? gameState.drawPileCount : 0;
  deckBadge.textContent = formatTemplate(ui.status.deckRemaining, { count: drawCount });
  if (prevDrawCount !== null && drawCount !== prevDrawCount) {
    replayAnim(deckBadge, 'anim-bump');
  }

  // ---- Tim (mạng) của 2 người, tự chèn vào thanh trạng thái ----
  let livesBadge = document.getElementById('lives-badge');
  if (!livesBadge) {
    deckBadge.insertAdjacentHTML(
      'afterend',
      ' · <span id="lives-badge" style="display:inline-block"></span>'
    );
    livesBadge = document.getElementById('lives-badge');
  }
  if (gameState && typeof gameState.myLives === 'number') {
    const hearts = (n) =>
      '❤️'.repeat(Math.max(0, n)) + '🖤'.repeat(Math.max(0, gameState.maxLives - n));
    livesBadge.textContent =
      `Bạn ${hearts(gameState.myLives)} · Đối thủ ${hearts(gameState.opponentLives)}`;
    const livesKey = `${gameState.myLives}/${gameState.opponentLives}`;
    if (prevLivesKey !== null && livesKey !== prevLivesKey) {
      replayAnim(livesBadge, 'anim-bump');
    }
    prevLivesKey = livesKey;
  } else {
    livesBadge.textContent = '';
    prevLivesKey = null;
  }

  // ---- Bài đối thủ: lá mới nhận được bay vào ----
  const oppLabel = document.getElementById('opponent-label');
  const oppHandEl = document.getElementById('opponent-hand');
  oppHandEl.innerHTML = '';

  if (opponent) {
    const count = gameState ? gameState.opponentCardCount : 0;
    oppLabel.textContent = `${opponent.name} (${formatTemplate(ui.status.cardsLeft, { count })})`;
    const gained = prevOppCount !== null && !dealing ? Math.max(0, count - prevOppCount) : 0;
    for (let i = 0; i < count; i++) {
      const back = createCardBackElement();
      if (dealing) {
        back.classList.add('anim-deal');
        back.style.animationDelay = `${i * 60 + 30}ms`;
      } else if (gained > 0 && i >= count - gained) {
        back.classList.add('anim-deal');
      }
      oppHandEl.appendChild(back);
    }
    prevOppCount = count;
  } else {
    oppLabel.textContent = ui.status.waitingOpponent;
    prevOppCount = null;
  }

  // ---- Hộp "Sẵn sàng" (ẩn được nhờ dòng [hidden] trong CSS) ----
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

  // ---- Kết thúc ván: pháo giấy nếu điểm của mình tăng (nếu server có gửi score) ----
  const myScore = typeof me?.score === 'number' ? me.score : null;
  if (myScore !== null && prevMyScore !== null && myScore > prevMyScore) {
    launchConfetti();
    showToast('Bạn thắng ván này! 🎉');
  }
  prevMyScore = myScore;

  // ---- Trạng thái lượt ----
  const turnStatusEl = document.getElementById('turn-status');
  let isMyTurnNow = false;
  if (status !== 'playing' || !gameState) {
    turnStatusEl.textContent = opponent ? ui.errors.needBothReady : ui.status.waitingOpponent;
  } else if (gameState.turnPlayerId === playerId) {
    isMyTurnNow = true;
    turnStatusEl.textContent = `${ui.status.yourTurn} (${formatTemplate(ui.status.mn_turnsLeft, {
      count: gameState.turnsRemaining
    })})`;
  } else {
    turnStatusEl.textContent = ui.status.opponentTurn;
  }
  turnStatusEl.classList.toggle('turn-mine', isMyTurnNow);

  const turnKey = `${status}:${gameState?.turnPlayerId ?? ''}`;
  if (turnKey !== prevTurnKey) {
    replayAnim(turnStatusEl, 'anim-pop');
    prevTurnKey = turnKey;
  }

  // ---- Chồng rút & chồng bỏ ----
  const drawSlot = document.getElementById('draw-pile-slot');
  const discardSlot = document.getElementById('discard-pile-slot');

  if (gameState) {
    // Chồng rút: dựng lại, bật nhẹ khi số lá đổi
    drawSlot.innerHTML = '';
    const deckCard = createCardBackElement();
    deckCard.classList.add('pile-stack');
    if (dealing) {
      deckCard.classList.add('anim-deal');
    } else if (prevDrawCount !== null && drawCount < prevDrawCount) {
      deckCard.classList.add('anim-draw-bump');
    }
    drawSlot.appendChild(deckCard);

    // Chồng bỏ: chỉ dựng lại + animation khi có lá mới
    const discardKey = gameState.topDiscard
      ? `${gameState.topDiscard.uid ?? ''}:${gameState.topDiscard.id}`
      : '';
    if (discardKey !== prevDiscardKey) {
      discardSlot.innerHTML = '';
      if (gameState.topDiscard) {
        const el = createMeoNoCardElement(gameState.topDiscard, cardsData, { animate: 'anim-play' });
        el.style.setProperty('--rot', `${Math.floor(Math.random() * 9) - 4}deg`);
        discardSlot.appendChild(el);
      }
      prevDiscardKey = discardKey;
    }
  } else {
    drawSlot.innerHTML = '';
    discardSlot.innerHTML = '';
    prevDiscardKey = null;
  }
  prevDrawCount = gameState ? drawCount : null;

  // ---- Banner hành động (Chặn Đứng / đặt lại bom / tặng bài / xem tương lai) ----
  const banner = document.getElementById('action-banner');
  const bannerText = document.getElementById('action-banner-text');
  const bannerControls = document.getElementById('action-banner-controls');
  bannerControls.innerHTML = '';

  if (nopeCountdownInterval) {
    clearInterval(nopeCountdownInterval);
    nopeCountdownInterval = null;
  }

  let bannerKey = '';

  if (status === 'playing' && gameState) {
    if (gameState.phase === 'nope_window' && gameState.nopeEndsAt) {
      banner.hidden = false;
      bannerKey = `nope:${gameState.nopeEndsAt}`;

      // Thanh đếm ngược 5 giây chạy mượt
      const remainMs = Math.max(0, gameState.nopeEndsAt - Date.now());
      const bar = document.createElement('div');
      bar.className = 'nope-bar';
      const fill = document.createElement('div');
      fill.className = 'nope-bar-fill';
      fill.style.animationDuration = `${remainMs}ms`;
      bar.appendChild(fill);
      bannerControls.appendChild(bar);

      const updateTimer = () => {
        const secs = Math.max(0, Math.ceil((gameState.nopeEndsAt - Date.now()) / 1000));
        bannerText.textContent = formatTemplate(ui.status.mn_nopeWindow, { seconds: secs });
      };
      updateTimer();
      nopeCountdownInterval = setInterval(updateTimer, 250);
    } else if (gameState.phase === 'reinsert_bomb' && gameState.turnPlayerId === playerId) {
      banner.hidden = false;
      bannerKey = 'reinsert';
      bannerText.textContent = ui.status.mn_reinsertPrompt;

      const maxIdx = gameState.drawPileCount;
      const positions = [
        { label: 'Trên cùng (0)', index: 0 },
        { label: 'Giữa chồng', index: Math.floor(maxIdx / 2) },
        { label: `Dưới đáy (${maxIdx})`, index: maxIdx }
      ];
      for (const pos of positions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-primary';
        btn.textContent = pos.label;
        btn.addEventListener('click', () => {
          socket.emit('game_action', { type: 'reinsert_bomb', index: pos.index });
        });
        bannerControls.appendChild(btn);
      }
    } else if (gameState.phase === 'favor_select' && gameState.turnPlayerId !== playerId) {
      banner.hidden = false;
      bannerKey = 'favor';
      bannerText.textContent = ui.buttons.chooseCardToGive;
    } else if (gameState.futureCards && gameState.futureCards.length > 0) {
      banner.hidden = false;
      bannerKey = `future:${gameState.futureCards.map((c) => c.uid ?? c.id).join(',')}`;
      bannerText.textContent = '🔮 3 lá trên cùng chồng rút (từ trên xuống):';
      gameState.futureCards.forEach((fc, i) => {
        const el = createMeoNoCardElement(fc, cardsData);
        el.classList.add('anim-deal');
        el.style.animationDelay = `${i * 120}ms`;
        bannerControls.appendChild(el);
      });
    } else {
      banner.hidden = true;
    }
  } else {
    banner.hidden = true;
  }

  // Banner "bật" ra mỗi khi chuyển sang tình huống mới
  if (bannerKey && bannerKey !== prevBannerKey) {
    replayAnim(banner, 'anim-pop');
  }
  prevBannerKey = bannerKey;

  // ---- Bài của mình: lá mới rút được bay vào ----
  const myHandEl = document.getElementById('my-hand');
  myHandEl.innerHTML = '';
  const myCards = gameState?.myHand || [];

  if (!myCards.some((c) => c.uid === selectedCardUid)) {
    selectedCardUid = null;
  }

  const isFavorGiving =
    status === 'playing' &&
    gameState?.phase === 'favor_select' &&
    gameState?.turnPlayerId !== playerId;

  myCards.forEach((card, i) => {
    const isPassive = card.id === 'defuse' || card.id === 'nope';
    const disabled = !isFavorGiving && isPassive;
    const el = createMeoNoCardElement(card, cardsData, {
      selected: card.uid === selectedCardUid,
      disabled
    });

    if (dealing) {
      el.classList.add('anim-deal');
      el.style.animationDelay = `${i * 70}ms`;
    } else if (prevHandUids && !prevHandUids.has(card.uid)) {
      el.classList.add('anim-deal'); // lá vừa rút / vừa được tặng
    }

    if (!disabled) {
      // Chỉ bật/tắt class, KHÔNG render lại => lá bài nhấc lên mượt
      el.addEventListener('click', () => {
        selectedCardUid = selectedCardUid === card.uid ? null : card.uid;
        for (const other of myHandEl.children) {
          other.classList.toggle('is-selected', other.dataset.uid === selectedCardUid);
        }
        updateActionButtons();
      });
    }
    myHandEl.appendChild(el);
  });

  prevHandUids = new Set(myCards.map((c) => c.uid));

  updateActionButtons();
  prevStatus = status;
}

init();
