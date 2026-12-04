import {
  getOrCreatePlayerId,
  getSavedPlayerName,
  loadUiText,
  formatTemplate,
  showToast,
  initRulesModal,
  appendLogLine
} from './common.js';
import { createCardBackElement } from './tien_len_render.js';
import { initMusic } from './music.js';

const socket = io();
const playerId = getOrCreatePlayerId();
const playerName = getSavedPlayerName() || 'Người chơi';

let ui = null;
let meta = null;
let roomCode = null;
let latest = null;
let cardDefs = new Map();

// Thao tác đang dở: { kind: 'summon' | 'cast' | 'attack', card, target, attackLane, step }
let pending = null;

let prevStatus = null;
let prevTurnKey = null;
let prevMyScore = null;
let prevOppScore = null;
let prevOppHand = null;
let clockOffset = 0;

const $ = (id) => document.getElementById(id);

const EFFECT_TEXT = {
  when: {
    on_summon: 'Khi triệu hồi',
    on_play: 'Khi dùng',
    on_death: 'Khi bị hạ',
    end_turn_self: 'Cuối lượt của bạn',
    on_trigger: 'Khi bẫy kích hoạt',
    on_deal_damage_to_unit: 'Khi gây sát thương lên quân'
  },
  do: {
    transform: 'biến thành quân khác',
    damage_hero: 'gây sát thương lên tướng địch',
    heal_hero: 'hồi máu cho tướng',
    damage_any: 'gây sát thương lên mục tiêu',
    damage_unit: 'gây sát thương lên quân',
    return_from_graveyard: 'đưa 1 quân từ mộ về sân',
    buff: 'cộng chỉ số cho quân',
    draw: 'rút bài',
    gain_hero_armor: 'cộng giáp cho tướng',
    debuff_atk: 'giảm công của quân',
    negate_spell: 'vô hiệu hóa phép của đối thủ',
    add_points_this_turn: 'cộng điểm triệu hồi lượt này',
    revive_unit: 'hồi sinh quân',
    negate_attack: 'vô hiệu hóa đòn tấn công'
  },
  trigger: {
    enemy_attacks: 'đối thủ tấn công',
    enemy_casts_spell: 'đối thủ dùng phép',
    enemy_summons: 'đối thủ triệu hồi quân',
    enemy_summons_cost_gte_5: 'đối thủ triệu hồi quân từ 5 điểm',
    ally_unit_dies: 'quân của bạn bị hạ',
    hero_attacked_directly: 'tướng bị đánh trực tiếp'
  }
};

/* ==========================================================================
   Hiệu ứng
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

/* ==========================================================================
   Khởi tạo & kết nối
   ========================================================================== */

/* Server chỉ gửi id/uid; tên, chi phí, loại lá... được ghép từ doi_khang_cards.json. */
function withDef(c) {
  if (!c) return c;
  const def = cardDefs.get(c.id);
  return def ? { ...def, ...c } : c;
}

function hydrateState(state) {
  const gs = state?.gameState;
  if (!gs) return;
  for (const side of [gs.me, gs.opponent]) {
    if (!side) continue;
    if (side.hand) side.hand = side.hand.map(withDef);
    if (side.lanes) side.lanes = side.lanes.map((u) => (u ? withDef(u) : u));
    if (side.graveyard) side.graveyard = side.graveyard.map(withDef);
    if (side.traps) {
      side.traps = side.traps.map((t) => {
        const card = withDef(t.card || t);
        return { ...t, card, trigger: t.trigger || card.trigger };
      });
    }
  }
}

async function init() {
  const [loadedUi, data] = await Promise.all([
    loadUiText(),
    fetch('/data/doi_khang_cards.json').then((r) => r.json())
  ]);
  ui = loadedUi;
  meta = data.meta;
  cardDefs = new Map((data.cards || []).map((c) => [c.id, c]));

  await initRulesModal();
  initMusic();

  roomCode = new URLSearchParams(window.location.search).get('room');

  bindControls();
  bindSocketEvents();

  // Mỗi lần (kết nối lại) đều vào lại đúng phòng; rớt mạng không làm mất ghế.
  socket.on('connect', enterRoom);
  if (socket.connected) enterRoom();
}

function enterRoom() {
  if (roomCode) {
    socket.emit('join_room', { roomCode, playerName, playerId, gameType: 'doikhang' });
  } else {
    socket.emit('create_room', { playerName, playerId, gameType: 'doikhang' });
  }
}

function bindControls() {
  $('btn-copy-code').addEventListener('click', async () => {
    if (!roomCode) return;
    try {
      await navigator.clipboard.writeText(roomCode);
      showToast(ui.buttons.copied);
    } catch {
      showToast(roomCode);
    }
  });

  $('btn-leave').addEventListener('click', () => {
    socket.emit('leave_room');
    window.location.href = '/';
  });

  $('btn-ready').addEventListener('click', () => socket.emit('toggle_ready'));
  $('btn-end-turn').addEventListener('click', () => {
    cancelPending();
    send({ type: 'end_turn' });
  });
  $('btn-cancel-action').addEventListener('click', () => {
    cancelPending();
    render();
  });
  $('close-sheet').addEventListener('click', () => $('inspect-sheet').close());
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
    hydrateState(state);
    latest = state;
    if (typeof state.serverTime === 'number') clockOffset = state.serverTime - Date.now();
    render();
  });

  socket.on('game_log', ({ key, params }) => {
    appendLogLine($('game-log'), formatTemplate(ui.logs[key], params));
  });

  socket.on('game_error', ({ key, params }) => {
    showToast(formatTemplate(ui.errors[key] || ui.errors.invalidMove, params));
    // Phòng không còn / sai trò: quay về sảnh sau một nhịp để người chơi kịp đọc.
    if (key === 'roomNotFound' || key === 'wrongGame' || key === 'roomFull') {
      setTimeout(() => { window.location.href = '/'; }, 1800);
    }
  });

  socket.on('reconnect_countdown', ({ seconds }) => {
    showToast(formatTemplate(ui.status.reconnectCountdown, { seconds }), 1200);
  });
}

function send(payload) {
  socket.emit('game_action', payload);
}

/* ==========================================================================
   Thao tác dở dang (chọn mục tiêu / làn)
   ========================================================================== */

function cancelPending() {
  pending = null;
}

function chosenEffects(card, when) {
  return (card.effects || []).filter((e) => e.when === when && e.target?.startsWith('chosen_'));
}

function boardHas(gs, side) {
  return (gs[side]?.lanes || []).some(Boolean);
}

// Hiệu ứng cần chọn mục tiêu chỉ khi thực sự có mục tiêu hợp lệ.
function needsTarget(card, when, gs) {
  return chosenEffects(card, when).some((e) => {
    switch (e.target) {
      case 'chosen_unit_or_hero': return true;
      case 'chosen_unit': return boardHas(gs, 'me') || boardHas(gs, 'opponent');
      case 'chosen_ally_unit': return boardHas(gs, 'me');
      case 'chosen_enemy_unit': return boardHas(gs, 'opponent');
      default: return false;
    }
  });
}

function targetScope(card) {
  const when = pending?.kind === 'cast' ? 'on_play' : 'on_summon';
  return chosenEffects(card, when)[0]?.target || null;
}

function isLegalUnitTarget(mine, laneIndex) {
  if (!pending || pending.step !== 'target') return false;
  if (pending.kind === 'attack') return !mine && Math.abs(laneIndex - pending.attackLane) <= 1;
  const scope = targetScope(pending.card);
  if (scope === 'chosen_ally_unit') return mine;
  if (scope === 'chosen_enemy_unit') return !mine;
  return scope === 'chosen_unit' || scope === 'chosen_unit_or_hero';
}

function canTargetHero(side) {
  if (!pending || pending.step !== 'target') return false;
  const gs = latest?.gameState;
  if (pending.kind === 'attack') return side === 'enemy' && !gs?.opponent?.lanes?.[pending.attackLane];
  return targetScope(pending.card) === 'chosen_unit_or_hero';
}

function chooseTarget(target) {
  if (!pending) return;
  if (pending.kind === 'attack') {
    send({ type: 'attack', fromLane: pending.attackLane, target });
    cancelPending();
  } else if (pending.kind === 'cast') {
    send({ type: 'cast', uid: pending.card.uid, target });
    cancelPending();
  } else {
    pending.target = target;
    pending.step = 'lane';
  }
  render();
}

function chooseLane(lane) {
  if (pending?.kind !== 'summon' || pending.step !== 'lane') return;
  send({ type: 'summon', uid: pending.card.uid, lane, target: pending.target || undefined });
  cancelPending();
  render();
}

/* ==========================================================================
   Dựng giao diện
   ========================================================================== */

function esc(s = '') {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function factionEmoji(f) {
  return meta?.factions?.[f] || '🃏';
}

function statLine(c) {
  if (c.type === 'quan') return `${c.currentAtk ?? c.atk} ⚔ · ${c.hp} ♥`;
  return c.type === 'bay' ? 'Bẫy' : 'Phép';
}

function cardView(c, onClick, extra = '') {
  const el = document.createElement('button');
  el.className = `dk-card ${c.faction || ''} ${extra}`.trim();
  el.type = 'button';
  el.innerHTML = `
    <img src="/cards/${encodeURIComponent(c.id)}.webp" alt="" onerror="this.remove()">
    <span class="dk-fallback">${factionEmoji(c.faction)}</span>
    <b>${esc(c.name)}</b>
    <small>⚡${c.cost}</small>
    <span>${statLine(c)}</span>`;
  el.addEventListener('click', onClick);
  return el;
}

function paintHero(el, name, side, { mine, handCount }) {
  const traps = side.trapCount
    ? ` · <button class="dk-trap-count" type="button">🪤 ${side.trapCount}</button>`
    : '';
  el.innerHTML = `<b>${esc(name || 'Đối thủ')}${traps}</b>
    <span>❤️ ${side.hp ?? 20} · 🛡️ ${side.armor ?? 0}${mine ? '' : ` · 🂠 ${handCount ?? 0}`}</span>`;
  el.querySelector('.dk-trap-count')?.addEventListener('click', () => inspectTraps(mine ? side.traps : null));

  const heroSide = mine ? 'ally' : 'enemy';
  const legal = canTargetHero(heroSide);
  el.classList.toggle('legal', legal);
  if (legal) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-primary dk-hero-target';
    b.style.cssText = 'padding: 0.3rem 0.8rem; font-size: 0.82rem;';
    b.textContent = pending.kind === 'attack' ? ui.buttons.attackHero : ui.buttons.chooseHero;
    b.addEventListener('click', () => chooseTarget({ kind: 'hero', side: heroSide }));
    el.append(b);
  }
}

function paintLanes(el, lanes, mine) {
  el.replaceChildren(...Array.from({ length: 4 }, (_, i) => {
    const box = document.createElement('div');
    box.className = 'dk-lane';
    const unit = lanes[i];

    if (unit) {
      const legal = isLegalUnitTarget(mine, i);
      const extra = [legal ? 'legal' : '', mine && unit.canAttack ? 'can-attack' : ''].join(' ');
      box.append(cardView(unit, () => {
        if (legal) chooseTarget({ kind: 'unit', side: mine ? 'ally' : 'enemy', lane: i });
        else inspectCard(unit, mine ? 'board' : 'enemy');
      }, extra));
    } else {
      box.textContent = `Làn ${i + 1}`;
      if (mine && pending?.kind === 'summon' && pending.step === 'lane') {
        box.classList.add('legal');
        box.style.cursor = 'pointer';
        box.addEventListener('click', () => chooseLane(i));
      }
    }
    return box;
  }));
}

function paintGrave(el, cards) {
  el.replaceChildren();
  if (!cards.length) return;
  const label = document.createElement('span');
  label.textContent = `Mộ (${cards.length}) `;
  el.append(label, ...cards.map((c) => cardView(c, () => inspectCard(c, 'grave'))));
}

function paintOpponentHand(count, dealing) {
  const el = $('opponent-hand');
  el.replaceChildren();
  const gained = prevOppHand !== null && !dealing ? Math.max(0, count - prevOppHand) : 0;
  for (let i = 0; i < count; i++) {
    const back = createCardBackElement();
    if (dealing) {
      back.classList.add('anim-deal');
      back.style.animationDelay = `${i * 60 + 30}ms`;
    } else if (gained > 0 && i >= count - gained) {
      back.classList.add('anim-deal');
    }
    el.appendChild(back);
  }
  prevOppHand = count;
}

function hintText(gs, myTurn) {
  if (!myTurn) return '';
  if (gs.phase === 'discard') {
    return formatTemplate(ui.status.dk_discard, { count: gs.discardRemaining });
  }
  if (pending?.step === 'target') return ui.status.dk_pickTarget;
  if (pending?.step === 'lane') return ui.status.dk_pickLane;
  return '';
}

function render() {
  if (!latest || !ui) return;

  const { players, status } = latest;
  const gs = latest.gameState;
  const me = players.find((p) => p.id === playerId);
  const opponent = players.find((p) => p.id !== playerId);
  const dealing = prevStatus !== null && prevStatus !== 'playing' && status === 'playing';

  $('room-badge').textContent = `Phòng: ${latest.roomCode}`;

  // ---- Điểm số ----
  const myScore = me?.score ?? 0;
  const oppScore = opponent?.score ?? 0;
  const scoreBadge = $('score-badge');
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

  // ---- Hộp Sẵn sàng ----
  const readyPanel = $('ready-panel');
  if (status === 'lobby' || status === 'ended') {
    if (readyPanel.hidden) {
      readyPanel.hidden = false;
      replayAnim(readyPanel, 'anim-pop');
    }
    $('btn-ready').textContent = me?.ready ? ui.buttons.unready : ui.buttons.ready;
    if (!opponent) {
      $('ready-hint').textContent = ui.status.waitingOpponent;
    } else if (opponent.ready && !me?.ready) {
      $('ready-hint').textContent = ui.status.opponentReady;
    } else {
      $('ready-hint').textContent = status === 'ended' ? ui.buttons.playAgain : ui.errors.needBothReady;
    }
  } else {
    readyPanel.hidden = true;
  }

  // ---- Lượt chơi ----
  const turnEl = $('turn-status');
  const playing = status === 'playing' && gs;
  const myTurn = Boolean(playing && gs.turnPlayerId === playerId);
  if (!playing) {
    turnEl.textContent = opponent ? ui.errors.needBothReady : ui.status.waitingOpponent;
  } else if (gs.phase === 'discard' && !myTurn) {
    turnEl.textContent = ui.status.dk_enemyDiscarding;
  } else {
    turnEl.textContent = myTurn ? ui.status.yourTurn : ui.status.opponentTurn;
  }
  turnEl.classList.toggle('turn-mine', myTurn);

  const turnKey = `${status}:${gs?.turnPlayerId ?? ''}`;
  if (turnKey !== prevTurnKey) {
    replayAnim(turnEl, 'anim-pop');
    prevTurnKey = turnKey;
    if (!myTurn) cancelPending();
  }

  // ---- Ván mới: bỏ thao tác dở ----
  if (!playing) cancelPending();

  // ---- Bàn chơi ----
  $('points-badge').textContent = `⚡ ${gs?.points ?? 0}/8`;
  $('btn-end-turn').disabled = !(myTurn && (gs.phase === 'main' || gs.phase === 'battle'));

  const hint = $('action-hint');
  const text = playing ? hintText(gs, myTurn) : '';
  hint.hidden = !text;
  $('action-hint-text').textContent = text;
  $('btn-cancel-action').hidden = !pending;

  if (!gs) {
    $('enemy-hero').replaceChildren();
    $('my-hero').replaceChildren();
    for (const id of ['enemy-lanes', 'my-lanes', 'enemy-grave', 'my-grave', 'my-hand', 'opponent-hand']) {
      $(id).replaceChildren();
    }
    $('piles').textContent = 'Chồng rút: 0 · Mộ: 0';
    prevStatus = status;
    return;
  }

  const own = gs.me || {};
  const enemy = gs.opponent || {};

  $('piles').textContent = `Chồng rút: ${gs.drawPileCount ?? 0} · Mộ: ${own.graveyard?.length ?? 0}`;
  paintOpponentHand(enemy.handCount ?? 0, dealing);
  paintHero($('enemy-hero'), opponent?.name, enemy, { mine: false, handCount: enemy.handCount });
  paintHero($('my-hero'), me?.name, own, { mine: true });
  paintLanes($('enemy-lanes'), enemy.lanes || [], false);
  paintLanes($('my-lanes'), own.lanes || [], true);
  paintGrave($('enemy-grave'), enemy.graveyard || []);
  paintGrave($('my-grave'), own.graveyard || []);

  const handEl = $('my-hand');
  handEl.replaceChildren(...(own.hand || []).map((c, i) => {
    const el = cardView(c, () => inspectCard(c, 'hand'));
    if (dealing) {
      el.classList.add('anim-deal');
      el.style.animationDelay = `${i * 60}ms`;
    }
    return el;
  }));

  prevStatus = status;
}

/* ==========================================================================
   Bảng xem chi tiết lá bài
   ========================================================================== */

function effectLines(c) {
  const lines = [];
  for (const e of c.effects || []) {
    const when = EFFECT_TEXT.when[e.when] || e.when;
    const what = EFFECT_TEXT.do[e.do] || e.do;
    const amount = e.amount && e.amount !== 1 ? ` (${esc(e.amount)})` : '';
    lines.push(`${esc(when)}: ${esc(what)}${amount}`);
  }
  if (c.type === 'bay' && c.trigger) {
    lines.unshift(`Kích hoạt khi ${esc(EFFECT_TEXT.trigger[c.trigger] || c.trigger)}`);
  }
  return lines;
}

function addAction(label, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn btn-primary';
  b.textContent = label;
  b.addEventListener('click', fn);
  $('inspect-actions').append(b);
}

function inspectTraps(traps) {
  const sheet = $('inspect-sheet');
  $('inspect-actions').replaceChildren();
  $('inspect-content').innerHTML = traps?.length
    ? `<article class="dk-inspect"><h2>Bẫy đang úp của bạn</h2>
        ${traps.map((t) => `<p><b>${esc(t.card.name)}</b>: kích hoạt khi ${esc(EFFECT_TEXT.trigger[t.trigger] || t.trigger)}</p>`).join('')}
      </article>`
    : '<article class="dk-inspect"><h2>Bẫy úp</h2><p>Đối thủ đang úp bẫy, chưa biết là lá nào.</p></article>';
  sheet.showModal();
}

function inspectCard(c, zone) {
  const gs = latest?.gameState;
  const sheet = $('inspect-sheet');
  const keywords = (c.keywords || []).map((k) =>
    `<li><b>${esc(k)}</b>: ${esc(meta?.keywords?.[k.split(':')[0]] || '')}</li>`).join('');
  const typeText = c.type === 'quan' ? 'Quân' : c.type === 'phep' ? 'Phép' : 'Bẫy';
  const effects = effectLines(c).map((l) => `<p>${l}</p>`).join('');

  $('inspect-content').innerHTML = `
    <article class="dk-inspect ${c.faction || ''}">
      <img src="/cards/${encodeURIComponent(c.id)}.webp" alt="" onerror="this.remove()">
      <span class="dk-fallback dk-inspect-fallback">${factionEmoji(c.faction)}</span>
      <h2>${esc(c.name)}</h2>
      <p>${esc(c.faction || '')} · ${typeText} · ⚡${c.cost}</p>
      <p>${c.type === 'quan' ? `${c.currentAtk ?? c.atk} Công · ${c.hp} Máu` : ''}</p>
      ${keywords ? `<ul>${keywords}</ul>` : ''}
      ${effects}
    </article>`;
  $('inspect-actions').replaceChildren();

  const myTurn = gs && latest.status === 'playing' && gs.turnPlayerId === playerId;
  const own = gs?.me || {};

  if (myTurn && zone === 'hand') {
    if (gs.phase === 'discard') {
      addAction(ui.buttons.discard, () => {
        send({ type: 'discard', uid: c.uid });
        sheet.close();
      });
    } else if (gs.phase === 'main') {
      if (c.type === 'quan' && c.cost <= gs.points && own.lanes?.some((x) => !x)) {
        addAction(ui.buttons.summon, () => {
          pending = { kind: 'summon', card: c, target: null, step: needsTarget(c, 'on_summon', gs) ? 'target' : 'lane' };
          sheet.close();
          render();
        });
      }
      if (c.type === 'phep' && c.cost <= gs.points) {
        addAction(ui.buttons.cast, () => {
          sheet.close();
          if (needsTarget(c, 'on_play', gs)) {
            pending = { kind: 'cast', card: c, step: 'target' };
            render();
          } else {
            send({ type: 'cast', uid: c.uid });
          }
        });
      }
      if (c.type === 'bay' && c.cost <= gs.points && (own.traps?.length || 0) < (meta?.rules?.maxTraps ?? 2)) {
        addAction(ui.buttons.setTrap, () => {
          send({ type: 'set_trap', uid: c.uid });
          sheet.close();
        });
      }
    }
  }

  if (myTurn && zone === 'board' && c.canAttack) {
    addAction(ui.buttons.attack, () => {
      pending = { kind: 'attack', card: c, step: 'target', attackLane: own.lanes.findIndex((x) => x?.uid === c.uid) };
      sheet.close();
      render();
    });
  }

  sheet.showModal();
}

init();
