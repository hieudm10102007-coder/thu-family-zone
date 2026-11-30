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

const socket = io();
const playerId = getOrCreatePlayerId();
const playerName = getSavedPlayerName() || 'Người chơi';

let ui = null;
let cardsData = [];
let roomCode = null;
let latestState = null;
let selectedCardUid = null;
let nopeCountdownInterval = null;

async function init() {
  const [loadedUi, loadedCards] = await Promise.all([
    loadUiText(),
    fetch('/data/meo_no_cards.json').then((r) => r.json())
  ]);
  ui = loadedUi;
  cardsData = loadedCards;

  await initRulesModal();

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
      document.querySelector('.game-table')?.classList.add('anim-explode');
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

function render() {
  if (!latestState) return;
  const { players, status, gameState } = latestState;
  const me = players.find((p) => p.id === playerId);
  const opponent = players.find((p) => p.id !== playerId);

  document.getElementById('room-badge').textContent = `Phòng: ${latestState.roomCode}`;
  document.getElementById('deck-badge').textContent = formatTemplate(ui.status.deckRemaining, {
    count: gameState ? gameState.drawPileCount : 0
  });

  // Opponent hand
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

  // Ready panel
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
  } else if (gameState.turnPlayerId === playerId) {
    turnStatusEl.textContent = `${ui.status.yourTurn} (${formatTemplate(ui.status.mn_turnsLeft, {
      count: gameState.turnsRemaining
    })})`;
  } else {
    turnStatusEl.textContent = ui.status.opponentTurn;
  }

  // Center draw & discard piles
  const drawSlot = document.getElementById('draw-pile-slot');
  const discardSlot = document.getElementById('discard-pile-slot');
  drawSlot.innerHTML = '';
  discardSlot.innerHTML = '';

  if (gameState) {
    const deckCard = createCardBackElement();
    drawSlot.appendChild(deckCard);

    if (gameState.topDiscard) {
      discardSlot.appendChild(
        createMeoNoCardElement(gameState.topDiscard, cardsData, { animate: 'anim-play' })
      );
    }
  }

  // Action banner (Nope window, Reinsert Bomb, Favor give, See the Future)
  const banner = document.getElementById('action-banner');
  const bannerText = document.getElementById('action-banner-text');
  const bannerControls = document.getElementById('action-banner-controls');
  bannerControls.innerHTML = '';

  if (nopeCountdownInterval) {
    clearInterval(nopeCountdownInterval);
    nopeCountdownInterval = null;
  }

  if (status === 'playing' && gameState) {
    if (gameState.phase === 'nope_window' && gameState.nopeEndsAt) {
      banner.hidden = false;
      const updateTimer = () => {
        const secs = Math.max(0, Math.ceil((gameState.nopeEndsAt - Date.now()) / 1000));
        bannerText.textContent = formatTemplate(ui.status.mn_nopeWindow, { seconds: secs });
      };
      updateTimer();
      nopeCountdownInterval = setInterval(updateTimer, 250);
    } else if (gameState.phase === 'reinsert_bomb' && gameState.turnPlayerId === playerId) {
      banner.hidden = false;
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
      bannerText.textContent = ui.buttons.chooseCardToGive;
    } else if (gameState.futureCards && gameState.futureCards.length > 0) {
      banner.hidden = false;
      bannerText.textContent = '🔮 3 lá trên cùng chồng rút (từ trên xuống):';
      for (const fc of gameState.futureCards) {
        bannerControls.appendChild(createMeoNoCardElement(fc, cardsData));
      }
    } else {
      banner.hidden = true;
    }
  } else {
    banner.hidden = true;
  }

  // My hand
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

  for (const card of myCards) {
    const isPassive = card.id === 'defuse' || card.id === 'nope';
    const disabled = !isFavorGiving && isPassive;
    const el = createMeoNoCardElement(card, cardsData, {
      selected: card.uid === selectedCardUid,
      disabled
    });

    if (!disabled) {
      el.addEventListener('click', () => {
        selectedCardUid = selectedCardUid === card.uid ? null : card.uid;
        render();
      });
    }
    myHandEl.appendChild(el);
  }

  // Action buttons
  const playBtn = document.getElementById('btn-play-card');
  const drawBtn = document.getElementById('btn-draw-card');
  const nopeBtn = document.getElementById('btn-nope');

  const isMyNormalTurn =
    status === 'playing' &&
    gameState?.phase === 'playing' &&
    gameState?.turnPlayerId === playerId;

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

init();
